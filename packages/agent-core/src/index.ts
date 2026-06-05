import type { DiagnosisReport, FailureContextPack } from "@ci-doctor/core";

export interface DiagnosisProvider {
  diagnose(context: FailureContextPack): Promise<DiagnosisReport>;
}

export { MockDiagnosisProvider } from "./providers/mock-provider.js";
