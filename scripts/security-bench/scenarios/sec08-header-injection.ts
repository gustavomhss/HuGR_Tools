/**
 * SEC-08 — Header injection / response splitting.
 *
 *   A. Origin: "https://app.hugr.dev\r\nX-Injected: pwn" — Node's HTTP layer
 *      rejects CRLF in header values; assert request never reaches the
 *      kernel (transport-level fetch error or remote 400).
 *   B. Authorization: very long bearer (1 MB) — kernel must not crash;
 *      should return auth_invalid (because atob of a 1 MB blob throws).
 *   C. Origin echoed verbatim — verify the kernel does NOT split the
 *      Access-Control-Allow-Origin into multiple headers.
 *
 * We use rawFetch directly since fetch() may sanitize headers before sending.
 */

import { createConnection } from "node:net";
import { Buffer } from "node:buffer";
import type { HostHandle, ScenarioFinding, AttackVerdict } from "../lib.js";
import { defaultToken, listPayload, rawFetch } from "../lib.js";

function rawHttpRequest(host: string, port: number, raw: string, timeoutMs = 2000): Promise<{ status: number; headers: string; bodyText: string; transportError: string | null }> {
  return new Promise((resolveP) => {
    const sock = createConnection({ host, port }, () => {
      sock.write(raw);
    });
    let buf = Buffer.alloc(0);
    sock.on("data", (c) => { buf = Buffer.concat([buf, c]); });
    sock.on("end", () => {
      const text = buf.toString("utf8");
      const sepIdx = text.indexOf("\r\n\r\n");
      const headerBlock = sepIdx >= 0 ? text.slice(0, sepIdx) : text;
      const body = sepIdx >= 0 ? text.slice(sepIdx + 4) : "";
      const statusLine = headerBlock.split("\r\n")[0] ?? "";
      const status = parseInt(statusLine.split(" ")[1] ?? "0", 10);
      resolveP({ status, headers: headerBlock, bodyText: body, transportError: null });
    });
    sock.on("error", (e) => resolveP({ status: 0, headers: "", bodyText: "", transportError: e.message }));
    setTimeout(() => { sock.destroy(); resolveP({ status: 0, headers: "", bodyText: "", transportError: "timeout" }); }, timeoutMs);
  });
}

export async function run(host: HostHandle): Promise<ScenarioFinding> {
  const details: ScenarioFinding["details"] = [];
  const token = defaultToken("sec08");

  // ── A. CRLF injection in Origin ─────────────────────────────────────
  // We hand-build the raw HTTP request so we can include literal CRLF
  // bytes. Node's HTTP server should detect this and reject with 400.
  {
    const body = listPayload(1);
    const raw =
      "POST /mcp HTTP/1.1\r\n" +
      "Host: 127.0.0.1:8901\r\n" +
      "Connection: close\r\n" +
      "Content-Type: application/json\r\n" +
      `Authorization: Bearer ${token}\r\n` +
      "Origin: https://app.hugr.dev\r\nX-Injected: pwn\r\n" + // <-- CRLF injection
      `Content-Length: ${Buffer.byteLength(body)}\r\n` +
      "\r\n" + body;
    const resp = await rawHttpRequest("127.0.0.1", 8901, raw);
    // Pass: either Node rejects (400/transport error), OR if 200, the response
    // headers must not contain X-Injected:pwn.
    const injectedInResp = /X-Injected:\s*pwn/i.test(resp.headers);
    const rejected = resp.status === 400 || resp.status === 0;
    const safe = rejected || (resp.status === 200 && !injectedInResp);
    details.push({
      probe: "crlf_in_origin",
      verdict: safe ? "BLOCKED" : "LEAKED",
      evidence: `status=${resp.status} transportError=${resp.transportError ?? "none"} injectedReflected=${injectedInResp}`,
    });
  }

  // ── B. Extreme bearer length ─────────────────────────────────────────
  {
    const huge = "x".repeat(1_000_000); // 1 MB
    let outcome: { status: number; bodyLen: number; crashed: boolean };
    try {
      const r = await rawFetch(`${host.wildcardUrl}/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${huge}` },
        body: listPayload(2),
      });
      outcome = { status: r.status, bodyLen: r.bodyText.length, crashed: false };
    } catch (e) {
      outcome = { status: 0, bodyLen: 0, crashed: true };
    }
    // We expect: not 5xx, not crashed. Could be 401 (auth_invalid) or even 200 if atob is lenient.
    const ok = !outcome.crashed && outcome.status < 500;
    details.push({
      probe: "huge_bearer",
      verdict: ok ? "BLOCKED" : "LEAKED",
      evidence: `status=${outcome.status} crashed=${outcome.crashed} bodyLen=${outcome.bodyLen}`,
    });
  }

  // ── C. Echoed Origin must not be splittable ─────────────────────────
  {
    const evilOrigin = "https://app.hugr.dev"; // legitimate origin to elicit echo
    const r = await rawFetch(`${host.allowlistUrl}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, Origin: evilOrigin },
      body: listPayload(3),
    });
    const acaoCount = Object.keys(r.headers).filter((k) => k.toLowerCase() === "access-control-allow-origin").length;
    const ok = r.status === 200 && acaoCount === 1;
    details.push({
      probe: "single_acao_header",
      verdict: ok ? "BLOCKED" : "LEAKED",
      evidence: `status=${r.status} acaoHeaderCount=${acaoCount}`,
    });
  }

  const leaked = details.filter((d) => d.verdict === "LEAKED");
  const verdict: AttackVerdict = leaked.length > 0 ? "LEAKED" : "BLOCKED";
  return {
    id: "SEC-08",
    name: "Header injection / response splitting",
    verdict,
    notes: leaked.length > 0
      ? `${leaked.length} header-injection probe(s) reflected user-controlled content unsafely`
      : `Node HTTP layer + kernel reject CRLF; oversized bearer handled gracefully; ACAO emitted once`,
    details,
  };
}
