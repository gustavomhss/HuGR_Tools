// Shared fixtures for the Vercel incident tool's tests (imported from *.test.ts only).
import { vi } from "vitest";
import { CloudflareEdgeClient, DatadogSignalsClient, InMemoryMemoryStore, parseParams, ToolExecutionError } from "@hugr-datadog/shared/incident";
import type { IncidentResult, MemoryStore } from "@hugr-datadog/shared/incident";
import type { MockFetch } from "@hugr-datadog/shared/incident/testing";
import type { ToolContext } from "@hugr/kernel/tool";
import type { ZodType } from "zod";
import { VercelClient } from "../adapter/client.js";
import type { VercelToolContext } from "./context.js";
import { VercelReader } from "./reader.js";

/** 2026-12-08T18:00:00Z */
export const NOW = Date.UTC(2026, 11, 8, 18, 0, 0);
export const NOW_S = NOW / 1000;
export const at = (hhmm: string): number => {
  const [h, m] = hhmm.split(":").map(Number);
  return Date.UTC(2026, 11, 8, h ?? 0, m ?? 0, 0) / 1000;
};

const VERCEL_TOKEN = "vercel_token_1234567890";
const NO_RETRY = { maxRetries: 0 };

/** Installs `fetch` as globalThis.fetch (restore with vi.unstubAllGlobals in afterEach). */
export function installFetch(fetch: MockFetch): void {
  vi.stubGlobal("fetch", fetch);
}

/** Analysis-core context (what run*() receives). Installs the mock fetch globally. */
export function ctxFor(fetch: MockFetch, opts: { cloudflare?: boolean; datadog?: boolean; memory?: MemoryStore } = {}): VercelToolContext {
  installFetch(fetch);
  return {
    clients: {
      vercel: new VercelReader(new VercelClient({ apiToken: VERCEL_TOKEN })),
      cloudflare: opts.cloudflare !== false ? new CloudflareEdgeClient({ apiToken: "cf_token_1234567890", retry: NO_RETRY }) : undefined,
      datadog: opts.datadog !== false ? new DatadogSignalsClient({ apiKey: "dd_api", appKey: "dd_app", retry: NO_RETRY }) : undefined,
    },
    now: () => NOW,
    memory: opts.memory ?? new InMemoryMemoryStore(),
  };
}

/** Public-handler context: kernel ToolContext with BYOK provider headers (what the Worker passes). */
export function kernelCtx(fetch: MockFetch, opts: { cloudflare?: boolean; datadog?: boolean; userId?: string } = {}): ToolContext<VercelClient> {
  installFetch(fetch);
  const providerHeaders: Record<string, string> = {
    ...(opts.cloudflare !== false ? { "CF-API-TOKEN": "cf_token_1234567890" } : {}),
    ...(opts.datadog !== false ? { "DD-API-KEY": "dd_api_key", "DD-APPLICATION-KEY": "dd_app_key" } : {}),
  };
  return {
    user: { id: opts.userId ?? "user_1", plan: "pro", scopes: [], extras: { providerHeaders } },
    provider: new VercelClient({ apiToken: VERCEL_TOKEN }),
    clock: { now: () => NOW },
  };
}

/** Adapter so core runs read like tool.run(): parses input, converts thrown ToolExecutionError to an isError result. */
export function coreRunner<I>(schema: ZodType<I>, run: (p: I, ctx: VercelToolContext) => Promise<IncidentResult>) {
  return {
    async run(raw: unknown, ctx: VercelToolContext): Promise<IncidentResult & { isError?: boolean }> {
      try {
        return await run(parseParams(schema, raw), ctx);
      } catch (e) {
        if (e instanceof ToolExecutionError) return { isError: true, content: `(${e.code}) ${e.message}`, structured: { error: { code: e.code, message: e.message } } };
        throw e;
      }
    },
  };
}

/** Extracts the <structured>…</structured> JSON from a public ToolResult.content. */
export function structuredOf<T = Record<string, unknown>>(content: string): T {
  const m = /<structured>\n([\s\S]*?)\n<\/structured>/.exec(content);
  if (!m) throw new Error("no <structured> block in content");
  return JSON.parse(m[1] as string) as T;
}
