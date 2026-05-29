import type { ToolModule } from "@hugr/kernel/tool";
import type { EC2Provider } from "./adapter/client.js";

import { tool as t_availability_zone_map } from "./tools/tl_availability_zone_map/index.js";
import { tool as t_ebs_volume_health } from "./tools/tl_ebs_volume_health/index.js";
import { tool as t_elastic_ip_inventory } from "./tools/tl_elastic_ip_inventory/index.js";
import { tool as t_image_catalog } from "./tools/tl_image_catalog/index.js";
import { tool as t_instance_health_triage } from "./tools/tl_instance_health_triage/index.js";
import { tool as t_instance_inventory } from "./tools/tl_instance_inventory/index.js";
import { tool as t_instance_status_check } from "./tools/tl_instance_status_check/index.js";
import { tool as t_internet_gateway_status } from "./tools/tl_internet_gateway_status/index.js";
import { tool as t_key_pair_inventory } from "./tools/tl_key_pair_inventory/index.js";
import { tool as t_nat_gateway_overview } from "./tools/tl_nat_gateway_overview/index.js";
import { tool as t_network_interface_diagnosis } from "./tools/tl_network_interface_diagnosis/index.js";
import { tool as t_region_service_map } from "./tools/tl_region_service_map/index.js";
import { tool as t_route_table_analysis } from "./tools/tl_route_table_analysis/index.js";
import { tool as t_security_group_audit } from "./tools/tl_security_group_audit/index.js";
import { tool as t_snapshot_lifecycle_audit } from "./tools/tl_snapshot_lifecycle_audit/index.js";
import { tool as t_subnet_capacity_overview } from "./tools/tl_subnet_capacity_overview/index.js";
import { tool as t_vpc_topology_snapshot } from "./tools/tl_vpc_topology_snapshot/index.js";

export const tools: ToolModule<unknown, EC2Provider>[] = [
  t_availability_zone_map,
  t_ebs_volume_health,
  t_elastic_ip_inventory,
  t_image_catalog,
  t_instance_health_triage,
  t_instance_inventory,
  t_instance_status_check,
  t_internet_gateway_status,
  t_key_pair_inventory,
  t_nat_gateway_overview,
  t_network_interface_diagnosis,
  t_region_service_map,
  t_route_table_analysis,
  t_security_group_audit,
  t_snapshot_lifecycle_audit,
  t_subnet_capacity_overview,
  t_vpc_topology_snapshot,
];

export const toolByName: Record<string, ToolModule<unknown, EC2Provider>> = Object.fromEntries(
  tools.map((t) => [t.name, t])
);
