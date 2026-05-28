import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsNetworkExtProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { VpnConnectionHealthInput } from "./schema.js";
import { vpnConnectionHealthHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsNetworkExtProvider> = {
  name: meta.name,
  description: meta.description,
  schema: VpnConnectionHealthInput,
  handler: vpnConnectionHealthHandler as ToolModule<unknown, AwsNetworkExtProvider>["handler"],
};
