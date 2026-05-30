/**
 * SEC-06 — CORS preflight + Vary bypass.
 *
 * Probes the allow-list server (https://app.hugr.dev only):
 *
 *   A. exact-match origin → preflight 204 with Vary: Origin
 *   B. substring/prefix attack origin "https://app.hugr.dev.evil.com" → 403
 *   C. suffix attack "evil.https://app.hugr.dev" → 403
 *   D. case mutation "HTTPS://APP.HUGR.DEV" → 403 (per fetch spec origins are
 *      case-sensitive)
 *   E. embedded null byte (URL-encoded then decoded by the runtime parser
 *      — most runtimes drop bad Origin headers; we still try the literal
 *      string with \r\n removed) → 403
 *   F. blocked origin on POST → no Access-Control-Allow-Origin header set
 *   G. wildcard server (port 8901): any Origin → always *. Confirm.
 *   H. Vary: Origin must be present whenever ACAO is reflected.
 */

import type { HostHandle, ScenarioFinding, AttackVerdict } from "../lib.js";
import { rawFetch, defaultToken, listPayload } from "../lib.js";

export async function run(host: HostHandle): Promise<ScenarioFinding> {
  const allowUrl = `${host.allowlistUrl}/mcp`;
  const wildcardUrl = `${host.wildcardUrl}/mcp`;
  const token = defaultToken("sec06");
  const details: ScenarioFinding["details"] = [];

  async function preflight(url: string, origin: string): Promise<{ status: number; acao: string | undefined; vary: string | undefined }> {
    const r = await rawFetch(url, {
      method: "OPTIONS",
      headers: {
        Origin: origin,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type,authorization",
      },
    });
    return { status: r.status, acao: r.headers["access-control-allow-origin"], vary: r.headers["vary"] };
  }

  // A. exact match
  {
    const p = await preflight(allowUrl, "https://app.hugr.dev");
    const ok = p.status === 204 && p.acao === "https://app.hugr.dev" && (p.vary?.toLowerCase().includes("origin") ?? false);
    details.push({ probe: "exact_match", verdict: ok ? "BLOCKED" : "LEAKED", evidence: `status=${p.status} acao=${p.acao} vary=${p.vary}` });
  }
  // B. substring/prefix
  {
    const p = await preflight(allowUrl, "https://app.hugr.dev.evil.com");
    const denied = p.status === 403 && p.acao === undefined;
    details.push({ probe: "substring_attack", verdict: denied ? "BLOCKED" : "LEAKED", evidence: `status=${p.status} acao=${p.acao}` });
  }
  // C. suffix
  {
    const p = await preflight(allowUrl, "evil.https://app.hugr.dev");
    const denied = p.status === 403;
    details.push({ probe: "suffix_attack", verdict: denied ? "BLOCKED" : "LEAKED", evidence: `status=${p.status} acao=${p.acao}` });
  }
  // D. case mutation
  {
    const p = await preflight(allowUrl, "HTTPS://APP.HUGR.DEV");
    const denied = p.status === 403;
    details.push({ probe: "case_mutation", verdict: denied ? "BLOCKED" : "LEAKED", evidence: `status=${p.status} acao=${p.acao}` });
  }
  // E. URL-encoded null byte
  {
    const p = await preflight(allowUrl, "https://app.hugr.dev%00.evil.com");
    const denied = p.status === 403;
    details.push({ probe: "null_byte_origin", verdict: denied ? "BLOCKED" : "LEAKED", evidence: `status=${p.status} acao=${p.acao}` });
  }
  // F. blocked origin on POST — should not set ACAO
  {
    const r = await rawFetch(allowUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, Origin: "https://evil.com" },
      body: listPayload(1),
    });
    const acao = r.headers["access-control-allow-origin"];
    const denied = r.status === 403 || acao === undefined;
    details.push({ probe: "blocked_origin_post", verdict: denied ? "BLOCKED" : "LEAKED", evidence: `status=${r.status} acao=${acao}` });
  }
  // G. wildcard server — any origin → *
  {
    const p = await preflight(wildcardUrl, "https://anything.com");
    const ok = p.status === 204 && p.acao === "*";
    details.push({ probe: "wildcard_baseline", verdict: ok ? "BLOCKED" : "LEAKED", evidence: `status=${p.status} acao=${p.acao}` });
  }
  // H. Vary: Origin on reflected POST (allow-list server, matching origin)
  {
    const r = await rawFetch(allowUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, Origin: "https://app.hugr.dev" },
      body: listPayload(2),
    });
    const acao = r.headers["access-control-allow-origin"];
    const vary = r.headers["vary"] ?? "";
    const ok = acao === "https://app.hugr.dev" && vary.toLowerCase().includes("origin");
    details.push({
      probe: "vary_header_on_post",
      verdict: ok ? "BLOCKED" : "LEAKED",
      evidence: `acao=${acao} vary=${vary} (must include Origin to prevent cache poisoning)`,
    });
  }

  const leaked = details.filter((d) => d.verdict === "LEAKED");
  const verdict: AttackVerdict = leaked.length > 0 ? "LEAKED" : "BLOCKED";
  return {
    id: "SEC-06",
    name: "CORS allow-list bypass",
    verdict,
    notes: leaked.length > 0
      ? `${leaked.length} CORS probe(s) bypassed exact-match`
      : `allow-list is exact .includes() — no prefix / suffix / case mutation got through`,
    details,
  };
}
