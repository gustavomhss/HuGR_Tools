import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsContainersProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { EcsServiceHealthInput } from "./schema.js";
import { ecsServiceHealthHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsContainersProvider> = {
  name: meta.name,
  description: meta.description,
  schema: EcsServiceHealthInput,
  handler: ecsServiceHealthHandler as ToolModule<unknown, AwsContainersProvider>["handler"],
};
