import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { mockClient } from "aws-sdk-client-mock";
import { EC2Client, DescribeInstancesCommand, DescribeInstanceStatusCommand } from "@aws-sdk/client-ec2";
import { CloudWatchClient, GetMetricDataCommand } from "@aws-sdk/client-cloudwatch";
import { DatadogClient } from "@hugr-datadog/shared/datadog/client";
import { CircuitBreaker } from "@hugr-datadog/shared/datadog/circuitBreaker";
import { InMemoryMemoryStore, extractEnvelope, allSkillRules } from "@hugr-datadog/shared/protocol";
import { instanceHealthTriageHandler } from "./handler.js";
import { meta } from "./meta.js";
import { skill } from "./skill.js";

const NOW = Date.parse("2026-12-08T18:00:00Z");
const ID = "i-0abc1234def567890";
const ec2Mock = mockClient(EC2Client);
const cwMock = mockClient(CloudWatchClient);

/** n points ending at NOW, one per 5 minutes. */
const series = (vals: number[]) => ({
  Timestamps: vals.map((_, i) => new Date(NOW - (vals.length - 1 - i) * 300_000)),
  Values: vals,
});

function instance(type = "m5.large", extra: Record<string, unknown> = {}) {
  return {
    Reservations: [{
      OwnerId: "123456789012",
      Instances: [{
        InstanceId: ID, InstanceType: type, State: { Name: "running" }, RootDeviceType: "ebs",
        Placement: { AvailabilityZone: "us-east-1a" }, LaunchTime: new Date("2026-11-01T00:00:00Z"),
        BlockDeviceMappings: [{ Ebs: { VolumeId: "vol-01" } }], NetworkInterfaces: [{ NetworkInterfaceId: "eni-01" }],
        Tags: [{ Key: "aws:autoscaling:groupName", Value: "web-asg" }], ...extra,
      }],
    }],
  };
}

function ctx(opts: { datadog?: DatadogClient; store?: InMemoryMemoryStore; cw?: boolean } = {}) {
  const store = opts.store ?? new InMemoryMemoryStore();
  return {
    provider: { ec2: new EC2Client({ region: "us-east-1" }), cloudwatch: opts.cw === false ? undefined : new CloudWatchClient({ region: "us-east-1" }), datadog: opts.datadog, datadogStatus: opts.datadog ? "configured" : "absent", region: "us-east-1" },
    user: { id: "u", tier: "enterprise" },
    clock: { now: () => NOW },
    env: { HUGR_MEMORY_STORE: store, HUGR_AWS_RETRY_BASE_MS: "0" },
  } as any; // test double for ToolContext<EC2Provider>
}

function ddClient() {
  return new DatadogClient({ apiKey: "a".repeat(32), appKey: "b".repeat(40), retry: { maxRetries: 0, delay: async () => {} }, circuitBreaker: new CircuitBreaker() });
}

/** Mocked Datadog fetch: agent stopped reporting 40 min ago; one monitor alerting. */
function stubDatadogFetch() {
  const fetchMock = vi.fn(async (url: string) => {
    const u = new URL(url);
    if (u.pathname === "/api/v1/query") {
      const pts = Array.from({ length: 10 }, (_, i) => [NOW - 40 * 60_000 - (9 - i) * 300_000, 0.5]);
      return new Response(JSON.stringify({ status: "ok", series: [{ pointlist: pts }] }), { status: 200 });
    }
    if (u.pathname === "/api/v1/monitor") {
      return new Response(JSON.stringify([{ id: 1, name: "host unreachable", overall_state: "Alert", overall_state_modified: "2026-12-08T17:20:00Z" }]), { status: 200 });
    }
    if (u.pathname === "/api/v1/events") return new Response(JSON.stringify({ events: [{ title: "agent down", date_happened: NOW / 1000 - 2000 }] }), { status: 200 });
    return new Response("nf", { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("aws_ec2_instance_health_triage", () => {
  beforeEach(() => { ec2Mock.reset(); cwMock.reset(); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("classifies a guest-OS failure, joins Datadog, detects onset and remembers the run", async () => {
    ec2Mock.on(DescribeInstancesCommand).resolves(instance() as any);
    ec2Mock.on(DescribeInstanceStatusCommand).resolves({ InstanceStatuses: [{
      InstanceId: ID,
      SystemStatus: { Status: "ok", Details: [{ Name: "reachability", Status: "passed" }] },
      InstanceStatus: { Status: "impaired", Details: [{ Name: "reachability", Status: "failed", ImpairedSince: new Date("2026-12-08T17:15:00Z") }] },
    }] } as any);
    cwMock.on(GetMetricDataCommand).resolves({ MetricDataResults: [
      { Id: "cpu_avg", ...series([20, 22, 25, 99, 99, 99, 99, 99, 99, 99]) },
      { Id: "sc_sys", ...series([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]) },
      { Id: "sc_inst", ...series([0, 0, 0, 0, 1, 1, 1, 1, 1, 1]) },
      { Id: "net_in", ...series([900, 800, 850, 700, 0, 0, 0, 0, 0, 0]) },
      { Id: "net_out", ...series([500, 400, 450, 300, 0, 0, 0, 0, 0, 0]) },
    ] } as any);
    stubDatadogFetch();
    const store = new InMemoryMemoryStore();
    const res = await instanceHealthTriageHandler({ instance_id: ID }, ctx({ datadog: ddClient(), store }));
    const env = meta.outputSchema.parse(extractEnvelope(res.content));

    expect(env.decision.verdict).toBe("impaired");
    expect(env.findings.root_cause).toBe("guest_os");
    expect(env.decision.score).toBeLessThan(40);
    expect(env.decision.confidence).toBeGreaterThan(0.8);
    expect(env.onset.detected).toBe(true);
    expect(env.onset.first_breach_at).toBe("2026-12-08T17:15:00.000Z");
    expect(env.join.edges.find((e) => e.right === "datadog.metrics")?.status).toBe("joined");
    expect(env.join.correlations.some((c) => c.relation === "diverges")).toBe(true);
    expect(env.findings.datadog.agent_reporting).toBe(false);
    expect(env.next_actions[0]!.command).toContain("set-instance-health");
    expect(env.next_actions.some((a) => a.command.includes("get-console-output"))).toBe(true);
    expect(env.skill.rules.some((r) => r.startsWith("Instance check failure"))).toBe(true);
    expect(env.memory.trend).toBe("first_run");
    expect(env.degraded).toHaveLength(0);
    console.log("[fixture:triage]", res.content.split("\n")[0]);

    // second run → memory deltas
    const res2 = await instanceHealthTriageHandler({ instance_id: ID }, ctx({ datadog: ddClient(), store }));
    const env2 = extractEnvelope(res2.content) as typeof env;
    expect(env2.memory.runs_seen).toBe(2);
    expect(env2.memory.previous_run_at).toBe(new Date(NOW).toISOString());
    expect(env2.memory.deltas.health_score).toBe(0);
    expect(env2.memory.trend).toBe("stable");
  });

  it("detects burstable CPU credit exhaustion as degraded (not impaired)", async () => {
    ec2Mock.on(DescribeInstancesCommand).resolves(instance("t3.medium", { Tags: [] }) as any);
    ec2Mock.on(DescribeInstanceStatusCommand).resolves({ InstanceStatuses: [{ InstanceId: ID, SystemStatus: { Status: "ok" }, InstanceStatus: { Status: "ok" } }] } as any);
    cwMock.on(GetMetricDataCommand).resolves({ MetricDataResults: [
      { Id: "cpu_avg", ...series([60, 40, 30, 20, 20, 20]) },
      { Id: "credit_balance", ...series([80, 40, 10, 2, 0.5, 0]) },
      { Id: "net_in", ...series([5, 5, 5, 5, 5, 5]) },
      { Id: "net_out", ...series([5, 5, 5, 5, 5, 5]) },
    ] } as any);
    const res = await instanceHealthTriageHandler({ instance_id: ID }, ctx());
    const env = meta.outputSchema.parse(extractEnvelope(res.content));
    expect(env.decision.verdict).toBe("degraded");
    expect(env.findings.root_cause).toBe("cpu_credit_exhaustion");
    expect(env.onset.first_breach_at).toBe(new Date(NOW - 2 * 300_000).toISOString());
    expect(env.onset.ongoing).toBe(true);
    expect(env.next_actions[0]!.command).toContain("modify-instance-credit-specification");
    // Datadog absent → degraded entry, but verdict still produced
    expect(env.degraded.map((d) => d.source)).toContain("datadog");
  });

  it("degraded path: CloudWatch AccessDenied + no Datadog still yields a partial verdict with lowered confidence", async () => {
    ec2Mock.on(DescribeInstancesCommand).resolves(instance() as any);
    ec2Mock.on(DescribeInstanceStatusCommand).resolves({ InstanceStatuses: [{ InstanceId: ID, SystemStatus: { Status: "impaired", Details: [{ Name: "reachability", Status: "failed", ImpairedSince: new Date("2026-12-08T16:00:00Z") }] }, InstanceStatus: { Status: "impaired" } }] } as any);
    const denied = Object.assign(new Error("User is not authorized to perform cloudwatch:GetMetricData"), { name: "AccessDenied", $metadata: { httpStatusCode: 403 } });
    cwMock.on(GetMetricDataCommand).rejects(denied);
    const res = await instanceHealthTriageHandler({ instance_id: ID, downtime_cost_per_hour_usd: 1200 }, ctx());
    const env = meta.outputSchema.parse(extractEnvelope(res.content));
    expect(env.decision.verdict).toBe("impaired");
    expect(env.findings.root_cause).toBe("hardware_system");
    const cwDeg = env.degraded.find((d) => d.source === "cloudwatch.GetMetricData");
    expect(cwDeg?.code).toBe("access_denied");
    expect(env.decision.confidence).toBeLessThan(0.7);
    expect(env.join.edges.find((e) => e.right === "cloudwatch.AWS/EC2")?.status).toBe("skipped");
    expect(env.impact.estimated_cost_usd).toBe(2400); // 2h × $1200 (caller-supplied rate)
    expect(env.next_actions.some((a) => a.command.includes("stop-instances"))).toBe(true);
    expect(res.content).not.toMatch(/AKIA|aaaaaaaa/);
  });

  it("throttled DescribeInstanceStatus is retried, then degrades without throwing", async () => {
    ec2Mock.on(DescribeInstancesCommand).resolves(instance() as any);
    ec2Mock.on(DescribeInstanceStatusCommand).rejects(Object.assign(new Error("Rate exceeded"), { name: "RequestLimitExceeded" }));
    cwMock.on(GetMetricDataCommand).resolves({ MetricDataResults: [] } as any);
    const res = await instanceHealthTriageHandler({ instance_id: ID, include_datadog: false }, ctx());
    const env = extractEnvelope(res.content) as any;
    expect(ec2Mock.commandCalls(DescribeInstanceStatusCommand)).toHaveLength(3);
    expect(env.degraded.find((d: any) => d.source === "ec2.DescribeInstanceStatus").code).toBe("throttled");
    expect(env.decision.verdict).toBe("healthy");
    expect(env.decision.confidence).toBeLessThan(0.6);
  });

  it("throws no_data for an unknown instance and invalid_params for bad input", async () => {
    ec2Mock.on(DescribeInstancesCommand).rejects(Object.assign(new Error("The instance ID does not exist"), { name: "InvalidInstanceID.NotFound" }));
    ec2Mock.on(DescribeInstanceStatusCommand).resolves({ InstanceStatuses: [] } as any);
    await expect(instanceHealthTriageHandler({ instance_id: ID }, ctx())).rejects.toMatchObject({ code: "no_data" });
    await expect(instanceHealthTriageHandler({} as any, ctx())).rejects.toMatchObject({ code: "invalid_params" });
  });

  it("SKILL.md contains every injected rule (skill spec stays in sync)", () => {
    const md = readFileSync(fileURLToPath(new URL("./SKILL.md", import.meta.url)), "utf8");
    for (const rule of allSkillRules(skill)) expect(md).toContain(rule);
  });
});
