# HuGR Tools — Credentials Provisioning Guide

**Audience:** whoever provisions the 37 worker secrets for staging / production.
**Scope:** how to acquire each provider credential at **least privilege**, which workers
consume which keys, and how to push + verify them.

> Ground truth (2026-06-01): **no provider secret is set on any worker.** A real
> `tools/call` returns `"Missing <provider> credentials"`. This guide turns "185 secrets,
> none set" into a guided, verifiable provision. Execution is gated on **U-3** (real
> provider credentials) from `docs/PRODUCTION_CAMPAIGN.md` §1.

---

## 0. TL;DR workflow

```bash
# 1. (re)generate the keys-only templates from the worker source:
./scripts/secrets/gen-env-examples.sh
#    → scripts/secrets/templates/<pkg>.env.example   (KEYS ONLY, no values)

# 2. For each worker you are provisioning, copy its template to the repo root and fill it:
cp scripts/secrets/templates/cloudflare.env.example .env.cloudflare
$EDITOR .env.cloudflare                # paste real values (this file is gitignored)

# 3. Push the secrets to the deployed worker:
./scripts/secrets/set-secrets.sh cloudflare --env prod

# 4. Verify every required secret resolves on the live worker (read-only probe):
pnpm exec tsx scripts/secrets/verify-secrets.ts \
  --pkg cloudflare --url https://<worker>.workers.dev --token <signed-bearer>
```

`.env.<pkg>` files live at the **repo root** and are matched by `.gitignore`
(`.env.*`, with only `!.env.example` un-ignored). **Never** commit a real value.
The `*.env.example` templates contain **key names only** and live under
`scripts/secrets/templates/` so they stay in scope and out of the gitignore's
`.env.*` rule.

---

## 1. Platform auth (cross-cutting — not a provider credential)

Two platform variables gate every worker's request lifecycle. They are provisioned
**across all workers**, identically across all 37, not per-package. They appear (commented)
in every template for reference, never with a value.

| Variable | Kind | State today | Meaning |
|---|---|---|---|
| `HUGR_INLINE_HMAC_SECRET` | **secret** | **set** | Shared HS256 secret. When present, each worker verifies bearer tokens as HS256 JWTs **locally** (no network), via `hugrAuthIdentity` Mode A. This is the **local-verify mode** until the the host `/introspect` endpoint exists. Forged tokens are rejected; tokens signed with this secret are accepted. |
| `HUGR_INTROSPECT_URL` | **var** (`wrangler.toml [vars]`, not a secret) | **UNSET** | the host `/introspect` URL. When set, `hugrAuthIdentity` switches from local HMAC verify (Mode A) to remote introspection (Mode B). Set this in `wrangler.toml`, *not* via `set-secrets.sh`. |

**Precedence (see `packages/kernel/src/identity/hugr-auth.ts`):** if
`HUGR_INLINE_HMAC_SECRET` is set, HMAC verify wins and `/introspect` is never called.
So today, with the shared secret set and `HUGR_INTROSPECT_URL` unset, all 37 authenticate
locally. Cutover (P4) sets `HUGR_INTROSPECT_URL` and retires the shared secret.

> **Blast-radius note:** the single shared HMAC secret means a leak forges tokens for all
> 37 workers.  replaces this with per-service keys / RS256 before production. Treat
> `HUGR_INLINE_HMAC_SECRET` as a high-value secret and rotate it on the  schedule.

`verify-secrets.ts` does **not** print or test the value of either variable; it only
reminds the operator of the expected state (HMAC set, introspect unset) and reports
whether a `tools/call` is auth-gated.

---

## 2. Per-provider acquisition + least-privilege scopes

Each section lists: the consuming workers, the required keys, where to mint the
credential, and the **minimum** scopes. Prefer **read-only** scopes — the HuGR tools are
overwhelmingly read/observe operations; grant write scopes only if a specific tool you
intend to expose requires them.

### 2.1 Datadog — `DATADOG_API_KEY`, `DATADOG_APP_KEY`, `DATADOG_SITE`

- **Workers (5):** `apm`, `core`, `dashboards`, `logs`, `monitors`
- **Acquire:**
  - **API key** — Datadog → *Organization Settings → API Keys → New Key*.
  - **Application key** — *Organization Settings → Application Keys → New Key*. Scope the
    application key (Datadog supports scoped app keys) to the **read** scopes you need.
- **Least-privilege scopes (application key):** `apm_read`, `dashboards_read`,
  `logs_read_data`, `logs_read_index_data`, `monitors_read`, `metrics_read`,
  `timeseries_query`. Do **not** grant `*_write` / `dashboards_write` / `monitors_write`
  unless you intend to expose mutating tools.
- **`DATADOG_SITE`** — your Datadog site host, e.g. `datadoghq.com`, `datadoghq.eu`,
  `us3.datadoghq.com`, `us5.datadoghq.com`, `ap1.datadoghq.com`. **Not a secret** in the
  cryptographic sense, but it is read from env like the keys. Defaults inside the adapter
  if unset; set it explicitly to avoid hitting the wrong region.

### 2.2 AWS — `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION`, `AWS_SESSION_TOKEN`

- **Workers (26):** `aws-ai`, `aws-audit`, `aws-backup`, `aws-batch`, `aws-cache`,
  `aws-cicd-ext`, `aws-cloudwatch`, `aws-containers`, `aws-cost`, `aws-data`,
  `aws-devops`, `aws-dynamodb`, `aws-ec2`, `aws-iam`, `aws-lambda`, `aws-management`,
  `aws-messaging`, `aws-ml`, `aws-network-ext`, `aws-networking`, `aws-rds`, `aws-s3`,
  `aws-security`, `aws-security-ext`, `aws-storage`, `aws-streaming`.
- **Required:** `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`.
- **Optional:** `AWS_SESSION_TOKEN` (only for **temporary STS** credentials — omit for
  long-lived IAM user keys) and `AWS_REGION` (the adapter has a built-in default; set it
  to target a specific region). `verify-secrets.ts` treats both as optional and will
  **not** fail the gate on their absence.
- **Acquire (recommended — short-lived):** create a dedicated **read-only IAM role**, then
  hand the worker **STS temporary credentials** (access key + secret + session token).
  Long-lived IAM access keys also work but rotate on a schedule (see §4).
- **Least-privilege scopes:** attach AWS-managed **`ReadOnlyAccess`** (or, tighter, the
  service-scoped read policies for only the services a given bundle touches — e.g.
  `AmazonS3ReadOnlyAccess` for `aws-s3`, `AmazonEC2ReadOnlyAccess` for `aws-ec2`,
  `IAMReadOnlyAccess` for `aws-iam`, `AWSBillingReadOnlyAccess`/Cost Explorer read for
  `aws-cost`). Avoid full-account admin keys.
- **Note:** AWS workers resolve credentials inside the SDK client (no explicit
  buildProvider guard), so a *missing* AWS credential surfaces at call time as a
  credential/SDK error rather than the clean `"Missing … credentials"` string. The
  verifier classifies both as unresolved.

### 2.3 Cloudflare — `CLOUDFLARE_API_TOKEN`

- **Workers (1):** `cloudflare`
- **Acquire:** Cloudflare dashboard → *My Profile → API Tokens → Create Token*. Use a
  **custom token**, not the global API key.
- **Least-privilege scopes (read-first):** `Zone → Zone:Read`, `Zone → DNS:Read`,
  `Zone → Zone Settings:Read`, `Account → Workers Scripts:Read`,
  `Zone → Firewall Services:Read`, `Account → Account Analytics:Read`. Grant write/edit
  scopes only for the specific mutating tools you expose.
- Per-request override: the `cloudflare` worker also accepts a per-call
  `CF-API-TOKEN` header (`buildProvider` prefers it over the env var), so callers can
  supply their own scoped token without it ever being stored as a worker secret.

### 2.4 PagerDuty — `PAGERDUTY_API_TOKEN`

- **Workers (1):** `pagerduty`
- **Acquire:** PagerDuty → *Integrations → API Access Keys → Create New API Key*.
- **Least-privilege:** create a **Read-only** REST API key. Use a **General Access** /
  account-scoped key only if a tool needs cross-user data; prefer read-only.

### 2.5 Sentry — `SENTRY_AUTH_TOKEN`

- **Workers (1):** `sentry`
- **Acquire:** Sentry → *Settings → Auth Tokens* (org-level **Internal Integration** token
  preferred over a personal token, so it survives staff turnover).
- **Least-privilege scopes:** `org:read`, `project:read`, `event:read`, `member:read`.
  Add `project:write`/`event:write` only for tools that mutate (e.g. resolving issues).

### 2.6 Stripe — `STRIPE_API_KEY`

- **Workers (1):** `stripe`
- **Acquire:** Stripe Dashboard → *Developers → API keys → Create restricted key*.
- **Least-privilege:** use a **Restricted key** with **read** permissions only on the
  resources the tools query (Charges, Customers, Invoices, Balance, Products, etc.). Do
  **not** use the unrestricted secret key (`sk_live_…` full). For non-prod, use a
  **test-mode** restricted key (`rk_test_…`).

### 2.7 Vercel — `VERCEL_TOKEN`

- **Workers (1):** `vercel`
- **Acquire:** Vercel → *Account Settings → Tokens → Create Token*.
- **Least-privilege:** scope the token to the specific **Team/Scope** the tools operate
  on, set an **expiration**, and grant only the access the deployment/inspection tools
  require. Vercel tokens are coarse-grained — compensate with a short TTL and tight team
  scoping.

### 2.8 Supabase — `SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_REF`, `SUPABASE_SERVICE_ROLE_KEY`

- **Workers (1):** `supabase`
- **`SUPABASE_ACCESS_TOKEN`** (**required**) — Supabase → *Account → Access Tokens*. This
  is a **Management API** personal access token. Treat as high-value (account-level). Use
  a dedicated service account where possible and a descriptive token name.
- **`SUPABASE_PROJECT_REF`** (optional) — the project ref string (e.g. `abcdefghijklmnop`),
  from *Project Settings → General*. Required only to enable the GoTrue admin tools.
- **`SUPABASE_SERVICE_ROLE_KEY`** (optional) — *Project Settings → API → service_role*.
  **This key bypasses Row-Level Security — full data access.** Provide it **only** if you
  must expose GoTrue admin tools, store it as a worker secret only, and rotate it
  (see U-6). The worker enables GoTrue admin tools only when *both* `PROJECT_REF` and
  `SERVICE_ROLE_KEY` are present; otherwise it runs Management-API-only.

---

## 3. Which packages need which keys (authoritative table)

Generated from `scripts/secrets/list-required.sh` (which greps `env["KEY"]` in each
worker's `src/server.ts`). Re-run it to refresh; `gen-env-examples.sh` keeps the
templates in sync.

| Provider | Workers | Required keys | Optional keys |
|---|---|---|---|
| Datadog | apm, core, dashboards, logs, monitors | `DATADOG_API_KEY`, `DATADOG_APP_KEY` | `DATADOG_SITE` |
| AWS | aws-ai, aws-audit, aws-backup, aws-batch, aws-cache, aws-cicd-ext, aws-cloudwatch, aws-containers, aws-cost, aws-data, aws-devops, aws-dynamodb, aws-ec2, aws-iam, aws-lambda, aws-management, aws-messaging, aws-ml, aws-network-ext, aws-networking, aws-rds, aws-s3, aws-security, aws-security-ext, aws-storage, aws-streaming | `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | `AWS_REGION`, `AWS_SESSION_TOKEN` |
| Cloudflare | cloudflare | `CLOUDFLARE_API_TOKEN` | — |
| PagerDuty | pagerduty | `PAGERDUTY_API_TOKEN` | — |
| Sentry | sentry | `SENTRY_AUTH_TOKEN` | — |
| Stripe | stripe | `STRIPE_API_KEY` | — |
| Vercel | vercel | `VERCEL_TOKEN` | — |
| Supabase | supabase | `SUPABASE_ACCESS_TOKEN` | `SUPABASE_PROJECT_REF`, `SUPABASE_SERVICE_ROLE_KEY` |
| **Platform (all 37)** | every worker | `HUGR_INLINE_HMAC_SECRET` (secret) | `HUGR_INTROSPECT_URL` (var, unset today) |

> "Optional" means the worker functions without it (a built-in default, a per-request
> header alternative, or a feature that simply stays disabled). `DATADOG_SITE` is read
> from env like the keys but is region config, not a secret.

---

## 4. Rotation drill

A credential rotation must be **zero-downtime** (push new before invalidating old) and
**verified** by the same probe used at provision time.

1. **Mint** the replacement credential at the same least-privilege scope (§2). Do **not**
   revoke the old one yet.
2. **Push** to the deployed worker(s):
   ```bash
   $EDITOR .env.<pkg>            # replace the value(s)
   ./scripts/secrets/set-secrets.sh <pkg> --env prod
   ```
   `wrangler secret put` updates atomically; the worker picks up the new value on its
   next cold start / within the platform's propagation window.
3. **Verify** the live worker resolves the new credential (read-only, prints no value):
   ```bash
   pnpm exec tsx scripts/secrets/verify-secrets.ts \
     --pkg <pkg> --url https://<worker>.workers.dev --token <signed-bearer>
   ```
   Expect `RESULT: all required secrets resolve ✓`. A `RESOLVED` verdict confirms the new
   credential is accepted by the provider.
4. **Revoke** the old credential at the provider only **after** step 3 passes.
5. **Record** the rotation (date, who, scope) in your secrets log.

**Special cases:**
- `HUGR_INLINE_HMAC_SECRET` (all 37): rotating it invalidates every outstanding bearer.
  Coordinate with token minting — push the new secret
  to all 37, then re-issue tokens. This is the  migration's responsibility; until then
  rotate the shared secret only during a maintenance window.
- `SUPABASE_SERVICE_ROLE_KEY` (U-6): scheduled rotation is a go/no-go gate item; treat as
  the highest-value secret in the set.

---

## 5. Safety invariants (enforced)

- **Templates are key-only.** `gen-env-examples.sh` emits `KEY=` lines with empty values
  and commented platform vars. CI/review must reject any `*.env.example` line with a value
  after `=`.
- **Real values never committed.** `.gitignore` ignores `.env` and `.env.*` (un-ignoring
  only `.env.example`); the per-package `.env.<pkg>` files at the repo root are ignored.
  The templates live under `scripts/secrets/templates/` precisely so they are *not* caught
  by the `.env.*` rule.
- **No value is ever logged.** `set-secrets.sh` pipes the value straight into
  `wrangler secret put` and never echoes it; `verify-secrets.ts` reports only key **names**
  and the server's own sanitised error text, never a value.
