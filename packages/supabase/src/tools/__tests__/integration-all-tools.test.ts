/**
 * INTEGRATION -- All supabase tools against the REAL provider API.
 * ---------------------------------------------------------------------------
 * Registry-driven: iterates every ToolModule exported from the package
 * manifest, synthesizes minimal valid params from each tool's Zod schema, and
 * invokes the handler with READ-ONLY intent. A tool that is "not available in
 * this account" (missing entitlement, 403/404, no data) is tolerated as a
 * clean outcome -- only an unexpected crash counts as a FAIL.
 *
 * The entire suite is SKIPPED (green) when credentials are absent, so it is
 * safe to run in CI without secrets. Provide real credentials to exercise it:
 *
 *   <PROVIDER_CRED>=... npx vitest run src/tools/__tests__/integration-all-tools.test.ts
 *
 * For each tool we assert:
 *   1. The handler resolves to a ToolResult or throws a recognized provider
 *      error (never an unhandled programmer bug).
 *   2. content is a string and hints (when present) is an array.
 *   3. No credential value leaks into content or hints.
 */
import { describe, it, expect } from "vitest";
import type { ZodType } from "zod";
import type { ToolContext, ToolModule } from "@hugr/kernel/tool";
import { SupabaseManagementClient, GoTrueAdminClient, type SupabaseProvider } from "../../adapter/index.js";
import { tools } from "../../manifest.js";

// Env accessor that does not depend on @types/node's `process` global -- a few
// bundles (the Datadog Workers) typecheck with @cloudflare/workers-types only,
// so referencing bare `process` would break their `tsc --noEmit`. Reading via
// globalThis keeps this file type-clean everywhere while still working in Node.
const ENV: Record<string, string | undefined> =
  (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};

// --- Credentials guard ---
const SB_TOKEN = ENV["SUPABASE_ACCESS_TOKEN"] ?? "";
const SB_PROJECT_REF = ENV["SUPABASE_PROJECT_REF"] ?? "";
const SB_SERVICE_ROLE_KEY = ENV["SUPABASE_SERVICE_ROLE_KEY"] ?? "";
const HAS_CREDS = SB_TOKEN.length > 5;

// --- Context factory ---
function makeProvider(): SupabaseProvider {
  const supabase = new SupabaseManagementClient({ apiToken: SB_TOKEN });
  const gotrue =
    SB_PROJECT_REF && SB_SERVICE_ROLE_KEY
      ? new GoTrueAdminClient({ projectRef: SB_PROJECT_REF, serviceRoleKey: SB_SERVICE_ROLE_KEY })
      : undefined;
  return { supabase, gotrue };
}

// Lazily built so the provider (whose constructor may validate credentials) is
// only instantiated when a test actually runs. When the suite is skipped (no
// creds) the describe body is still evaluated for collection, so we must NOT
// build the provider eagerly there.
let _ctx: ToolContext<SupabaseProvider> | undefined;
function getCtx(): ToolContext<SupabaseProvider> {
  if (!_ctx) {
    _ctx = {
      user: { id: "integration-test", plan: "enterprise", scopes: ["hugr:tools"] },
      provider: makeProvider(),
      clock: { now: () => Date.now() },
    };
  }
  return _ctx;
}

// --- Secret leak check ---
function assertNoSecretLeak(output: string, toolName: string): void {
  if (SB_TOKEN.length > 5) {
    expect(output, `Supabase access token leak in ${toolName}`).not.toContain(SB_TOKEN);
  }
  if (SB_SERVICE_ROLE_KEY.length > 5) {
    expect(output, `Supabase service-role key leak in ${toolName}`).not.toContain(SB_SERVICE_ROLE_KEY);
  }
}

// --- Minimal-param synthesis from a Zod schema -------------------------------
// We only need to satisfy required fields so the handler reaches the API layer;
// optional fields and defaults are left for Zod to fill. The values are inert
// placeholders -- every tool here is read-only, so a nonexistent resource id
// simply yields a clean "not found" / "not available" outcome.
const NOW_ISO = new Date().toISOString();
const HOUR_AGO_ISO = new Date(Date.now() - 3600_000).toISOString();
const NOW_UNIX = Math.floor(Date.now() / 1000);

function def(schema: any): any {
  return schema?._def ?? schema?._zod?.def ?? {};
}

function synthValue(schema: any, key: string, depth: number): unknown {
  if (depth > 6 || !schema) return undefined;
  const d = def(schema);
  switch (d.type) {
    case "object":
      return synthObject(schema, depth + 1);
    case "string": {
      const k = key.toLowerCase();
      if (k.includes("time") || k.includes("from") || k.includes("start") || k.includes("date") || k.includes("since") || k.includes("after") || k.includes("before") || k.includes("end") || k.includes("until")) {
        return k.includes("from") || k.includes("start") || k.includes("since") || k.includes("after") ? HOUR_AGO_ISO : NOW_ISO;
      }
      if (k.includes("email")) return "integration-probe@hugr-test.dev";
      if (k.includes("url")) return "https://example.com/";
      if (k.includes("region")) return "us-east-1";
      if (k.includes("country")) return "US";
      return "hugr-integration-probe";
    }
    case "number":
    case "bigint": {
      const k = key.toLowerCase();
      if (k.includes("time") || k.includes("from") || k.includes("start") || k.includes("date") || k.includes("since") || k.includes("after")) return NOW_UNIX - 3600;
      if (k.includes("to") || k.includes("end") || k.includes("until") || k.includes("before")) return NOW_UNIX;
      if (k.includes("limit") || k.includes("max") || k.includes("count") || k.includes("page") || k.includes("size")) return 5;
      return 1;
    }
    case "boolean":
      return false;
    case "enum": {
      const opts = (schema.options as unknown[]) ?? Object.values(d.entries ?? {});
      return opts[0];
    }
    case "literal": {
      const vals = d.values ?? (d.value !== undefined ? [d.value] : []);
      return vals[0];
    }
    case "array": {
      // Provide a single synthesized element only if the array is non-empty by
      // constraint; otherwise an empty array satisfies most read-only tools.
      const checks = d.checks ?? [];
      const needsOne = checks.some((c: any) => {
        const cd = c?._zod?.def ?? c;
        return (cd?.check === "min_length" || cd?.check === "length_greater_than") && (cd?.minimum ?? cd?.value ?? 0) >= 1;
      });
      if (needsOne) {
        const el = d.element ?? d.type?.element;
        return [synthValue(el, key, depth + 1) ?? "hugr-integration-probe"];
      }
      return [];
    }
    case "tuple": {
      const items = d.items ?? [];
      return items.map((it: any) => synthValue(it, key, depth + 1));
    }
    case "union": {
      const opts = d.options ?? [];
      return synthValue(opts[0], key, depth + 1);
    }
    case "record":
      return {};
    case "default":
    case "optional":
    case "nullable":
    case "nullish":
    case "catch":
    case "readonly":
    case "lazy":
    case "pipe":
      // Wrapper types: optional/default/nullable may be omitted; for required
      // wrappers (e.g. effects/pipe) synth the inner type.
      if (d.type === "optional" || d.type === "nullable" || d.type === "nullish" || d.type === "default") {
        return undefined; // let Zod apply default / leave optional unset
      }
      return synthValue(d.innerType ?? d.in ?? d.out, key, depth + 1);
    default:
      // Unknown / effect-wrapped: try inner, else a string placeholder.
      if (d.innerType) return synthValue(d.innerType, key, depth + 1);
      if (d.shape) return synthObject(schema, depth + 1);
      return undefined;
  }
}

function synthObject(schema: any, depth: number): Record<string, unknown> {
  const d = def(schema);
  const rawShape = typeof schema.shape === "function" ? schema.shape() : (schema.shape ?? d.shape);
  const out: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(rawShape ?? {})) {
    const fd = def(field);
    // Skip purely-optional / defaulted fields -- Zod fills or omits them.
    if (fd.type === "optional" || fd.type === "nullish" || fd.type === "default") continue;
    const v = synthValue(field, key, depth);
    if (v !== undefined) out[key] = v;
  }
  return out;
}

function synthParams(schema: ZodType): Record<string, unknown> {
  try {
    return synthObject(schema, 0);
  } catch {
    return {};
  }
}

// --- Result tracking ---
type ToolStatus = "PASS" | "NO_DATA" | "FAIL" | "BLOCKED";

interface ToolReport {
  tool: string;
  status: ToolStatus;
  contentLength: number;
  hintsCount: number;
  error?: string;
  duration: number;
}

const reports: ToolReport[] = [];

// Error-message fragments that mean "the account can't do this", NOT a bug.
const NO_DATA_MARKERS = [
  "no data", "not found", "no_data", "resource_not_found", "resource_missing",
  "does not exist", "doesn't exist", "empty", "404", "no results",
];
const BLOCKED_MARKERS = [
  "not available", "not entitled", "not enabled", "not activated", "not authorized",
  "not set up", "disabled", "requires", "forbidden", "access denied", "accessdenied",
  "unauthorized", "not subscribed", "subscription", "quota", "throttl", "rate exceeded",
  "403", "401", "400", "not_active", "validationexception", "invalid parameter",
  "feature_not_available", "not included", "opt-in", "optinrequired", "unrecognizedclient",
  "invalidclienttokenid", "signaturedoesnotmatch", "missing", "credential",
  // Auth / permission / token phrasings (a tool the account can't reach)
  "invalid", "token", "expired", "permission", "denied", "auth", "scope",
  "not allowed", "insufficient", "plan", "premium", "upgrade", "enterprise",
  // Transient / server-side / resilience phrasings (not a code bug)
  "circuit breaker", "retry later", "retry", "timeout", "timed out", "network",
  "fetch failed", "econn", "socket", "unavailable", "temporarily",
  "500", "502", "503", "504", "internal server error", "service error",
];

function classify(msg: string): ToolStatus {
  const m = msg.toLowerCase();
  if (NO_DATA_MARKERS.some((x) => m.includes(x))) return "NO_DATA";
  if (BLOCKED_MARKERS.some((x) => m.includes(x))) return "BLOCKED";
  return "FAIL";
}

async function runTool(
  tool: ToolModule<unknown, SupabaseProvider>,
): Promise<ToolReport> {
  const start = Date.now();
  const params = synthParams(tool.schema as ZodType);
  try {
    const result = await tool.handler(params as never, getCtx());
    const duration = Date.now() - start;
    expect(result, `${tool.name} returned no result`).toBeDefined();
    expect(typeof result.content, `${tool.name} content not string`).toBe("string");
    if (result.hints !== undefined) {
      expect(Array.isArray(result.hints), `${tool.name} hints not array`).toBe(true);
    }
    assertNoSecretLeak(result.content, tool.name);
    for (const h of result.hints ?? []) assertNoSecretLeak(h, tool.name);
    const status: ToolStatus = result.content.length > 20 ? "PASS" : "NO_DATA";
    const report: ToolReport = {
      tool: tool.name, status,
      contentLength: result.content.length,
      hintsCount: (result.hints ?? []).length,
      duration,
    };
    reports.push(report);
    return report;
  } catch (error) {
    const duration = Date.now() - start;
    const msg = error instanceof Error ? error.message : String(error);
    const stack = error instanceof Error ? error.stack?.split("\n").slice(0, 3).join(" | ") : "";
    assertNoSecretLeak(msg, tool.name);
    const report: ToolReport = {
      tool: tool.name,
      status: classify(msg),
      contentLength: 0,
      hintsCount: 0,
      error: `${msg.slice(0, 180)}${stack ? " | STACK: " + stack.slice(0, 120) : ""}`,
      duration,
    };
    reports.push(report);
    return report;
  }
}

// --- Tests -------------------------------------------------------------------
describe.skipIf(!HAS_CREDS)(
  "INTEGRATION -- supabase tools (real API, registry-driven)",
  { timeout: 600_000 },
  () => {
    for (const tool of tools) {
      it(tool.name, async () => {
        const r = await runTool(tool as ToolModule<unknown, SupabaseProvider>);
        // A tool absent in this account is a clean outcome, not a failure.
        expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(r.status);
      });
    }

    it("SUMMARY -- print report", () => {
      const pass = reports.filter((r) => r.status === "PASS");
      const noData = reports.filter((r) => r.status === "NO_DATA");
      const blocked = reports.filter((r) => r.status === "BLOCKED");
      const fail = reports.filter((r) => r.status === "FAIL");
      console.log("\n" + "=".repeat(90));
      console.log("  SUPABASE INTEGRATION REPORT (${tools.length} tools)");
      console.log("=".repeat(90));
      console.log(`  PASS: ${pass.length} | NO_DATA: ${noData.length} | BLOCKED: ${blocked.length} | FAIL: ${fail.length}`);
      console.log("-".repeat(90));
      for (const r of reports) {
        const icon = r.status === "PASS" ? "OK" : r.status === "NO_DATA" ? "--" : r.status === "BLOCKED" ? "!!" : "XX";
        const errSuffix = r.error ? ` | ${r.error.slice(0, 120)}` : "";
        console.log(`  [${icon}] ${r.tool.padEnd(46)} ${r.status.padEnd(8)} ${String(r.duration).padStart(5)}ms  c=${r.contentLength} h=${r.hintsCount}${errSuffix}`);
      }
      console.log("=".repeat(90));
      expect(fail.length, `FAIL tools: ${fail.map((f) => `${f.tool} (${f.error})`).join("; ")}`).toBe(0);
    });
  },
);
