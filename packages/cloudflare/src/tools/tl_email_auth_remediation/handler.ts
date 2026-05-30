import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";
import { EmailAuthRemediationInput } from "./schema.js";
import type {
  EmailAuthRemediationParams,
  TxtRecord,
  ZoneInfo,
  DkimSelector,
  SpfAnalysis,
  DmarcAnalysis,
  DkimAnalysis,
  RoutingConflict,
  RemediationItem,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";

// ─── API result types ────────────────────────────────────────────

interface ZoneListItem {
  id: string;
  name: string;
  status: string;
  name_servers: string[];
}

interface DnsRecordItem {
  id: string;
  type: string;
  name: string;
  content: string;
  ttl: number;
  proxied: boolean;
  meta?: { auto_added: boolean; source: string };
}

interface EmailRoutingResult {
  enabled: boolean;
  name: string;
  status: string;
}

interface EmailRoutingDnsItem {
  type: string;
  name: string;
  content: string;
  ttl: number;
  priority: number;
}

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchZone(
  ctx: ToolContext<CloudflareClient>,
  domainName: string,
): Promise<CloudflareResponse<ZoneListItem[]>> {
  return ctx.provider.get<ZoneListItem[]>("/zones", { name: domainName });
}

async function fetchDnsRecords(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<CloudflareResponse<DnsRecordItem[]>> {
  return ctx.provider.get<DnsRecordItem[]>(`/zones/${zoneId}/dns_records`, { type: "TXT" });
}

async function fetchSpfDetail(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
  recordId: string,
): Promise<CloudflareResponse<DnsRecordItem> | null> {
  try {
    return await ctx.provider.get<DnsRecordItem>(`/zones/${zoneId}/dns_records/${recordId}`);
  } catch {
    return null;
  }
}

async function fetchEmailRouting(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<CloudflareResponse<EmailRoutingResult> | null> {
  try {
    return await ctx.provider.get<EmailRoutingResult>(`/zones/${zoneId}/email/routing`);
  } catch {
    return null;
  }
}

async function fetchEmailRoutingDns(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<CloudflareResponse<EmailRoutingDnsItem[]> | null> {
  try {
    return await ctx.provider.get<EmailRoutingDnsItem[]>(`/zones/${zoneId}/email/routing/dns`);
  } catch {
    return null;
  }
}

// ─── Analysis helpers ─────────────────────────────────────────────

function computeSpfAnalysis(spfRecords: TxtRecord[], fullContent: string | null): SpfAnalysis {
  if (spfRecords.length === 0) {
    return { spf_status: "MISSING", spf_issues: ["No SPF record found"], spf_lookup_count: 0, spf_all_qualifier: null, spf_full_content: null, spf_records: spfRecords };
  }
  if (spfRecords.length > 1) {
    return { spf_status: "INVALID", spf_issues: ["Multiple SPF records found — only one is allowed per RFC 7208"], spf_lookup_count: 0, spf_all_qualifier: null, spf_full_content: spfRecords[0]?.content ?? null, spf_records: spfRecords };
  }
  const content = fullContent ?? spfRecords[0]?.content ?? "";
  const lookupMechanisms = (content.match(/\b(include:[^\s]+|a:[^\s]+|\ba\b|mx:[^\s]+|\bmx\b|redirect=[^\s]+|exists:[^\s]+)/g) ?? []);
  const spf_lookup_count = lookupMechanisms.length;
  const allMatch = content.match(/([+\-~?])all\b/);
  const spf_all_qualifier = allMatch?.[1] ?? null;
  const spf_issues: string[] = [];
  if (spf_lookup_count > 10) spf_issues.push(`SPF lookup count (${spf_lookup_count}) exceeds RFC 7208 limit of 10`);
  const spf_status: "OK" | "INVALID" = spf_lookup_count > 10 ? "INVALID" : "OK";
  return { spf_status, spf_issues, spf_lookup_count, spf_all_qualifier, spf_full_content: content, spf_records: spfRecords };
}

function computeDmarcAnalysis(dmarcRecords: TxtRecord[], domainName: string): DmarcAnalysis {
  if (dmarcRecords.length === 0) {
    return { dmarc_status: "MISSING", dmarc_policy: null, dmarc_issues: [`No DMARC record found at _dmarc.${domainName}`], dmarc_records: dmarcRecords };
  }
  const content = dmarcRecords[0]?.content ?? "";
  const pMatch = content.match(/p=([^\s;]+)/);
  const ruaMatch = content.match(/rua=([^\s;]+)/);
  const dmarc_policy = pMatch?.[1] ?? null;
  const dmarc_issues: string[] = [];
  if (!pMatch) dmarc_issues.push("Missing p= tag in DMARC record");
  if (!ruaMatch) dmarc_issues.push("No aggregate reporting URI configured");
  const dmarc_status: "OK" | "MISSING" | "INVALID" = pMatch ? "OK" : "INVALID";
  return { dmarc_status, dmarc_policy, dmarc_issues, dmarc_records: dmarcRecords };
}

function computeDkimAnalysis(dkimRecords: TxtRecord[], domainName: string): DkimAnalysis {
  const dkim_selectors: DkimSelector[] = dkimRecords.map((r) => {
    const suffix = `._domainkey.${domainName}`;
    const selector = r.name.endsWith(suffix) ? r.name.slice(0, r.name.length - suffix.length) : r.name;
    const hasV = r.content.includes("v=DKIM1");
    const pMatch = r.content.match(/p=([^;\s]*)/);
    const pValue = pMatch ? pMatch[1] : null;
    let status: string;
    if (pValue === "") status = "REVOKED";
    else if (hasV && pValue) status = "OK";
    else status = "INVALID";
    return { selector, name: r.name, status, content: r.content };
  });
  return { dkim_selectors };
}

function computeRoutingConflicts(
  routingDnsResult: Array<{ type: string; name: string; content: string }> | null,
  txtRecords: TxtRecord[],
  _routingEnabled: boolean,
): RoutingConflict[] {
  if (!routingDnsResult || routingDnsResult.length === 0) return [];
  const conflicts: RoutingConflict[] = [];
  for (const entry of routingDnsResult) {
    if (entry.type !== "TXT") continue;
    const existing = txtRecords.find((r) => r.name === entry.name);
    if (existing && existing.content !== entry.content) {
      conflicts.push({ type: "TXT_CONFLICT", name: entry.name, existing_content: existing.content, routing_requires: entry.content });
    }
  }
  return conflicts;
}

function buildRemediationPlan(
  spf: SpfAnalysis,
  dmarc: DmarcAnalysis,
  conflicts: RoutingConflict[],
  domainName: string,
): RemediationItem[] {
  const items: RemediationItem[] = [];
  if (spf.spf_status === "MISSING") {
    items.push({ priority: 1, record_type: "TXT", record_name: domainName, action: "CREATE", content: "v=spf1 mx ~all", rationale: "No SPF record exists. This baseline SPF authorizes MX servers. Add explicit ip4:/ip6: mechanisms for any additional sending services." });
  }
  if (spf.spf_lookup_count > 10) {
    items.push({ priority: 1, record_type: "TXT", record_name: domainName, action: "UPDATE", content: "<simplified SPF with consolidated includes>", rationale: `SPF lookup count (${spf.spf_lookup_count}) exceeds RFC 7208 limit of 10. Use ip4:/ip6: mechanisms instead of nested includes to reduce lookups.` });
  }
  if (spf.spf_all_qualifier === "+") {
    const updated = spf.spf_full_content ? spf.spf_full_content.replace("+all", "-all") : "v=spf1 -all";
    items.push({ priority: 2, record_type: "TXT", record_name: domainName, action: "UPDATE", content: updated, rationale: "+all passes all senders regardless of SPF. Change to -all (fail) or ~all (softfail)." });
  }
  if (dmarc.dmarc_status === "MISSING") {
    items.push({ priority: 2, record_type: "TXT", record_name: `_dmarc.${domainName}`, action: "CREATE", content: `v=DMARC1; p=none; rua=mailto:dmarc-reports@${domainName}; adkim=r; aspf=r`, rationale: "No DMARC record found. Start with p=none for monitoring without rejecting mail." });
  }
  for (const conflict of conflicts) {
    items.push({ priority: 3, record_type: conflict.type, record_name: conflict.name, action: "REVIEW", content: conflict.routing_requires, rationale: `Existing TXT record conflicts with email routing requirement. Routing requires: ${conflict.routing_requires}` });
  }
  return items.sort((a, b) => a.priority - b.priority);
}

// ─── Output builders ──────────────────────────────────────────────

function buildTxtInventorySection(txtRecords: TxtRecord[]): string {
  const maxRows = getMaxResults("concise");
  const shown = txtRecords.slice(0, maxRows);
  if (shown.length === 0) return "## TXT Record Inventory\n\nNo TXT records found.\n";
  const rows: Record<string, string>[] = shown.map((r) => ({ "Record Name": r.name, "Content": r.content.length > 80 ? r.content.slice(0, 77) + "..." : r.content, "TTL": String(r.ttl) }));
  return `## TXT Record Inventory\n\n${formatCSV(["Record Name", "Content", "TTL"], rows)}`;
}

function buildAuthAnalysisSection(spf: SpfAnalysis): string {
  const lines = [
    "## Authentication Record Analysis",
    "",
    `SPF Status: ${spf.spf_status}`,
    `SPF Record Count: ${spf.spf_records.length}`,
    `SPF Lookup Count: ${spf.spf_lookup_count}`,
    `SPF All Qualifier: ${spf.spf_all_qualifier ?? "none"}`,
  ];
  if (spf.spf_full_content) lines.push(`SPF Content: ${spf.spf_full_content}`);
  if (spf.spf_issues.length > 0) lines.push(`SPF Issues: ${spf.spf_issues.join("; ")}`);
  return lines.join("\n");
}

function buildDmarcSection(dmarc: DmarcAnalysis): string {
  const lines = [
    "## DMARC Analysis",
    "",
    `DMARC Status: ${dmarc.dmarc_status}`,
    `Policy: ${dmarc.dmarc_policy ?? "none"}`,
  ];
  if (dmarc.dmarc_issues.length > 0) lines.push(`Issues: ${dmarc.dmarc_issues.join("; ")}`);
  return lines.join("\n");
}

function buildDkimSection(dkim: DkimAnalysis): string {
  if (dkim.dkim_selectors.length === 0) return "## DKIM Selectors\n\nNo DKIM selector records found.";
  const rows: Record<string, string>[] = dkim.dkim_selectors.map((s) => ({
    "Selector": s.selector,
    "Record Name": s.name,
    "Status": s.status,
    "Content Preview": s.content.length > 60 ? s.content.slice(0, 57) + "..." : s.content,
  }));
  return `## DKIM Selectors\n\n${formatCSV(["Selector", "Record Name", "Status", "Content Preview"], rows)}`;
}

function buildConflictsSection(conflicts: RoutingConflict[], degraded: string[]): string {
  const lines = ["## Email Routing DNS Conflicts", ""];
  if (degraded.some((d) => d === "EmailRoutingDns" || d === "EmailRouting")) {
    lines.push("- Email routing API unavailable — conflict check skipped");
    return lines.join("\n");
  }
  if (conflicts.length === 0) {
    lines.push("No conflicts detected between email routing DNS requirements and existing TXT records.");
    return lines.join("\n");
  }
  for (const c of conflicts) {
    lines.push(`- ${c.name}: existing="${c.existing_content}" vs routing-requires="${c.routing_requires}"`);
  }
  return lines.join("\n");
}

function buildRemediationSection(plan: RemediationItem[]): string {
  if (plan.length === 0) return "## Remediation Plan\n\nNo remediation actions required.";
  const maxRows = getMaxResults("concise");
  const shown = plan.slice(0, maxRows);
  const rows: Record<string, string>[] = shown.map((r) => ({
    "Priority": String(r.priority),
    "Action": r.action,
    "Record Type": r.record_type,
    "Record Name": r.record_name,
    "Exact Content": r.content.length > 80 ? r.content.slice(0, 77) + "..." : r.content,
    "Rationale": r.rationale.length > 100 ? r.rationale.slice(0, 97) + "..." : r.rationale,
  }));
  return `## Remediation Plan\n\n${formatCSV(["Priority", "Action", "Record Type", "Record Name", "Exact Content", "Rationale"], rows)}`;
}

// ─── Handler ──────────────────────────────────────────────────────

void EmailAuthRemediationInput;

export const emailAuthRemediationHandler = async (
  params: EmailAuthRemediationParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {

  // Step 1a: Fetch zone (CRITICAL, sequential)
  const zoneResponse = await fetchZone(ctx, params.domain_name);
  const zoneResult = zoneResponse?.result;
  if (!zoneResult || zoneResult.length === 0) throw noDataError("DnsRecord", `zone for ${params.domain_name}`);
  const firstZone = zoneResult[0];
  if (!firstZone) throw noDataError("DnsRecord", `zone for ${params.domain_name}`);
  const zone: ZoneInfo = { id: firstZone.id, name: firstZone.name, status: firstZone.status, name_servers: firstZone.name_servers };

  // Step 1b: Parallel fetch of c2, c4, c5
  const [r2, r4, r5] = await Promise.allSettled([
    fetchDnsRecords(ctx, zone.id),
    fetchEmailRouting(ctx, zone.id),
    fetchEmailRoutingDns(ctx, zone.id),
  ]);

  const dnsResponse = r2.status === "fulfilled" ? r2.value : null;
  const routingResponse = r4.status === "fulfilled" ? r4.value : null;
  const routingDnsResponse = r5.status === "fulfilled" ? r5.value : null;
  const degraded: string[] = [];
  if (r2.status === "rejected") { degraded.push("DnsRecord"); throw noDataError("DnsRecord", `DNS records for ${params.domain_name}`); }
  if (r4.status === "rejected") degraded.push("EmailRouting");
  if (r5.status === "rejected") degraded.push("EmailRoutingDns");

  // Step 2: Extract TXT records (t2)
  const allTxtRecords: TxtRecord[] = (dnsResponse?.result ?? [])
    .filter((r) => r.type === "TXT")
    .map((r) => ({ id: r.id, name: r.name, content: r.content, ttl: r.ttl }));

  // Step 3: Group by auth type (t3)
  const spfRecords = allTxtRecords.filter((r) => r.name === params.domain_name && r.content.startsWith("v=spf1"));
  const dmarcRecords = allTxtRecords.filter((r) => r.name === `_dmarc.${params.domain_name}` || r.name === "_dmarc");
  const dkimRecords = allTxtRecords.filter((r) => r.name.includes("._domainkey."));

  // Step 1c: Fetch SPF detail (c3, ENRICHMENT)
  let spfFullContent: string | null = null;
  if (spfRecords.length === 1) {
    const r3 = await fetchSpfDetail(ctx, zone.id, spfRecords[0]!.id);
    spfFullContent = r3?.result?.content ?? null;
  }

  // Step 4: Compute analyses (t4, t5, t6, t7, t8)
  const spfAnalysis = computeSpfAnalysis(spfRecords, spfFullContent);
  const dmarcAnalysis = computeDmarcAnalysis(dmarcRecords, params.domain_name);
  const dkimAnalysis = computeDkimAnalysis(dkimRecords, params.domain_name);
  const routingEnabled = routingResponse?.result?.enabled ?? false;
  const routingConflicts = computeRoutingConflicts(routingDnsResponse?.result ?? null, allTxtRecords, routingEnabled);
  const remediationPlan = buildRemediationPlan(spfAnalysis, dmarcAnalysis, routingConflicts, params.domain_name);

  // Step 5: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const contextLine = `Authentication audit for ${params.domain_name}: ${allTxtRecords.length} TXT records found, ${remediationPlan.length} issues identified`;
  const sections = [
    buildTxtInventorySection(allTxtRecords),
    buildAuthAnalysisSection(spfAnalysis),
    buildDmarcSection(dmarcAnalysis),
    buildDkimSection(dkimAnalysis),
    buildConflictsSection(routingConflicts, degraded),
    buildRemediationSection(remediationPlan),
  ];
  const content = `${contextLine}\n\n${sections.join("\n\n")}`;
  const totalItems = allTxtRecords.length + remediationPlan.length;
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, totalItems, totalItems, 0);

  // Step 6: Hints
  const hints: string[] = [
    "SPF DNS lookup limit per RFC 7208 is 10. Each include:, a:, mx:, redirect=, and exists: mechanism counts as one lookup. Exceeding this limit causes permerror and SPF will fail.",
    "DMARC policy levels: none (monitoring only, no enforcement), quarantine (mark as spam), reject (block delivery). Always deploy with p=none first to monitor impact.",
    "DKIM records are stored at {selector}._domainkey.{domain} as TXT records containing v=DKIM1; k=rsa; p={public_key}. An empty p= value revokes the key.",
    "SPF record must be a single TXT record at the domain root. Multiple SPF records (both starting with v=spf1) cause permerror per RFC 7208 Section 4.5.",
    "Email routing in Cloudflare requires specific MX and TXT records to be published. These may conflict with existing SPF or other authentication records.",
  ];
  if (spfAnalysis.spf_status === "MISSING") {
    hints.push(`No SPF record found for ${params.domain_name}. Without SPF, receiving mail servers cannot verify that senders are authorized, increasing spam classification risk.`);
  }
  if (spfAnalysis.spf_lookup_count > 10) {
    hints.push(`SPF record has ${spfAnalysis.spf_lookup_count} DNS lookups, exceeding the RFC 7208 limit of 10. This causes permerror and SPF checks will fail unconditionally.`);
  }
  if (spfAnalysis.spf_all_qualifier === "+") {
    hints.push("SPF record uses +all which authorizes ALL senders regardless of the mechanism list. This completely negates SPF protection. Replace with -all or ~all.");
  }
  if (dmarcAnalysis.dmarc_status === "MISSING") {
    hints.push(`No DMARC record found at _dmarc.${params.domain_name}. Without DMARC, receiving servers have no policy guidance for SPF/DKIM failures and phishing using your domain is easier.`);
  }
  if (dmarcAnalysis.dmarc_policy === "none") {
    hints.push("DMARC policy is p=none (monitoring only). No email is quarantined or rejected on authentication failure. Review rua= aggregate reports, then escalate to p=quarantine.");
  }
  if (routingConflicts.length > 0) {
    hints.push(`${routingConflicts.length} DNS conflict(s) detected between Cloudflare Email Routing requirements and existing TXT records. Conflicts must be resolved before routing and authentication can coexist.`);
  }
  if (dkimAnalysis.dkim_selectors.length === 0) {
    hints.push(`No DKIM selector records found for ${params.domain_name}. Without DKIM, emails cannot be cryptographically signed and DMARC alignment will depend on SPF alone.`);
  }
  if (spfAnalysis.spf_records.length > 1) {
    hints.push(`Multiple SPF records found (${spfAnalysis.spf_records.length}). RFC 7208 requires exactly one TXT record starting with v=spf1 per domain. Multiple records cause permerror.`);
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};
