import type { ToolModule } from "@hugr/kernel/tool";
import type { SageMakerClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SagemakerEndpointHealthInput } from "./schema.js";
import { sagemakerEndpointHealthHandler } from "./handler.js";

export const tool: ToolModule<unknown, SageMakerClient> = {
  name: meta.name,
  description: meta.description,
  schema: SagemakerEndpointHealthInput,
  handler: sagemakerEndpointHealthHandler as ToolModule<unknown, SageMakerClient>["handler"],
};
