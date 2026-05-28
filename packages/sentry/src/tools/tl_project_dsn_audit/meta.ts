// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "sentry_project_dsn_audit" as const,
  description: `Identifies the project owning a compromised DSN key by parsing the DSN string and matching against all org projects, then lists all client keys for that project with compromise status flags and produces a timestamped P1 incident audit trail for DSN key rotation workflows.`,
};
