# @hugr/cloudflare

84 MCP tools for the Cloudflare API, deployed as a Cloudflare Worker. Gives any MCP-compatible LLM (Claude Desktop, Claude Code, etc.) full read access to your Cloudflare infrastructure: zones, DNS, WAF, Workers, Zero Trust, AI Gateway, load balancers, network tunnels, and more.

## Quick Start

### 1. Deploy the Worker

```bash
cd packages/cloudflare
npm install
wrangler deploy
wrangler secret put CLOUDFLARE_API_TOKEN  # your Cloudflare API token
```

### 2. Configure Claude Desktop

Add to `~/.claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "hugr-cloudflare": {
      "url": "https://hugr-cloudflare.<your-subdomain>.workers.dev/mcp",
      "headers": {
        "Authorization": "Bearer <your-hugr-api-key>",
        "CF-API-TOKEN": "<your-cloudflare-api-token>"
      }
    }
  }
}
```

### 3. Configure Claude Code

```bash
claude mcp add hugr-cloudflare \
  --url "https://hugr-cloudflare.<your-subdomain>.workers.dev/mcp" \
  --header "Authorization: Bearer <your-hugr-api-key>" \
  --header "CF-API-TOKEN: <your-cloudflare-api-token>"
```

### 4. Local Development

```bash
# Create .dev.vars with your tokens
echo 'CLOUDFLARE_API_TOKEN=your-token' > .dev.vars
echo 'HUGR_DEV_MODE=true' >> .dev.vars

# Start local server
npm run dev
```

In dev mode (`HUGR_DEV_MODE=true`), any Bearer token is accepted as a pro-tier user, so you can test without a real HuGR API key.

---

## Tool Inventory (84 Tools)

### DNS & Zones (7 tools)

| Tool | Description | Tier |
|------|-------------|------|
| `cf_zone_readiness_check` | Validate zone onboarding: activation, SSL, DNS records, security baseline | Free |
| `cf_dns_migration_validation` | Validate DNS migration readiness: record inventory, DNSSEC, multi-domain | Free |
| `cf_dns_incident_triage` | Triage DNS incidents: resolution failures, sync issues, DNSSEC checks | Free |
| `cf_email_auth_remediation` | Diagnose SPF/DKIM/DMARC failures for email deliverability | Free |
| `cf_email_forwarding_verification` | Verify email routing rules, catch-all, and DNS configuration | Free |
| `cf_firewall_effectiveness_audit` | Audit DNS Firewall cluster: cache, upstreams, query analytics | Premium |
| `cf_domain_portfolio_audit` | Audit domain transfers, renewals, expiration risk | Free |

### Security (11 tools)

| Tool | Description | Tier |
|------|-------------|------|
| `cf_ssl_validation_diagnosis` | Diagnose custom hostname SSL/DCV validation failures | Free |
| `cf_bot_defense_tuning` | Bot management config, WAF bot rules, Turnstile widgets | Free |
| `cf_credential_leak_assessment` | Leaked credential exposure: detections, rate limiting coverage | Free |
| `cf_waf_rule_investigation` | Investigate managed WAF rule groups and configurations | Free |
| `cf_waf_incident_triage` | Emergency WAF triage: all rulesets, custom/managed rules, rate limits | Premium |
| `cf_security_posture_audit` | TLS certificate expiration tracking, WAF coverage assessment | Premium |
| `cf_account_security_investigation` | Audit logs, API tokens, member activity correlation | Premium |
| `cf_credential_rotation_audit` | Credential/deploy-token usage audit for rotation planning | Premium |
| `cf_client_side_threat_analysis` | Analyze PageShield-flagged suspicious scripts | Premium |
| `cf_strategic_security_report` | CISO attack surface briefing, PIR alignment review | Premium |
| `cf_threat_triage` | Triage suspicious emails: URL scanning, WHOIS enrichment | Premium |

### Workers & Pages (4 tools)

| Tool | Description | Tier |
|------|-------------|------|
| `cf_worker_dependency_diagnosis` | Diagnose failing Workers: error analytics, bindings, deployments | Free |
| `cf_deployment_readiness_check` | Validate Worker/Pages deployment: KV/D1/R2/Secrets bindings | Premium |
| `cf_build_pipeline_investigation` | Investigate Pages build failures and configuration | Premium |
| `cf_zaraz_migration_readiness` | Assess Zaraz tag migration readiness across zones | Premium |

### AI & ML (6 tools)

| Tool | Description | Tier |
|------|-------------|------|
| `cf_model_catalog_explorer` | Search and list Workers AI models, filter by task/author | Free |
| `cf_vector_index_audit` | Audit all Vectorize indexes: config, dimensions, AiSearch bindings | Free |
| `cf_embedding_readiness_check` | Validate Vectorize index readiness with test similarity query | Free |
| `cf_gateway_operations_audit` | Audit AI Gateway: cost spikes, log inspection, evaluation | Premium |
| `cf_provider_outage_diagnosis` | Diagnose AI provider outages via AI Gateway error rates | Premium |
| `cf_ai_governance_audit` | Audit MCP portal configs, server bindings, unauthorized changes | Premium |

### Zero Trust & Access (10 tools)

| Tool | Description | Tier |
|------|-------------|------|
| `cf_access_architecture_landscape` | Map Zero Trust Access: apps, IdPs, policies, zone bindings | Premium |
| `cf_gateway_rule_audit` | Audit Gateway DNS/HTTP/network rules and lists | Premium |
| `cf_device_posture_triage` | Triage device posture rule failures | Premium |
| `cf_dlp_compliance_mapping` | Map DLP profiles to PCI/HIPAA/GDPR requirements | Premium |
| `cf_dlp_violation_triage` | Triage DLP violation alerts with source attribution | Premium |
| `cf_identity_incident_triage` | Triage SSO outages, token expirations, SCIM sync failures | Premium |
| `cf_enrollment_investigation` | Investigate WARP device enrollments and audit logs | Premium |
| `cf_fleet_version_compliance` | Check WARP fleet version compliance, generate upgrade plan | Premium |
| `cf_dex_baseline_assessment` | Assess Digital Experience (DEX) test infrastructure | Premium |
| `cf_connectivity_investigation` | Investigate WARP connectivity: latency, mass disconnections | Free |

### Network & Infrastructure (9 tools)

| Tool | Description | Tier |
|------|-------------|------|
| `cf_bgp_anomaly_investigation` | Investigate BGP route leaks, hijacks, peer changes | Free |
| `cf_site_onboarding_assessment` | Assess Magic WAN site onboarding readiness | Free |
| `cf_emergency_network_triage` | Emergency Magic Transit/WAN: tunnels, DDoS, BGP abuse | Premium |
| `cf_network_infrastructure_assessment` | Branch onboarding, tunnel failover analysis | Premium |
| `cf_cloud_onramp_discovery` | Magic Cloud Networking: cloud providers, VPCs, onramp | Premium |
| `cf_pcap_traffic_investigation` | Magic Transit PCAP capture investigation | Premium |
| `cf_interconnect_capacity_review` | CNI interconnect capacity: slots, utilization, expansion | Premium |
| `cf_prefix_onboarding_readiness` | BYOIP prefix onboarding: CIDR conflicts, delegation | Premium |
| `cf_address_map_audit` | Audit Address Maps: prefix inventory, membership gaps | Premium |

### Performance & Speed (4 tools)

| Tool | Description | Tier |
|------|-------------|------|
| `cf_page_speed_baseline` | Observatory test results, RUM config, URL filter coverage | Free |
| `cf_performance_regression_analysis` | Analyze regressions: speed tests, cache analytics, segmentation | Premium |
| `cf_waiting_room_readiness` | Validate Waiting Room config, event scheduling conflicts | Free |
| `cf_hyperdrive_performance_audit` | Audit Hyperdrive connection pool, compare vs D1 latency | Premium |

### Load Balancing (3 tools)

| Tool | Description | Tier |
|------|-------------|------|
| `cf_incident_triage` | Triage LB incidents: pool failovers, traffic surges | Premium |
| `cf_pool_topology_audit` | Audit LB pool topology: origin health, naming conflicts | Premium |
| `cf_spectrum_proxy_audit` | Audit Spectrum proxy: port conflicts, protocol validation | Premium |

### Operational & Billing (6 tools)

| Tool | Description | Tier |
|------|-------------|------|
| `cf_alert_policy_audit` | Audit notification policies, destinations, alert history | Free |
| `cf_onboarding_readiness_check` | Assess IAM readiness: roles, permissions, resource groups | Free |
| `cf_billing_cost_analysis` | Analyze billing: subscriptions, rate plans, usage | Free |
| `cf_sre_alert_investigation` | Investigate firing SRE alert: delivery history, zone health | Premium |
| `cf_org_migration_assessment` | Assess organization migration readiness | Premium |
| `cf_monetization_health_check` | Account monetization health: billing, zone eligibility | Premium |

### Threat Intelligence (6 tools)

| Tool | Description | Tier |
|------|-------------|------|
| `cf_batch_intelligence_enrichment` | Enrich batches of IP/domain IOCs, brand protection analysis | Premium |
| `cf_campaign_ioc_investigation` | Investigate Cloudforce One threat campaign events | Premium |
| `cf_phishing_takedown` | Investigate brand protection alerts, assemble takedown evidence | Premium |
| `cf_rfi_scoping` | Scope Cloudforce One RFI: existing intel, open requests | Premium |
| `cf_weekly_threat_landscape` | Weekly threat report: DDoS trends, BGP anomalies, geo breakdown | Premium |
| `cf_abuse_case_investigation` | Investigate abuse reports: case details, mitigation history | Premium |

### Media & Streaming (5 tools)

| Tool | Description | Tier |
|------|-------------|------|
| `cf_image_variant_audit` | Audit Images variants: naming conflicts, dimension validation | Free |
| `cf_broadcast_diagnosis` | Diagnose failing Stream live input: config, connection status | Premium |
| `cf_livestream_readiness` | Assess RealtimeKit livestream readiness: app, presets, webhooks | Premium |
| `cf_storage_usage_analysis` | Analyze Stream video storage: inventory, creator breakdown | Premium |
| `cf_meeting_compliance_package` | Assemble compliance records for RealtimeKit meeting session | Premium |
| `cf_meeting_incident_triage` | Triage active meeting disconnections | Premium |

### Search & RAG (3 tools)

| Tool | Description | Tier |
|------|-------------|------|
| `cf_rag_deployment_monitor` | Monitor AiSearch RAG deployment: indexing, source status, test query | Premium |
| `cf_search_relevance_diagnosis` | Diagnose search relevance: AiSearch vs Vectorize comparison | Premium |
| `cf_crawl_failure_diagnosis` | Diagnose Browser Rendering crawl failures | Premium |
| `cf_extraction_method_evaluation` | Evaluate extraction methods: markdown, text, screenshot, JSON | Premium |

### Platform Primitives (3 tools)

| Tool | Description | Tier |
|------|-------------|------|
| `cf_pipeline_infrastructure_survey` | Survey Queues, Pipelines, R2, Hyperdrive, Workers inventory | Premium |
| `cf_platform_incident_triage` | Triage Queue DLQ overflow, D1 latency, Workflow failures | Premium |
| `cf_log_destination_readiness` | Validate Logpush destination readiness | Premium |

### Governance & Compliance (5 tools)

| Tool | Description | Tier |
|------|-------------|------|
| `cf_api_endpoint_governance` | Shadow API review, schema enforcement rollout planning | Free |
| `cf_resource_catalog_review` | Review resource catalog: staleness classification, usage | Free |
| `cf_resource_sharing_audit` | Audit cross-account resource shares and org boundaries | Premium |
| `cf_tenant_hostname_readiness` | SaaS tenant custom hostname: conflicts, SSL, fallback origin | Premium |
| `cf_web3_gateway_readiness` | Assess Web3 IPFS gateway hostname readiness | Premium |

---

## Tier System

| Tier | Daily Quota | Tool Access | Price |
|------|-------------|-------------|-------|
| Free | 50 calls/day | 25 free tools | $0 |
| Pro | 1,000 calls/day | All 84 tools | Paid |
| Team | 5,000 calls/day | All 84 tools | Paid |
| Enterprise | Unlimited | All 84 tools | Custom |

New accounts get a **14-day free trial** of Pro tier. After trial expiration, access drops to the free tier.

The 25 free tools cover the most common operational tasks: zone readiness, DNS validation, SSL diagnosis, bot defense, billing analysis, Workers AI, and connectivity investigation. Premium tools cover incident triage, deep security audits, compliance, and strategic reports.

---

## Architecture Overview

```
Client (Claude Desktop / Claude Code)
  |
  | HTTP POST (JSON-RPC 2.0)
  | Headers: Authorization (HuGR key) + CF-API-TOKEN (Cloudflare token)
  |
  v
Cloudflare Worker (src/index.ts)
  |
  v
Auth Middleware -----> HuGR API key validation + tier extraction
  |
  v
Rate Limiter -------> Per-user, 24h sliding window, tier quotas
  |
  v
Zod Validation -----> Input schema validation per tool
  |
  v
Tool Handler -------> Fetch helpers -> Transform -> Format -> Hints
  |
  v
CloudflareClient ----> GET/POST to api.cloudflare.com/client/v4
  |                     Retry (3x exponential backoff with jitter)
  |                     Circuit breaker (5 failures -> 60s open)
  v
JSON-RPC Response ---> { content, hints, pagination }
```

**Key design decisions:**

- **No convenience methods on CloudflareClient.** The Cloudflare API has 1,714 paths. The client provides generic `get<T>()`, `post<T>()`, `put<T>()`, `patch<T>()`, `delete<T>()` methods. Handlers call endpoints directly (e.g., `ctx.cloudflare.get("/zones")`).
- **All tools are read-only.** HTTP methods used are GET and POST (for search/query endpoints). No mutations.
- **Token budget enforcement.** Every handler call goes through `enforceTokenBudget()` to keep responses within LLM context limits (2,000 tokens concise, 5,000 detailed).
- **Pedagogic errors.** Every error includes a human-readable message, machine-readable code, and actionable hint. Stack traces and API tokens are never exposed.

---

## Development

### Prerequisites

- Node.js 18+
- npm
- Cloudflare account (for deployment)

### Setup

```bash
cd packages/cloudflare
npm install
```

### Run Tests

```bash
npm test              # vitest run (177 tests)
npm run test:watch    # vitest watch mode
npm run test:coverage # vitest with v8 coverage
```

### Type Check

```bash
npm run typecheck     # tsc --noEmit (strict + noUncheckedIndexedAccess)
```

### Local Development

```bash
npm run dev           # wrangler dev (local Worker)
```

### Deploy

```bash
npm run deploy                           # wrangler deploy
wrangler secret put CLOUDFLARE_API_TOKEN # set production token
```

---

## Authentication

The server requires **two tokens**:

1. **HuGR API key** (via `Authorization: Bearer <key>`) -- authenticates with the HuGR service, determines tier and quota.
2. **Cloudflare API token** (via `CF-API-TOKEN` header or `CLOUDFLARE_API_TOKEN` env var) -- authenticates with the Cloudflare API using the user's own credentials.

In development mode (`HUGR_DEV_MODE=true`), any Bearer token is accepted and the user is treated as pro tier.

---

## License

Private -- all rights reserved.
