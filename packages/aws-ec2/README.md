# @hugr/aws-ec2

AWS MCP toolkit — 17 tools covering EC2.

## Tools provided (17)

| Tool | Description | Tier |
|---|---|---|
| `aws_ec2_availability_zone_map` | Maps EC2 Availability Zones in a region to their state and supported instan... | free |
| `aws_ec2_ebs_volume_health` | Reports EBS volume status, attachment state, IOPS configuration, and encryp... | free |
| `aws_ec2_elastic_ip_inventory` | Lists Elastic IP allocations and identifies unassociated EIPs incurring unn... | free |
| `aws_ec2_image_catalog` | Catalogs owned and shared AMIs with their state, creation date, and block d... | free |
| `aws_ec2_instance_health_triage` | Triages EC2 instance health checks including system reachability and instan... | free |
| `aws_ec2_instance_inventory` | Inventories EC2 instances with their state, type, AMI, and placement. Use d... | free |
| `aws_ec2_instance_status_check` | Checks EC2 instance system and instance status check results. Use during in... | free |
| `aws_ec2_internet_gateway_status` | Lists Internet Gateways and their VPC attachments. Use during network secur... | free |
| `aws_ec2_key_pair_inventory` | Lists EC2 key pairs registered in the account. Use during security audits t... | free |
| `aws_ec2_nat_gateway_overview` | Lists NAT Gateways with their state, subnet placement, and Elastic IP. Use ... | free |
| `aws_ec2_network_interface_diagnosis` | Diagnoses EC2 network interfaces including attachment status, security grou... | free |
| `aws_ec2_region_service_map` | Lists enabled AWS regions and the services available in each. Use during ar... | free |
| `aws_ec2_route_table_analysis` | Lists a VPC's route tables and their route entries and associations. Does not detect misconfigured or blackhole routes. | free |
| `aws_ec2_security_group_audit` | Audits EC2 security group rules for overly permissive ingress and egress. U... | free |
| `aws_ec2_snapshot_lifecycle_audit` | Audits EBS snapshot age, size, and lifecycle policy coverage across the acc... | free |
| `aws_ec2_subnet_capacity_overview` | Reports available IP address capacity across VPC subnets by AZ. Use during ... | free |
| `aws_ec2_vpc_topology_snapshot` | Snapshots VPC topology including subnets, route tables, and peering connect... | free |

> Descriptions are truncated for readability. Consume `packages/aws-ec2/dist/manifest.json` for the full schema (parameters, descriptions, required scopes).

## Install

Add to your MCP client configuration:

```json
{
  "mcpServers": {
    "hugr-aws-ec2": {
      "url": "https://hugr-aws-ec2.<cf-account>.workers.dev",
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
