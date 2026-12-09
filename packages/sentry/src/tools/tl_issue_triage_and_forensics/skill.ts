// Skill block for sentry_issue_triage_and_forensics — static guidance + next actions
// whose `when` conditions cite the values computed in verdict.ts.

import { crossSystemActions, shq, type NextAction, type Skill } from "@hugr-datadog/shared/incident/protocol";
import { TOOL, type IssueVerdict } from "./verdict.js";

const SENTRY = "https://sentry.io/api/0";

/**
 * Build the skill for one triaged issue.
 * @param v the issue verdict
 * @returns intent / how_to_read / next_actions / caveats
 */
export function buildSkill(v: IssueVerdict): Skill {
  const issueUrl = `${SENTRY}/organizations/${encodeURIComponent(v.org)}/issues/${encodeURIComponent(v.issueId)}/`;
  const auth = `-H "Authorization: Bearer $SENTRY_AUTH_TOKEN"`;
  const c = v.verdict.confidence;
  const actions: NextAction[] = [];

  if (v.code === "NEW_REGRESSION" && v.firstRelease) {
    actions.push({
      action: `Roll back release ${v.firstRelease} (the issue's first release) for ${v.projectSlug}`,
      when: `verdict=NEW_REGRESSION AND confidence ≥ 0.6 (now ${c.toFixed(2)}) AND ${v.windowEvents} events in window ≥ 50`,
      expected_outcome: "New events for this issue drop to ~0 within one deploy cycle; Cloudflare/Datadog error rates return to baseline.",
      command: `curl -s "${SENTRY}/organizations/${encodeURIComponent(v.org)}/releases/${encodeURIComponent(v.firstRelease)}/commits/" ${auth} | jq -r '.[] | "\\(.id[0:7]) \\(.message | split("\\n")[0])"'  # then: kubectl rollout undo deployment/${v.projectSlug}  (deployment name assumed = Sentry project slug)`,
    });
  }
  if (!v.assigned && v.code !== "DORMANT") {
    actions.push({
      action: "Assign an owner now",
      when: `issue unassigned AND verdict=${v.code} (active, last seen ${Math.round(v.minutesSinceLastSeen)} min ago)`,
      expected_outcome: "One accountable responder; Sentry routes new events to them.",
      command: `curl -s -X PUT ${shq(issueUrl)} ${auth} -H 'Content-Type: application/json' -d '{"assignedTo":"<USER_EMAIL_OR_team:SLUG>"}'`,
    });
  }
  if (v.code === "DORMANT") {
    actions.push({
      action: "Resolve the issue in the next release so a recurrence re-opens it",
      when: `last seen ${Math.round(v.minutesSinceLastSeen)} min ago (> 60 min) AND no active onset`,
      expected_outcome: "Issue leaves the unresolved queue; regression detection re-opens it if it fires again.",
      command: `curl -s -X PUT ${shq(issueUrl)} ${auth} -H 'Content-Type: application/json' -d '{"status":"resolvedInNextRelease"}'`,
    });
  }
  if (v.code === "CHRONIC") {
    actions.push({
      action: "Ignore until it escalates (keeps the incident queue clean)",
      when: `verdict=CHRONIC: no onset beyond baseline in 24h, ${v.windowEvents} events in the last 3h`,
      expected_outcome: "Issue is snoozed and re-surfaces automatically if its rate escalates.",
      command: `curl -s -X PUT ${shq(issueUrl)} ${auth} -H 'Content-Type: application/json' -d '{"status":"ignored","statusDetails":{"ignoreUntilEscalating":true}}'`,
    });
  }
  if (v.trace) {
    actions.push({
      action: `Open the joined Datadog trace ${v.trace.trace_id} to see the failing downstream span`,
      when: `trace join succeeded (service ${v.trace.service ?? "?"}, status ${v.trace.status_code ?? "?"})`,
      expected_outcome: "The exact dependency/span that raised, with timings — the causal hop Sentry alone cannot show.",
      command: `open "https://app.datadoghq.com/apm/trace/${v.trace.trace_id}"`,
    });
  }
  const best = v.verdict.memory.matches[0];
  if (best?.resolution && best.similarity >= 0.8) {
    actions.push({
      action: `Apply the fix that resolved the ${Math.round(best.similarity * 100)}% similar past incident: ${best.resolution}`,
      when: `memory match similarity ${best.similarity} ≥ 0.80 (seen ${best.occurrences}×, last ${best.last_seen})`,
      expected_outcome: "Same mitigation, same recovery — minutes instead of a fresh investigation.",
      command: `echo ${shq(best.resolution)}`,
    });
  }
  actions.push({
    action: "Pull the latest full event (stack, breadcrumbs, request, tags) for forensics",
    when: `always — ${v.inAppFrames} in-app frame(s) on the sampled event${v.inAppFrames === 0 ? " (upload source maps / fix in-app rules)" : ""}`,
    expected_outcome: "Line-level culprit and the request that triggered it.",
    command: `curl -s "${issueUrl}events/latest/" ${auth} | jq '{id: .eventID, tags: .tags, request: .request.url, exception: .entries[]? | select(.type=="exception") | .data.values[-1]}'`,
  });
  actions.push(...crossSystemActions(v.verdict.join, v.config, c, TOOL));

  return {
    intent: "Decide whether this Sentry issue is driving a live incident (NEW_REGRESSION / SPIKING) or is background noise (CHRONIC / DORMANT), and where it breaks (edge / origin / app).",
    how_to_read: "Read Decision first. Onset compares the last 24h hourly histogram against its own baseline (mean+3σ); 'first mover' is the earliest signal across Sentry/Cloudflare/Datadog. Locus EDGE means Cloudflare produced the 5xx without origin errors; APP means the service's APM error rate doubled. Confidence = evidence score minus the listed degraded penalties. Dollar figures are volume × unit rates (see Impact assumptions).",
    next_actions: actions,
    caveats: [
      "Sentry events are sampled: event counts are a floor for failed requests.",
      "RayID join only works when the SDK captures the CF-Ray header/tag; trace join assumes the Sentry trace_id is searchable as Datadog trace_id (W3C/OTel propagation).",
      "Cloudflare analytics are clamped to the last 6h of the window (dataset limits).",
      "Does not modify any Sentry, Cloudflare or Datadog state — every command above is for a human to run.",
      "Memory is per-isolate unless a KV namespace is bound as HUGR_INCIDENT_MEMORY.",
    ],
  };
}
