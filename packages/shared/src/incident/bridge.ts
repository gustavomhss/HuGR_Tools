// Bridge between incident-grade analysis cores and the repo's tool contract
// (ToolContext in → ToolResult {content, hints} out).
//
//  - credentials: Cloudflare / Datadog are BYOK request headers surfaced by hugr-auth in
//    `user.extras.providerHeaders` (CF-API-TOKEN, DD-API-KEY, DD-APPLICATION-KEY, DD-SITE).
//    There is deliberately NO env fallback.
//  - fatal conditions are thrown as ToolExecutionError (the server turns them into isError results).
//  - tests can inject pre-built clients / memory through `ctx.extras`.
import { ToolExecutionError } from "@hugr/kernel/formatter";
import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { ZodType } from "zod";
import { DatadogSignalsClient } from "./app-client.js";
import { CloudflareEdgeClient } from "./edge-client.js";
import { InMemoryMemoryStore } from "./memory.js";
import type { MemoryStore } from "./memory.js";
import type { SkillBlock } from "./skill.js";
import type { IncidentContext, IncidentResult } from "./types.js";

export { ToolExecutionError };

export interface InfraClients {
  cloudflare?: CloudflareEdgeClient | undefined;
  datadog?: DatadogSignalsClient | undefined;
}

/** Test/host hook: `ctx.extras.incident` may carry prebuilt infra clients and a memory store. */
interface IncidentExtras extends InfraClients {
  memory?: MemoryStore;
}

function providerHeaders(ctx: ToolContext<unknown>): Record<string, string> {
  const h = (ctx.user?.extras as { providerHeaders?: Record<string, string> } | undefined)?.providerHeaders;
  return h ?? {};
}

/** Builds the optional Cloudflare/Datadog clients from BYOK headers. A malformed credential degrades (client undefined) instead of failing the tool. */
export function infraClientsFromContext(ctx: ToolContext<unknown>): InfraClients {
  const injected = (ctx.extras as { incident?: IncidentExtras } | undefined)?.incident;
  if (injected && (injected.cloudflare || injected.datadog)) return { cloudflare: injected.cloudflare, datadog: injected.datadog };
  const h = providerHeaders(ctx);
  const attempt = <T>(fn: () => T): T | undefined => {
    try {
      return fn();
    } catch {
      return undefined;
    }
  };
  const cfToken = h["CF-API-TOKEN"];
  const ddApi = h["DD-API-KEY"];
  const ddApp = h["DD-APPLICATION-KEY"];
  return {
    cloudflare: cfToken ? attempt(() => new CloudflareEdgeClient({ apiToken: cfToken })) : undefined,
    datadog: ddApi && ddApp ? attempt(() => new DatadogSignalsClient({ apiKey: ddApi, appKey: ddApp, site: h["DD-SITE"] || undefined })) : undefined,
  };
}

// Isolate-local recurrence memory, namespaced per user so one tenant's incident summaries are never shown to another.
const ISOLATE_MEMORY = new InMemoryMemoryStore();

class ScopedMemory implements MemoryStore {
  constructor(
    private readonly inner: MemoryStore,
    private readonly scope: string,
  ) {}
  get(key: string): ReturnType<MemoryStore["get"]> {
    return this.inner.get(`${this.scope}|${key}`);
  }
  put(key: string, record: Parameters<MemoryStore["put"]>[1]): Promise<void> {
    return this.inner.put(`${this.scope}|${key}`, record);
  }
}

/** Builds the analysis context: clock, per-user recurrence memory and the provider clients. */
export function buildIncidentContext<C>(ctx: ToolContext<unknown>, clients: C): IncidentContext<C> {
  const injected = (ctx.extras as { incident?: IncidentExtras } | undefined)?.incident;
  return {
    clients,
    now: () => ctx.clock?.now() ?? Date.now(),
    memory: injected?.memory ?? new ScopedMemory(ISOLATE_MEMORY, ctx.user?.id ?? "anonymous"),
  };
}

/** Parses raw params with the tool schema; invalid input becomes ToolExecutionError("invalid_params"). */
export function parseParams<T>(schema: ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw ?? {});
  if (parsed.success) return parsed.data;
  const issues = parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
  throw new ToolExecutionError("invalid_params", `Invalid parameters: ${issues.slice(0, 400)}`, "Fix the listed fields and retry; timestamps are epoch SECONDS.");
}

const MAX_ARRAY = 25;
const MAX_STRING = 400;

/** JSON with long arrays/strings truncated so the structured payload stays token-friendly. */
export function compactJson(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) => {
    if (Array.isArray(v) && v.length > MAX_ARRAY) return [...v.slice(0, MAX_ARRAY), `… +${v.length - MAX_ARRAY} more`];
    if (typeof v === "string" && v.length > MAX_STRING) return `${v.slice(0, MAX_STRING)}…`;
    return v;
  });
}

/**
 * Converts an incident result to the repo ToolResult:
 *  content = markdown (decision first, SKILL block last) + fenced JSON `structured` payload,
 *  hints   = triggered next_actions (priority + when → action) and data gaps.
 */
export function toToolResult(result: IncidentResult): ToolResult {
  const { skill, ...rest } = result.structured as { skill: SkillBlock; data_gaps?: Array<{ source: string; reason: string; impact: string }> };
  const hints = skill.next_actions
    .filter((a) => a.triggered)
    .map((a) => `${a.priority} — ${a.action} (when ${a.when})`);
  for (const g of rest.data_gaps ?? []) hints.push(`degraded: ${g.source} ${g.reason} — ${g.impact}`);
  return {
    content: `${result.content}\n\n<structured>\n${compactJson(rest)}\n</structured>`,
    ...(hints.length ? { hints } : {}),
  };
}
