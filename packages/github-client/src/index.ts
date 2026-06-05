export interface GitHubClient {
  fetchWorkflowLog(): Promise<never>;
  fetchPullRequestDiff(): Promise<never>;
}

export class PhaseOneGitHubClient implements GitHubClient {
  async fetchWorkflowLog(): Promise<never> {
    throw new Error("GitHub API access is intentionally not implemented in Phase 1.");
  }

  async fetchPullRequestDiff(): Promise<never> {
    throw new Error("GitHub API access is intentionally not implemented in Phase 1.");
  }
}
