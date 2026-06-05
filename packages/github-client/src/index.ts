import { inflateRawSync } from "node:zlib";

export interface GitHubRepositoryRef {
  owner: string;
  repo: string;
}

export interface FetchWorkflowRunLogsInput {
  repository: GitHubRepositoryRef;
  runId: string | number;
}

export interface FetchWorkflowJobLogInput {
  repository: GitHubRepositoryRef;
  jobId: string | number;
}

export interface FetchPullRequestDiffInput {
  repository: GitHubRepositoryRef;
  pullNumber: string | number;
}

export interface ListWorkflowRunJobsInput {
  repository: GitHubRepositoryRef;
  runId: string | number;
  filter?: "latest" | "all";
}

export interface GitHubWorkflowJob {
  id: number;
  runId: number;
  name: string;
  status: string;
  conclusion?: string;
  htmlUrl?: string;
  workflowName?: string;
  startedAt?: string;
  completedAt?: string;
}

export interface GitHubLogResult {
  repository: GitHubRepositoryRef;
  logText: string;
  source: "workflow-run" | "workflow-job";
  runId?: string;
  jobId?: string;
}

export interface GitHubPullRequestDiffResult {
  repository: GitHubRepositoryRef;
  pullNumber: number;
  diff: string;
}

export interface DeliverPullRequestCommentInput {
  repository: GitHubRepositoryRef;
  pullNumber: string | number;
  body: string;
}

export interface PullRequestCommentDeliveryResult {
  mode: "dry-run" | "fake";
  repository: GitHubRepositoryRef;
  pullNumber: number;
  body: string;
  created: false;
}

export interface PullRequestCommentClient {
  deliverPullRequestComment(input: DeliverPullRequestCommentInput): Promise<PullRequestCommentDeliveryResult>;
}

export interface GitHubClient {
  listWorkflowRunJobs(input: ListWorkflowRunJobsInput): Promise<GitHubWorkflowJob[]>;
  fetchWorkflowRunLogs(input: FetchWorkflowRunLogsInput): Promise<GitHubLogResult>;
  fetchWorkflowJobLog(input: FetchWorkflowJobLogInput): Promise<GitHubLogResult>;
  fetchPullRequestDiff(input: FetchPullRequestDiffInput): Promise<GitHubPullRequestDiffResult>;
}

export interface FetchResponseLike {
  ok: boolean;
  status: number;
  statusText: string;
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export type FetchLike = (
  url: string,
  init: {
    method: "GET";
    redirect: "follow";
    headers: Record<string, string>;
  }
) => Promise<FetchResponseLike>;

export interface GitHubRestClientOptions {
  token: string;
  apiBaseUrl?: string;
  apiVersion?: string;
  fetch?: FetchLike;
}

export interface GitHubClientEnvOptions {
  apiBaseUrl?: string;
  apiVersion?: string;
  fetch?: FetchLike;
}

export class GitHubClientError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GitHubClientError";
  }
}

export class DryRunPullRequestCommentClient implements PullRequestCommentClient {
  async deliverPullRequestComment(input: DeliverPullRequestCommentInput): Promise<PullRequestCommentDeliveryResult> {
    const pullNumber = normalizePositiveId(input.pullNumber, "pullNumber");
    return {
      mode: "dry-run",
      repository: input.repository,
      pullNumber,
      body: input.body,
      created: false
    };
  }
}

export class FakePullRequestCommentClient implements PullRequestCommentClient {
  readonly deliveries: PullRequestCommentDeliveryResult[] = [];

  async deliverPullRequestComment(input: DeliverPullRequestCommentInput): Promise<PullRequestCommentDeliveryResult> {
    const pullNumber = normalizePositiveId(input.pullNumber, "pullNumber");
    const result: PullRequestCommentDeliveryResult = {
      mode: "fake",
      repository: input.repository,
      pullNumber,
      body: input.body,
      created: false
    };
    this.deliveries.push(result);
    return result;
  }
}

export function createPullRequestCommentClient(mode = "dry-run"): PullRequestCommentClient {
  const normalizedMode = mode.trim().toLowerCase();
  if (!normalizedMode || normalizedMode === "dry-run") {
    return new DryRunPullRequestCommentClient();
  }

  throw new GitHubClientError(
    `Pull request comment delivery mode "${normalizedMode}" is not available in Phase 3. Use dry-run; real posting requires a future explicit opt-in implementation.`
  );
}

export class GitHubRestClient implements GitHubClient {
  private readonly token: string;
  private readonly apiBaseUrl: string;
  private readonly apiVersion: string;
  private readonly fetchImpl: FetchLike;

  constructor(options: GitHubRestClientOptions) {
    const token = options.token.trim();
    if (!token) {
      throw new GitHubClientError("GITHUB_TOKEN is required for read-only GitHub ingestion.");
    }

    this.token = token;
    this.apiBaseUrl = (options.apiBaseUrl ?? "https://api.github.com").replace(/\/+$/, "");
    this.apiVersion = options.apiVersion ?? "2022-11-28";
    this.fetchImpl = options.fetch ?? defaultFetch;
  }

  async listWorkflowRunJobs(input: ListWorkflowRunJobsInput): Promise<GitHubWorkflowJob[]> {
    const runId = normalizePositiveId(input.runId, "runId");
    const filter = input.filter ?? "latest";
    if (filter !== "latest" && filter !== "all") {
      throw new GitHubClientError('workflow job filter must be "latest" or "all".');
    }

    const perPage = 100;
    const jobs: GitHubWorkflowJob[] = [];
    let page = 1;
    let totalCount = Number.POSITIVE_INFINITY;

    while (jobs.length < totalCount) {
      const response = await this.requestJson(
        repositoryPath(input.repository, `/actions/runs/${runId}/jobs?filter=${filter}&per_page=${perPage}&page=${page}`),
        "workflow run jobs"
      );
      const parsed = parseWorkflowJobsResponse(response);
      totalCount = parsed.totalCount;
      jobs.push(...parsed.jobs);

      if (parsed.jobs.length < perPage) {
        break;
      }
      page += 1;
    }

    return jobs;
  }

  async fetchWorkflowRunLogs(input: FetchWorkflowRunLogsInput): Promise<GitHubLogResult> {
    const runId = normalizePositiveId(input.runId, "runId");
    const archive = await this.requestBytes(
      repositoryPath(input.repository, `/actions/runs/${runId}/logs`),
      "application/vnd.github+json",
      "workflow run logs"
    );

    return {
      repository: input.repository,
      logText: extractWorkflowLogArchiveText(archive),
      source: "workflow-run",
      runId: String(runId)
    };
  }

  async fetchWorkflowJobLog(input: FetchWorkflowJobLogInput): Promise<GitHubLogResult> {
    const jobId = normalizePositiveId(input.jobId, "jobId");
    const logBytes = await this.requestBytes(
      repositoryPath(input.repository, `/actions/jobs/${jobId}/logs`),
      "application/vnd.github+json",
      "workflow job log"
    );

    return {
      repository: input.repository,
      logText: extractWorkflowLogArchiveText(logBytes),
      source: "workflow-job",
      jobId: String(jobId)
    };
  }

  async fetchPullRequestDiff(input: FetchPullRequestDiffInput): Promise<GitHubPullRequestDiffResult> {
    const pullNumber = normalizePositiveId(input.pullNumber, "pullNumber");
    const diff = await this.requestText(
      repositoryPath(input.repository, `/pulls/${pullNumber}`),
      "application/vnd.github.v3.diff",
      "pull request diff"
    );

    return {
      repository: input.repository,
      pullNumber,
      diff
    };
  }

  private async requestJson(path: string, label: string): Promise<unknown> {
    const response = await this.request(path, "application/vnd.github+json");
    if (!response.ok) {
      throw await githubApiError(label, response);
    }

    const text = await response.text();
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new GitHubClientError(`Unable to parse ${label} response from GitHub API.`);
    }
  }

  private async requestText(path: string, accept: string, label: string): Promise<string> {
    const response = await this.request(path, accept);
    if (!response.ok) {
      throw await githubApiError(label, response);
    }
    return response.text();
  }

  private async requestBytes(path: string, accept: string, label: string): Promise<Uint8Array> {
    const response = await this.request(path, accept);
    if (!response.ok) {
      throw await githubApiError(label, response);
    }
    return new Uint8Array(await response.arrayBuffer());
  }

  private async request(path: string, accept: string): Promise<FetchResponseLike> {
    return this.fetchImpl(`${this.apiBaseUrl}${path}`, {
      method: "GET",
      redirect: "follow",
      headers: {
        Accept: accept,
        Authorization: `Bearer ${this.token}`,
        "User-Agent": "ci-doctor-agent",
        "X-GitHub-Api-Version": this.apiVersion
      }
    });
  }
}

export interface FakeGitHubClientOptions {
  workflowRunJobs?: Record<string, GitHubWorkflowJob[]> | Map<string, GitHubWorkflowJob[]>;
  workflowRunLogs?: Record<string, string> | Map<string, string>;
  workflowJobLogs?: Record<string, string> | Map<string, string>;
  pullRequestDiffs?: Record<string, string> | Map<string, string>;
}

export class FakeGitHubClient implements GitHubClient {
  private readonly workflowRunJobs: Map<string, GitHubWorkflowJob[]>;
  private readonly workflowRunLogs: Map<string, string>;
  private readonly workflowJobLogs: Map<string, string>;
  private readonly pullRequestDiffs: Map<string, string>;

  constructor(options: FakeGitHubClientOptions = {}) {
    this.workflowRunJobs = toJobMap(options.workflowRunJobs);
    this.workflowRunLogs = toMap(options.workflowRunLogs);
    this.workflowJobLogs = toMap(options.workflowJobLogs);
    this.pullRequestDiffs = toMap(options.pullRequestDiffs);
  }

  async listWorkflowRunJobs(input: ListWorkflowRunJobsInput): Promise<GitHubWorkflowJob[]> {
    const runId = normalizePositiveId(input.runId, "runId");
    const key = githubFixtureKey(input.repository, runId);
    const jobs = this.workflowRunJobs.get(key);
    if (jobs === undefined) {
      throw new GitHubClientError(`Fake GitHub client has no workflow jobs for ${key}.`);
    }

    return jobs.map((job) => ({ ...job }));
  }

  async fetchWorkflowRunLogs(input: FetchWorkflowRunLogsInput): Promise<GitHubLogResult> {
    const runId = normalizePositiveId(input.runId, "runId");
    const key = githubFixtureKey(input.repository, runId);
    const logText = this.workflowRunLogs.get(key);
    if (logText === undefined) {
      throw new GitHubClientError(`Fake GitHub client has no workflow run log for ${key}.`);
    }

    return {
      repository: input.repository,
      logText,
      source: "workflow-run",
      runId: String(runId)
    };
  }

  async fetchWorkflowJobLog(input: FetchWorkflowJobLogInput): Promise<GitHubLogResult> {
    const jobId = normalizePositiveId(input.jobId, "jobId");
    const key = githubFixtureKey(input.repository, jobId);
    const logText = this.workflowJobLogs.get(key);
    if (logText === undefined) {
      throw new GitHubClientError(`Fake GitHub client has no workflow job log for ${key}.`);
    }

    return {
      repository: input.repository,
      logText,
      source: "workflow-job",
      jobId: String(jobId)
    };
  }

  async fetchPullRequestDiff(input: FetchPullRequestDiffInput): Promise<GitHubPullRequestDiffResult> {
    const pullNumber = normalizePositiveId(input.pullNumber, "pullNumber");
    const key = githubFixtureKey(input.repository, pullNumber);
    const diff = this.pullRequestDiffs.get(key);
    if (diff === undefined) {
      throw new GitHubClientError(`Fake GitHub client has no pull request diff for ${key}.`);
    }

    return {
      repository: input.repository,
      pullNumber,
      diff
    };
  }
}

export function createGitHubClientFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  options: GitHubClientEnvOptions = {}
): GitHubRestClient {
  const token = env.GITHUB_TOKEN;
  if (!token?.trim()) {
    throw new GitHubClientError("GITHUB_TOKEN is required for read-only GitHub ingestion.");
  }

  return new GitHubRestClient({
    token,
    ...options
  });
}

export function parseGitHubRepositorySlug(value: string): GitHubRepositoryRef {
  const parts = value.split("/");
  if (parts.length !== 2 || !parts[0]?.trim() || !parts[1]?.trim()) {
    throw new GitHubClientError('Expected repository in "owner/repo" format.');
  }

  return {
    owner: parts[0].trim(),
    repo: parts[1].trim()
  };
}

export function formatGitHubRepositorySlug(repository: GitHubRepositoryRef): string {
  return `${repository.owner}/${repository.repo}`;
}

export function githubFixtureKey(repository: GitHubRepositoryRef, id: string | number): string {
  return `${formatGitHubRepositorySlug(repository)}#${String(id)}`;
}

export function extractWorkflowLogArchiveText(bytes: Uint8Array): string {
  const buffer = Buffer.from(bytes);
  if (!isZipArchive(buffer)) {
    return buffer.toString("utf8");
  }

  const entries = readZipTextEntries(buffer);
  if (entries.length === 0) {
    throw new GitHubClientError("Workflow log archive did not contain readable text entries.");
  }

  return entries.map((entry) => `===== ${entry.name} =====\n${entry.text.trimEnd()}`).join("\n\n");
}

const failedWorkflowJobConclusions = new Set(["failure", "cancelled", "timed_out", "action_required", "startup_failure"]);

export function isFailedWorkflowJob(job: GitHubWorkflowJob): boolean {
  return Boolean(job.conclusion && failedWorkflowJobConclusions.has(job.conclusion));
}

function repositoryPath(repository: GitHubRepositoryRef, suffix: string): string {
  return `/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.repo)}${suffix}`;
}

function normalizePositiveId(value: string | number, label: string): number {
  const numberValue = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(numberValue) || numberValue <= 0) {
    throw new GitHubClientError(`${label} must be a positive integer.`);
  }
  return numberValue;
}

async function githubApiError(label: string, response: FetchResponseLike): Promise<GitHubClientError> {
  const statusText = response.statusText ? ` ${response.statusText}` : "";
  const details = await readGitHubErrorDetails(response);
  const detailText = details ? ` Response: ${details}.` : "";
  return new GitHubClientError(
    `Unable to fetch ${label} from GitHub API: ${response.status}${statusText}.${detailText} Check repository, selected ids, and read permissions.`
  );
}

async function defaultFetch(url: string, init: Parameters<FetchLike>[1]): Promise<FetchResponseLike> {
  if (!globalThis.fetch) {
    throw new GitHubClientError("The GitHub REST client requires Node.js fetch support.");
  }

  return globalThis.fetch(url, init);
}

function toMap(input: Record<string, string> | Map<string, string> | undefined): Map<string, string> {
  if (!input) {
    return new Map();
  }
  return input instanceof Map ? new Map(input) : new Map(Object.entries(input));
}

function toJobMap(
  input: Record<string, GitHubWorkflowJob[]> | Map<string, GitHubWorkflowJob[]> | undefined
): Map<string, GitHubWorkflowJob[]> {
  if (!input) {
    return new Map();
  }

  const entries = input instanceof Map ? input.entries() : Object.entries(input);
  return new Map(Array.from(entries, ([key, jobs]) => [key, jobs.map((job) => ({ ...job }))]));
}

function parseWorkflowJobsResponse(value: unknown): { totalCount: number; jobs: GitHubWorkflowJob[] } {
  if (!isObject(value) || !Array.isArray(value.jobs)) {
    throw new GitHubClientError("GitHub workflow jobs response did not include a jobs array.");
  }

  const totalCount = typeof value.total_count === "number" ? value.total_count : value.jobs.length;
  return {
    totalCount,
    jobs: value.jobs.map(parseWorkflowJob)
  };
}

function parseWorkflowJob(value: unknown): GitHubWorkflowJob {
  if (!isObject(value)) {
    throw new GitHubClientError("GitHub workflow job response included an invalid job entry.");
  }

  if (typeof value.id !== "number" || typeof value.run_id !== "number" || typeof value.name !== "string") {
    throw new GitHubClientError("GitHub workflow job response was missing id, run_id, or name.");
  }

  return {
    id: value.id,
    runId: value.run_id,
    name: value.name,
    status: typeof value.status === "string" ? value.status : "unknown",
    conclusion: typeof value.conclusion === "string" ? value.conclusion : undefined,
    htmlUrl: typeof value.html_url === "string" ? value.html_url : undefined,
    workflowName: typeof value.workflow_name === "string" ? value.workflow_name : undefined,
    startedAt: typeof value.started_at === "string" ? value.started_at : undefined,
    completedAt: typeof value.completed_at === "string" ? value.completed_at : undefined
  };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

async function readGitHubErrorDetails(response: FetchResponseLike): Promise<string | undefined> {
  try {
    const text = (await response.text()).trim();
    if (!text) {
      return undefined;
    }

    try {
      const parsed = JSON.parse(text) as unknown;
      if (isObject(parsed) && typeof parsed.message === "string") {
        return truncateGitHubErrorDetail(parsed.message);
      }
    } catch {
      // Fall back to the plain response body below.
    }

    return truncateGitHubErrorDetail(text);
  } catch {
    return undefined;
  }
}

function truncateGitHubErrorDetail(value: string): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (normalized.length <= 180) {
    return normalized;
  }
  return `${normalized.slice(0, 177)}...`;
}

function isZipArchive(buffer: Buffer): boolean {
  return buffer.length >= 4 && buffer.readUInt32LE(0) === 0x04034b50;
}

type ZipTextEntry = {
  name: string;
  text: string;
};

function readZipTextEntries(buffer: Buffer): ZipTextEntry[] {
  const centralDirectory = findCentralDirectory(buffer);
  const entries: ZipTextEntry[] = [];
  let offset = centralDirectory.offset;

  for (let index = 0; index < centralDirectory.entryCount; index += 1) {
    ensureBounds(buffer, offset, 46, "central directory header");
    if (buffer.readUInt32LE(offset) !== 0x02014b50) {
      throw new GitHubClientError("Workflow log archive has an invalid central directory.");
    }

    const compressionMethod = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const fileNameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localHeaderOffset = buffer.readUInt32LE(offset + 42);
    const nameStart = offset + 46;
    const nameEnd = nameStart + fileNameLength;
    ensureBounds(buffer, nameStart, fileNameLength, "central directory file name");
    const name = buffer.subarray(nameStart, nameEnd).toString("utf8");

    if (!name.endsWith("/")) {
      const text = readZipEntryText(buffer, name, localHeaderOffset, compressedSize, compressionMethod);
      if (text && !text.includes("\u0000")) {
        entries.push({ name, text });
      }
    }

    offset = nameEnd + extraLength + commentLength;
  }

  return entries.sort((left, right) => left.name.localeCompare(right.name));
}

function findCentralDirectory(buffer: Buffer): { offset: number; entryCount: number } {
  const minimumOffset = Math.max(0, buffer.length - 65_557);

  for (let offset = buffer.length - 22; offset >= minimumOffset; offset -= 1) {
    if (buffer.readUInt32LE(offset) !== 0x06054b50) {
      continue;
    }

    const entryCount = buffer.readUInt16LE(offset + 10);
    const centralDirectoryOffset = buffer.readUInt32LE(offset + 16);
    return {
      offset: centralDirectoryOffset,
      entryCount
    };
  }

  throw new GitHubClientError("Workflow log archive is missing a ZIP central directory.");
}

function readZipEntryText(
  buffer: Buffer,
  name: string,
  localHeaderOffset: number,
  compressedSize: number,
  compressionMethod: number
): string {
  ensureBounds(buffer, localHeaderOffset, 30, `local file header for ${name}`);
  if (buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
    throw new GitHubClientError(`Workflow log archive has an invalid local file header for ${name}.`);
  }

  const fileNameLength = buffer.readUInt16LE(localHeaderOffset + 26);
  const extraLength = buffer.readUInt16LE(localHeaderOffset + 28);
  const dataStart = localHeaderOffset + 30 + fileNameLength + extraLength;
  ensureBounds(buffer, dataStart, compressedSize, `compressed data for ${name}`);
  const compressed = buffer.subarray(dataStart, dataStart + compressedSize);

  if (compressionMethod === 0) {
    return compressed.toString("utf8");
  }
  if (compressionMethod === 8) {
    return inflateRawSync(compressed).toString("utf8");
  }

  throw new GitHubClientError(`Workflow log archive entry ${name} uses unsupported ZIP compression method ${compressionMethod}.`);
}

function ensureBounds(buffer: Buffer, offset: number, length: number, label: string): void {
  if (offset < 0 || length < 0 || offset + length > buffer.length) {
    throw new GitHubClientError(`Workflow log archive has invalid ${label}.`);
  }
}
