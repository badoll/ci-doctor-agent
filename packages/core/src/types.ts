export type FailureKind =
  | "test"
  | "lint"
  | "typecheck"
  | "build"
  | "dependency"
  | "infra"
  | "unknown";

export interface LogSignal {
  kind: FailureKind;
  title: string;
  message: string;
  command?: string;
  file?: string;
  line?: number;
  testName?: string;
  rawExcerpt: string;
  confidence: number;
}

export interface RedactionReplacement {
  label: string;
  count: number;
}

export interface RedactionResult {
  text: string;
  redactionCount: number;
  replacements: RedactionReplacement[];
}

export interface PullRequestContext {
  number?: number;
  title?: string;
  baseRef?: string;
  headRef?: string;
  changedFiles: string[];
  diffExcerpt?: string;
  diffUnavailableReason?: string;
}

export interface TokenBudget {
  maxLogChars: number;
  maxDiffChars: number;
}

export interface WorkflowJobContext {
  id: string;
  name?: string;
  status?: string;
  conclusion?: string;
  htmlUrl?: string;
  workflowName?: string;
  startedAt?: string;
  completedAt?: string;
}

export interface RepositoryContextBudget {
  maxFiles: number;
  maxFileChars: number;
  maxTotalChars: number;
  contextLines: number;
}

export type RepositoryFileContextStatus = "included" | "missing" | "skipped";

export interface RepositoryFileContext {
  path: string;
  status: RepositoryFileContextStatus;
  startLine?: number;
  endLine?: number;
  excerpt?: string;
  truncated: boolean;
  reason?: string;
}

export interface RepositoryContext {
  files: RepositoryFileContext[];
  redactionCount: number;
  tokenBudget: RepositoryContextBudget;
}

export interface FailureContextPack {
  source: "local-fixture" | "local-file" | "github-actions";
  repo?: string;
  runId?: string;
  workflowJobs?: WorkflowJobContext[];
  repositoryContext?: RepositoryContext;
  pr?: PullRequestContext;
  signals: LogSignal[];
  compactLogExcerpt: string;
  redactionCount: number;
  tokenBudget: TokenBudget;
}

export interface DiagnosisEvidence {
  title: string;
  message: string;
  file?: string;
  line?: number;
  testName?: string;
  excerpt: string;
  confidence: number;
}

export type AutoFixEligibility = "not_eligible" | "needs_human_review" | "eligible";

export type RiskLevel = "low" | "medium" | "high" | "unknown";

export interface DiagnosisReport {
  failureKind: FailureKind;
  confidence: number;
  rootCause: string;
  evidence: DiagnosisEvidence[];
  suggestedFix: string;
  autoFixEligibility: AutoFixEligibility;
  riskLevel: RiskLevel;
}

export type PatchGuardSeverity = "info" | "warning" | "blocker";

export interface PatchGuardFinding {
  ruleId: string;
  severity: PatchGuardSeverity;
  message: string;
  file?: string;
  line?: number;
  excerpt?: string;
}
