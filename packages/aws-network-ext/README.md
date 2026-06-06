# @hugr/aws-network-ext

AWS MCP toolkit — 5 tools covering DirectConnect + GlobalAccelerator + EC2.

## Tools provided (5)

| Tool | Description | Tier |
|---|---|---|
| `aws_network_ext_direct_connect_status` | Reports AWS Direct Connect connection and virtual interface status. Use dur... | free |
| `aws_network_ext_global_accelerator_health` | Checks AWS Global Accelerator listener, endpoint group, and endpoint health... | free |
| `aws_network_ext_transit_gateway_topology` | Lists Transit Gateways and their attachments (type, resource ID, state) per... | free |
| `aws_network_ext_vpc_endpoint_audit` | Audits VPC endpoints including their service, type, and policy configuratio... | free |
| `aws_network_ext_vpn_connection_health` | Reports AWS Site-to-Site VPN connection status and tunnel telemetry. Use du... | free |

> Descriptions are truncated for readability. Consume `packages/aws-network-ext/dist/manifest.json` for the full schema (parameters, descriptions, required scopes).

## Install

Add to your MCP client configuration:

```json
{
  "mcpServers": {
    "hugr-aws-network-ext": {
      "url": "https://hugr-aws-network-ext.<cf-account>.workers.dev",
      "headers": { "Authorization": "Bearer <your-hugr-token>" }
    }
  }
}
```

## Configuration

**Credential model: BYOK (bring-your-own-key).** AWS credentials are **not** worker
env vars — each caller sends their own credentials in per-request HTTP headers, and the worker
**fails closed** (`"Missing AWS credentials"`) when a required header (`AWS-ACCESS-KEY-ID` / `AWS-SECRET-ACCESS-KEY` / `AWS-REGION`) is
absent. Nothing is stored on the worker.

| Header | How supplied | Required? | Purpose |
|---|---|---|---|
| `AWS-ACCESS-KEY-ID` | per-request HTTP header (BYOK) | yes | AWS access key ID. Read-only IAM credentials are recommended. |
| `AWS-SECRET-ACCESS-KEY` | per-request HTTP header (BYOK) | yes | AWS secret access key. |
| `AWS-REGION` | per-request HTTP header (BYOK) | yes | AWS region (e.g. `us-east-1`). |
| `AWS-SESSION-TOKEN` | per-request HTTP header (BYOK) | no | AWS session token, for temporary/STS credentials. |
| `HUGR_DEV_MODE` | worker env | no | Set to `"true"` to bypass HuGR auth for local development only. |

## Premium tools

All tools in this package are available to free-tier callers.

## Development

- `pnpm test` — run unit tests
- `pnpm typecheck` — TypeScript type check
- `pnpm dev` — `wrangler dev` local server

## Reference

- Credential model: [`docs/secrets/CREDENTIALS.md`](../../docs/secrets/CREDENTIALS.md)
- Architecture: [`docs/architecture/ADR-001-modular-monolith.md`](../../docs/architecture/ADR-001-modular-monolith.md)
- Kernel spec: [`docs/architecture/KERNEL_SPEC.md`](../../docs/architecture/KERNEL_SPEC.md)
- Deployment: [`docs/DEPLOYMENT.md`](../../docs/DEPLOYMENT.md)
