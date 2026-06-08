import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  DryRunPullRequestCommentClient,
  FakeGitHubClient,
  FakePullRequestCommentClient,
  GitHubClientError,
  GitHubRestClient,
  createGitHubClientFromEnv,
  createPullRequestCommentClient,
  extractWorkflowLogArchiveText,
  githubFixtureKey,
  isFailedWorkflowJob,
  parseGitHubRepositorySlug,
  type FetchLike
} from "./index.js";

describe("GitHub client", () => {
  const repository = { owner: "octo-org", repo: "octo-repo" };
  const marker = "<!-- ci-doctor-agent:diagnosis-report -->";

  it("uses a fake client for offline workflow logs and pull request diffs", async () => {
    const key = githubFixtureKey(repository, 123);
    const client = new FakeGitHubClient({
      workflowRunJobs: {
        [key]: [{ id: 999, runId: 123, name: "test", status: "completed", conclusion: "failure" }]
      },
      workflowRunLogs: {
        [key]: "FAILED tests/test_auth.py::test_login - AssertionError"
      },
      pullRequestDiffs: {
        [githubFixtureKey(repository, 456)]: "diff --git a/a.py b/a.py\n+a = 1"
      }
    });

    await expect(client.fetchWorkflowRunLogs({ repository, runId: 123 })).resolves.toMatchObject({
      logText: expect.stringContaining("AssertionError"),
      source: "workflow-run",
      runId: "123"
    });
    await expect(client.fetchPullRequestDiff({ repository, pullNumber: 456 })).resolves.toMatchObject({
      diff: expect.stringContaining("diff --git"),
      pullNumber: 456
    });
    await expect(client.listWorkflowRunJobs({ repository, runId: 123 })).resolves.toEqual([
      { id: 999, runId: 123, name: "test", status: "completed", conclusion: "failure" }
    ]);
  });

  it("lists workflow run jobs through the read-only jobs endpoint", async () => {
    const requests: Array<{ url: string; headers: Record<string, string> }> = [];
    const fetch: FetchLike = async (url, init) => {
      requests.push({ url, headers: init.headers });
      return responseFromJson({
        total_count: 1,
        jobs: [
          {
            id: 399444496,
            run_id: 29679449,
            name: "build",
            status: "completed",
            conclusion: "failure",
            html_url: "https://github.com/octo-org/octo-repo/actions/runs/29679449/job/399444496",
            workflow_name: "CI"
          }
        ]
      });
    };
    const client = new GitHubRestClient({ token: "test-token", fetch });

    const jobs = await client.listWorkflowRunJobs({ repository, runId: 29679449 });

    expect(requests[0]?.url).toBe(
      "https://api.github.com/repos/octo-org/octo-repo/actions/runs/29679449/jobs?filter=latest&per_page=100&page=1"
    );
    expect(requests[0]?.headers.Accept).toBe("application/vnd.github+json");
    expect(jobs).toEqual([
      {
        id: 399444496,
        runId: 29679449,
        name: "build",
        status: "completed",
        conclusion: "failure",
        htmlUrl: "https://github.com/octo-org/octo-repo/actions/runs/29679449/job/399444496",
        workflowName: "CI"
      }
    ]);
  });

  it("fetches workflow run log archives with read-only REST headers", async () => {
    const archive = createZipArchive({
      "0_build.txt": "##[error]Process completed with exit code 1.",
      "1_test.txt": "FAILED tests/test_auth.py::test_login - AssertionError: assert 200 == 401"
    });
    const requests: Array<{ url: string; headers: Record<string, string> }> = [];
    const fetch: FetchLike = async (url, init) => {
      requests.push({ url, headers: init.headers });
      return responseFromBytes(archive);
    };
    const client = new GitHubRestClient({ token: "test-token", fetch });

    const result = await client.fetchWorkflowRunLogs({ repository, runId: 123 });

    expect(requests[0]?.url).toBe("https://api.github.com/repos/octo-org/octo-repo/actions/runs/123/logs");
    expect(requests[0]?.headers.Authorization).toBe("Bearer test-token");
    expect(requests[0]?.headers.Accept).toBe("application/vnd.github+json");
    expect(result.logText).toContain("===== 0_build.txt =====");
    expect(result.logText).toContain("AssertionError: assert 200 == 401");
  });

  it("fetches pull request diff through the diff media type", async () => {
    const diff = "diff --git a/src/auth.py b/src/auth.py\n+new";
    const requests: Array<{ url: string; headers: Record<string, string> }> = [];
    const fetch: FetchLike = async (url, init) => {
      requests.push({ url, headers: init.headers });
      return responseFromText(diff);
    };
    const client = new GitHubRestClient({ token: "test-token", fetch });

    const result = await client.fetchPullRequestDiff({ repository, pullNumber: 456 });

    expect(requests[0]?.url).toBe("https://api.github.com/repos/octo-org/octo-repo/pulls/456");
    expect(requests[0]?.headers.Accept).toBe("application/vnd.github.v3.diff");
    expect(result.diff).toBe(diff);
  });

  it("upserts pull request comments through the minimal issue comments API", async () => {
    const requests: Array<{ url: string; method: string; headers: Record<string, string>; body?: string }> = [];
    const fetch: FetchLike = async (url, init) => {
      requests.push({ url, method: init.method, headers: init.headers, body: init.body });
      if (init.method === "GET") {
        return responseFromJson([
          {
            id: 12,
            body: `${marker}\n\nold report`,
            html_url: "https://github.com/octo-org/octo-repo/issues/456#issuecomment-12",
            user: { login: "github-actions[bot]" }
          }
        ]);
      }
      if (init.method === "PATCH") {
        return responseFromJson({
          id: 12,
          body: JSON.parse(init.body as string).body,
          html_url: "https://github.com/octo-org/octo-repo/issues/456#issuecomment-12"
        });
      }
      throw new Error(`Unexpected ${init.method} request to ${url}`);
    };
    const client = new GitHubRestClient({ token: "test-token", fetch });

    const result = await client.upsertPullRequestComment({
      repository,
      pullNumber: 456,
      body: `${marker}\n\nnew report`,
      marker
    });

    expect(result).toEqual(
      expect.objectContaining({
        action: "updated",
        pullNumber: 456,
        commentId: 12,
        body: `${marker}\n\nnew report`
      })
    );
    expect(requests.map((request) => [request.method, request.url])).toEqual([
      [
        "GET",
        "https://api.github.com/repos/octo-org/octo-repo/issues/456/comments?per_page=100&page=1"
      ],
      ["PATCH", "https://api.github.com/repos/octo-org/octo-repo/issues/comments/12"]
    ]);
    expect(requests[1]?.headers["Content-Type"]).toBe("application/json");
    expect(requests[1]?.body).toBe(JSON.stringify({ body: `${marker}\n\nnew report` }));
    expect(requests.every((request) => request.url.includes("/issues/"))).toBe(true);
    expect(requests.some((request) => request.url.includes("/actions/runs") || request.url.includes("/git/refs"))).toBe(false);
    expect(requests.some((request) => request.method === "POST" && request.url.endsWith("/pulls"))).toBe(false);
  });

  it("includes response details in GitHub API errors without exposing the token", async () => {
    const fetch: FetchLike = async () => ({
      ok: false,
      status: 403,
      statusText: "Forbidden",
      async text() {
        return JSON.stringify({ message: "Resource not accessible by integration" });
      },
      async arrayBuffer() {
        return new ArrayBuffer(0);
      }
    });
    const client = new GitHubRestClient({ token: "test-token", fetch });

    await expect(client.fetchPullRequestDiff({ repository, pullNumber: 456 })).rejects.toThrow(
      "Unable to fetch pull request diff from GitHub API: 403 Forbidden. Response: Resource not accessible by integration. Check repository, selected ids, and read permissions."
    );

    try {
      await client.fetchPullRequestDiff({ repository, pullNumber: 456 });
    } catch (error) {
      expect(error instanceof GitHubClientError).toBe(true);
      expect(String(error)).not.toContain("test-token");
    }
  });

  it("requires a token for the real REST client", () => {
    expect(() => createGitHubClientFromEnv({})).toThrow("GITHUB_TOKEN is required");
    expect(() => new GitHubRestClient({ token: "   " })).toThrow("GITHUB_TOKEN is required");
  });

  it("parses repository slugs and rejects invalid input", () => {
    expect(parseGitHubRepositorySlug("owner/repo")).toEqual({ owner: "owner", repo: "repo" });
    expect(() => parseGitHubRepositorySlug("owner/repo/extra")).toThrow(GitHubClientError);
  });

  it("extracts plain text responses when a job log is not zipped", () => {
    expect(extractWorkflowLogArchiveText(Buffer.from("plain job log", "utf8"))).toBe("plain job log");
  });

  it("classifies diagnosable failed workflow job conclusions", () => {
    expect(isFailedWorkflowJob({ id: 1, runId: 1, name: "test", status: "completed", conclusion: "failure" })).toBe(
      true
    );
    expect(isFailedWorkflowJob({ id: 2, runId: 1, name: "lint", status: "completed", conclusion: "success" })).toBe(
      false
    );
    expect(isFailedWorkflowJob({ id: 3, runId: 1, name: "skip", status: "completed", conclusion: "skipped" })).toBe(
      false
    );
  });

  it("supports dry-run pull request comment delivery without posting", async () => {
    const client = new DryRunPullRequestCommentClient();

    await expect(
      client.deliverPullRequestComment({
        repository,
        pullNumber: 456,
        body: "# CI Doctor Report"
      })
    ).resolves.toEqual({
      mode: "dry-run",
      repository,
      pullNumber: 456,
      body: "# CI Doctor Report",
      created: false
    });
  });

  it("records fake pull request comment deliveries for offline tests", async () => {
    const client = new FakePullRequestCommentClient();
    const result = await client.deliverPullRequestComment({
      repository,
      pullNumber: 456,
      body: "# CI Doctor Report"
    });

    expect(result.mode).toBe("fake");
    expect(result.created).toBe(false);
    expect(client.deliveries).toEqual([result]);
  });

  it("creates a fake pull request comment when no marker exists", async () => {
    const client = new FakeGitHubClient({
      issueComments: {
        [githubFixtureKey(repository, 456)]: [{ id: 9, body: "human comment" }]
      }
    });

    const result = await client.upsertPullRequestComment({
      repository,
      pullNumber: 456,
      body: `${marker}\n\nnew report`,
      marker
    });

    expect(result.action).toBe("created");
    expect(result.commentId).toBe(10);
    expect(client.issueCommentWrites).toEqual([
      expect.objectContaining({
        action: "created",
        comment: expect.objectContaining({ id: 10, body: `${marker}\n\nnew report` })
      })
    ]);
    await expect(client.listIssueComments({ repository, issueNumber: 456 })).resolves.toEqual([
      { id: 9, body: "human comment" },
      expect.objectContaining({ id: 10, body: `${marker}\n\nnew report` })
    ]);
  });

  it("updates a fake pull request comment when the marker already exists", async () => {
    const client = new FakeGitHubClient({
      issueComments: {
        [githubFixtureKey(repository, 456)]: [
          { id: 20, body: "human comment" },
          { id: 21, body: `${marker}\n\nold report` }
        ]
      }
    });

    const result = await client.upsertPullRequestComment({
      repository,
      pullNumber: 456,
      body: `${marker}\n\nupdated report`,
      marker
    });

    expect(result.action).toBe("updated");
    expect(result.commentId).toBe(21);
    expect(client.issueCommentWrites).toEqual([
      expect.objectContaining({
        action: "updated",
        comment: expect.objectContaining({ id: 21, body: `${marker}\n\nupdated report` })
      })
    ]);
    await expect(client.listIssueComments({ repository, issueNumber: 456 })).resolves.toEqual([
      { id: 20, body: "human comment" },
      { id: 21, body: `${marker}\n\nupdated report` }
    ]);
  });

  it("does not update a human comment that only contains the marker later in the body", async () => {
    const client = new FakeGitHubClient({
      issueComments: {
        [githubFixtureKey(repository, 456)]: [
          { id: 20, body: `Human review note\n\nQuoting marker for context: ${marker}` }
        ]
      }
    });

    const result = await client.upsertPullRequestComment({
      repository,
      pullNumber: 456,
      body: `${marker}\n\nnew report`,
      marker
    });

    expect(result.action).toBe("created");
    expect(result.commentId).toBe(21);
    expect(client.issueCommentWrites).toEqual([
      expect.objectContaining({
        action: "created",
        comment: expect.objectContaining({ id: 21, body: `${marker}\n\nnew report` })
      })
    ]);
    await expect(client.listIssueComments({ repository, issueNumber: 456 })).resolves.toEqual([
      { id: 20, body: `Human review note\n\nQuoting marker for context: ${marker}` },
      expect.objectContaining({ id: 21, body: `${marker}\n\nnew report` })
    ]);
  });

  it("surfaces fake pull request comment write permission failures without tokens", async () => {
    const client = new FakeGitHubClient({
      issueCommentWriteError: "Resource not accessible by integration"
    });

    await expect(
      client.upsertPullRequestComment({
        repository,
        pullNumber: 456,
        body: `${marker}\n\nnew report`,
        marker
      })
    ).rejects.toThrow("Resource not accessible by integration");
    await expect(
      client.upsertPullRequestComment({
        repository,
        pullNumber: 456,
        body: `${marker}\n\nnew report`,
        marker: "   "
      })
    ).rejects.toThrow("marker is required");
  });

  it("rejects real pull request comment posting modes locally", () => {
    expect(createPullRequestCommentClient("dry-run")).toBeInstanceOf(DryRunPullRequestCommentClient);
    expect(() => createPullRequestCommentClient("post")).toThrow(
      'Pull request comment delivery mode "post" is not available'
    );
  });
});

function responseFromJson(value: unknown) {
  return responseFromText(JSON.stringify(value));
}

function responseFromText(text: string) {
  const buffer = Buffer.from(text, "utf8");
  return responseFromBytes(buffer, text);
}

function responseFromBytes(buffer: Buffer, text = buffer.toString("utf8")) {
  return {
    ok: true,
    status: 200,
    statusText: "OK",
    async text() {
      return text;
    },
    async arrayBuffer() {
      return toArrayBuffer(buffer);
    }
  };
}

function toArrayBuffer(buffer: Buffer): ArrayBuffer {
  const copy = new Uint8Array(buffer.byteLength);
  copy.set(buffer);
  return copy.buffer;
}

function createZipArchive(entries: Record<string, string>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  for (const [name, content] of Object.entries(entries)) {
    const nameBuffer = Buffer.from(name, "utf8");
    const uncompressed = Buffer.from(content, "utf8");
    const compressed = deflateRawSync(uncompressed);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(0, 10);
    local.writeUInt32LE(0, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(uncompressed.length, 22);
    local.writeUInt16LE(nameBuffer.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBuffer, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(0, 12);
    central.writeUInt32LE(0, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(uncompressed.length, 24);
    central.writeUInt16LE(nameBuffer.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt32LE(0, 34);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuffer);

    offset += local.length + nameBuffer.length + compressed.length;
  }

  const centralDirectory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(Object.keys(entries).length, 8);
  end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  return Buffer.concat([...locals, centralDirectory, end]);
}
