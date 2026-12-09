// Skill block for pd_deployment_rca.

import { crossSystemActions, shq, type NextAction, type Skill } from "@hugr-datadog/shared/incident/protocol";
import { TOOL, type RcaVerdict } from "./verdict.js";

const PD = "https://api.pagerduty.com";
const PD_H = `-H "Authorization: Token token=$PAGERDUTY_API_TOKEN" -H 'Accept: application/vnd.pagerduty+json;version=2' -H 'Content-Type: application/json'`;

/**
 * Build the skill for one incident RCA.
 * @param v RCA verdict
 */
export function buildSkill(v: RcaVerdict): Skill {
  const c = v.verdict.confidence;
  const id = encodeURIComponent(v.meta.id);
  const actions: NextAction[] = [];
  const commit = v.git.find((g) => g.kind === "commit");
  const pull = v.git.find((g) => g.kind === "pull");

  if (v.code === "DEPLOY_CAUSED") {
    actions.push({
      action: commit ? `Revert ${commit.repo}@${commit.ref.slice(0, 7)} and redeploy` : pull ? `Revert PR #${pull.ref} in ${pull.repo}` : `Roll back the change "${v.candidate?.summary ?? "?"}"`,
      when: `verdict=DEPLOY_CAUSED AND confidence ≥ 0.6 (now ${c.toFixed(2)})${v.onsetAfterDeployMin !== null ? ` AND error onset +${v.onsetAfterDeployMin} min after the change (0–60 window)` : ` AND paged +${v.deployToPageMin} min after the change (≤ 60)`}`,
      expected_outcome: "Error rate returns to the pre-change baseline within one deploy cycle; the incident auto-resolves or can be resolved.",
      command: commit ? `git fetch origin && git revert --no-edit ${commit.ref} && git push origin HEAD`
        : pull ? `gh pr view ${pull.ref} --repo ${pull.repo} --json mergeCommit -q .mergeCommit.oid | xargs -I{} sh -c 'git revert --no-edit -m 1 {} && git push origin HEAD'`
        : `kubectl rollout undo deployment/<DEPLOYMENT>  # change event had no GitHub link`,
    });
  }
  if (v.code === "NOT_DEPLOY" || v.code === "NO_CHANGE_FOUND") {
    actions.push({
      action: "Don't roll back — list every change event on the service ±6h (config, infra, feature flags) to find the real trigger",
      when: `verdict=${v.code}${v.onsetAfterDeployMin !== null ? ` (errors began ${Math.abs(v.onsetAfterDeployMin)} min ${v.onsetAfterDeployMin < 0 ? "before" : "after"} the change)` : ""}`,
      expected_outcome: "A non-deploy change or an upstream dependency incident lines up with the onset.",
      command: `curl -s "${PD}/services/${encodeURIComponent(v.meta.service_id)}/change_events?since=<ONSET_MINUS_6H_ISO>&until=<NOW_ISO>" ${PD_H} | jq '.change_events[] | {timestamp, summary, type}'`,
    });
  }
  if (v.mttrBaselineMin !== null && !v.meta.resolved_at && v.elapsedMin > v.mttrBaselineMin) {
    actions.push({
      action: "Escalate to the next level — this incident is past the service's normal time-to-resolve",
      when: `unresolved for ${Math.round(v.elapsedMin)} min > MTTR baseline ${v.mttrBaselineMin} min`,
      expected_outcome: "Additional responders paged before the incident doubles its usual cost.",
      command: `curl -s -X PUT "${PD}/incidents/${id}" ${PD_H} -H "From: <YOUR_PD_EMAIL>" -d '{"incident":{"type":"incident_reference","escalation_level":2}}'`,
    });
  }
  actions.push({
    action: "Post this decision as an incident note so every responder sees the same causal chain",
    when: `confidence ≥ 0.5 (now ${c.toFixed(2)}) — below that, post it as a hypothesis`,
    expected_outcome: "Single shared narrative on the incident timeline; fewer duplicate investigations.",
    command: `curl -s -X POST "${PD}/incidents/${id}/notes" ${PD_H} -H "From: <YOUR_PD_EMAIL>" -d ${shq(JSON.stringify({ note: { content: v.verdict.decision.slice(0, 1000) } }))}`,
  });
  if (pull) {
    actions.push({
      action: `Read the diff of PR #${pull.ref} (${pull.repo}) against the failing path`,
      when: "change event links a GitHub pull request",
      expected_outcome: "The specific hunk that explains the failure, for the revert/forward-fix decision.",
      command: `gh pr diff ${pull.ref} --repo ${pull.repo}`,
    });
  }
  actions.push(...crossSystemActions(v.verdict.join, v.config, c, TOOL));

  return {
    intent: "Decide whether a deploy/change caused this PagerDuty incident, with the real error onset (from Cloudflare/Datadog) rather than the paging time.",
    how_to_read: "Three clocks: change time, error onset (first mover across Cloudflare/Datadog, mean+3σ vs the pre-change baseline), and PagerDuty creation. DEPLOY_CAUSED needs the change to precede paging and the onset to land 0–60 min after the change; an onset >5 min BEFORE the change flips the verdict to NOT_DEPLOY. Alert lag = onset → page. Impact projects $ to the service's 30-day MTTR baseline when unresolved.",
    next_actions: actions,
    caveats: [
      "GitHub is joined via the links on the PagerDuty change event (no GitHub API call); without links there is no commit to revert.",
      "Without Cloudflare/Datadog the onset is unknown and the verdict falls back to change→page proximity (lower confidence).",
      "MTTR baseline comes from PagerDuty analytics and may be missing for low-volume services.",
      "Read-only: revert/escalate/note commands are for a human to run.",
    ],
  };
}
