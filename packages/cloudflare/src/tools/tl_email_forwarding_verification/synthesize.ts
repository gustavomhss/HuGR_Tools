import type {
  EmailForwardingVerificationParams,
  ZoneInfo,
  RoutingStatus,
  ForwardingRule,
  CatchAllRule,
  DestinationAddress,
  RelevantDnsRecord,
  RequiredDnsRecord,
  DnsAnalysis,
  DnsAnalysisRecord,
  RuleValidation,
  VerificationSummary,
} from "./types.js";
import type {
  ZoneApiResult,
  EmailRoutingApiResult,
  RoutingRuleItem,
  CatchAllApiResult,
  DestinationAddressItem,
  DnsRecordItem,
  EmailRoutingDnsItem,
} from "./fetchers.js";

// ─── Extract helpers ──────────────────────────────────────────────

export function extractZoneInfo(result: ZoneApiResult): ZoneInfo {
  return {
    id: result.id,
    name: result.name,
    status: result.status,
    account_id: result.account?.id ?? "",
    plan_name: result.plan?.name ?? "",
  };
}

export function extractRoutingStatus(result: EmailRoutingApiResult): RoutingStatus {
  return {
    enabled: result.enabled,
    status: result.status,
    name: result.name,
    created: result.created,
    modified: result.modified,
  };
}

export function extractForwardingRules(
  items: RoutingRuleItem[],
  params: EmailForwardingVerificationParams,
): ForwardingRule[] {
  const rules = items ?? [];
  const filtered = params.include_disabled_rules
    ? rules
    : rules.filter((r) => r.enabled);
  return filtered
    .map((r) => ({
      tag: r.tag,
      name: r.name,
      priority: r.priority,
      enabled: r.enabled,
      matcher_type: r.matchers?.[0]?.type ?? null,
      matcher_field: r.matchers?.[0]?.field ?? null,
      matcher_value: r.matchers?.[0]?.value ?? null,
      action_type: r.actions?.[0]?.type ?? null,
      action_destination: r.actions?.[0]?.value?.[0] ?? null,
    }))
    .sort((a, b) => a.priority - b.priority);
}

export function extractCatchAllRule(result: CatchAllApiResult | null): CatchAllRule | null {
  if (!result) return null;
  return {
    enabled: result.enabled,
    action_type: result.actions?.[0]?.type ?? null,
    action_value: result.actions?.[0]?.value?.[0] ?? null,
  };
}

export function extractDestinationAddresses(
  items: DestinationAddressItem[],
): DestinationAddress[] {
  const addresses = items ?? [];
  return addresses
    .map((a) => ({
      email: a.email,
      verified: a.verified !== null && a.verified !== undefined && a.verified !== "",
      verified_at: a.verified ?? null,
      created: a.created,
    }))
    .sort((a, b) => a.email.localeCompare(b.email));
}

export function extractRelevantDnsRecords(items: DnsRecordItem[]): RelevantDnsRecord[] {
  const records = items ?? [];
  return records
    .filter((r) => r.type === "MX" || r.type === "TXT")
    .map((r) => ({
      id: r.id,
      type: r.type,
      name: r.name,
      content: r.content,
      ttl: r.ttl,
      spf: r.type === "TXT" && r.content.startsWith("v=spf1"),
      dmarc: r.type === "TXT" && r.name.startsWith("_dmarc"),
    }));
}

export function extractRequiredDnsRecords(
  items: EmailRoutingDnsItem[] | null,
): RequiredDnsRecord[] {
  if (!items) return [];
  return items.map((r) => ({
    type: r.type,
    name: r.name,
    content: r.content,
    ttl: r.ttl,
    priority: r.priority ?? null,
  }));
}

// ─── Compute helpers ──────────────────────────────────────────────

export function computeDnsAnalysis(
  relevant: RelevantDnsRecord[],
  required: RequiredDnsRecord[],
): DnsAnalysis {
  const records: DnsAnalysisRecord[] = required.map((req) => {
    const match = relevant.find(
      (actual) => actual.type === req.type && actual.name === req.name,
    );
    if (!match) {
      return { type: req.type, name: req.name, required_content: req.content, actual_content: null, status: "MISSING" };
    }
    if (match.content === req.content) {
      return { type: req.type, name: req.name, required_content: req.content, actual_content: match.content, status: "PRESENT" };
    }
    return { type: req.type, name: req.name, required_content: req.content, actual_content: match.content, status: "CONFLICT" };
  });
  return {
    records,
    mx_present: relevant.some((r) => r.type === "MX"),
    spf_present: relevant.some((r) => r.spf),
    dmarc_present: relevant.some((r) => r.dmarc),
    conflicts: records.filter((r) => r.status === "CONFLICT" || r.status === "MISSING"),
  };
}

export function computeRuleValidation(
  rules: ForwardingRule[],
  expected: Array<{ source: string; destination: string }> | undefined,
): RuleValidation[] | null {
  if (!expected || expected.length === 0) return null;
  return expected.map((exp) => {
    const found = rules.find(
      (r) => r.matcher_value === exp.source && r.action_destination === exp.destination,
    );
    return { source: exp.source, destination: exp.destination, status: found ? "MATCHED" : "MISSING" };
  });
}

export function buildVerificationSummary(
  zoneInfo: ZoneInfo,
  routingStatus: RoutingStatus,
  forwardingRules: ForwardingRule[],
  catchAllRule: CatchAllRule | null,
  destinations: DestinationAddress[],
  dnsAnalysis: DnsAnalysis,
  ruleValidation: RuleValidation[] | null,
): VerificationSummary {
  const verified = destinations.filter((a) => a.verified).length;
  return {
    zone_name: zoneInfo.name,
    zone_status: zoneInfo.status,
    routing_enabled: routingStatus.enabled,
    routing_status: routingStatus.status,
    rules_count: forwardingRules.length,
    catch_all_enabled: catchAllRule?.enabled ?? false,
    catch_all_available: catchAllRule !== null,
    total_destinations: destinations.length,
    verified_destinations: verified,
    unverified_destinations: destinations.length - verified,
    mx_present: dnsAnalysis.mx_present,
    spf_present: dnsAnalysis.spf_present,
    dmarc_present: dnsAnalysis.dmarc_present,
    dns_conflicts_count: dnsAnalysis.conflicts.length,
    expected_rules_validated: ruleValidation !== null,
    missing_expected_rules: ruleValidation?.filter((r) => r.status === "MISSING").length ?? 0,
  };
}
