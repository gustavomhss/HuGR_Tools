/**
 * MCP-03: tools/call success path
 *
 * Calls 5 representative tools from the manifest in /packages/cloudflare,
 * mapped to the 3 tools the conformance host actually serves. Per call we
 * verify the success envelope shape: result.content[].type, isError, etc.
 *
 * NOTE: the conformance host registers a representative subset (cf_*).
 * Real AWS / SaaS tools live in other packages and require provider creds;
 * exercising them via integration here is out-of-scope per the spec.
 * The 3 cf_ tools cover all spec-relevant invocation shapes:
 *   - required-only params
 *   - optional+default params
 *   - premium-gated execution
 */

import type { Scenario, ScenarioResult } from "../runner.js";

const VALID_CONTENT_TYPES = new Set(["text", "image", "audio", "resource"]);

interface ToolCase {
  name: string;
  args: Record<string, unknown>;
  origin: string;
}

const CASES: ToolCase[] = [
  { name: "cf_zone_readiness_check", args: { domain_name: "example.com" }, origin: "cloudflare/free" },
  { name: "cf_zone_readiness_check", args: { domain_name: "demo.app", account_id: "acct-123" }, origin: "cloudflare/free w/optional" },
  { name: "cf_alert_policy_audit", args: {}, origin: "cloudflare/free all-optional" },
  { name: "cf_alert_policy_audit", args: { destination_type: "webhook", history_days: 7 }, origin: "cloudflare/free w/values" },
  { name: "cf_dns_incident_triage", args: { domain: "example.com", account_id: "acct-001" }, origin: "cloudflare/premium" },
];

export const scenario: Scenario = {
  id: "MCP-03",
  title: "tools/call success path (5 cases)",
  async run({ host, post }): Promise<ScenarioResult> {
    const findings: string[] = [];
    const checks: Array<{ name: string; pass: boolean; detail?: string }> = [];
    const raw: any = { cases: [] };

    let i = 0;
    for (const c of CASES) {
      i++;
      const res = await post(host.url, {
        jsonrpc: "2.0",
        id: 100 + i,
        method: "tools/call",
        params: { name: c.name, arguments: c.args },
      });

      raw.cases.push({ origin: c.origin, name: c.name, status: res.status, body: res.body });

      const tag = `[${i}] ${c.origin}`;
      checks.push({ name: `${tag}: HTTP 200`, pass: res.status === 200, detail: String(res.status) });
      const result = res.body?.result;
      checks.push({ name: `${tag}: result present`, pass: typeof result === "object" && result !== null });
      checks.push({ name: `${tag}: content is array`, pass: Array.isArray(result?.content) });

      const content: any[] = result?.content ?? [];
      const allValidTypes = content.every((c: any) => typeof c?.type === "string" && VALID_CONTENT_TYPES.has(c.type));
      checks.push({
        name: `${tag}: content[].type is one of {text,image,audio,resource}`,
        pass: allValidTypes,
        detail: content.map((c: any) => c?.type).join(","),
      });

      // For text content the spec requires `text` field.
      const allHaveText = content
        .filter((c: any) => c?.type === "text")
        .every((c: any) => typeof c?.text === "string");
      checks.push({ name: `${tag}: text content has 'text' field`, pass: allHaveText });

      // isError must be a boolean (optional but if present must be bool)
      const isErrOk = result?.isError === undefined || typeof result?.isError === "boolean";
      checks.push({ name: `${tag}: isError is boolean (or absent)`, pass: isErrOk });

      // Catalogue non-spec result fields. Spec result object: { content, isError?, structuredContent?, _meta? }
      const allowedResultFields = new Set(["content", "isError", "structuredContent", "_meta"]);
      const extras = Object.keys(result ?? {}).filter((k) => !allowedResultFields.has(k));
      if (extras.length > 0) {
        findings.push(`tools/call result includes non-spec fields: ${extras.join(", ")}`);
      }
    }

    const pass = checks.every((c) => c.pass);
    return { pass, checks, findings, raw };
  },
};
