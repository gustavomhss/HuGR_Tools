import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsContainersProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { EcsClusterOverviewInput } from "./schema.js";
import { ecsClusterOverviewHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsContainersProvider> = {
  name: meta.name,
  description: meta.description,
  schema: EcsClusterOverviewInput,
  handler: ecsClusterOverviewHandler as ToolModule<unknown, AwsContainersProvider>["handler"],
};
