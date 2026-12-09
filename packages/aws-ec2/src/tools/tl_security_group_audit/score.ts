// Rule scoring for aws_ec2_security_group_audit.
//   intrinsic = 100 × w_source × w_port                       (rule as written)
//   risk      = min(100, intrinsic × w_exposure × w_traffic)  (rule as deployed)
//   account risk score = 100 × (1 − Π(1 − 0.7 × risk_i/100))  (noisy-OR over ingress rules)
import type { IpPermission, SecurityGroup } from "@aws-sdk/client-ec2";
import type { CrossRef, EniInfo, ExposureClass, FlowRow, PortClass, RuleFinding, SgSummary, SourceClass, Traffic } from "./types.js";

export const ADMIN_PORTS = [22, 23, 3389, 5985, 5986, 5900];
export const DATA_PORTS = [21, 25, 135, 139, 445, 1433, 1521, 2049, 2375, 2376, 2379, 3306, 5432, 5601, 5984, 6379, 6443, 7001, 8086, 9042, 9092, 9200, 9300, 10250, 11211, 27017, 27018, 50070];
export const WEB_PORTS = [80, 443];

export const SOURCE_W: Record<SourceClass, number> = { internet: 1, wide_public: 0.7, narrow_public: 0.15, wide_private: 0.25, narrow_private: 0.05, sg_ref: 0.05, cross_account_sg: 0.3, prefix_list: 0.1 };
export const PORT_W: Record<PortClass, number> = { all_traffic: 1, all_ports: 1, admin: 1, data: 0.9, wide_range: 0.8, range: 0.5, web: 0.15, icmp: 0.1, other: 0.35 };
export const EXPOSURE_W: Record<ExposureClass, number> = { public_attached: 1, private_attached: 0.5, unattached: 0.2 };
export const ACCOUNT_RISK_FACTOR = 0.7;

function ipv4ToInt(ip: string): number | null {
  const p = ip.split(".").map(Number);
  if (p.length !== 4 || p.some((x) => !Number.isInteger(x) || x < 0 || x > 255)) return null;
  return ((p[0]! << 24) >>> 0) + (p[1]! << 16) + (p[2]! << 8) + p[3]!;
}
const PRIVATE_V4: Array<[string, number]> = [["10.0.0.0", 8], ["172.16.0.0", 12], ["192.168.0.0", 16], ["100.64.0.0", 10], ["169.254.0.0", 16]];
function inV4(ip: number, base: string, bits: number): boolean {
  const b = ipv4ToInt(base)!;
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return ((ip & mask) >>> 0) === ((b & mask) >>> 0);
}

export function classifyCidr(cidr: string): SourceClass {
  const [addr = "", lenRaw = ""] = cidr.split("/");
  const len = Number(lenRaw);
  if (cidr === "0.0.0.0/0" || cidr === "::/0") return "internet";
  if (addr.includes(":")) {
    if (/^f[cd]/i.test(addr)) return len <= 48 ? "wide_private" : "narrow_private";
    return len < 48 ? "wide_public" : "narrow_public";
  }
  const ip = ipv4ToInt(addr);
  if (ip === null) return "wide_public";
  const isPrivate = PRIVATE_V4.some(([b, bits]) => inV4(ip, b, bits));
  if (isPrivate) return len <= 16 ? "wide_private" : "narrow_private";
  return len < 24 ? "wide_public" : "narrow_public";
}

export function classifyPorts(proto: string, from: number | null, to: number | null, sensitive: Set<number>): { cls: PortClass; hits: number[] } {
  const p = proto.toLowerCase();
  if (p === "-1" || p === "all") return { cls: "all_traffic", hits: [...sensitive].sort((a, b) => a - b) };
  if (p === "icmp" || p === "icmpv6" || p === "1" || p === "58") return { cls: "icmp", hits: [] };
  const lo = from ?? 0;
  const hi = to ?? 65_535;
  if (lo <= 0 && hi >= 65_535) return { cls: "all_ports", hits: [...sensitive].sort((a, b) => a - b) };
  const hits = [...sensitive].filter((x) => x >= lo && x <= hi).sort((a, b) => a - b);
  const width = hi - lo + 1;
  if (hits.some((x) => ADMIN_PORTS.includes(x))) return { cls: "admin", hits };
  if (width >= 1_000) return { cls: "wide_range", hits };
  if (hits.length) return { cls: "data", hits };
  if (width >= 10) return { cls: "range", hits };
  if (WEB_PORTS.includes(lo) && lo === hi) return { cls: "web", hits };
  return { cls: "other", hits };
}

export function severityOf(risk: number): RuleFinding["severity"] {
  return risk >= 80 ? "critical" : risk >= 60 ? "high" : risk >= 35 ? "medium" : "low";
}

const trafficFactor = (t: Traffic) => (t.observed === true ? 1.2 : t.observed === false ? 0.9 : 1);

/** Residual after the recommended fix: source narrowed to a /32 admin CIDR (or SG ref); unattached SG deleted. */
function residualFor(f: Omit<RuleFinding, "residual_risk" | "fix">): { residual: number; fix: string } {
  if (!f.permissive) return { residual: f.risk, fix: "keep (within policy)" };
  if (f.exposure === "unattached") return { residual: 0, fix: "delete the unused security group (or remove the rule)" };
  const target: SourceClass = f.port_class === "all_traffic" || f.port_class === "all_ports" ? "sg_ref" : "narrow_public";
  const residual = Math.round(100 * SOURCE_W[target] * PORT_W[f.port_class] * EXPOSURE_W[f.exposure] * trafficFactor(f.traffic));
  const fix =
    f.port_class === "admin"
      ? "replace with SSM Session Manager (no inbound) or restrict to a /32 admin CIDR"
      : f.port_class === "all_traffic" || f.port_class === "all_ports"
        ? "replace all-traffic rule with explicit ports referencing the caller security group"
        : f.traffic.observed === true
          ? "restrict to the observed client CIDRs / a load balancer security group"
          : "revoke (no public traffic observed) or restrict to a /32 CIDR";
  return { residual: Math.min(residual, f.risk), fix };
}

export interface ScoreContext {
  sensitive: Set<number>;
  threshold: number;
  includeEgress: boolean;
  enisByGroup: Map<string, EniInfo[]>;
  flowRows: FlowRow[] | null;
  flowCoveredEnis: Set<string>;
  /** false when DescribeNetworkInterfaces failed → exposure unknown (treated as private_attached). */
  enisKnown: boolean;
}

function trafficFor(publicEnis: EniInfo[], from: number | null, to: number | null, proto: string, ctx: ScoreContext): Traffic {
  if (!ctx.flowRows || publicEnis.length === 0 || !publicEnis.every((e) => ctx.flowCoveredEnis.has(e.id))) return { observed: null, hits: 0, distinct_sources: 0, first_seen: null };
  const ids = new Set(publicEnis.map((e) => e.id));
  const all = proto === "-1";
  const rows = ctx.flowRows.filter((r) => ids.has(r.interfaceId) && (all || (r.dstPort >= (from ?? 0) && r.dstPort <= (to ?? 65_535))));
  const firsts = rows.map((r) => r.first_seen).filter((x): x is string => !!x).sort();
  return { observed: rows.length > 0, hits: rows.reduce((a, r) => a + r.hits, 0), distinct_sources: rows.reduce((a, r) => a + r.srcs, 0), first_seen: firsts[0] ?? null };
}

export function scoreGroup(sg: SecurityGroup, ctx: ScoreContext): { findings: RuleFinding[]; refs: CrossRef[]; summary: SgSummary } {
  const gid = sg.GroupId ?? "";
  const enis = ctx.enisByGroup.get(gid) ?? [];
  const publicEnis = enis.filter((e) => !!e.public_ip);
  const exposure: ExposureClass = !ctx.enisKnown ? "private_attached" : publicEnis.length ? "public_attached" : enis.length ? "private_attached" : "unattached";
  const findings: RuleFinding[] = [];
  const refs: CrossRef[] = [];
  const perms: Array<[IpPermission, "ingress" | "egress"]> = [
    ...(sg.IpPermissions ?? []).map((p) => [p, "ingress"] as [IpPermission, "ingress"]),
    ...(ctx.includeEgress ? (sg.IpPermissionsEgress ?? []).map((p) => [p, "egress"] as [IpPermission, "egress"]) : []),
  ];
  for (const [perm, direction] of perms) {
    const proto = String(perm.IpProtocol ?? "-1");
    const from = perm.FromPort ?? null;
    const to = perm.ToPort ?? null;
    const ports = classifyPorts(proto, from, to, ctx.sensitive);
    const sources: Array<[string, SourceClass]> = [
      ...(perm.IpRanges ?? []).map((r) => [r.CidrIp ?? "", classifyCidr(r.CidrIp ?? "")] as [string, SourceClass]),
      ...(perm.Ipv6Ranges ?? []).map((r) => [r.CidrIpv6 ?? "", classifyCidr(r.CidrIpv6 ?? "")] as [string, SourceClass]),
      ...(perm.PrefixListIds ?? []).map((r) => [r.PrefixListId ?? "", "prefix_list"] as [string, SourceClass]),
    ];
    for (const pair of perm.UserIdGroupPairs ?? []) {
      const cross = !!pair.UserId && !!sg.OwnerId && pair.UserId !== sg.OwnerId;
      refs.push({ from_group: gid, to_group: pair.GroupId ?? "", to_account: pair.UserId ?? null, peering: pair.VpcPeeringConnectionId ?? null, cross_account: cross, stale: false });
      sources.push([`${pair.UserId ? `${pair.UserId}/` : ""}${pair.GroupId ?? ""}`, cross || pair.VpcPeeringConnectionId ? "cross_account_sg" : "sg_ref"]);
    }
    for (const [src, cls] of sources) {
      const intrinsic = Math.round(100 * SOURCE_W[cls] * PORT_W[ports.cls]);
      const permissive = direction === "ingress" && intrinsic >= ctx.threshold;
      const traffic = direction === "ingress" && (cls === "internet" || cls === "wide_public") ? trafficFor(publicEnis, from, to, proto, ctx) : { observed: null, hits: 0, distinct_sources: 0, first_seen: null };
      const risk = Math.min(100, Math.round(intrinsic * EXPOSURE_W[exposure] * trafficFactor(traffic) * (direction === "egress" ? 0.3 : 1)));
      const base = {
        key: `${gid}:${direction}:${proto}:${from ?? "*"}-${to ?? "*"}:${src}`,
        group_id: gid, group_name: sg.GroupName ?? "", vpc_id: sg.VpcId ?? null, direction, protocol: proto, from_port: from, to_port: to,
        source: src, source_class: cls, port_class: ports.cls, sensitive_ports: ports.hits.slice(0, 20), intrinsic, risk, severity: severityOf(risk),
        permissive, exposure, public_enis: publicEnis.map((e) => e.id).slice(0, 20), traffic,
      };
      const { residual, fix } = residualFor(base);
      findings.push({ ...base, residual_risk: residual, fix });
    }
  }
  const summary: SgSummary = {
    group_id: gid, group_name: sg.GroupName ?? "", vpc_id: sg.VpcId ?? null, owner_id: sg.OwnerId ?? null, is_default: sg.GroupName === "default",
    attached_enis: enis.length, public_enis: publicEnis.length, instances: [...new Set(enis.map((e) => e.instance_id).filter((x): x is string => !!x))].slice(0, 50),
    unused: ctx.enisKnown && enis.length === 0 && sg.GroupName !== "default", rules: perms.length, max_risk: Math.max(0, ...findings.map((f) => f.risk)),
  };
  return { findings, refs, summary };
}

/** Noisy-OR account risk over ingress rule risks (0-100). */
export function accountRisk(risks: number[]): number {
  return Math.round(100 * (1 - risks.reduce((acc, r) => acc * (1 - ACCOUNT_RISK_FACTOR * Math.min(100, Math.max(0, r)) / 100), 1)));
}
