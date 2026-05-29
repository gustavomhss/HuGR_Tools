/**
 * Tests for scripts/build-manifests.ts.
 * Run: pnpm exec vitest run scripts/build-manifests.test.ts
 */

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect, beforeAll } from "vitest";

const ROOT = resolve(fileURLToPath(import.meta.url), "../..");
const TSX = resolve(ROOT, "node_modules/.bin/tsx");
const SCRIPT = resolve(ROOT, "scripts/build-manifests.ts");

const PKGS = [
  "apm","aws-ai","aws-audit","aws-backup","aws-batch","aws-cache","aws-cicd-ext",
  "aws-cloudwatch","aws-containers","aws-cost","aws-data","aws-devops","aws-dynamodb",
  "aws-ec2","aws-iam","aws-lambda","aws-management","aws-messaging","aws-ml",
  "aws-network-ext","aws-networking","aws-rds","aws-s3","aws-security","aws-security-ext",
  "aws-storage","aws-streaming","cloudflare","core","dashboards","logs","monitors",
  "pagerduty","sentry","stripe","supabase","vercel",
];

type Manifest = Record<string, unknown>;

function readManifest(pkg: string): Manifest | null {
  const p = join(ROOT, "packages", pkg, "dist", "manifest.json");
  return existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as Manifest) : null;
}

function allKeysSorted(obj: unknown): boolean {
  if (Array.isArray(obj)) return obj.every(allKeysSorted);
  if (obj === null || typeof obj !== "object") return true;
  const keys = Object.keys(obj as Record<string, unknown>);
  return (
    JSON.stringify(keys) === JSON.stringify([...keys].sort()) &&
    Object.values(obj as Record<string, unknown>).every(allKeysSorted)
  );
}

describe("build-manifests", () => {
  beforeAll(() => {
    for (const pkg of PKGS) {
      const p = join(ROOT, "packages", pkg, "dist", "manifest.json");
      if (existsSync(p)) rmSync(p);
    }
    execFileSync(TSX, [SCRIPT], { cwd: ROOT, stdio: "pipe", encoding: "utf8" });
  }, 600_000);

  it("generates manifest.json for all 37 packages", () => {
    for (const pkg of PKGS) {
      expect(existsSync(join(ROOT, "packages", pkg, "dist", "manifest.json")),
        `missing dist/manifest.json for ${pkg}`).toBe(true);
    }
  });

  it("produces deterministic output (stable bytes on second run)", () => {
    const before = readFileSync(join(ROOT, "packages", "cloudflare", "dist", "manifest.json"), "utf8");
    execFileSync(TSX, [SCRIPT], { cwd: ROOT, stdio: "pipe", encoding: "utf8" });
    const after = readFileSync(join(ROOT, "packages", "cloudflare", "dist", "manifest.json"), "utf8");
    expect(before).toBe(after);
  }, 120_000);

  it("manifest shape matches §6.1 contract", () => {
    const m = readManifest("cloudflare")!;
    expect(m.bundle).toBe("cloudflare");
    expect(typeof m.version).toBe("string");
    expect(typeof m.tool_count).toBe("number");
    expect((m.endpoint as Record<string,string>).url).toBe("<populated at deploy time>");
    expect((m.endpoint as Record<string,string>).auth).toBe("bearer");
    expect((m.endpoint as Record<string,string>).scheme).toBe("jsonrpc-2.0");
    expect((m.tools as unknown[]).length).toBe(m.tool_count);
  });

  it("all keys sorted alphabetically at every level", () => {
    for (const pkg of ["cloudflare", "stripe", "apm"]) {
      expect(allKeysSorted(readManifest(pkg)), `unsorted keys in ${pkg}`).toBe(true);
    }
  });

  it("tools sorted alphabetically by name", () => {
    const names = (readManifest("cloudflare")!.tools as Array<{name:string}>).map(t => t.name);
    expect(names).toEqual([...names].sort());
  });

  it("each tool has valid JSON Schema object (no $schema field)", () => {
    const tools = readManifest("cloudflare")!.tools as Array<Record<string, unknown>>;
    for (const t of tools) {
      const s = t.input_schema as Record<string, unknown>;
      expect(s.type).toBe("object");
      expect(s).not.toHaveProperty("$schema");
    }
  });
});
