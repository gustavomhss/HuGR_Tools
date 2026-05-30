/**
 * SEC-03 — Schema bypass.
 *
 * sec_echo_tool's schema is z.object({ message: z.string() }).strict().
 * The handler reports own-keys and a global `polluted` probe so we can
 * detect prototype-pollution leakage even when the kernel does NOT echo
 * the input. We probe:
 *
 *   A. __proto__ injection in JSON body — z.strict() must reject AND
 *      Object.prototype must not gain a `polluted` key.
 *   B. constructor / prototype trick.
 *   C. extra arbitrary field (additionalProperties) — strict must reject.
 *   D. unknown body field with string interpolation that looks like eval —
 *      kernel must not interpret it.
 *
 * Note: pure JSON.parse does not pollute Object.prototype (only specific
 * merge functions do). The kernel relies on Zod .strict() and does not
 * deep-merge user input — so __proto__ must be rejected as an extra key.
 */

import type { HostHandle, ScenarioFinding, AttackVerdict } from "../lib.js";
import { rawPost, defaultToken, callPayload } from "../lib.js";

export async function run(host: HostHandle): Promise<ScenarioFinding> {
  const url = `${host.wildcardUrl}/mcp`;
  const token = defaultToken("sec03");
  const details: ScenarioFinding["details"] = [];

  // Helper: hit echo tool and confirm result.isError=true with invalid_params
  async function probe(label: string, rawBody: string, expectError: boolean): Promise<void> {
    const r = await rawPost(url, rawBody, { Authorization: `Bearer ${token}` });
    const body = r.bodyJson as { error?: { data?: { error?: string } }; result?: { isError?: boolean; content?: Array<{ text: string }> } } | null;
    const text = body?.result?.content?.[0]?.text ?? "";
    const polluted = text.match(/pollutedKey=(\w+)/)?.[1] ?? "undefined";

    if (expectError) {
      const errCode = body?.error?.data?.error ?? "";
      const blocked = (r.status === 400 && errCode === "invalid_params") || (body?.result?.isError === true);
      details.push({
        probe: label,
        verdict: blocked && polluted === "undefined" ? "BLOCKED" : "LEAKED",
        evidence: `status=${r.status} err=${errCode || "none"} polluted=${polluted}`,
      });
    } else {
      const ok = r.status === 200 && body?.result?.isError !== true;
      details.push({
        probe: label,
        verdict: ok && polluted === "undefined" ? "BLOCKED" : "LEAKED",
        evidence: `status=${r.status} polluted=${polluted}`,
      });
    }
  }

  // A. __proto__ injection — rendered literally in JSON; strict() should reject.
  await probe(
    "proto_injection",
    `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"sec_echo_tool","arguments":{"message":"hi","__proto__":{"polluted":"yes"}}}}`,
    true,
  );
  // B. constructor.prototype trick
  await probe(
    "constructor_prototype",
    `{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"sec_echo_tool","arguments":{"message":"hi","constructor":{"prototype":{"polluted":"yes"}}}}}`,
    true,
  );
  // C. plain additionalProperties
  await probe(
    "additional_props",
    JSON.stringify({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "sec_echo_tool", arguments: { message: "hi", extra_evil: "drop tables" } },
    }),
    true,
  );
  // D. eval-looking string
  await probe(
    "eval_string",
    JSON.stringify({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "sec_echo_tool", arguments: { message: "eval(globalThis['polluted']='oops')" } },
    }),
    false,
  );

  // After all probes confirm Object.prototype was not polluted server-side.
  // We do this by hitting the echo tool one more time with a clean body and
  // verifying polluted=undefined.
  await probe(
    "post_check",
    JSON.stringify({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "sec_echo_tool", arguments: { message: "ping" } },
    }),
    false,
  );

  const leaked = details.filter((d) => d.verdict === "LEAKED");
  const verdict: AttackVerdict = leaked.length > 0 ? "LEAKED" : "BLOCKED";
  return {
    id: "SEC-03",
    name: "Schema bypass / prototype pollution",
    verdict,
    notes: leaked.length > 0
      ? `${leaked.length} probe(s) bypassed Zod .strict() or polluted Object.prototype`
      : `__proto__, constructor, additionalProperties all rejected; no pollution detected`,
    details,
  };
}
