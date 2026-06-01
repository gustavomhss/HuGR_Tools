/**
 * mint-token — issue HuGR auth tokens for the inline (local-verify) auth modes.
 *
 * The 37 workers verify bearer tokens locally in one of two unforgeable modes
 * (see docs/architecture/AUTH_PROD.md):
 *   - HS256 — shared HMAC secret (the current stopgap; one secret across all 37 workers).
 *   - RS256 — asymmetric; the signer holds the PRIVATE key, workers hold only the
 *             PUBLIC key. This is the prod-grade target that removes the shared-secret
 *             blast radius.
 *
 * This CLI is the SIGNER side. It never runs on a worker. Use it to mint test tokens,
 * to drive smoke/load harnesses, and (RS256) to generate the keypair for migration.
 *
 * Usage (from repo root):
 *
 *   # HS256 — sign with a shared secret
 *   tsx scripts/auth/mint-token.ts --alg HS256 --secret <secret> \
 *       --sub client-123 --plan pro --scopes hugr:tools --ttl 3600
 *
 *   # RS256 — sign with a PKCS#8 private key (PEM file)
 *   tsx scripts/auth/mint-token.ts --alg RS256 --private-key ./private.pem \
 *       --sub client-123 --plan pro --scopes hugr:tools --ttl 3600 --kid key-2026-q2
 *
 *   # RS256 — generate a fresh 2048-bit keypair (writes private.pem + public.pem),
 *   #         then set HUGR_INLINE_RS256_PUBLIC_KEY on the workers from public.pem.
 *   tsx scripts/auth/mint-token.ts gen-keypair --out-dir ./keys
 *
 * The secret / private key may also be supplied via env to keep it out of shell history:
 *   HUGR_INLINE_HMAC_SECRET=<secret>           (HS256)
 *   HUGR_INLINE_RS256_PRIVATE_KEY=<PEM string> (RS256)
 *
 * Output: the compact JWT is printed to stdout (only the token, so it can be captured
 * with `$(...)`); diagnostics go to stderr.
 *
 * NOTE: this is a BUILD-scope tool. It mints tokens against secrets/keys YOU supply; it
 * does not contact any live service. No real credential is embedded.
 */

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

// Import the SAME signing primitives the kernel ships, so a token minted here is
// byte-for-byte what the workers verify. Relative source import (run via tsx),
// matching scripts/load-test/worker-host.ts.
import { signHs256 } from "../../packages/kernel/src/identity/hmac.js";
import { signRs256 } from "../../packages/kernel/src/identity/rs256.js";

// ---------------------------------------------------------------------------
// Tiny arg parser — supports `--flag value`, `--flag=value`, and a leading
// positional subcommand. No external dependency.
// ---------------------------------------------------------------------------

interface Args {
  _: string[];
  [key: string]: string | string[] | undefined;
}

function parseArgs(argv: string[]): Args {
  const args: Args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i]!;
    if (tok.startsWith("--")) {
      const eq = tok.indexOf("=");
      if (eq !== -1) {
        args[tok.slice(2, eq)] = tok.slice(eq + 1);
      } else {
        const next = argv[i + 1];
        if (next === undefined || next.startsWith("--")) {
          args[tok.slice(2)] = "true"; // boolean flag
        } else {
          args[tok.slice(2)] = next;
          i++;
        }
      }
    } else {
      args._.push(tok);
    }
  }
  return args;
}

function getStr(args: Args, key: string): string | undefined {
  const v = args[key];
  return typeof v === "string" ? v : undefined;
}

function die(msg: string): never {
  process.stderr.write(`mint-token: ${msg}\n`);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Keypair generation (RS256 migration helper)
// ---------------------------------------------------------------------------

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return Buffer.from(bin, "binary").toString("base64");
}

function wrapPem(label: string, der: ArrayBuffer): string {
  const b64 = bytesToBase64(new Uint8Array(der));
  const lines = b64.match(/.{1,64}/g)?.join("\n") ?? b64;
  return `-----BEGIN ${label}-----\n${lines}\n-----END ${label}-----\n`;
}

async function genKeypair(outDir: string): Promise<void> {
  const pair = (await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([0x01, 0x00, 0x01]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const spki = (await crypto.subtle.exportKey("spki", pair.publicKey)) as ArrayBuffer;
  const pkcs8 = (await crypto.subtle.exportKey("pkcs8", pair.privateKey)) as ArrayBuffer;

  const dir = resolve(outDir);
  mkdirSync(dir, { recursive: true });
  const privPath = resolve(dir, "private.pem");
  const pubPath = resolve(dir, "public.pem");
  writeFileSync(privPath, wrapPem("PRIVATE KEY", pkcs8), { mode: 0o600 });
  writeFileSync(pubPath, wrapPem("PUBLIC KEY", spki));

  process.stderr.write(
    `mint-token: wrote RSA-2048 keypair\n` +
      `  private (KEEP SECRET — signer only): ${privPath}\n` +
      `  public  (set HUGR_INLINE_RS256_PUBLIC_KEY on workers): ${pubPath}\n`,
  );
}

// ---------------------------------------------------------------------------
// Token payload assembly
// ---------------------------------------------------------------------------

function buildPayload(args: Args): Record<string, unknown> {
  const sub = getStr(args, "sub");
  if (sub === undefined) die("--sub <client-id> is required");

  const payload: Record<string, unknown> = { sub };

  const plan = getStr(args, "plan");
  if (plan !== undefined) payload["plan"] = plan;

  const scopesRaw = getStr(args, "scopes");
  if (scopesRaw !== undefined && scopesRaw.length > 0) {
    payload["scopes"] = scopesRaw.split(",").map((s) => s.trim()).filter(Boolean);
  }

  // ttl (seconds) → exp (unix seconds). Default 1h. `--ttl 0` mints a token with no exp.
  const ttlRaw = getStr(args, "ttl");
  const ttl = ttlRaw === undefined ? 3600 : Number(ttlRaw);
  if (Number.isNaN(ttl)) die("--ttl must be a number of seconds");
  if (ttl > 0) {
    payload["exp"] = Math.floor(Date.now() / 1000) + ttl;
    payload["iat"] = Math.floor(Date.now() / 1000);
  }

  return payload;
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));

  // Subcommand: gen-keypair
  if (args._[0] === "gen-keypair") {
    await genKeypair(getStr(args, "out-dir") ?? "./keys");
    return;
  }

  const alg = (getStr(args, "alg") ?? "HS256").toUpperCase();
  const payload = buildPayload(args);

  if (alg === "HS256") {
    const secret = getStr(args, "secret") ?? process.env["HUGR_INLINE_HMAC_SECRET"];
    if (secret === undefined || secret.length === 0) {
      die("HS256 requires --secret <secret> or HUGR_INLINE_HMAC_SECRET");
    }
    const token = await signHs256(payload, secret);
    process.stdout.write(token + "\n");
    return;
  }

  if (alg === "RS256") {
    // Private key from a PEM file (--private-key) or directly from env (PEM string).
    const keyPath = getStr(args, "private-key");
    let privatePem: string | undefined;
    if (keyPath !== undefined) {
      try {
        privatePem = readFileSync(resolve(keyPath), "utf8");
      } catch {
        die(`could not read private key file: ${keyPath}`);
      }
    } else {
      privatePem = process.env["HUGR_INLINE_RS256_PRIVATE_KEY"];
    }
    if (privatePem === undefined || privatePem.length === 0) {
      die("RS256 requires --private-key <pkcs8.pem> or HUGR_INLINE_RS256_PRIVATE_KEY");
    }
    const kid = getStr(args, "kid");
    const token = await signRs256(payload, privatePem, kid);
    process.stdout.write(token + "\n");
    return;
  }

  die(`unknown --alg "${alg}" (expected HS256 or RS256)`);
}

main().catch((err: unknown) => {
  process.stderr.write(`mint-token: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
