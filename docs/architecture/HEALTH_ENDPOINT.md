# Health endpoint

Every Worker exposes `GET /healthz` (shallow) and `GET /healthz?deep=1` (deep).
The `/health` alias is also accepted.

## Shape

```json
{
  "status": "ok",
  "server": "<worker-name>",
  "version": "1.0.0",
  "toolCount": 19,
  "uptime_s": 12345
}
```

Deep mode (`?deep=1`) adds — when a `pingProvider` callback is configured:

```json
{
  "providerPing": "ok" | "error",
  "providerError": "<message>"
}
```

When no `pingProvider` is registered (all current Workers), `providerPing` is
absent and `status` is always `"ok"`.

## Usage

Ops tooling polls `/healthz` for liveness; `/healthz?deep=1` for full readiness.
Set CF Worker route monitoring on `/healthz`.

The endpoint always returns HTTP 200, even when `status` is `"degraded"` (deep
check failure), so load-balancers can parse the JSON body to decide routing.

## Implementation

Wired via `createHealthHandler` from `@hugr/kernel/mcp`. See each package's
`src/server.ts` for the routing.

Pattern used in every Worker's `src/server.ts`:

```ts
import { createServer, createHealthHandler } from "@hugr/kernel/mcp";

const health = createHealthHandler({
  name: "hugr-<worker>",
  version: "1.0.0",
  toolCount: <N>,
});

async function routedFetch(request: Request, env: unknown): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === "/healthz" || url.pathname === "/health") {
    return health(request);
  }
  return handleRequest(request, env as Record<string, unknown>);
}

export default { fetch: routedFetch };
```

For the `cloudflare` mega-server, the `/healthz` route is wired in
`src/index.ts` before the domain-specific router so all sub-paths
(`/dns`, `/security`, etc.) remain unaffected.

## Workers covered (37 total)

| Package | Server name | Tools |
|---------|-------------|-------|
| apm | hugr-datadog-apm | 17 |
| core | hugr-datadog-core | 15 |
| dashboards | hugr-datadog-dashboards | 12 |
| logs | hugr-datadog-logs | 18 |
| monitors | hugr-datadog-monitors | 16 |
| cloudflare | hugr-cloudflare | 84 |
| aws-ai | hugr-aws-ai | 7 |
| aws-audit | hugr-aws-audit | 13 |
| aws-backup | hugr-aws-backup | 6 |
| aws-batch | hugr-aws-batch | 6 |
| aws-cache | hugr-aws-cache | 6 |
| aws-cicd-ext | hugr-aws-cicd-ext | 6 |
| aws-cloudwatch | hugr-aws-cloudwatch | 14 |
| aws-containers | hugr-aws-containers | 9 |
| aws-cost | hugr-aws-cost | 11 |
| aws-data | hugr-aws-data | 10 |
| aws-devops | hugr-aws-devops | 18 |
| aws-dynamodb | hugr-aws-dynamodb | 13 |
| aws-ec2 | hugr-aws-ec2 | 17 |
| aws-iam | hugr-aws-iam | 11 |
| aws-lambda | hugr-aws-lambda | 15 |
| aws-management | hugr-aws-management | 8 |
| aws-messaging | hugr-aws-messaging | 15 |
| aws-ml | hugr-aws-ml | 6 |
| aws-network-ext | hugr-aws-network-ext | 5 |
| aws-networking | hugr-aws-networking | 16 |
| aws-rds | hugr-aws-rds | 12 |
| aws-s3 | hugr-aws-s3 | 16 |
| aws-security | hugr-aws-security | 19 |
| aws-security-ext | hugr-aws-security-ext | 8 |
| aws-storage | hugr-aws-storage | 7 |
| aws-streaming | hugr-aws-streaming | 8 |
| pagerduty | hugr-pagerduty | 34 |
| sentry | hugr-sentry | 27 |
| stripe | hugr-stripe | 50 |
| supabase | hugr-supabase | 35 |
| vercel | hugr-vercel | 40 |
