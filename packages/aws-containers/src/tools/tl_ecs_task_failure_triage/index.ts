import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsContainersProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { EcsTaskFailureTriageInput } from "./schema.js";
import { ecsTaskFailureTriageHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsContainersProvider> = {
  name: meta.name,
  description: meta.description,
  schema: EcsTaskFailureTriageInput,
  handler: ecsTaskFailureTriageHandler as ToolModule<unknown, AwsContainersProvider>["handler"],
};
