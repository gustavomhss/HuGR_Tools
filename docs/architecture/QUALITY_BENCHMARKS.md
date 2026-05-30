# Quality Benchmarks — BENCH-Q1

Tool description accuracy and field-level documentation audit for AWS packages.

## Q1.1 — Description accuracy (divergent tools)

Audit date: 2026-05-30. Method: manual classification against handler source.

### Findings (all CLOSED — W13-AWS-DESC-FIX)

| Tool | Package | Issue | Resolution |
|---|---|---|---|
| `aws_security_waf_ip_set_inspector` | aws-security | Overstated: claimed "associated rule usage" — handler only calls `ListIPSetsCommand`, returns name/ID/description | Rewritten: removed rule-usage claim, added explicit "Does not return" |
| `aws_security_waf_acl_inventory` | aws-security | Overstated: claimed "rule count, associated resources, and sampled request metrics" — handler only returns name/ID/description | Rewritten: removed all over-claimed fields, added explicit "Does not return" |
| `aws_network_ext_transit_gateway_topology` | aws-network-ext | Overstated: claimed "route tables, and propagation rules" — handler calls `DescribeTransitGateways` + `DescribeTransitGatewayAttachments` only | Rewritten: scoped to attachments only, "Does not return route tables" |
| `aws_messaging_sqs_consumer_health` | aws-messaging | Overstated: claimed "correlating queue depth with throughput metrics" — handler calls `GetQueueAttributesCommand`, returns message counts only | Rewritten: scoped to queue attribute counts, no throughput claim |
| `aws_audit_non_compliant_resources` | aws-audit | Overstated: claimed "across all or specific rules" — handler has no rule filter, only `ComplianceTypes=NON_COMPLIANT` | Rewritten: "Does not filter by rule" added |
| `aws_messaging_message_delivery_health` | aws-messaging | Service mismatch: description claimed SNS, handler queries SQS (`ListQueuesCommand` + `GetQueueAttributesCommand`) | Description-side fix (smaller change): rewritten to describe SQS queue message counts |

**Status: CLOSED.** All 6 descriptions now match handler behavior.

SNS/SQS resolution: description-side — the handler is the authoritative behavior; description was updated to match.

## Q1.3 — Field-level .describe() coverage

Audit date: 2026-05-30. Packages: aws-storage (0%), aws-batch (12.5%).

### aws-storage (was 0%, now 100%)

All 7 tool schemas updated with per-field `.describe()`:

| Schema | Fields updated |
|---|---|
| `tl_access_point_audit` | `file_system_id` |
| `tl_filesystem_backup_compliance` | `file_system_id` |
| `tl_filesystem_inventory` | `file_system_id` |
| `tl_filesystem_lifecycle_policy` | `file_system_id` |
| `tl_filesystem_throughput_mode` | `file_system_id` |
| `tl_mount_target_health` | `file_system_id` |
| `tl_replication_status` | `file_system_id` |

### aws-batch (was 12.5%, now 100%)

Fields without `.describe()` updated (existing `cursor` field in `tl_job_definition_inventory` already had one):

| Schema | Fields updated |
|---|---|
| `tl_compute_environment_status` | `compute_environments` |
| `tl_failed_job_triage` | `job_queue`, `limit` |
| `tl_job_definition_inventory` | `job_definition_name`, `status` (cursor already had .describe()) |
| `tl_job_queue_health` | `job_queues` |
| `tl_scheduling_policy_audit` | `arns` |

`tl_batch_capacity_review` has no input fields — nothing to document.

**Status: CLOSED.** aws-storage 100%; aws-batch 100%.

## Quality bar applied ()

- Descriptions: 60-250 chars, active verb, handler-accurate, under-promise > overstate
- Field docs: 20-200 chars, explains role + constraint or example, not marketing
