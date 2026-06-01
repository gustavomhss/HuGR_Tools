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

  // required_scope assertions
  it("every tool has required_scope starting with hugr:toolkits:read", () => {
    for (const pkg of PKGS) {
      const tools = readManifest(pkg)!.tools as Array<Record<string, unknown>>;
      for (const t of tools) {
        const scopes = t.required_scope as string[];
        expect(scopes, `${pkg}/${t.name} missing required_scope`).toBeDefined();
        expect(scopes[0], `${pkg}/${t.name} first scope not read`).toBe("hugr:toolkits:read");
      }
    }
  });

  it("cloudflare premium tool has all 3 required scopes", () => {
    const tools = readManifest("cloudflare")!.tools as Array<Record<string, unknown>>;
    const premiumTool = tools.find(t => t.premium === true);
    expect(premiumTool, "no premium tool found in cloudflare").toBeDefined();
    const scopes = premiumTool!.required_scope as string[];
    expect(scopes).toContain("hugr:toolkits:read");
    expect(scopes).toContain("hugr:toolkits:provider:cloudflare");
    expect(scopes).toContain("hugr:toolkits:premium");
  });

  it("cloudflare free tool has only 2 scopes (no premium)", () => {
    const tools = readManifest("cloudflare")!.tools as Array<Record<string, unknown>>;
    const freeTool = tools.find(t => t.premium === false);
    expect(freeTool).toBeDefined();
    const scopes = freeTool!.required_scope as string[];
    expect(scopes).toHaveLength(2);
    expect(scopes).not.toContain("hugr:toolkits:premium");
    expect(scopes).toContain("hugr:toolkits:provider:cloudflare");
  });

  it("apm (datadog family) tools get hugr:toolkits:provider:datadog scope", () => {
    const tools = readManifest("apm")!.tools as Array<Record<string, unknown>>;
    for (const t of tools) {
      expect((t.required_scope as string[]), `apm tool ${t.name} missing datadog scope`)
        .toContain("hugr:toolkits:provider:datadog");
    }
  });

  it("stripe tools get hugr:toolkits:provider:stripe scope", () => {
    const tools = readManifest("stripe")!.tools as Array<Record<string, unknown>>;
    for (const t of tools) {
      expect((t.required_scope as string[]), `stripe tool ${t.name} missing stripe scope`)
        .toContain("hugr:toolkits:provider:stripe");
    }
  });

  it("aws-s3 tools get hugr:toolkits:provider:aws scope (monolithic)", () => {
    const tools = readManifest("aws-s3")!.tools as Array<Record<string, unknown>>;
    for (const t of tools) {
      expect((t.required_scope as string[]), `aws-s3 tool ${t.name} missing aws scope`)
        .toContain("hugr:toolkits:provider:aws");
    }
  });

  it("required_scope arrays are deterministic (stable on second run)", () => {
    const before = (readManifest("cloudflare")!.tools as Array<Record<string, unknown>>)
      .map(t => (t.required_scope as string[]).join(","));
    execFileSync(TSX, [SCRIPT], { cwd: ROOT, stdio: "pipe", encoding: "utf8" });
    const after = (readManifest("cloudflare")!.tools as Array<Record<string, unknown>>)
      .map(t => (t.required_scope as string[]).join(","));
    expect(before).toEqual(after);
  }, 120_000);

  // provenance assertions
  it("every manifest has a provenance field with repo and commit", () => {
    for (const pkg of PKGS) {
      const m = readManifest(pkg)! as Record<string, unknown>;
      const prov = m.provenance as Record<string, string>;
      expect(prov, `${pkg} missing provenance`).toBeDefined();
      expect(prov.repo, `${pkg} provenance.repo missing`).toBe("hugr-toolkits");
      expect(typeof prov.commit, `${pkg} provenance.commit not a string`).toBe("string");
      expect(prov.commit.length, `${pkg} provenance.commit empty`).toBeGreaterThan(0);
    }
  });

  it("all manifests share the same commit SHA (derived once)", () => {
    const commits = PKGS.map(pkg => {
      const m = readManifest(pkg)! as Record<string, unknown>;
      return (m.provenance as Record<string, string>).commit;
    });
    const unique = new Set(commits);
    expect(unique.size).toBe(1);
  });

  // prod endpoint URL parameterization via HUGR_PROD_BASE.
  describe("HUGR_PROD_BASE prod endpoint URLs", () => {
    function endpointUrl(pkg: string): string {
      return (readManifest(pkg)!.endpoint as Record<string, string>).url;
    }

    it("template form ({bundle}) substitutes the package name per bundle", () => {
      execFileSync(TSX, [SCRIPT], {
        cwd: ROOT,
        stdio: "pipe",
        encoding: "utf8",
        env: { ...process.env, HUGR_PROD_BASE: "https://hugr-{bundle}.example.workers.dev/mcp" },
      });
      expect(endpointUrl("cloudflare")).toBe("https://hugr-cloudflare.example.workers.dev/mcp");
      expect(endpointUrl("aws-s3")).toBe("https://hugr-aws-s3.example.workers.dev/mcp");
    });

    it("path form appends /<bundle> and normalizes a trailing slash", () => {
      execFileSync(TSX, [SCRIPT], {
        cwd: ROOT,
        stdio: "pipe",
        encoding: "utf8",
        env: { ...process.env, HUGR_PROD_BASE: "https://mcp.example.dev/" },
      });
      expect(endpointUrl("cloudflare")).toBe("https://mcp.example.dev/cloudflare");
      expect(endpointUrl("stripe")).toBe("https://mcp.example.dev/stripe");
    });

    it("falls back to the deploy-time placeholder when unset", () => {
      // Re-run without HUGR_PROD_BASE to restore the default placeholder.
      const env = { ...process.env };
      delete (env as Record<string, string | undefined>).HUGR_PROD_BASE;
      execFileSync(TSX, [SCRIPT], { cwd: ROOT, stdio: "pipe", encoding: "utf8", env });
      expect(endpointUrl("cloudflare")).toBe("<populated at deploy time>");
    });
  });
});
