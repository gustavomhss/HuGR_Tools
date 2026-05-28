import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsNetworkingProvider } from "./adapter/client.js";

import { tool as t_api_gateway_inventory } from "./tools/tl_api_gateway_inventory/index.js";
import { tool as t_api_gateway_stage_drift } from "./tools/tl_api_gateway_stage_drift/index.js";
import { tool as t_api_gateway_usage_analysis } from "./tools/tl_api_gateway_usage_analysis/index.js";
import { tool as t_cdn_distribution_review } from "./tools/tl_cdn_distribution_review/index.js";
import { tool as t_cdn_invalidation_tracker } from "./tools/tl_cdn_invalidation_tracker/index.js";
import { tool as t_cdn_origin_shield_review } from "./tools/tl_cdn_origin_shield_review/index.js";
import { tool as t_cross_service_endpoint_map } from "./tools/tl_cross_service_endpoint_map/index.js";
import { tool as t_dns_failover_readiness } from "./tools/tl_dns_failover_readiness/index.js";
import { tool as t_dns_health_check_status } from "./tools/tl_dns_health_check_status/index.js";
import { tool as t_dns_zone_audit } from "./tools/tl_dns_zone_audit/index.js";
import { tool as t_elb_listener_rule_audit } from "./tools/tl_elb_listener_rule_audit/index.js";
import { tool as t_elb_security_policy_audit } from "./tools/tl_elb_security_policy_audit/index.js";
import { tool as t_load_balancer_health } from "./tools/tl_load_balancer_health/index.js";
import { tool as t_route53_record_drift } from "./tools/tl_route53_record_drift/index.js";
import { tool as t_ssl_certificate_expiry } from "./tools/tl_ssl_certificate_expiry/index.js";
import { tool as t_target_group_drain } from "./tools/tl_target_group_drain/index.js";

export const tools: ToolModule<unknown, AwsNetworkingProvider>[] = [
  t_api_gateway_inventory,
  t_api_gateway_stage_drift,
  t_api_gateway_usage_analysis,
  t_cdn_distribution_review,
  t_cdn_invalidation_tracker,
  t_cdn_origin_shield_review,
  t_cross_service_endpoint_map,
  t_dns_failover_readiness,
  t_dns_health_check_status,
  t_dns_zone_audit,
  t_elb_listener_rule_audit,
  t_elb_security_policy_audit,
  t_load_balancer_health,
  t_route53_record_drift,
  t_ssl_certificate_expiry,
  t_target_group_drain,
];

export const toolByName: Record<string, ToolModule<unknown, AwsNetworkingProvider>> = Object.fromEntries(
  tools.map((t) => [t.name, t]),
);
