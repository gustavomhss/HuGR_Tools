// Skill block for sentry_deploy_regression_report.

import { crossSystemActions, shq, type NextAction, type Skill } from "@hugr-datadog/shared/incident/protocol";
import { TOOL, type DeployVerdict } from "./verdict.js";

const SENTRY = "https://sentry.io/api/0";

/**
 * Build the skill for one release verdict.
 * @param v deploy verdict
 * @returns intent / how_to_read / next_actions / caveats
 */
export function buildSkill(v: DeployVerdict): Skill {
  const c = v.verdict.confidence;
  const org = encodeURIComponent(v.org);
  const ver = encodeURIComponent(v.version);
  const auth = `-H "Authorization: Bearer $SENTRY_AUTH_TOKEN"`;
  const actions: NextAction[] = [];

  if (v.code === "REGRESSION_CONFIRMED") {
    actions.push({
      action: `Roll back ${v.version}: revert commit ${v.commitSha || "<SHA>"}${v.commitAuthor ? ` (${v.commitAuthor})` : ""} and redeploy the previous release`,
      when: `verdict=REGRESSION_CONFIRMED AND confidence ≥ 0.6 (now ${c.toFixed(2)}) AND ${v.newIssues} new issues / ${v.newEvents} events since deploy`,
      expected_outcome: "No further first-seen issues for this release; Cloudflare 5xx / Datadog error rate back to the pre-deploy baseline within one deploy cycle.",
      command: `git revert --no-edit ${v.commitSha || "<SHA>"} && git push origin HEAD  # or: kubectl rollout undo deployment/${v.projectSlug}  (deployment name assumed = Sentry project slug)`,
    });
  }
  if (v.code === "REGRESSION_SUSPECTED") {
    actions.push({
      action: "Hold the rollout and re-run this report in 30 minutes",
      when: `verdict=REGRESSION_SUSPECTED: ${v.newIssues} new issue(s), ${v.newEvents} events (< 100) and no cross-system error jump`,
      expected_outcome: "Either the count stays flat (ship it) or crosses 100 events / 3 issues and flips to REGRESSION_CONFIRMED.",
      command: `curl -s "${SENTRY}/organizations/${org}/issues/?query=${encodeURIComponent(`firstRelease:${v.version} is:unresolved`)}&statsPeriod=1h" ${auth} | jq 'length, (map(.count|tonumber)|add)'`,
    });
  }
  if (v.code === "CLEAN_CODE_INFRA_DEGRADED") {
    actions.push({
      action: "Do NOT roll back the code — look for a config / dependency / infra change in the same window",
      when: "0 new issues for this release while Cloudflare or Datadog error rate ≥ 2× the pre-deploy baseline",
      expected_outcome: "Find the non-code change (feature flag, secret, DB migration, upstream outage) behind the error jump.",
      command: `curl -s "${SENTRY}/organizations/${org}/releases/${ver}/deploys/" ${auth} | jq '.[] | {environment, dateStarted, dateFinished}'`,
    });
  }
  if (v.top) {
    actions.push({
      action: `Assign the top regression (${v.top.title}) to ${v.commitAuthor || "the commit author"}`,
      when: `top issue rank 1 with ${v.top.count} events${v.top.assignedTo ? " (already assigned — skip)" : " and unassigned"}`,
      expected_outcome: "The author who shipped the change owns the fix.",
      command: `curl -s -X PUT ${shq(`${SENTRY}/organizations/${org}/issues/${encodeURIComponent(v.top.id)}/`)} ${auth} -H 'Content-Type: application/json' -d '{"assignedTo":"<AUTHOR_EMAIL>"}'`,
    });
  }
  actions.push({
    action: "List the commits in this release to pick the culprit",
    when: `always — ${v.newIssues} new issue(s) attributed to ${v.version}`,
    expected_outcome: "Short list of commits; match the top issue's culprit file against changed files.",
    command: `curl -s "${SENTRY}/organizations/${org}/releases/${ver}/commits/" ${auth} | jq -r '.[] | "\\(.id[0:7]) \\(.author.name // "?"): \\(.message | split("\\n")[0])"'`,
  });
  actions.push(...crossSystemActions(v.verdict.join, v.config, c, TOOL));

  return {
    intent: "Decide whether this release must be rolled back: how many new issue classes it introduced, how fast after the deploy, and whether edge/APM error rates moved with it.",
    how_to_read: "Decision gives N new issues (issues whose firstRelease is this version), events/users, and the minutes between deploy and the first new issue. The Join section compares Cloudflare 5xx and Datadog error rates in the 2h before vs up to 4h after the deploy. REGRESSION_CONFIRMED = new issues plus (error-rate jump, ≥3 issues, ≥100 events or a critical issue). CLEAN_CODE_INFRA_DEGRADED = rates jumped with zero new issue classes.",
    next_actions: actions,
    caveats: [
      "Counts only NEW issue classes (firstRelease = version); regressions of pre-existing issues are not counted.",
      "Deploy instant = latest deploy's dateFinished, else release dateReleased/dateCreated (lower confidence).",
      "Event counts are sampled (floor); user counts are summed across issues (upper bound).",
      "Read-only: rollback/revert commands are for a human to run.",
    ],
  };
}
