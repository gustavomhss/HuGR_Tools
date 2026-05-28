import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsNetworkExtProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DirectConnectStatusInput } from "./schema.js";
import { directConnectStatusHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsNetworkExtProvider> = {
  name: meta.name,
  description: meta.description,
  schema: DirectConnectStatusInput,
  handler: directConnectStatusHandler as ToolModule<unknown, AwsNetworkExtProvider>["handler"],
};
