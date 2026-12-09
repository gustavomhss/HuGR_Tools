// Vercel object shapes read by the deployment triage tool (subset of fields; GET-only).

export interface VercelDeployment {
  uid: string;
  id?: string;
  name: string;
  url: string;
  state?: "BUILDING" | "ERROR" | "INITIALIZING" | "QUEUED" | "READY" | "CANCELED";
  readyState?: "BUILDING" | "ERROR" | "INITIALIZING" | "QUEUED" | "READY" | "CANCELED";
  target?: "production" | "staging" | null;
  created: number; // ms
  buildingAt?: number; // ms
  ready?: number; // ms
  creator?: { username?: string; email?: string };
  meta?: Record<string, string>;
  errorCode?: string;
  errorMessage?: string;
  aliasError?: { code: string; message: string } | null;
}

export interface VercelEvent {
  type: string; // "stdout" | "stderr" | "command" | "exit" | "delimiter" | ...
  created: number; // ms
  payload?: { text?: string; statusCode?: number; info?: { type?: string; name?: string } };
  text?: string;
}

export interface VercelCheck {
  id: string;
  name: string;
  status: "registered" | "running" | "completed";
  conclusion?: "succeeded" | "failed" | "skipped" | "canceled" | "neutral" | "stale" | null;
  blocking: boolean;
  completedAt?: number;
}
