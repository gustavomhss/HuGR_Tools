/**
 * scripts/security-bench/lib.ts
 *
 * Shared helpers for the security benchmarks: token mint, RPC POST that
 * preserves raw response text + status (so leak detection can grep), child
 * process boot/teardown.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { Buffer } from "node:buffer";
import { resolve } from "node:path";

export interface HostHandle {
  proc: ChildProcess;
  wildcardUrl: string;
  allowlistUrl: string;
  stop(): Promise<void>;
}

export async function startSecurityHost(): Promise<HostHandle> {
  const scriptPath = resolve(new URL(".", import.meta.url).pathname, "security-host.ts");
  const proc = spawn("node", ["--import", "tsx/esm", scriptPath], {
    env: process.env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  await new Promise<void>((resolveReady, rejectReady) => {
    let output = "";
    const timeout = setTimeout(() => rejectReady(new Error("security-host timed out (15s)")), 15_000);
    proc.stdout?.on("data", (chunk: Buffer) => {
      output += chunk.toString();
      if (output.includes("both servers listening")) {
        clearTimeout(timeout);
        resolveReady();
      }
    });
    proc.stderr?.on("data", (chunk: Buffer) => {
      const text = chunk.toString();
      if (text.includes("Error") && !output.includes("both servers listening")) {
        clearTimeout(timeout);
        rejectReady(new Error(`security-host stderr: ${text.slice(0, 800)}`));
      }
    });
    proc.on("exit", (code) => {
      clearTimeout(timeout);
      if (code !== 0 && code !== null && !output.includes("both servers listening")) {
        rejectReady(new Error(`security-host exited with code ${code}`));
      }
    });
  });
  return {
    proc,
    wildcardUrl: "http://127.0.0.1:8901",
    allowlistUrl: "http://127.0.0.1:8902",
    async stop() {
      proc.kill("SIGTERM");
      await new Promise<void>((r) => {
        proc.on("exit", () => r());
        setTimeout(() => { proc.kill("SIGKILL"); r(); }, 2_000);
      });
    },
  };
}

export interface JwtPayload {
  sub: string;
  plan?: unknown;
  scopes?: unknown;
  trial_expires_at?: number | null;
  [k: string]: unknown;
}

export function makeToken(payload: JwtPayload): string {
  return Buffer.from(JSON.stringify(payload)).toString("base64");
}

export function defaultToken(userId = "sec-pro-user"): string {
  return makeToken({ sub: userId, plan: "pro", scopes: ["hugr:tools"], trial_expires_at: null });
}

export interface RawResponse {
  status: number;
  headers: Record<string, string>;
  bodyText: string;
  bodyJson: unknown;
}

export async function rawPost(
  url: string,
  body: string,
  extraHeaders: Record<string, string> = {},
): Promise<RawResponse> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...extraHeaders },
    body,
  });
  const text = await res.text();
  let json: unknown = null;
  try { json = JSON.parse(text); } catch { /* leave null */ }
  const headers: Record<string, string> = {};
  res.headers.forEach((v, k) => { headers[k] = v; });
  return { status: res.status, headers, bodyText: text, bodyJson: json };
}

export async function rawFetch(
  url: string,
  init: RequestInit,
): Promise<RawResponse> {
  const res = await fetch(url, init);
  const text = await res.text();
  let json: unknown = null;
  try { json = JSON.parse(text); } catch { /* leave null */ }
  const headers: Record<string, string> = {};
  res.headers.forEach((v, k) => { headers[k] = v; });
  return { status: res.status, headers, bodyText: text, bodyJson: json };
}

// JSON-RPC helpers ------------------------------------------------------------

export function callPayload(
  id: string | number | null | unknown,
  toolName: string,
  args: unknown,
): string {
  return JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name: toolName, arguments: args } });
}

export function listPayload(id: string | number = 1): string {
  return JSON.stringify({ jsonrpc: "2.0", id, method: "tools/list", params: {} });
}

export function rawPayload(method: unknown, id: unknown, jsonrpc: unknown = "2.0"): string {
  const obj: Record<string, unknown> = { jsonrpc, id, method };
  return JSON.stringify(obj);
}

// Result classification -------------------------------------------------------

export type AttackVerdict = "BLOCKED" | "LEAKED" | "INCONCLUSIVE";

export interface ScenarioFinding {
  id: string;
  name: string;
  verdict: AttackVerdict;
  notes: string;
  details: Array<{ probe: string; verdict: AttackVerdict; evidence: string }>;
}

export function fmtVerdict(v: AttackVerdict): string {
  return v;
}
