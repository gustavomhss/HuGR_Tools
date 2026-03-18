import type { BroadcastDiagnosisParams } from "./schema.js";

export type { BroadcastDiagnosisParams };

// ─── API response shapes ─────────────────────────────────────────

export interface LiveInputCurrentStatus {
  state: string;
  errorCode: string | null;
  errorReasonText: string | null;
}

export interface LiveInputResponse {
  result: {
    uid: string;
    name: string;
    created: string;
    modified: string;
    status: { current: LiveInputCurrentStatus };
    rtmps: { url: string; streamKey: string };
    deleteRecordingAfterDays?: number;
    recording?: { mode: string; requireSignedURLs: boolean };
  };
}

export interface OutputApiItem {
  uid: string;
  url: string;
  streamKey: string;
  enabled: boolean;
  status: { current: LiveInputCurrentStatus };
}

export interface OutputsResponse {
  result: OutputApiItem[] | null;
}

export interface WebhookResponse {
  result: { notificationUrl: string } | null;
}

// ─── Transformed intermediate types ─────────────────────────────

export interface LiveInputState {
  uid: string;
  name: string;
  created: string;
  modified: string;
  connectionState: string;
  errorCode: string | null;
  errorReasonText: string | null;
  rtmpsUrl: string;
}

export interface OutputItem {
  uid: string;
  url: string;
  enabled: boolean;
  state: string;
  errorCode: string | null;
  errorReasonText: string | null;
}

export interface OutputHealth {
  connectedOutputs: OutputItem[];
  failedOutputs: OutputItem[];
  unknownOutputs: OutputItem[];
  partialFailure: boolean;
  totalFailure: boolean;
  healthSummary: string;
}

export interface RootCauseDiagnosis {
  rootCause: string;
  recoveryAction: string;
}
