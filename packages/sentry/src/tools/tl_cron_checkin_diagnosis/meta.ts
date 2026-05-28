// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "sentry_cron_checkin_diagnosis" as const,
  description: `Diagnoses missed or failed Sentry cron monitor check-ins by retrieving monitor configuration, recent check-in history, per-environment state, and owning project context. Determines whether a missed check-in indicates the job did not run (ping not sent) or the Sentry ping was dropped, and surfaces the check-in status pattern (ok/missed/error/timeout) for pipeline ops response.`,
};
