import type { DiagnosisReport, FailureContextPack } from "@ci-doctor/core";
import { MockDiagnosisProvider } from "./providers/mock-provider.js";

export interface DiagnosisProvider {
  diagnose(context: FailureContextPack): Promise<DiagnosisReport>;
}

export type DiagnosisProviderName = "mock";

export interface CreateDiagnosisProviderOptions {
  provider?: string;
}

export class DiagnosisProviderSelectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DiagnosisProviderSelectionError";
  }
}

export function createDiagnosisProvider(options: CreateDiagnosisProviderOptions = {}): DiagnosisProvider {
  const provider = (options.provider ?? "mock").trim().toLowerCase();
  if (!provider || provider === "mock") {
    return new MockDiagnosisProvider();
  }

  throw new DiagnosisProviderSelectionError(
    `Diagnosis provider "${provider}" is not available in this release preview. The mock provider is the only offline default; real LLM providers require a future explicit opt-in implementation.`
  );
}

export { renderModelReadyContext, type ModelReadyContextOptions } from "./model-context.js";
export { MockDiagnosisProvider } from "./providers/mock-provider.js";
