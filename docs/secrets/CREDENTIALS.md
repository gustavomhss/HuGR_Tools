# HuGR Tools — Credentials Guide (BYOK)

**Audience:** callers (and operators advising them) who need to acquire each provider
credential at **least privilege**, plus whoever provisions the toolkit's own **platform
auth** config on the 37 workers.
**Scope:** the BYOK credential model, how to acquire each provider credential at least
privilege, which workers consume which credentials, and which header carries each.

> **Credential model: BYOK (bring-your-own-key).** No provider secret is — or ever will be —
> set on any worker. Every worker reads the **caller's** provider credentials from
> **per-request HTTP headers** and **fails closed** (`"Missing <provider> credentials"`) when
> a required header is absent. This is a multi-tenant requirement: a worker-stored provider
> key would serve the *your* provider data to every user. The only worker-stored
> secrets are the toolkit's own platform-auth values in §1 (`HUGR_INLINE_HMAC_SECRET` /
> `HUGR_INTROSPECT_URL`) — never a provider key. See
> `docs/architecture/WALLET_ROUTING.md` for the mechanism (kernel `hugrAuthIdentity` +
> `buildProvider`).

---

## 0. TL;DR — there is nothing to "provision" per provider on the worker

Provider credentials are **not** pushed to workers. The caller acquires a least-privilege
credential (per §2) and sends it on each request in the provider's header (per §3). To
verify a deployed worker is wired correctly, send a real `tools/call` with the header set:

```bash
# Pass the caller's own credential in the provider header. Nothing is stored on the worker.
curl -s https://<worker>.workers.dev/mcp \
  -H "Authorization: Bearer <signed-hugr-bearer>" \
  -H "CF-API-TOKEN: <caller-cloudflare-token>" \
  -d '{"jsonrpc":"2.0","id":"1","method":"tools/call","params":{"name":"<tool>","arguments":{...}}}'
# Omit the CF-API-TOKEN header and the same call fails closed: "Missing Cloudflare credentials".
```

Smoke runs pass the credential the same way — via header (`HUGR_SMOKE_PROVIDER_TOKEN` +
`HUGR_SMOKE_PROVIDER_HEADER`, or `HUGR_SMOKE_PROVIDER_HEADERS` for multi-credential
providers), never as a worker secret. See `scripts/smoke/README.md`.

The only files you fill with real values are for the toolkit's **platform auth** (§1), not
provider keys.

---

## 1. Platform auth (cross-cutting — the toolkit's own auth, not a provider credential)

Two platform variables gate every worker's request lifecycle. **These are the only
worker-stored auth values** — they are the toolkit's own bearer-verification config, wholly
unrelated to provider BYOK. They are provisioned **across all workers**, identically across all
37, not per-package.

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

Neither variable is a provider credential, and neither is ever printed; tooling that checks
them reports only the expected state (HMAC set, introspect unset) and whether a `tools/call`
is auth-gated — never a value.

---

## 2. Per-provider acquisition + least-privilege scopes

Each section lists: the consuming workers, the **request header(s)** that carry the
credential, where to mint it, and the **minimum** scopes. The caller sends these headers on
every request; nothing is stored on the worker. Prefer **read-only** scopes — the HuGR tools
are overwhelmingly read/observe operations; grant write scopes only if a specific tool you
intend to call requires them.

### 2.1 Datadog — headers `DD-API-KEY`, `DD-APPLICATION-KEY`, `DD-SITE`

- **Workers (5):** `apm`, `core`, `dashboards`, `logs`, `monitors`
- **Headers:** `DD-API-KEY` + `DD-APPLICATION-KEY` (both required), `DD-SITE` (optional).
- **Acquire:**
  - **API key** — Datadog → *Organization Settings → API Keys → New Key*.
  - **Application key** — *Organization Settings → Application Keys → New Key*. Scope the
    application key (Datadog supports scoped app keys) to the **read** scopes you need.
- **Least-privilege scopes (application key):** `apm_read`, `dashboards_read`,
  `logs_read_data`, `logs_read_index_data`, `monitors_read`, `metrics_read`,
  `timeseries_query`. Do **not** grant `*_write` / `dashboards_write` / `monitors_write`
  unless you intend to call mutating tools.
- **`DD-SITE`** — your Datadog site host, e.g. `datadoghq.com`, `datadoghq.eu`,
  `us3.datadoghq.com`, `us5.datadoghq.com`, `ap1.datadoghq.com`. Sent per-request like the
  keys; defaults inside the adapter if the header is absent. Set it explicitly to avoid
  hitting the wrong region.

### 2.2 AWS — headers `AWS-ACCESS-KEY-ID`, `AWS-SECRET-ACCESS-KEY`, `AWS-REGION`, `AWS-SESSION-TOKEN`

- **Workers (26):** `aws-ai`, `aws-audit`, `aws-backup`, `aws-batch`, `aws-cache`,
  `aws-cicd-ext`, `aws-cloudwatch`, `aws-containers`, `aws-cost`, `aws-data`,
  `aws-devops`, `aws-dynamodb`, `aws-ec2`, `aws-iam`, `aws-lambda`, `aws-management`,
  `aws-messaging`, `aws-ml`, `aws-network-ext`, `aws-networking`, `aws-rds`, `aws-s3`,
  `aws-security`, `aws-security-ext`, `aws-storage`, `aws-streaming`.
- **Headers (required):** `AWS-ACCESS-KEY-ID`, `AWS-SECRET-ACCESS-KEY`, `AWS-REGION`.
- **Header (optional):** `AWS-SESSION-TOKEN` — only for **temporary STS** credentials; omit
  for long-lived IAM user keys.
- **Acquire (recommended — short-lived):** create a dedicated **read-only IAM role**, then
  send the worker **STS temporary credentials** (access key + secret + session token).
  Long-lived IAM access keys also work but rotate on a schedule (see §4).
- **Least-privilege scopes:** attach AWS-managed **`ReadOnlyAccess`** (or, tighter, the
  service-scoped read policies for only the services a given bundle touches — e.g.
  `AmazonS3ReadOnlyAccess` for `aws-s3`, `AmazonEC2ReadOnlyAccess` for `aws-ec2`,
  `IAMReadOnlyAccess` for `aws-iam`, `AWSBillingReadOnlyAccess`/Cost Explorer read for
  `aws-cost`). Avoid full-account admin keys.
- **Note:** the AWS workers take credentials **only** from these per-request headers — there
  is no SDK default-credential-chain fallback. A missing required header fails closed.

### 2.3 Cloudflare — header `CF-API-TOKEN`

- **Workers (1):** `cloudflare`
- **Header:** `CF-API-TOKEN` (required).
- **Acquire:** Cloudflare dashboard → *My Profile → API Tokens → Create Token*. Use a
  **custom token**, not the global API key.
- **Least-privilege scopes (read-first):** `Zone → Zone:Read`, `Zone → DNS:Read`,
  `Zone → Zone Settings:Read`, `Account → Workers Scripts:Read`,
  `Zone → Firewall Services:Read`, `Account → Account Analytics:Read`. Grant write/edit
  scopes only for the specific mutating tools you call. Each caller supplies their own
  scoped token; it is never stored as a worker secret.

### 2.4 PagerDuty — header `PAGERDUTY-API-TOKEN`

- **Workers (1):** `pagerduty`
- **Header:** `PAGERDUTY-API-TOKEN` (required). PagerDuty auth is sent upstream as
  `Authorization: Token token=…`, not Bearer.
- **Acquire:** PagerDuty → *Integrations → API Access Keys → Create New API Key*.
- **Least-privilege:** create a **Read-only** REST API key. Use a **General Access** /
  account-scoped key only if a tool needs cross-user data; prefer read-only.

### 2.5 Sentry — header `SENTRY-AUTH-TOKEN`

- **Workers (1):** `sentry`
- **Header:** `SENTRY-AUTH-TOKEN` (required).
- **Acquire:** Sentry → *Settings → Auth Tokens* (org-level **Internal Integration** token
  preferred over a personal token, so it survives staff turnover).
- **Least-privilege scopes:** `org:read`, `project:read`, `event:read`, `member:read`.
  Add `project:write`/`event:write` only for tools that mutate (e.g. resolving issues).

### 2.6 Stripe — header `STRIPE-API-KEY`

- **Workers (1):** `stripe`
- **Header:** `STRIPE-API-KEY` (required).
- **Acquire:** Stripe Dashboard → *Developers → API keys → Create restricted key*.
- **Least-privilege:** use a **Restricted key** with **read** permissions only on the
  resources the tools query (Charges, Customers, Invoices, Balance, Products, etc.). Do
  **not** use the unrestricted secret key (`sk_live_…` full). For non-prod, use a
  **test-mode** restricted key (`rk_test_…`).

### 2.7 Vercel — header `VERCEL-API-TOKEN`

- **Workers (1):** `vercel`
- **Header:** `VERCEL-API-TOKEN` (required).
- **Acquire:** Vercel → *Account Settings → Tokens → Create Token*.
- **Least-privilege:** scope the token to the specific **Team/Scope** the tools operate
  on, set an **expiration**, and grant only the access the deployment/inspection tools
  require. Vercel tokens are coarse-grained — compensate with a short TTL and tight team
  scoping.

### 2.8 Supabase — headers `SUPABASE-ACCESS-TOKEN`, `SUPABASE-PROJECT-REF`, `SUPABASE-SERVICE-ROLE-KEY`

- **Workers (1):** `supabase`
- **`SUPABASE-ACCESS-TOKEN`** (**required**) — Supabase → *Account → Access Tokens*. This
  is a **Management API** personal access token. Treat as high-value (account-level). Use
  a dedicated service account where possible and a descriptive token name.
- **`SUPABASE-PROJECT-REF`** (optional) — the project ref string (e.g. `abcdefghijklmnop`),
  from *Project Settings → General*. Required only to enable the GoTrue admin tools.
- **`SUPABASE-SERVICE-ROLE-KEY`** (optional) — *Project Settings → API → service_role*.
  **This key bypasses Row-Level Security — full data access.** Send it **only** if you must
  call GoTrue admin tools, and rotate it (see U-6). The worker enables GoTrue admin tools
  only when *both* the project-ref and service-role headers are present; otherwise it runs
  Management-API-only. Because it is BYOK, this high-value key is never stored on the
  worker — each caller supplies (and rotates) their own.

---

## 3. Which workers read which credentials, and the header that carries each (authoritative table)

These are **request headers**, supplied by the caller per request — not worker secrets.

| Provider | Workers | Required header(s) | Optional header(s) |
|---|---|---|---|
| Datadog | apm, core, dashboards, logs, monitors | `DD-API-KEY`, `DD-APPLICATION-KEY` | `DD-SITE` |
| AWS | aws-ai, aws-audit, aws-backup, aws-batch, aws-cache, aws-cicd-ext, aws-cloudwatch, aws-containers, aws-cost, aws-data, aws-devops, aws-dynamodb, aws-ec2, aws-iam, aws-lambda, aws-management, aws-messaging, aws-ml, aws-network-ext, aws-networking, aws-rds, aws-s3, aws-security, aws-security-ext, aws-storage, aws-streaming | `AWS-ACCESS-KEY-ID`, `AWS-SECRET-ACCESS-KEY`, `AWS-REGION` | `AWS-SESSION-TOKEN` |
| Cloudflare | cloudflare | `CF-API-TOKEN` | — |
| PagerDuty | pagerduty | `PAGERDUTY-API-TOKEN` | — |
| Sentry | sentry | `SENTRY-AUTH-TOKEN` | — |
| Stripe | stripe | `STRIPE-API-KEY` | — |
| Vercel | vercel | `VERCEL-API-TOKEN` | — |
| Supabase | supabase | `SUPABASE-ACCESS-TOKEN` | `SUPABASE-PROJECT-REF`, `SUPABASE-SERVICE-ROLE-KEY` |
| **Platform (all 37)** | every worker | `HUGR_INLINE_HMAC_SECRET` (worker secret — toolkit auth, NOT a provider key) | `HUGR_INTROSPECT_URL` (var, unset today) |

> "Optional" means the worker functions without the header (a built-in default or a feature
> that simply stays disabled). `DD-SITE` is region config, not a secret. The bottom row is
> the toolkit's own platform auth (§1), the only worker-stored secret — never a provider key.

---

## 4. Rotation drill

Because provider credentials are BYOK, **rotation happens at the provider — there is nothing
to push to or pull from any worker.** The caller mints a fresh credential, starts sending the
new value in the provider header, then revokes the old one. No worker redeploy, no
propagation window.

1. **Mint** the replacement credential at the same least-privilege scope (§2). Do **not**
   revoke the old one yet.
2. **Switch** the caller (client, smoke run, integration test) to send the new value in the
   provider header (§3).
3. **Verify** with a real `tools/call` carrying the new header — a successful, non-error
   result confirms the provider accepts the new credential.
4. **Revoke** the old credential at the provider only **after** step 3 passes.
5. **Record** the rotation (date, who, scope) in your secrets log.

**Special cases:**
- `HUGR_INLINE_HMAC_SECRET` (all 37, worker secret — toolkit auth, not a provider key):
  rotating it invalidates every outstanding bearer. Coordinate with token minting — push the new secret to all 37, then re-issue tokens. This
  is the  migration's responsibility; until then rotate the shared secret only during a
  maintenance window.
- `SUPABASE-SERVICE-ROLE-KEY` (U-6): scheduled rotation is a go/no-go gate item; treat as
  the highest-value credential in the set. As BYOK, it is rotated provider-side by the
  caller, not on any worker.

---

## 5. Safety invariants (enforced)

- **No provider key on any worker.** Provider credentials are BYOK (per-request header) and
  fail closed when absent. The only worker-stored secret is `HUGR_INLINE_HMAC_SECRET` (§1),
  the toolkit's own auth config.
- **Real values never committed.** `.gitignore` ignores `.env` and `.env.*`. Callers keep
  their own provider credentials in their own client/secrets manager and send them as
  headers; they are never written into this repo.
- **No value is ever logged.** Providers' credential-leak guards in the smoke manifests
  (`scripts/smoke/README.md`) assert no header value appears in any tool response; the
  server's sanitised error text never echoes a credential.
