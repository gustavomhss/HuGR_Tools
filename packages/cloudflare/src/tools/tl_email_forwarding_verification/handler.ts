import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";
import { EmailForwardingVerificationInput } from "./schema.js";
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
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";

// ─── API response result types ───────────────────────────────────

interface ZoneApiResult {
  id: string;
  name: string;
  status: string;
  account: { id: string; name: string };
  plan: { name: string };
}

interface EmailRoutingApiResult {
  enabled: boolean;
  status: string;
  name: string;
  created: string;
  modified: string;
}

interface RoutingRuleItem {
  tag: string;
  name: string;
  priority: number;
  enabled: boolean;
  matchers: Array<{ type: string; field?: string; value?: string }>;
  actions: Array<{ type: string; value: string[] }>;
}

interface CatchAllApiResult {
  tag: string;
  name: string;
  enabled: boolean;
  matchers: Array<{ type: string }>;
  actions: Array<{ type: string; value: string[] }>;
}

interface DestinationAddressItem {
  id: string;
  email: string;
  verified: string | null;
  created: string;
  modified: string;
}

interface DnsRecordItem {
  id: string;
  zone_id: string;
  type: string;
  name: string;
  content: string;
  proxied: boolean;
  ttl: number;
}

interface EmailRoutingDnsItem {
  type: string;
  name: string;
  content: string;
  ttl: number;
  priority: number | null;
}

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchZone(ctx: ToolContext, zoneId: string): Promise<CloudflareResponse<ZoneApiResult>> {
  return ctx.provider.get<ZoneApiResult>(`/zones/${zoneId}`);
}

async function fetchEmailRouting(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<CloudflareResponse<EmailRoutingApiResult>> {
  return ctx.provider.get<EmailRoutingApiResult>(`/zones/${zoneId}/email/routing`);
}

async function fetchRoutingRules(
  ctx: ToolContext<CloudflareClient>,
  params: EmailForwardingVerificationParams,
): Promise<CloudflareResponse<RoutingRuleItem[]>> {
  const queryParams: Record<string, string> = { per_page: "50" };
  if (!params.include_disabled_rules) {
    queryParams.enabled = "true";
  }
  return ctx.provider.get<RoutingRuleItem[]>(
    `/zones/${params.zone_id}/email/routing/rules`,
    queryParams,
  );
}

async function fetchCatchAll(ctx: ToolContext, zoneId: string): Promise<CloudflareResponse<CatchAllApiResult | null>> {
  return ctx.provider.get<CatchAllApiResult | null>(
    `/zones/${zoneId}/email/routing/rules/catch_all`,
  );
}

async function fetchDestinationAddresses(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<DestinationAddressItem[]>> {
  return ctx.provider.get<DestinationAddressItem[]>(
    `/accounts/${accountId}/email/routing/addresses`,
    { per_page: "50" },
  );
}

async function fetchDnsRecords(ctx: ToolContext, zoneId: string): Promise<CloudflareResponse<DnsRecordItem[]>> {
  return ctx.provider.get<DnsRecordItem[]>(
    `/zones/${zoneId}/dns_records`,
    { per_page: "100" },
  );
}

async function fetchEmailRoutingDns(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<CloudflareResponse<EmailRoutingDnsItem[] | null>> {
  return ctx.provider.get<EmailRoutingDnsItem[] | null>(`/zones/${zoneId}/email/routing/dns`);
}

// ─── Extract helpers ──────────────────────────────────────────────

function extractZoneInfo(result: ZoneApiResult): ZoneInfo {
  return {
    id: result.id,
    name: result.name,
    status: result.status,
    account_id: result.account?.id ?? "",
    plan_name: result.plan?.name ?? "",
  };
}

function extractRoutingStatus(result: EmailRoutingApiResult): RoutingStatus {
  return {
    enabled: result.enabled,
    status: result.status,
    name: result.name,
    created: result.created,
    modified: result.modified,
  };
}

function extractForwardingRules(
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

function extractCatchAllRule(result: CatchAllApiResult | null): CatchAllRule | null {
  if (!result) return null;
  return {
    enabled: result.enabled,
    action_type: result.actions?.[0]?.type ?? null,
    action_value: result.actions?.[0]?.value?.[0] ?? null,
  };
}

function extractDestinationAddresses(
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

function extractRelevantDnsRecords(items: DnsRecordItem[]): RelevantDnsRecord[] {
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

function extractRequiredDnsRecords(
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

function computeDnsAnalysis(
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

function computeRuleValidation(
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

function buildVerificationSummary(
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

// ─── Output section builders ──────────────────────────────────────

function buildVerificationSummarySection(summary: VerificationSummary): string {
  const rows: Record<string, string>[] = [
    { "Check": "Zone Status", "Status": summary.zone_status, "Detail": summary.zone_name },
    { "Check": "Email Routing", "Status": summary.routing_enabled ? "ENABLED" : "DISABLED", "Detail": summary.routing_status },
    { "Check": "Forwarding Rules", "Status": String(summary.rules_count), "Detail": "" },
    {
      "Check": "Catch-All Rule",
      "Status": !summary.catch_all_available ? "UNAVAILABLE" : summary.catch_all_enabled ? "ENABLED" : "DISABLED",
      "Detail": "",
    },
    { "Check": "Destination Addresses", "Status": `${summary.verified_destinations}/${summary.total_destinations} verified`, "Detail": "" },
    { "Check": "MX Record", "Status": summary.mx_present ? "PRESENT" : "MISSING", "Detail": "" },
    { "Check": "SPF Record", "Status": summary.spf_present ? "PRESENT" : "MISSING", "Detail": "" },
    { "Check": "DMARC Record", "Status": summary.dmarc_present ? "PRESENT" : "MISSING", "Detail": "" },
    { "Check": "DNS Conflicts", "Status": String(summary.dns_conflicts_count), "Detail": "" },
  ];
  if (summary.expected_rules_validated) {
    rows.push({
      "Check": "Expected Rules",
      "Status": summary.missing_expected_rules === 0 ? "ALL MATCHED" : `${summary.missing_expected_rules} MISSING`,
      "Detail": "",
    });
  }
  const csv = formatCSV(["Check", "Status", "Detail"], rows);
  return `## Verification Summary\n\n${csv}`;
}

function buildZoneRoutingSection(zoneInfo: ZoneInfo, routingStatus: RoutingStatus): string {
  const lines = [
    `Zone Name: ${zoneInfo.name}`,
    `Zone ID: ${zoneInfo.id}`,
    `Zone Status: ${zoneInfo.status}`,
    `Plan: ${zoneInfo.plan_name}`,
    `Routing Enabled: ${routingStatus.enabled}`,
    `Routing Status: ${routingStatus.status}`,
    `Routing Created: ${routingStatus.created}`,
    `Routing Modified: ${routingStatus.modified}`,
  ];
  return `## Zone & Routing Status\n\n${lines.join("\n")}`;
}

function buildForwardingRulesSection(rules: ForwardingRule[], maxResults: number): string {
  if (rules.length === 0) {
    return `## Forwarding Rules\n\nNo forwarding rules configured.`;
  }
  const shown = rules.slice(0, maxResults);
  const rows: Record<string, string>[] = shown.map((r) => ({
    "Priority": String(r.priority),
    "Name": r.name,
    "Match Field": r.matcher_field ?? "",
    "Match Value": r.matcher_value ?? "",
    "Action": r.action_type ?? "",
    "Destination": r.action_destination ?? "",
    "Enabled": String(r.enabled),
  }));
  const csv = formatCSV(
    ["Priority", "Name", "Match Field", "Match Value", "Action", "Destination", "Enabled"],
    rows,
  );
  return `## Forwarding Rules\n\n${csv}`;
}

function buildCatchAllSection(catchAllRule: CatchAllRule | null): string {
  if (!catchAllRule) {
    return `## Catch-All Rule\n\nStatus: UNAVAILABLE`;
  }
  const lines = [
    `Enabled: ${catchAllRule.enabled}`,
    `Action: ${catchAllRule.action_type ?? "none"}`,
    `Value: ${catchAllRule.action_value ?? "none"}`,
  ];
  return `## Catch-All Rule\n\n${lines.join("\n")}`;
}

function buildDestinationAddressesSection(addresses: DestinationAddress[]): string {
  if (addresses.length === 0) {
    return `## Destination Addresses\n\nNo destination addresses configured.`;
  }
  const rows: Record<string, string>[] = addresses.map((a) => ({
    "Email": a.email,
    "Verified": a.verified ? "YES" : "NO",
    "Verified At": a.verified_at ?? "",
  }));
  const csv = formatCSV(["Email", "Verified", "Verified At"], rows);
  return `## Destination Addresses\n\n${csv}`;
}

function buildDnsRecordsSection(records: RelevantDnsRecord[]): string {
  if (records.length === 0) {
    return `## DNS Records (MX & Authentication)\n\nNo MX or TXT records found.`;
  }
  const rows: Record<string, string>[] = records.map((r) => ({
    "Type": r.type,
    "Name": r.name,
    "Content": r.content,
    "TTL": String(r.ttl),
  }));
  const csv = formatCSV(["Type", "Name", "Content", "TTL"], rows);
  return `## DNS Records (MX & Authentication)\n\n${csv}`;
}

function buildDnsAnalysisSection(analysis: DnsAnalysis): string {
  if (analysis.records.length === 0) {
    return `## DNS Configuration Analysis\n\nNo required DNS records to analyze.`;
  }
  const rows: Record<string, string>[] = analysis.records.map((r) => ({
    "Type": r.type,
    "Name": r.name,
    "Required Content": r.required_content,
    "Actual Content": r.actual_content ?? "",
    "Status": r.status,
  }));
  const csv = formatCSV(
    ["Type", "Name", "Required Content", "Actual Content", "Status"],
    rows,
  );
  return `## DNS Configuration Analysis\n\n${csv}`;
}

// ─── Hints builder ────────────────────────────────────────────────

function buildHints(
  summary: VerificationSummary,
  catchAllRule: CatchAllRule | null,
  ruleValidation: RuleValidation[] | null,
  zoneName: string,
): string[] {
  const hints: string[] = [
    "Email routing requires MX records pointing to Cloudflare's mail servers and an SPF TXT record authorizing Cloudflare as a sender.",
    "Destination addresses must be verified via confirmation link before Cloudflare will forward emails to them.",
    "DMARC is not required for routing to function but is strongly recommended to prevent spoofing and improve deliverability.",
    "Catch-all rules act as a fallback for emails that do not match any forwarding rule — disabling it causes unmatched emails to be silently dropped.",
    "End-to-end email delivery cannot be verified via API — this tool confirms configuration existence and DNS correctness only, not actual message delivery.",
  ];
  if (!summary.routing_enabled) {
    hints.push(
      `Email routing is currently DISABLED for this zone. No emails will be forwarded until routing is enabled via POST /zones/${summary.zone_name}/email/routing/enable.`,
    );
  }
  if (summary.dns_conflicts_count > 0) {
    hints.push(
      `${summary.dns_conflicts_count} DNS record(s) are missing or conflicting with email routing requirements. Emails may fail to deliver until these records are corrected.`,
    );
  }
  if (summary.unverified_destinations > 0) {
    hints.push(
      `${summary.unverified_destinations} destination address(es) are unverified. Cloudflare will not forward emails to unverified addresses — resend the confirmation email from the Email Routing dashboard.`,
    );
  }
  if (!summary.spf_present) {
    hints.push(
      "No SPF record found for this zone. Add a TXT record with value 'v=spf1 include:_spf.mx.cloudflare.net ~all' to authorize Cloudflare to send on behalf of this domain.",
    );
  }
  if (!summary.dmarc_present) {
    hints.push(
      `No DMARC record found at _dmarc.${zoneName}. Without DMARC, forwarded emails may be rejected by strict recipient mail servers implementing DMARC enforcement.`,
    );
  }
  if (!catchAllRule || !catchAllRule.enabled) {
    hints.push(
      "Catch-all rule is disabled or unavailable. Emails not matching any forwarding rule will be silently dropped — enable catch-all or ensure all expected addresses have explicit forwarding rules.",
    );
  }
  if (ruleValidation !== null && ruleValidation.some((r) => r.status === "MISSING")) {
    const missingCount = ruleValidation.filter((r) => r.status === "MISSING").length;
    hints.push(
      `${missingCount} expected forwarding rule(s) are not configured. Verify the source-to-destination address mappings in the Email Routing dashboard.`,
    );
  }
  return hints;
}

// ─── Handler ──────────────────────────────────────────────────────

export const emailForwardingVerificationHandler = async (
  params: EmailForwardingVerificationParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {

  // Step 1: Fetch zone (CRITICAL - sequential)
  const zoneResponse = await fetchZone(ctx, params.zone_id);
  const zoneInfo = extractZoneInfo(zoneResponse.result);
  if (!zoneInfo.account_id) throw noDataError("Zone", `zone ${params.zone_id}`);

  // Step 2: Parallel fetch (c2-c7)
  const [r2, r3, r4, r5, r6, r7] = await Promise.allSettled([
    fetchEmailRouting(ctx, params.zone_id),
    fetchRoutingRules(ctx, params),
    fetchCatchAll(ctx, params.zone_id),
    fetchDestinationAddresses(ctx, zoneInfo.account_id),
    fetchDnsRecords(ctx, params.zone_id),
    fetchEmailRoutingDns(ctx, params.zone_id),
  ]);

  const routingData = r2.status === "fulfilled" ? r2.value : null;
  if (!routingData) throw noDataError("EmailRouting", `zone ${params.zone_id}`);
  const dnsData = r6.status === "fulfilled" ? r6.value : null;
  if (!dnsData) throw noDataError("DnsRecord", `zone ${params.zone_id}`);

  // Step 3: Extract results
  const routingStatus = extractRoutingStatus(routingData.result);
  const forwardingRules = r3.status === "fulfilled"
    ? extractForwardingRules(r3.value.result, params)
    : [];
  const catchAllRule = r4.status === "fulfilled" ? extractCatchAllRule(r4.value.result) : null;
  const destinations = r5.status === "fulfilled"
    ? extractDestinationAddresses(r5.value.result)
    : [];
  const relevantDnsRecords = extractRelevantDnsRecords(dnsData.result);
  const requiredDnsRecords = r7.status === "fulfilled"
    ? extractRequiredDnsRecords(r7.value.result)
    : [];

  // Step 4: Compute
  const dnsAnalysis = computeDnsAnalysis(relevantDnsRecords, requiredDnsRecords);
  const ruleValidation = computeRuleValidation(forwardingRules, params.expected_forwarding_rules as Array<{ source: string; destination: string }> | undefined);
  const summary = buildVerificationSummary(
    zoneInfo, routingStatus, forwardingRules, catchAllRule, destinations, dnsAnalysis, ruleValidation,
  );

  // Step 5: Format output
  const budget = getTokenBudget("concise");
  const maxRules = getMaxResults("concise");
  const contextLine =
    `Email routing verification for zone ${zoneInfo.name} (${params.zone_id}): ` +
    `${summary.rules_count} forwarding rules, ` +
    `${summary.verified_destinations}/${summary.total_destinations} destinations verified, ` +
    `${summary.dns_conflicts_count} DNS conflicts`;

  const sections = [
    buildVerificationSummarySection(summary),
    buildZoneRoutingSection(zoneInfo, routingStatus),
    buildForwardingRulesSection(forwardingRules, maxRules),
    buildCatchAllSection(catchAllRule),
    buildDestinationAddressesSection(destinations),
    buildDnsRecordsSection(relevantDnsRecords),
    buildDnsAnalysisSection(dnsAnalysis),
  ].join("\n\n");

  const content = `${contextLine}\n\n${sections}`;
  const totalRows = forwardingRules.length + destinations.length + relevantDnsRecords.length;
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, totalRows, totalRows, 0,
  );

  // Step 6: Hints
  const hints = buildHints(summary, catchAllRule, ruleValidation, zoneInfo.name);

  return { content: trimmed, hints, pagination };
};

// Satisfy unused import lint rule
void EmailForwardingVerificationInput;
