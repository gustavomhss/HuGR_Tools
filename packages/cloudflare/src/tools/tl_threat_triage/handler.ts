import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient } from "../../adapter/client";
import type {
  ThreatTriageParams,
  EmailDetails,
  DetectionItem,
  UrlScanTask,
  WhoisData,
  TriageReport,
  EmailMessageResponse,
  EmailDetectionsResponse,
  UrlScanResponse,
  WhoisResponse,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchEmailMessage(
  ctx: ToolContext<CloudflareClient>,
  postfixId: string,
): Promise<EmailMessageResponse> {
  return (await ctx.provider.get<unknown>(
    `/accounts/{account_id}/email-security/investigate/${postfixId}`,
    {},
  )) as unknown as EmailMessageResponse;
}

async function fetchEmailDetections(
  ctx: ToolContext<CloudflareClient>,
  postfixId: string,
): Promise<EmailDetectionsResponse> {
  return (await ctx.provider.get<unknown>(
    `/accounts/{account_id}/email-security/investigate/${postfixId}/detections`,
    {},
  )) as unknown as EmailDetectionsResponse;
}

async function fetchUrlScan(
  ctx: ToolContext<CloudflareClient>,
  url: string | undefined,
): Promise<UrlScanResponse> {
  const queryParams: Record<string, string> = { limit: "5" };
  if (url) queryParams.url = url;
  return (await ctx.provider.get<unknown>(
    "/accounts/{account_id}/urlscanner/v2/search", queryParams,
  )) as unknown as UrlScanResponse;
}

async function fetchWhois(
  ctx: ToolContext<CloudflareClient>,
  domain: string,
): Promise<WhoisResponse> {
  return (await ctx.provider.get<unknown>(
    "/accounts/{account_id}/intel/whois", { domain },
  )) as unknown as WhoisResponse;
}

// ─── Compute / Derive helpers ─────────────────────────────────────

function extractDomain(email: string): string {
  const atIdx = email.lastIndexOf("@");
  return atIdx >= 0 ? email.substring(atIdx + 1) : email;
}

function extractEmailDetails(
  result: EmailMessageResponse["result"],
  params: ThreatTriageParams,
): EmailDetails {
  const detectionUrls = result.detections?.url ?? [];
  const scanTargetUrl = params.url ?? detectionUrls[0] ?? null;
  return {
    postfix_id: result.postfix_id,
    from: result.from,
    to: result.to,
    subject: result.subject,
    ts: result.ts,
    final_disposition: result.final_disposition,
    senders: result.senders,
    scanTargetUrl,
  };
}

function computeSeverity(
  detectionList: DetectionItem[],
  urlScanResult: UrlScanTask | null,
): string {
  const emailFlagged = detectionList.length > 0;
  const urlMalicious =
    urlScanResult !== null && urlScanResult.verdicts.overall.malicious === true;
  if (emailFlagged && urlMalicious) return "HIGH";
  if (emailFlagged || urlMalicious) return "MEDIUM";
  return "LOW";
}

// ─── Output helpers ───────────────────────────────────────────────

function buildSummarySection(report: TriageReport): string {
  const lines = [
    "## Investigation Summary",
    `Severity: ${report.severity}`,
    `Message ID: ${report.email.postfix_id}`,
    `From: ${report.email.from}`,
    `To: ${report.email.to.join(", ")}`,
    `Subject: ${report.email.subject}`,
    `Timestamp: ${report.email.ts}`,
    `Final Disposition: ${report.email.final_disposition}`,
    `Active Detections: ${report.detectionCount}`,
    `Scan URL: ${report.scanUrl ?? "N/A"}`,
  ];
  return lines.join("\n");
}

function buildDetectionSection(shown: DetectionItem[]): string {
  const header = "## Email Detection Analysis";
  if (shown.length === 0) return `${header}\n(no active detections)`;
  const rows: Record<string, string>[] = shown.map((d) => ({
    "Detection Name": d.name,
    "Verdict": d.verdict,
    "URL": d.url,
    "Category": d.category,
  }));
  return `${header}\n${formatCSV(
    ["Detection Name", "Verdict", "URL", "Category"],
    rows,
  )}`;
}

function buildUrlScanSection(urlScan: UrlScanTask | null): string {
  const header = "## URL Scan Results";
  if (!urlScan) return `${header}\n(URL scan data unavailable)`;
  const row: Record<string, string> = {
    "Scan Time": urlScan.time,
    "URL": urlScan.url,
    "Malicious": String(urlScan.verdicts.overall.malicious),
    "Score": String(urlScan.verdicts.overall.score),
    "Categories": urlScan.verdicts.overall.categories.join(", "),
  };
  return `${header}\n${formatCSV(
    ["Scan Time", "URL", "Malicious", "Score", "Categories"],
    [row],
  )}`;
}

function buildWhoisSection(whois: WhoisData | null): string {
  const header = "## Domain WHOIS Intelligence";
  if (!whois) return `${header}\n(WHOIS data unavailable)`;
  const lines = [
    header,
    `Domain: ${whois.domain}`,
    `Registrar: ${whois.registrar}`,
    `Registered On: ${whois.registered_on}`,
    `Expires On: ${whois.expires_on}`,
    `Nameservers: ${whois.nameservers.join(", ")}`,
    `Registrant: ${whois.registrant}`,
    `Registrant Org: ${whois.registrant_org}`,
    `Registrant Country: ${whois.registrant_country}`,
    `Registrant Email: ${whois.registrant_email}`,
  ];
  return lines.join("\n");
}

// ─── Handler ──────────────────────────────────────────────────────

export const threatTriageHandler = async (
  rawParams: ThreatTriageParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as ThreatTriageParams;

  // Step 1: Fetch c1 (CRITICAL — sequential)
  const emailResponse = await fetchEmailMessage(ctx, params.postfix_id);
  if (!emailResponse.result) throw noDataError("EmailSecurity", `message ${params.postfix_id}`);

  const emailDetails = extractEmailDetails(emailResponse.result, params);
  const whoisDomain = params.domain ?? extractDomain(emailDetails.from);

  // Step 2: Parallel fetch c2, c3, c4 (all depend on c1)
  const [r2, r3, r4] = await Promise.allSettled([
    fetchEmailDetections(ctx, params.postfix_id),
    fetchUrlScan(ctx, emailDetails.scanTargetUrl ?? undefined),
    fetchWhois(ctx, whoisDomain),
  ]);

  // c2 is CRITICAL — raise on failure
  if (r2.status === "rejected") {
    throw r2.reason instanceof Error ? r2.reason : noDataError("EmailSecurity", "detections");
  }

  // Step 3: Transform — t2, t3, t4
  const detectionList: DetectionItem[] = (r2.value.result ?? []).filter(
    (d) => d.detected === true,
  );

  const urlScanTasks = r3.status === "fulfilled" ? (r3.value.result?.tasks ?? []) : [];
  const sortedTasks = urlScanTasks.slice().sort((a, b) => b.time.localeCompare(a.time));
  const urlScanResult: UrlScanTask | null = sortedTasks[0] ?? null;

  const whoisData: WhoisData | null =
    r4.status === "fulfilled" ? (r4.value.result ?? null) : null;

  const degraded: string[] = [];
  if (r3.status === "rejected") degraded.push("UrlScanner");
  if (r4.status === "rejected") degraded.push("ThreatIntelligence");

  // Steps 4-5: Compute severity and merge report — t5, t6
  const severity = computeSeverity(detectionList, urlScanResult);
  const report: TriageReport = {
    severity,
    email: emailDetails,
    detections: detectionList,
    urlScan: urlScanResult,
    whois: whoisData,
    detectionCount: detectionList.length,
    scanUrl: emailDetails.scanTargetUrl,
  };

  // Step 6: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxDetections = getMaxResults("concise");
  const shownDetections = detectionList.slice(0, maxDetections);
  const total = detectionList.length;

  const contextLine = `Threat triage for message ${params.postfix_id} — severity: ${severity} — ${total} active detection(s)`;
  const sections = [
    buildSummarySection(report),
    buildDetectionSection(shownDetections),
    buildUrlScanSection(urlScanResult),
    buildWhoisSection(whoisData),
  ];
  const rawContent = `${contextLine}\n\n${sections.join("\n\n")}`;

  const { content: trimmed, pagination } = enforceTokenBudget(
    rawContent, budget, total, shownDetections.length, 0);

  // Step 7: Hints
  const hints: string[] = [
    "Email final_disposition values: MALICIOUS, SUSPICIOUS, SPOOF, BULK, SPAM, CLEAN",
    "URL scan verdicts.overall.malicious is true only when the scanner confirms malicious content at the scanned URL",
    "WHOIS registrant and registrant_email fields may be redacted for privacy-protected gTLD domains",
  ];

  if (report.severity === "HIGH") {
    hints.push(
      "HIGH severity: both email detections and URL scan flagged malicious content — immediate containment and recipient quarantine recommended",
    );
  }
  if (report.severity === "MEDIUM" && report.detectionCount > 0 && report.urlScan === null) {
    hints.push(
      `${report.detectionCount} email detection(s) present but no URL scan results found — URL may be newly registered or not yet scanned`,
    );
  }
  if (report.whois === null) {
    hints.push(
      "WHOIS data unavailable for sender domain — domain may be newly registered, privacy-protected, or not yet indexed in threat intelligence",
    );
  }
  if (
    report.detectionCount === 0 &&
    report.urlScan !== null &&
    report.urlScan.verdicts.overall.malicious === true
  ) {
    hints.push(
      "URL scanner flagged malicious content despite zero email detections — email may have bypassed signature-based filters; prioritize URL forensics",
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};
