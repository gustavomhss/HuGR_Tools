// scripts/gen-package-readmes.mjs
//
// Generate packages/<pkg>/README.md for every deployable package from authoritative
// sources, resolving the per-package links in the root README index.
//
// Data sources (no values invented):
//   - packages/<pkg>/dist/manifest.json  → tool name/description/premium (run `pnpm build:manifests` first)
//   - packages/<pkg>/src/server.ts        → BYOK provider header(s) (providerTokenHeader / providerHeaders)
//   - README.md per-package table          → one-line surface description
//
// Skips kernel (no provider/manifest) and cloudflare (hand-curated, richer). Idempotent.

import { readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(import.meta.url), "../..");
const PKGS = join(ROOT, "packages");
const SKIP = new Set(["kernel", "cloudflare", "forge", "ci", "shared"]);

// ── 1. Parse the root README per-package table → { pkg: descriptionSurface } ──
const rootReadme = readFileSync(join(ROOT, "README.md"), "utf8");
const descByPkg = {};
for (const line of rootReadme.split("\n")) {
  const m = line.match(/^\|\s*\[([^\]]+)\]\(packages\/[^)]+\)\s*\|\s*([^|]*?)\s*\|\s*(.+?)\s*\|\s*$/);
  if (m) descByPkg[m[1]] = m[3];
}

// ── Provider metadata: display name + per-header "where to get it" hints ──────
const HINTS = {
  "CF-API-TOKEN": "Cloudflare API token (read scope). Cloudflare dashboard → My Profile → API Tokens.",
  "VERCEL-API-TOKEN": "Vercel access token. Vercel dashboard → Account Settings → Tokens.",
  "SENTRY-AUTH-TOKEN": "Sentry auth token. Sentry → Settings → Auth Tokens.",
  "STRIPE-API-KEY": "Stripe secret or restricted key. Stripe dashboard → Developers → API keys.",
  "PAGERDUTY-API-TOKEN": "PagerDuty REST API key. PagerDuty → Integrations → API Access Keys (sent as `Token token=`).",
  "SUPABASE-ACCESS-TOKEN": "Supabase management access token (PAT). Supabase dashboard → Account → Access Tokens.",
  "SUPABASE-PROJECT-REF": "Project ref — only needed by the GoTrue Admin auth tools.",
  "SUPABASE-SERVICE-ROLE-KEY": "Service-role key — only needed by the GoTrue Admin auth tools.",
  "AWS-ACCESS-KEY-ID": "AWS access key ID. Read-only IAM credentials are recommended.",
  "AWS-SECRET-ACCESS-KEY": "AWS secret access key.",
  "AWS-REGION": "AWS region (e.g. `us-east-1`).",
  "AWS-SESSION-TOKEN": "AWS session token, for temporary/STS credentials.",
  "DD-API-KEY": "Datadog API key. Datadog → Organization Settings → API Keys.",
  "DD-APPLICATION-KEY": "Datadog application key. Datadog → Organization Settings → Application Keys.",
  "DD-SITE": "Datadog site; defaults to `datadoghq.com` (e.g. `datadoghq.eu`, `us3.datadoghq.com`).",
};
const OPTIONAL = new Set(["AWS-SESSION-TOKEN", "DD-SITE", "SUPABASE-PROJECT-REF", "SUPABASE-SERVICE-ROLE-KEY"]);

function providerDisplay(headers) {
  const h = headers[0];
  if (h.startsWith("CF-")) return "Cloudflare";
  if (h.startsWith("VERCEL-")) return "Vercel";
  if (h.startsWith("SENTRY-")) return "Sentry";
  if (h.startsWith("STRIPE-")) return "Stripe";
  if (h.startsWith("PAGERDUTY-")) return "PagerDuty";
  if (h.startsWith("SUPABASE-")) return "Supabase";
  if (h.startsWith("AWS-")) return "AWS";
  if (h.startsWith("DD-")) return "Datadog";
  return "the provider";
}

// ── Extract the BYOK header(s) from a package's server.ts ─────────────────────
function byokHeaders(serverSrc) {
  let m = serverSrc.match(/providerTokenHeader:\s*"([^"]+)"/);
  if (m) return [m[1]];
  m = serverSrc.match(/providerHeaders:\s*\[([^\]]+)\]/);
  if (m) return m[1].split(",").map((s) => s.trim().replace(/^"|"$/g, "")).filter(Boolean);
  // identifier form: `providerHeaders: SOME_CONST,` with `const SOME_CONST = [...]`
  m = serverSrc.match(/providerHeaders:\s*([A-Za-z_]\w*)/);
  if (m) {
    const c = serverSrc.match(new RegExp(`const\\s+${m[1]}\\s*=\\s*\\[([^\\]]+)\\]`));
    if (c) return c[1].split(",").map((s) => s.trim().replace(/^"|"$/g, "")).filter(Boolean);
  }
  return [];
}

const trunc = (s) => {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > 78 ? one.slice(0, 75) + "..." : one;
};

// ── Generate ─────────────────────────────────────────────────────────────────
const written = [];
for (const pkg of readdirSync(PKGS).sort()) {
  if (SKIP.has(pkg)) continue;
  const dir = join(PKGS, pkg);
  const manifestPath = join(dir, "dist", "manifest.json");
  const serverPath = join(dir, "src", "server.ts");
  if (!existsSync(manifestPath) || !existsSync(serverPath)) continue;

  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const tools = manifest.tools ?? [];
  const count = manifest.tool_count ?? tools.length;
  const headers = byokHeaders(readFileSync(serverPath, "utf8"));
  if (headers.length === 0) {
    console.error(`  [skip] ${pkg}: could not resolve BYOK headers`);
    continue;
  }

  const provider = providerDisplay(headers);
  let surface = descByPkg[pkg] || "";
  // Avoid "Datadog MCP toolkit — covering Datadog APM" redundancy.
  if (surface.toLowerCase().startsWith(provider.toLowerCase() + " ")) {
    surface = surface.slice(provider.length + 1);
  }
  const tagline = `${provider} MCP toolkit — ${count} tools${surface ? ` covering ${surface}` : ""}.`;

  const required = headers.filter((h) => !OPTIONAL.has(h));
  const optional = headers.filter((h) => OPTIONAL.has(h));
  const primary = required[0];

  const toolRows = tools
    .map((t) => `| \`${t.name}\` | ${trunc(t.description || "")} | ${t.premium ? "premium" : "free"} |`)
    .join("\n");

  const cfgRows = headers
    .map((h) => `| \`${h}\` | per-request HTTP header (BYOK) | ${OPTIONAL.has(h) ? "no" : "yes"} | ${HINTS[h] || ""} |`)
    .join("\n");

  const premium = tools.filter((t) => t.premium).map((t) => t.name);
  const premiumSection =
    premium.length > 0
      ? `Tools marked **premium** require a paid HuGR plan (pro / team / enterprise). Free-tier callers receive a \`plan_required\` error.\n\n` +
        premium.map((n) => `- \`${n}\``).join("\n")
      : `All tools in this package are available to free-tier callers.`;

  const failClosedMsg = required
    .map((h) => `\`${h}\``)
    .join(" / ");

  const md = `# @hugr/${pkg}

${tagline}

## Tools provided (${count})

| Tool | Description | Tier |
|---|---|---|
${toolRows}

> Descriptions are truncated for readability. Consume \`packages/${pkg}/dist/manifest.json\` for the full schema (parameters, descriptions, required scopes).

## Install

Add to your MCP client configuration:

\`\`\`json
{
  "mcpServers": {
    "hugr-${pkg}": {
      "url": "https://hugr-${pkg}.<cf-account>.workers.dev",
      "headers": { "Authorization": "Bearer <your-hugr-token>" }
    }
  }
}
\`\`\`

## Configuration

**Credential model: BYOK (bring-your-own-key).** ${provider} credentials are **not** worker
env vars — each caller sends their own credentials in per-request HTTP headers, and the worker
**fails closed** (\`"Missing ${provider} credentials"\`) when a required header (${failClosedMsg}) is
absent. Nothing is stored on the worker.

| Header | How supplied | Required? | Purpose |
|---|---|---|---|
${cfgRows}
| \`HUGR_DEV_MODE\` | worker env | no | Set to \`"true"\` to bypass HuGR auth for local development only. |

## Premium tools

${premiumSection}

## Development

- \`pnpm test\` — run unit tests
- \`pnpm typecheck\` — TypeScript type check
- \`pnpm dev\` — \`wrangler dev\` local server

## Reference

- Credential model: [\`docs/secrets/CREDENTIALS.md\`](../../docs/secrets/CREDENTIALS.md)
- Architecture: [\`docs/architecture/ADR-001-modular-monolith.md\`](../../docs/architecture/ADR-001-modular-monolith.md)
- Kernel spec: [\`docs/architecture/KERNEL_SPEC.md\`](../../docs/architecture/KERNEL_SPEC.md)
- Deployment: [\`docs/DEPLOYMENT.md\`](../../docs/DEPLOYMENT.md)
`;

  writeFileSync(join(dir, "README.md"), md);
  written.push(`${pkg} (${count} tools, ${primary})`);
}

console.log(`Wrote ${written.length} package READMEs:`);
for (const w of written) console.log("  " + w);
