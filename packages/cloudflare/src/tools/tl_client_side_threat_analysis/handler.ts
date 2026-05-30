import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient } from "../../adapter/client";
import { ClientSideThreatAnalysisInput } from "./schema.js";
import type {
  ClientSideThreatAnalysisParams,
  ScriptListItem,
  ScriptDetail,
  PolicyItem,
  PageShieldConfig,
  ConnectionObject,
  ConnectionsAnalysis,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";

// ─── Constants ────────────────────────────────────────────────────

const EXFIL_PATTERNS = ["analytics", "track", "pixel", "collect", "beacon"];
const STANDARD_PORTS = new Set(["", "80", "443"]);

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchPageShieldScripts(
  ctx: ToolContext<CloudflareClient>,
  params: ClientSideThreatAnalysisParams,
): Promise<ScriptListItem[]> {
  const queryParams: Record<string, string> = { url: params.script_url };
  if (params.page_url) queryParams.page_url = params.page_url;
  if (params.status) queryParams.status = params.status;
  const resp = await ctx.provider.get<ScriptListItem[]>(`/zones/${params.zone_id}/page_shield/scripts`, queryParams);
  return resp.result ?? [];
}

async function fetchScriptDetails(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
  scriptId: string,
): Promise<ScriptDetail> {
  const resp = await ctx.provider.get<ScriptDetail>(`/zones/${zoneId}/page_shield/scripts/${scriptId}`);
  return resp.result;
}

async function fetchPageShieldPolicies(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<PolicyItem[]> {
  const resp = await ctx.provider.get<PolicyItem[]>(`/zones/${zoneId}/page_shield/policies`);
  return resp.result ?? [];
}

async function fetchPageShieldConfig(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<PageShieldConfig> {
  const resp = await ctx.provider.get<PageShieldConfig>(`/zones/${zoneId}/page_shield`);
  return resp.result;
}

// ─── Filter helpers ───────────────────────────────────────────────

function extractHostname(url: string): string {
  try { return new URL(url).hostname; } catch { return ""; }
}

function filterMatchingScripts(scripts: ScriptListItem[], scriptUrl: string): ScriptListItem[] {
  const targetHostname = extractHostname(scriptUrl);
  const lowerUrl = scriptUrl.toLowerCase();
  return scripts
    .filter(s => {
      const urlMatch = s.url.toLowerCase().includes(lowerUrl);
      const hostnameMatch = targetHostname !== "" && extractHostname(s.url) === targetHostname;
      return urlMatch || hostnameMatch;
    })
    .sort((a, b) => new Date(b.last_seen_at).getTime() - new Date(a.last_seen_at).getTime());
}

// ─── Compute helpers ──────────────────────────────────────────────

function hasExfilPattern(url: string, domain: string): boolean {
  const lowerUrl = url.toLowerCase();
  const lowerDomain = domain.toLowerCase();
  if (EXFIL_PATTERNS.some(p => lowerDomain.includes(p) || lowerUrl.includes(p))) return true;
  try {
    const port = new URL(url).port;
    if (!STANDARD_PORTS.has(port)) return true;
  } catch { /* ignore */ }
  return false;
}

function computeConnectionsAnalysis(
  connectionUrls: string[],
  scriptHostname: string,
): ConnectionsAnalysis {
  const connectionObjects: ConnectionObject[] = connectionUrls.map(url => {
    const domain = extractHostname(url) || url;
    const isExternal = domain !== scriptHostname && !domain.endsWith(".cloudflare.com");
    const exfilFlag = isExternal && hasExfilPattern(url, domain);
    return { url, domain, is_external: isExternal, exfil_flag: exfilFlag };
  });
  const allDomains = new Set(connectionObjects.map(c => c.domain));
  const externalDomains = [...new Set(connectionObjects.filter(c => c.is_external).map(c => c.domain))];
  const potentialExfilDomains = [...new Set(connectionObjects.filter(c => c.exfil_flag).map(c => c.domain))];
  return {
    connectionObjects,
    totalConnections: connectionUrls.length,
    uniqueDomains: allDomains.size,
    externalDomains,
    potentialExfilDomains,
  };
}

function computeThreatClassification(
  script: ScriptDetail,
  potentialExfilDomains: string[],
): { classification: string; recommendation: string } {
  let classification: string;
  if (script.domain_reported_malicious) {
    classification = "MALICIOUS";
  } else if (script.js_integrity_score <= 20) {
    classification = "LIKELY_MALICIOUS";
  } else if (potentialExfilDomains.length > 0 || script.js_integrity_score <= 50) {
    classification = "SUSPICIOUS";
  } else {
    classification = "LIKELY_LEGITIMATE";
  }
  const recommendation =
    classification === "MALICIOUS" || classification === "LIKELY_MALICIOUS"
      ? "BLOCK_IMMEDIATELY"
      : classification === "SUSPICIOUS"
        ? "MONITOR_AND_INVESTIGATE"
        : "NO_ACTION_REQUIRED";
  return { classification, recommendation };
}

// ─── Format helpers ───────────────────────────────────────────────

function formatKvSection(title: string, pairs: Array<[string, string]>): string {
  return `## ${title}\n${pairs.map(([k, v]) => `${k}: ${v}`).join("\n")}`;
}

function formatListSection(title: string, items: string[]): string {
  return items.length > 0
    ? `## ${title}\n${items.map(i => `- ${i}`).join("\n")}`
    : `## ${title}\nNo items found.`;
}

function buildOutputSections(
  params: ClientSideThreatAnalysisParams,
  totalMatched: number,
  script: ScriptDetail,
  shownConnections: ConnectionObject[],
  connAnalysis: ConnectionsAnalysis,
  policies: PolicyItem[],
  psConfig: PageShieldConfig | null,
  classification: string,
  recommendation: string,
  policyGap: boolean,
  psEnabled: boolean,
): string {
  const contextLine = `Analyzing script '${params.script_url}' in zone ${params.zone_id} — ${totalMatched} matching scripts found, ${connAnalysis.totalConnections} outbound connections detected`;

  const threatSection = formatKvSection("Threat Assessment", [
    ["Classification", classification],
    ["Recommendation", recommendation],
    ["Policy Gap", String(policyGap)],
    ["PageShield Enabled", String(psEnabled)],
  ]);

  const scriptSection = formatKvSection("Script Details", [
    ["ID", script.id],
    ["URL", script.url],
    ["Hash", script.hash],
    ["Integrity Score", `${script.js_integrity_score}/100`],
    ["Status", script.status],
    ["First Seen", script.first_seen_at],
    ["Last Seen", script.last_seen_at],
    ["Domain Malicious", String(script.domain_reported_malicious)],
  ]);

  const pagesSection = formatListSection("Affected Pages", script.page_urls ?? []);

  const connRows: Record<string, string>[] = shownConnections.map(c => ({
    "URL": c.url,
    "Domain": c.domain,
    "External": String(c.is_external),
    "Exfil Flag": String(c.exfil_flag),
  }));
  const connTable =
    shownConnections.length > 0
      ? formatCSV(["URL", "Domain", "External", "Exfil Flag"], connRows)
      : "No outbound connections detected.";
  const connSection = `## Outbound Connections\n${connTable}`;

  const policyRows: Record<string, string>[] = policies.map(p => ({
    "Policy ID": p.id,
    "Action": p.action,
    "Expression": p.expression,
    "Enabled": String(p.enabled),
  }));
  const policyTable =
    policyRows.length > 0
      ? formatCSV(["Policy ID", "Action", "Expression", "Enabled"], policyRows)
      : "No blocking policies found for this script domain.";
  const policySection = `## Existing Blocking Policies\n${policyTable}`;

  const configPairs: Array<[string, string]> = psConfig
    ? [
        ["Enabled", String(psConfig.enabled)],
        ["Updated At", psConfig.updated_at],
        ["Use CF Reporting", String(psConfig.use_cloudflare_reporting_endpoint)],
        ["Use Connection URL Path", String(psConfig.use_connection_url_path)],
      ]
    : [["Status", "Configuration unavailable"]];
  const configSection = formatKvSection("Zone PageShield Configuration", configPairs);

  return [contextLine, "", threatSection, "", scriptSection, "", pagesSection, "", connSection, "", policySection, "", configSection].join("\n");
}

function buildHints(
  script: ScriptDetail,
  connAnalysis: ConnectionsAnalysis,
  relevantPolicies: PolicyItem[],
  psEnabled: boolean,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "Script js_integrity_score range: 1 (heavily obfuscated/low integrity) to 100 (clean/high integrity). Scores below 50 warrant investigation.",
    "Script status values: active = detected in the last 7 days, infrequent = not recently detected.",
    "PageShield policies use Cloudflare firewall expression syntax to block or allow scripts on the zone.",
    "domain_reported_malicious = true means the script domain is flagged by Cloudflare threat intelligence feeds.",
  ];

  if (script.domain_reported_malicious) {
    hints.push("Script domain has been flagged as malicious by Cloudflare threat intelligence — immediate blocking is recommended.");
  }
  if (script.js_integrity_score < 20) {
    hints.push(`Very low integrity score (${script.js_integrity_score}/100) indicates heavy obfuscation — strong indicator of malicious or tampered script.`);
  } else if (script.js_integrity_score >= 20 && script.js_integrity_score <= 50) {
    hints.push(`Moderate integrity score (${script.js_integrity_score}/100) — script contains obfuscation patterns that require further investigation before blocking.`);
  }
  if (connAnalysis.potentialExfilDomains.length > 0) {
    hints.push(`${connAnalysis.potentialExfilDomains.length} outbound connection(s) flagged with potential data exfiltration patterns (tracking/beacon/collection endpoints).`);
  }
  if (connAnalysis.totalConnections > 10) {
    hints.push(`${connAnalysis.totalConnections} total outbound connections detected from this script — high connection count may indicate data exfiltration or supply chain compromise activity.`);
  }
  if (relevantPolicies.length === 0) {
    hints.push("No existing PageShield policies target this script domain — a new blocking policy will need to be created to enforce script restriction.");
  }
  if (!psEnabled) {
    hints.push("Zone PageShield policy enforcement is currently disabled — enable it before deploying a blocking policy, otherwise policy actions will not take effect.");
  }
  const pageUrls = script.page_urls ?? [];
  if (pageUrls.some(u => u.includes("checkout") || u.includes("payment") || u.includes("billing"))) {
    hints.push("Suspicious script detected on payment or checkout pages — elevated risk of payment skimming attack (Magecart-style).");
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ──────────────────────────────────────────────────────

export const clientSideThreatAnalysisHandler = async (
  rawParams: ClientSideThreatAnalysisParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as ClientSideThreatAnalysisParams;
  void ClientSideThreatAnalysisInput;

  // Step 1: Fetch c1 (sequential, CRITICAL)
  const allScripts = await fetchPageShieldScripts(ctx, params);

  // t1: Filter by script_url, sort DESC, take primary
  const matchedScripts = filterMatchingScripts(allScripts, params.script_url);
  if (matchedScripts.length === 0) throw noDataError("PageShieldScript", `script ${params.script_url}`);
  const primaryScript = matchedScripts[0];

  // Step 2: Parallel fetch — c2 (CRITICAL, depends on c1), c3 and c4 (ENRICHMENT)
  const [r2, r3, r4] = await Promise.allSettled([
    fetchScriptDetails(ctx, params.zone_id, primaryScript!.id),
    fetchPageShieldPolicies(ctx, params.zone_id),
    fetchPageShieldConfig(ctx, params.zone_id),
  ]);

  if (r2.status === "rejected") throw r2.reason as Error;

  // t2: Extract script details
  const scriptDetails = r2.value;
  const connectionUrls = scriptDetails.connection_urls ?? [];

  // t3: Extract policies, graceful degrade
  const degraded: string[] = [];
  const rawPolicies = r3.status === "fulfilled" ? r3.value : [];
  if (r3.status === "rejected") degraded.push("PageShieldPolicies");

  // c4: Extract zone config, graceful degrade
  const pageShieldConfig = r4.status === "fulfilled" ? r4.value : null;
  if (r4.status === "rejected") degraded.push("PageShieldConfig");

  // t3: Filter policies by script hostname (client-side)
  const scriptHostname = extractHostname(params.script_url);
  const relevantPolicies = rawPolicies.filter(p => p.expression.includes(scriptHostname));

  // t4: Connections analysis
  const connAnalysis = computeConnectionsAnalysis(connectionUrls, scriptHostname);

  // t5: Threat classification
  const { classification, recommendation } = computeThreatClassification(scriptDetails, connAnalysis.potentialExfilDomains);
  const policyGap = relevantPolicies.length === 0;
  const pageshieldEnabled = pageShieldConfig?.enabled ?? false;

  // Step 3: Format output
  const maxConn = getMaxResults("concise");
  const shownConnections = connAnalysis.connectionObjects.slice(0, maxConn);

  const content = buildOutputSections(
    params, matchedScripts.length, scriptDetails, shownConnections,
    connAnalysis, relevantPolicies, pageShieldConfig,
    classification, recommendation, policyGap, pageshieldEnabled,
  );

  const budget = getTokenBudget("concise", ctx.env);
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, connAnalysis.connectionObjects.length, shownConnections.length, 0,
  );

  // Step 4: Hints
  const hints = buildHints(scriptDetails, connAnalysis, relevantPolicies, pageshieldEnabled, degraded);

  return { content: trimmed, hints, pagination };
};
