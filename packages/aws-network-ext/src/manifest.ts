import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsNetworkExtProvider } from "./adapter/client.js";

import { tool as t_direct_connect_status } from "./tools/tl_direct_connect_status/index.js";
import { tool as t_global_accelerator_health } from "./tools/tl_global_accelerator_health/index.js";
import { tool as t_transit_gateway_topology } from "./tools/tl_transit_gateway_topology/index.js";
import { tool as t_vpc_endpoint_audit } from "./tools/tl_vpc_endpoint_audit/index.js";
import { tool as t_vpn_connection_health } from "./tools/tl_vpn_connection_health/index.js";

export const tools: ToolModule<unknown, AwsNetworkExtProvider>[] = [
  t_direct_connect_status,
  t_global_accelerator_health,
  t_transit_gateway_topology,
  t_vpc_endpoint_audit,
  t_vpn_connection_health,
];

export const toolByName: Record<string, ToolModule<unknown, AwsNetworkExtProvider>> = Object.fromEntries(
  tools.map((t) => [t.name, t]),
);
