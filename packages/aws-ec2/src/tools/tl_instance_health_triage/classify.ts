// Root-cause classifier for aws_ec2_instance_health_triage.
// Evidence items (cause, weight, source) are combined per cause with noisy-OR:
//   score(cause) = 1 − Π(1 − weight_i)
// A cause corroborated by ≥2 independent sources gets +0.1 confidence.
import { detectOnset, max, mean, min, pointOnset, type Correlation, type Point, type SignalOnset } from "@hugr-datadog/shared/protocol";
import type { CauseScore, Evidence, RootCause, TriageInputs, Verdict } from "./types.js";
import type { Thresholds } from "./schema.js";

/** Health impact of each cause at score 1.0 (health = 100 × (1 − score × factor)). */
export const CAUSE_SEVERITY: Record<RootCause, number> = {
  not_running: 1,
  hardware_system: 1,
  guest_os: 0.95,
  ebs_storage: 0.9,
  network: 0.8,
  cpu_credit_exhaustion: 0.7,
  resource_saturation: 0.7,
  scheduled_retirement: 0.5,
  none: 0,
};

const PENDING_EVENT = (d: string | undefined) => !/^\[(Completed|Canceled)\]/i.test(d ?? "");
const EVENT_WEIGHT: Record<string, number> = { "instance-retirement": 0.95, "instance-stop": 0.9, "system-reboot": 0.6, "system-maintenance": 0.5, "instance-reboot": 0.5 };

export interface Classification {
  verdict: Verdict;
  rootCause: RootCause;
  causes: CauseScore[];
  healthScore: number;
  baseConfidence: number;
  signals: Array<SignalOnset & { cause: RootCause }>;
  correlations: Correlation[];
  rationale: string[];
  agentReporting: boolean | null;
  metrics: Record<string, number | null>;
}

const last = (pts: Point[] | undefined, n: number) => (pts ?? []).slice(-n).map((p) => p.v);
const vals = (pts: Point[] | undefined) => (pts ?? []).map((p) => p.v);

export function classify(inp: TriageInputs, th: Thresholds, nowMs: number): Classification {
  const ev: Evidence[] = [];
  const signals: Array<SignalOnset & { cause: RootCause }> = [];
  const correlations: Correlation[] = [];
  const cw = inp.cw ?? {};
  const dd = inp.dd ?? {};
  const k = th.min_consecutive;
  const add = (cause: RootCause, weight: number, source: string, signal: string, detail: string) => ev.push({ cause, weight, source, signal, detail });
  const track = (cause: RootCause, s: SignalOnset) => {
    if (s.detected) signals.push({ ...s, cause });
    return s;
  };

  // --- state ---
  const state = inp.instance?.State?.Name;
  if (state && state !== "running") add("not_running", 1, "ec2", "state", `instance state is ${state} (${inp.instance?.StateReason?.Message ?? "no reason"})`);

  // --- AWS status checks ---
  const st = inp.status;
  const sysImpaired = st?.SystemStatus?.Status === "impaired";
  const instImpaired = st?.InstanceStatus?.Status === "impaired";
  const ebsImpaired = st?.AttachedEbsStatus?.Status === "impaired";
  const impairedSince = (details?: Array<{ ImpairedSince?: Date }>) => {
    const ts = (details ?? []).map((d) => (d.ImpairedSince ? new Date(d.ImpairedSince).getTime() : NaN)).filter(Number.isFinite);
    return ts.length ? Math.min(...ts) : null;
  };
  if (sysImpaired) {
    add("hardware_system", 0.9, "ec2.status", "system_status", "AWS system status check impaired (host/hardware/network of the underlying host)");
    track("hardware_system", pointOnset("system_status_impaired", "ec2.status", impairedSince(st?.SystemStatus?.Details), true));
  }
  if (instImpaired) {
    add("guest_os", sysImpaired ? 0.3 : 0.85, "ec2.status", "instance_status", "AWS instance status check impaired (guest OS / kernel / network config / exhausted memory)");
    track("guest_os", pointOnset("instance_status_impaired", "ec2.status", impairedSince(st?.InstanceStatus?.Details), true));
  }
  if (ebsImpaired) {
    add("ebs_storage", 0.85, "ec2.status", "attached_ebs_status", "attached EBS status check impaired");
    track("ebs_storage", pointOnset("attached_ebs_impaired", "ec2.status", impairedSince(st?.AttachedEbsStatus?.Details), true));
  }
  for (const e of st?.Events ?? []) {
    const code = String(e.Code ?? "");
    if (!PENDING_EVENT(e.Description)) continue;
    add("scheduled_retirement", EVENT_WEIGHT[code] ?? 0.4, "ec2.status", `event:${code}`, `scheduled ${code} not before ${e.NotBefore ? new Date(e.NotBefore).toISOString() : "unknown"}`);
    if (code.startsWith("system-")) add("hardware_system", 0.4, "ec2.status", `event:${code}`, "AWS scheduled host maintenance");
  }

  // --- CloudWatch status-check metrics ---
  const sc = (id: "sc_sys" | "sc_inst" | "sc_ebs", cause: RootCause, label: string) => {
    const o = track(cause, detectOnset(cw[id] ?? [], (v) => v >= 1, { signal: `cloudwatch:${label}`, source: "cloudwatch", minConsecutive: 1 }));
    if (o.detected) add(cause, o.ongoing ? 0.8 : 0.5, "cloudwatch", label, `${label} failed in ${o.breachPoints}/${o.totalPoints} periods${o.ongoing ? " (ongoing)" : " (recovered)"}`);
    return o;
  };
  const scSys = sc("sc_sys", "hardware_system", "StatusCheckFailed_System");
  const scInst = sc("sc_inst", scSys.detected ? "hardware_system" : "guest_os", "StatusCheckFailed_Instance");
  sc("sc_ebs", "ebs_storage", "StatusCheckFailed_AttachedEBS");

  // --- CPU saturation ---
  const cpu = track("resource_saturation", detectOnset(cw.cpu_avg ?? [], (v) => v >= th.cpu_pct, { signal: "cloudwatch:CPUUtilization", source: "cloudwatch", minConsecutive: k }));
  if (cpu.detected) add("resource_saturation", cpu.ongoing ? 0.8 : 0.5, "cloudwatch", "cpu", `CPUUtilization ≥ ${th.cpu_pct}% for ${cpu.breachPoints} periods${cpu.ongoing ? " (ongoing)" : ""}`);

  // --- CPU credits (burstable) ---
  if (inp.burstable) {
    const cr = track("cpu_credit_exhaustion", detectOnset(cw.credit_balance ?? [], (v) => v < th.cpu_credit_floor, { signal: "cloudwatch:CPUCreditBalance", source: "cloudwatch", minConsecutive: k }));
    if (cr.detected) add("cpu_credit_exhaustion", cr.ongoing ? 0.85 : 0.5, "cloudwatch", "cpu_credits", `CPUCreditBalance < ${th.cpu_credit_floor} — instance throttled to baseline`);
    const charged = vals(cw.surplus_charged).reduce((a, b) => a + b, 0);
    if (charged > 0) add("cpu_credit_exhaustion", 0.3, "cloudwatch", "surplus_charged", `${Math.round(charged)} surplus credits charged (unlimited mode cost)`);
    const stolen = mean(vals(dd.dd_cpu_stolen));
    if (stolen !== null && stolen > 10) add("cpu_credit_exhaustion", 0.4, "datadog", "cpu_stolen", `Datadog system.cpu.stolen avg ${stolen.toFixed(1)}% (credit throttling seen from inside the guest)`);
    if (cr.detected && stolen !== null && stolen > 10) correlations.push({ signals: ["cloudwatch:CPUCreditBalance", "datadog:system.cpu.stolen"], relation: "confirms", detail: "credit exhaustion (CloudWatch) matches CPU steal inside the guest (Datadog)" });
  }

  // --- EBS burst balance ---
  for (const id of ["ebs_io_balance", "ebs_byte_balance"] as const) {
    const o = track("ebs_storage", detectOnset(cw[id] ?? [], (v) => v < th.ebs_balance_pct_floor, { signal: `cloudwatch:${id}`, source: "cloudwatch", minConsecutive: k }));
    if (o.detected) add("ebs_storage", 0.6, "cloudwatch", id, `${id === "ebs_io_balance" ? "EBSIOBalance%" : "EBSByteBalance%"} < ${th.ebs_balance_pct_floor}% (EBS burst exhausted)`);
  }
  const iowait = mean(last(dd.dd_cpu_iowait, 6));
  if (iowait !== null && iowait > 30) add("ebs_storage", 0.4, "datadog", "iowait", `Datadog system.cpu.iowait avg ${iowait.toFixed(1)}%`);

  // --- Datadog guest metrics ---
  const mem = track("resource_saturation", detectOnset(dd.dd_mem_usable ?? [], (v) => v < th.mem_usable_pct_floor, { signal: "datadog:system.mem.pct_usable", source: "datadog", minConsecutive: k }));
  if (mem.detected) add("resource_saturation", 0.7, "datadog", "memory", `usable memory < ${th.mem_usable_pct_floor}%`);
  const disk = track("resource_saturation", detectOnset(dd.dd_disk_in_use ?? [], (v) => v > th.disk_used_pct, { signal: "datadog:system.disk.in_use", source: "datadog", minConsecutive: 1 }));
  if (disk.detected) add("resource_saturation", 0.6, "datadog", "disk", `disk in use > ${th.disk_used_pct}%`);
  const load = mean(last(dd.dd_load_norm, 6));
  if (load !== null && load > 2) add("resource_saturation", 0.4, "datadog", "load", `normalized load ${load.toFixed(2)} (> 2 per core)`);

  // --- network blackhole / surge ---
  const netIn = cw.net_in ?? [];
  const netOut = cw.net_out ?? [];
  const priorTraffic = (mean(vals(netIn).slice(0, -k)) ?? 0) + (mean(vals(netOut).slice(0, -k)) ?? 0);
  const recentZero = netIn.length > k && last(netIn, k).every((v) => v === 0) && last(netOut, k).every((v) => v === 0);
  if (state === "running" && recentZero && priorTraffic > 0) {
    add("network", 0.65, "cloudwatch", "network_zero", `NetworkIn/Out dropped to 0 for the last ${k} periods after prior traffic`);
    track("network", detectOnset(netIn, (v) => v === 0, { signal: "cloudwatch:NetworkIn=0", source: "cloudwatch", minConsecutive: k }));
    if (scInst.detected || instImpaired) correlations.push({ signals: ["cloudwatch:NetworkIn", "ec2:instance_status"], relation: "co-occurs", detail: "traffic loss coincides with failed reachability check" });
  }
  const netBase = inp.baseline?.["net_in_avg"];
  const netRecent = mean(last(netIn, k));
  if (netBase && netRecent !== null && netBase > 0 && netRecent > 5 * netBase) add("network", 0.4, "cloudwatch+memory", "network_surge", `NetworkIn ${(netRecent / netBase).toFixed(1)}× the remembered baseline`);

  // --- Datadog monitors / agent silence ---
  for (const m of inp.monitors ?? []) {
    const ts = m.overall_state_modified ? Date.parse(m.overall_state_modified) : NaN;
    if (Number.isFinite(ts)) signals.push({ ...pointOnset(`datadog_monitor:${m.name}`, "datadog.monitors", ts, true), cause: "none" });
  }
  const ddPoints = Object.entries(dd).reduce((a, [, p]) => a + (p?.length ?? 0), 0);
  const ddRecent = Object.values(dd).some((p) => (p ?? []).some((x) => x.t >= nowMs - 15 * 60_000));
  const cwRecent = (cw.cpu_avg ?? []).some((x) => x.t >= nowMs - 15 * 60_000);
  const agentReporting = inp.dd ? ddRecent : null;
  if (inp.dd && ddPoints > 0 && !ddRecent && cwRecent && state === "running") {
    add("guest_os", 0.5, "datadog", "agent_silent", "Datadog agent stopped reporting while CloudWatch still has data (guest hung or agent down)");
    correlations.push({ signals: ["datadog:agent", "cloudwatch:CPUUtilization"], relation: "diverges", detail: "hypervisor sees the instance, guest agent is silent → guest-side failure" });
  }
  if ((scSys.detected || sysImpaired) && (instImpaired || scInst.detected)) correlations.push({ signals: ["ec2:system_status", "ec2:instance_status"], relation: "explains", detail: "system check failure explains the instance check failure — treat as host issue" });

  // --- combine ---
  const byCause = new Map<RootCause, Evidence[]>();
  for (const e of ev) byCause.set(e.cause, [...(byCause.get(e.cause) ?? []), e]);
  const causes: CauseScore[] = [...byCause.entries()]
    .map(([cause, es]) => ({
      cause,
      score: Math.round((1 - es.reduce((acc, e) => acc * (1 - e.weight), 1)) * 100) / 100,
      sources: [...new Set(es.map((e) => e.source))],
      evidence: es.map((e) => e.detail),
    }))
    .sort((a, b) => b.score * CAUSE_SEVERITY[b.cause] - a.score * CAUSE_SEVERITY[a.cause] || b.score - a.score);

  const top = causes[0];
  const statusFailing = sysImpaired || instImpaired || ebsImpaired || [scSys, scInst].some((s) => s.ongoing);
  let verdict: Verdict = "healthy";
  if (!inp.instance && !inp.status && !inp.cw) verdict = "inconclusive";
  else if (state && state !== "running") verdict = "not_running";
  else if (statusFailing) verdict = "impaired";
  else if (top && top.score >= 0.5 && top.cause !== "scheduled_retirement") verdict = "degraded";
  else if (top && top.score >= 0.3) verdict = "at_risk";

  const healthScore = Math.max(0, Math.round(100 * causes.reduce((acc, c) => acc * (1 - c.score * CAUSE_SEVERITY[c.cause] * 0.9), 1)));
  const corroborated = top ? top.sources.length >= 2 : false;
  const baseConfidence = verdict === "inconclusive" ? 0.1 : top && verdict !== "healthy" ? Math.min(0.99, top.score + (corroborated ? 0.1 : 0)) : 0.9;

  const rationale = causes.slice(0, 3).map((c) => `${c.cause} ${c.score} [${c.sources.join("+")}]: ${c.evidence[0]}`);
  if (verdict === "healthy") rationale.push("no status-check failure, saturation, credit, EBS or network signal breached in the window");

  return {
    verdict,
    rootCause: verdict === "healthy" || verdict === "inconclusive" || !top ? "none" : verdict === "not_running" ? "not_running" : top.cause,
    causes,
    healthScore: verdict === "inconclusive" ? 0 : healthScore,
    baseConfidence,
    signals,
    correlations,
    rationale,
    agentReporting,
    metrics: {
      cpu_avg: round(mean(vals(cw.cpu_avg))),
      cpu_max: round(max(vals(cw.cpu_max))),
      credit_balance_min: round(min(vals(cw.credit_balance))),
      net_in_avg: round(mean(vals(netIn))),
      net_out_avg: round(mean(vals(netOut))),
      ebs_io_balance_min: round(min(vals(cw.ebs_io_balance))),
      dd_mem_usable_min: round(min(vals(dd.dd_mem_usable))),
      dd_disk_in_use_max: round(max(vals(dd.dd_disk_in_use))),
      dd_cpu_stolen_avg: round(mean(vals(dd.dd_cpu_stolen))),
    },
  };
}

function round(n: number | null): number | null {
  return n === null ? null : Math.round(n * 100) / 100;
}
