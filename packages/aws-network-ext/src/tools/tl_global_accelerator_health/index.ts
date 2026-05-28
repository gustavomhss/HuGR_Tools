import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsNetworkExtProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { GlobalAcceleratorHealthInput } from "./schema.js";
import { globalAcceleratorHealthHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsNetworkExtProvider> = {
  name: meta.name,
  description: meta.description,
  schema: GlobalAcceleratorHealthInput,
  handler: globalAcceleratorHealthHandler as ToolModule<unknown, AwsNetworkExtProvider>["handler"],
};
