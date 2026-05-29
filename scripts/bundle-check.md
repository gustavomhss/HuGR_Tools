# Bundle Size Report — 

Generated: 2026-05-29 22:52:11 UTC  
Packages bundled: 37 / 37  
Approach: wrangler dry-run (primary) + esbuild fallback  

## Size Table

| Package | Raw KB | Gzipped KB | Gzipped MB | CF Free (10 MB) | CF Paid (25 MB) | Status | Approach |
|---------|-------:|----------:|-----------:|:---------------:|:---------------:|:------:|----------|
| apm | 717.9 | 107.4 | 0.10 | 1.0% | 0.4% | ✅ OK | wrangler |
| aws-ai | 607.0 | 155.0 | 0.15 | 1.5% | 0.6% | ✅ OK | esbuild |
| aws-audit | 534.3 | 128.9 | 0.13 | 1.3% | 0.5% | ✅ OK | esbuild |
| aws-backup | 582.4 | 146.5 | 0.14 | 1.4% | 0.6% | ✅ OK | esbuild |
| aws-batch | 502.3 | 128.8 | 0.13 | 1.3% | 0.5% | ✅ OK | esbuild |
| aws-cache | 573.9 | 137.9 | 0.13 | 1.3% | 0.5% | ✅ OK | esbuild |
| aws-cicd-ext | 620.2 | 145.5 | 0.14 | 1.4% | 0.6% | ✅ OK | esbuild |
| aws-cloudwatch | 511.5 | 128.2 | 0.13 | 1.3% | 0.5% | ✅ OK | esbuild |
| aws-containers | 565.7 | 145.6 | 0.14 | 1.4% | 0.6% | ✅ OK | esbuild |
| aws-cost | 507.3 | 124.5 | 0.12 | 1.2% | 0.5% | ✅ OK | esbuild |
| aws-data | 547.0 | 138.5 | 0.14 | 1.4% | 0.5% | ✅ OK | esbuild |
| aws-devops | 669.3 | 159.3 | 0.16 | 1.6% | 0.6% | ✅ OK | esbuild |
| aws-dynamodb | 507.8 | 127.6 | 0.12 | 1.2% | 0.5% | ✅ OK | esbuild |
| aws-ec2 | 990.5 | 244.7 | 0.24 | 2.4% | 1.0% | ✅ OK | esbuild |
| aws-iam | 498.9 | 124.5 | 0.12 | 1.2% | 0.5% | ✅ OK | esbuild |
| aws-lambda | 554.0 | 139.0 | 0.14 | 1.4% | 0.5% | ✅ OK | esbuild |
| aws-management | 526.0 | 130.1 | 0.13 | 1.3% | 0.5% | ✅ OK | esbuild |
| aws-messaging | 559.4 | 136.0 | 0.13 | 1.3% | 0.5% | ✅ OK | esbuild |
| aws-ml | 488.5 | 123.3 | 0.12 | 1.2% | 0.5% | ✅ OK | esbuild |
| aws-network-ext | 995.1 | 243.6 | 0.24 | 2.4% | 1.0% | ✅ OK | esbuild |
| aws-networking | 756.2 | 181.1 | 0.18 | 1.8% | 0.7% | ✅ OK | esbuild |
| aws-rds | 559.8 | 137.4 | 0.13 | 1.3% | 0.5% | ✅ OK | esbuild |
| aws-s3 | 595.5 | 152.1 | 0.15 | 1.5% | 0.6% | ✅ OK | esbuild |
| aws-security | 857.2 | 221.4 | 0.22 | 2.2% | 0.9% | ✅ OK | esbuild |
| aws-security-ext | 567.3 | 144.0 | 0.14 | 1.4% | 0.6% | ✅ OK | esbuild |
| aws-storage | 494.0 | 123.3 | 0.12 | 1.2% | 0.5% | ✅ OK | esbuild |
| aws-streaming | 578.0 | 144.1 | 0.14 | 1.4% | 0.6% | ✅ OK | esbuild |
| cloudflare | 1604.9 | 325.2 | 0.32 | 3.2% | 1.3% | ✅ OK | wrangler |
| core | 731.5 | 122.4 | 0.12 | 1.2% | 0.5% | ✅ OK | wrangler |
| dashboards | 672.6 | 99.7 | 0.10 | 1.0% | 0.4% | ✅ OK | wrangler |
| logs | 702.3 | 104.3 | 0.10 | 1.0% | 0.4% | ✅ OK | wrangler |
| monitors | 686.8 | 102.4 | 0.10 | 1.0% | 0.4% | ✅ OK | wrangler |
| pagerduty | 514.8 | 123.7 | 0.12 | 1.2% | 0.5% | ✅ OK | esbuild |
| sentry | 477.6 | 113.2 | 0.11 | 1.1% | 0.4% | ✅ OK | esbuild |
| stripe | 680.2 | 169.2 | 0.17 | 1.7% | 0.7% | ✅ OK | esbuild |
| supabase | 523.6 | 126.9 | 0.12 | 1.2% | 0.5% | ✅ OK | esbuild |
| vercel | 541.8 | 130.5 | 0.13 | 1.3% | 0.5% | ✅ OK | esbuild |

## Top 5 Largest Packages (by gzipped size)

| Rank | Package | Gzipped KB | % of Free Limit | Approach |
|------|---------|----------:|----------------:|----------|
| 1 | cloudflare | 325.2 | 3.2% | wrangler |
| 2 | aws-ec2 | 244.7 | 2.4% | esbuild |
| 3 | aws-network-ext | 243.6 | 2.4% | esbuild |
| 4 | aws-security | 221.4 | 2.2% | esbuild |
| 5 | aws-networking | 181.1 | 1.8% | esbuild |

## Bundle Composition — Top 5

### cloudflare (325.2 KB gzipped)
Top deps by bytes in output: zod (303.5 KB), tl_email_auth_remediation/handler.ts (9.6 KB), tl_strategic_security_report/handler.ts (8.4 KB), tl_domain_portfolio_audit/handler.ts (8.1 KB), tl_connectivity_investigation/handler.ts (8.0 KB)

### aws-ec2 (244.7 KB gzipped)
Top deps by bytes in output: @aws-sdk+client-ec2@3.1055.0/node_modules (507.4 KB), zod (303.9 KB), @smithy+core@3.24.5/node_modules (76.9 KB), @aws-sdk+core@3.974.14/node_modules (24.4 KB), @smithy+signature-v4@5.4.5/node_modules (9.3 KB)

### aws-network-ext (243.6 KB gzipped)
Top deps by bytes in output: @aws-sdk+client-ec2@3.1055.0/node_modules (503.9 KB), zod (303.8 KB), @smithy+core@3.24.5/node_modules (78.1 KB), @aws-sdk+core@3.974.14/node_modules (32.8 KB), @aws-sdk+client-global-accelerator@3.1055.0/node_modules (17.6 KB)

### aws-security (221.4 KB gzipped)
Top deps by bytes in output: zod (303.7 KB), @aws-sdk+client-securityhub@3.1055.0/node_modules (168.5 KB), @smithy+core@3.24.5/node_modules (86.8 KB), @aws-sdk+client-guardduty@3.1055.0/node_modules (85.7 KB), @aws-sdk+client-inspector2@3.1055.0/node_modules (56.6 KB)

### aws-networking (181.1 KB gzipped)
Top deps by bytes in output: zod (303.5 KB), @aws-sdk+client-cloudfront@3.1055.0/node_modules (128.4 KB), @smithy+core@3.24.5/node_modules (86.8 KB), @aws-sdk+client-route-53@3.1055.0/node_modules (57.4 KB), @aws-sdk+client-api-gateway@3.1055.0/node_modules (44.3 KB)

## Notes

- **CF limits (2026)**: 10 MB compressed (free), 25 MB compressed (paid)
- **Wrangler approach**: `wrangler deploy --dry-run` — uses wrangler's internal esbuild, parses "Total Upload" line
- **esbuild approach**: direct `esbuild --bundle --format=esm --platform=browser --target=es2022 --minify`, entry point prefers `src/server.ts` (actual CF Worker handler)
- **Yellow (⚠️)**: gzipped > 1 MB — not a blocker but worth monitoring
- Packages with wrangler.toml `main = src/index.ts` but a `src/server.ts` present use `server.ts` for esbuild (it is the actual `fetch` handler)
