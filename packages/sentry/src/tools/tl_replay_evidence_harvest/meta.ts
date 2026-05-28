// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "sentry_replay_evidence_harvest" as const,
  description: `Harvests session replay evidence for a customer-reported issue by searching replays for a user session, retrieving full replay detail, and correlating embedded error IDs to linked Sentry Issues. Produces a structured P1 escalation bundle with replay metadata, reproduction URL sequence, browser/device context, and ranked linked issues for customer support engineers.`,
};
