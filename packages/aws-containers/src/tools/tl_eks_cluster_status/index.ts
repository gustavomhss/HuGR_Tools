import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsContainersProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { EksClusterStatusInput } from "./schema.js";
import { eksClusterStatusHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsContainersProvider> = {
  name: meta.name,
  description: meta.description,
  schema: EksClusterStatusInput,
  handler: eksClusterStatusHandler as ToolModule<unknown, AwsContainersProvider>["handler"],
};
