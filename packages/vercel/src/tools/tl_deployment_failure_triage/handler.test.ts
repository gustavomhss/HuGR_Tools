import { afterEach, describe, expect, it, vi } from "vitest";
import { ToolExecutionError } from "@hugr/kernel/formatter";
import { cfTraffic, ddSeries, mockFetch } from "@hugr-datadog/shared/incident/testing";
import type { MockRoute } from "@hugr-datadog/shared/incident/testing";
import { at, coreRunner, ctxFor, kernelCtx, NOW_S, structuredOf } from "../../incident/testing.js";
import { diagnoseBuild } from "./classify.js";
import { deploymentFailureTriageHandler } from "./handler.js";
import { runDeploymentFailureTriage } from "./run.js";
import { DeploymentFailureTriageInput } from "./schema.js";
import type { TriageResult } from "./types.js";

const tool = coreRunner(DeploymentFailureTriageInput, runDeploymentFailureTriage);
afterEach(() => vi.unstubAllGlobals());

const W_START = NOW_S - 24 * 3600;
const ms = (s: number) => s * 1000;

function dep(uid: string, state: string, created: number, opts: { ready?: number; target?: string | null; sha?: string; msg?: string; ref?: string; errorMessage?: string } = {}) {
  return {
    uid,
    name: "web",
    url: `web-${uid}.vercel.app`,
    state,
    readyState: state,
    target: opts.target === undefined ? "production" : opts.target,
    created: ms(created),
    ...(opts.ready ? { ready: ms(opts.ready) } : {}),
    meta: { githubCommitSha: opts.sha ?? `${uid}0000000`, githubCommitRef: opts.ref ?? "main", githubCommitMessage: opts.msg ?? `commit ${uid}`, githubCommitAuthorLogin: "dev" },
    ...(opts.errorMessage ? { errorMessage: opts.errorMessage } : {}),
  };
}

const DEPLOYS = [
  dep("dpl_prev", "READY", at("10:00"), { ready: at("10:03"), sha: "prev1234" }),
  dep("dpl_bad", "READY", at("13:55"), { ready: at("14:02"), sha: "abc1234ff", msg: "feat: new checkout" }),
  dep("dpl_fail1", "ERROR", at("15:00"), { sha: "def5678aa" }),
  dep("dpl_fail2", "ERROR", at("16:00"), { sha: "fed9876bb", errorMessage: "Command \"pnpm build\" exited with 1" }),
  dep("dpl_preview", "READY", at("12:00"), { ready: at("12:03"), target: null, ref: "feature/x" }),
];

const BUILD_EVENTS = [
  { type: "command", created: ms(at("16:01")), payload: { text: "pnpm build" } },
  { type: "stdout", created: ms(at("16:02")), payload: { text: "Creating an optimized production build ..." } },
  { type: "stderr", created: ms(at("16:03")), payload: { text: "Module not found: Can't resolve '@/lib/stripe' in '/vercel/path0/app/checkout'" } },
  { type: "stderr", created: ms(at("16:03")) + 10, payload: { text: "Error: Command \"pnpm build\" exited with 1" } },
  { type: "exit", created: ms(at("16:04")), payload: { text: "1", statusCode: 1 } },
];

function routes(burst: { start: number; end: number } | null = { start: at("14:05"), end: NOW_S }): MockRoute[] {
  const dd: Array<[number, number]> = [];
  for (let t = W_START; t < NOW_S; t += 300) dd.push([t, burst && t >= burst.start && t < burst.end ? 30 : 0]);
  return [
    {
      match: "GET https://api.vercel.com/v6/deployments",
      body: (url: string) => {
        const u = new URL(url);
        const state = u.searchParams.get("state");
        const target = u.searchParams.get("target");
        const since = Number(u.searchParams.get("since") ?? 0);
        return { deployments: DEPLOYS.filter((d) => (!state || d.state === state) && (!target || d.target === target) && d.created >= since) };
      },
    },
    { match: "GET https://api.vercel.com/v13/deployments/dpl_fail2", body: DEPLOYS[3] },
    { match: "GET https://api.vercel.com/v3/deployments/dpl_fail2/events", body: BUILD_EVENTS },
    { match: "GET https://api.vercel.com/v1/deployments/dpl_fail2/checks", body: { checks: [{ id: "chk1", name: "e2e", status: "completed", conclusion: "failed", blocking: true }] } },
    {
      match: "POST https://api.cloudflare.com/client/v4/graphql",
      body: cfTraffic({ start: W_START, end: NOW_S, stepSec: 300, okPerStep: 500, baseErr: 1, ...(burst ? { burst: { ...burst, errors: 40 } } : {}), path: "/" }),
    },
    { match: "GET https://api.datadoghq.com/api/v1/query", body: ddSeries(dd) },
  ];
}

const input = { project_id_or_name: "prj_web", cf_zone_tag: "zone_1234567890", dd_metric_query: "sum:trace.http.request.errors{service:web}.as_count()" };
type R = TriageResult & { skill: { next_actions: Array<{ when: string; triggered: boolean; priority: string; params?: Record<string, unknown> }> } };

describe("vercel_deployment_failure_triage", () => {
  it("happy path: attributes the 14:05 error onset to the 14:02 production deploy and names the rollback target", async () => {
    const res = await tool.run(input, ctxFor(mockFetch(routes())));
    expect(res.isError).toBeFalsy();
    const r = res.structured as R;
    expect(r.verdict).toBe("PROD_REGRESSION_FROM_DEPLOY");
    expect(r.join.suspect?.deployment.id).toBe("dpl_bad");
    expect(r.join.suspect?.delta_sec).toBe(180);
    expect(r.join.suspect?.ratio).toBeGreaterThan(10);
    expect(r.join.candidates[1]?.score).toBeLessThan(0.05);
    expect(r.production.rollback_target?.id).toBe("dpl_prev");
    expect(r.impact.ongoing).toBe(true);
    expect(r.join.edge_app_agreement?.overlap_share).toBeGreaterThan(0.9);
    expect(r.failing?.build.error_class).toBe("MODULE_NOT_FOUND");
    expect(r.failing?.failed_checks).toEqual([{ name: "e2e", conclusion: "failed", blocking: true }]);
    expect(r.broken_streak).toMatchObject({ deployments: 2, branch: "main", commits: 2 });
    expect(r.decision).toMatch(/^Production deploy dpl_bad \(abc1234 "feat: new checkout"\) at 14:02Z caused a regression: errors started 3m later \(14:05Z\)/);
    expect(r.decision).toContain("roll back to dpl_prev (10:03Z)");
    const rb = r.skill.next_actions[0]!;
    expect(rb).toMatchObject({ triggered: true, priority: "P0", params: { rollback_to: "dpl_prev", suspect: "dpl_bad" } });
    expect(r.confidence.level).toBe("high");
  });

  it("join: errors that began BEFORE any deploy are an infra incident, not a rollback", async () => {
    const r = (await tool.run(input, ctxFor(mockFetch(routes({ start: at("08:00"), end: at("09:00") }))))).structured as R;
    expect(r.verdict).toBe("INFRA_INCIDENT_NOT_DEPLOY");
    expect(r.join.suspect).toBeNull();
    expect(r.impact.ongoing).toBe(false);
    expect(r.decision).toContain("no production deploy explains them");
  });

  it("build-only failure: production healthy → fix forward with the classified error", async () => {
    const r = (await tool.run(input, ctxFor(mockFetch(routes(null))))).structured as R;
    expect(r.verdict).toBe("BUILD_FAILURE_BLOCKING_RELEASE");
    expect(r.decision).toMatch(/^Build dpl_fail2 \(fed9876 "commit dpl_fail2"\) failed with MODULE_NOT_FOUND \("Module not found: Can't resolve '@\/lib\/stripe'/);
    expect(r.decision).toContain("production is unaffected (still serving dpl_bad");
    expect(r.impact.hours_broken).toBe(3);
  });

  it("degraded: without Cloudflare/Datadog the build is still triaged, production impact unknown", async () => {
    const r = (await tool.run(input, ctxFor(mockFetch(routes()), { cloudflare: false, datadog: false }))).structured as R;
    expect(r.verdict).toBe("BUILD_FAILURE_BLOCKING_RELEASE");
    expect(r.join.available).toBe(false);
    expect(r.data_gaps.map((g) => g.source).sort()).toEqual(["cloudflare", "datadog"]);
    expect(r.decision).toContain("production impact unknown");
    expect(r.confidence.penalties).toHaveLength(2);
  });

  it("degraded: Datadog failing still attributes via Cloudflare", async () => {
    const rs = routes().map((x) => (String(x.match).includes("datadoghq") ? { ...x, status: 500, body: { errors: ["x"] } } : x));
    const r = (await tool.run(input, ctxFor(mockFetch(rs)))).structured as R;
    expect(r.verdict).toBe("PROD_REGRESSION_FROM_DEPLOY");
    expect(r.data_gaps).toEqual([expect.objectContaining({ source: "datadog", reason: "failed" })]);
  });

  it("fatal: Vercel unauthorized is an error, not a guess", async () => {
    const res = await tool.run(input, ctxFor(mockFetch([{ match: "api.vercel.com", status: 403, body: { error: { message: "forbidden" } } }])));
    expect(res.isError).toBe(true);
    expect(res.content).toContain("required_source_failed");
  });
});

describe("build log classifier", () => {
  const ev = (text: string) => [{ type: "stderr", created: 1, payload: { text } }];
  it.each([
    ["FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory", "OUT_OF_MEMORY"],
    ["./app/page.tsx:12:5 Type error: Property 'x' does not exist", "TYPE_ERROR"],
    ["Error: Missing required environment variable STRIPE_SECRET_KEY", "MISSING_ENV"],
    ["ERR_PNPM_OUTDATED_LOCKFILE Cannot install with frozen-lockfile", "DEPENDENCY_INSTALL"],
    ["Error occurred prerendering page \"/pricing\"", "PRERENDER_ERROR"],
    ["something odd happened: error 42", "UNKNOWN"],
  ])("%s → %s", (line, cls) => {
    expect(diagnoseBuild(ev(line)).error_class).toBe(cls);
  });
});

describe("vercel_deployment_failure_triage — public handler contract", () => {
  const call = (params: Record<string, unknown>, kopts: Parameters<typeof kernelCtx>[1] = {}) =>
    deploymentFailureTriageHandler(params, kernelCtx(mockFetch(routes()), { userId: "u_vercel", ...kopts }));

  it("returns the repo ToolResult: decision + SKILL block + <structured> JSON + triggered hints", async () => {
    const res = await call(input);
    expect(res.content).toContain("<skill>");
    const s = structuredOf(res.content);
    expect(s["verdict"]).toBe("PROD_REGRESSION_FROM_DEPLOY");
    expect(res.content).toContain(s["decision"] as string);
    expect(s["skill"]).toBeUndefined();
    expect(res.hints?.some((h) => h.startsWith("P0 — ") && h.includes("dpl_prev"))).toBe(true);
  });

  it("reads Cloudflare/Datadog credentials from BYOK provider headers; without them it degrades and says so", async () => {
    const res = await call(input, { cloudflare: false, datadog: false });
    const s = structuredOf(res.content);
    expect(s["degraded"]).toBe(true);
    expect((s["data_gaps"] as Array<{ source: string; reason: string }>).map((g) => `${g.source}:${g.reason}`).sort()).toEqual(["cloudflare:not_configured", "datadog:not_configured"]);
    expect(res.hints?.some((h) => h.startsWith("degraded: cloudflare"))).toBe(true);
  });

  it("keeps the v1 parameters (project_id_or_name, team_id, limit)", async () => {
    const res = await call({ ...input, team_id: "team_abc", limit: 5 });
    expect(structuredOf(res.content)["verdict"]).toBe("PROD_REGRESSION_FROM_DEPLOY");
  });

  it("rejects invalid params with ToolExecutionError(invalid_params)", async () => {
    await expect(call({ lookback_hours: -1 })).rejects.toMatchObject({ code: "invalid_params" });
  });

  it("throws ToolExecutionError when Vercel fails", async () => {
    const ctx = kernelCtx(mockFetch([{ match: "api.vercel.com", status: 403, body: { error: { message: "forbidden" } } }]), { userId: "u_vercel" });
    const err = await deploymentFailureTriageHandler(input, ctx).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ToolExecutionError);
    expect((err as ToolExecutionError).code).toBe("required_source_failed");
  });
});
