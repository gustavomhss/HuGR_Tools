import type { ToolModule } from "@hugr/kernel/tool";
import type { SageMakerProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SagemakerEndpointHealthInput } from "./schema.js";
import { sagemakerEndpointHealthHandler } from "./handler.js";

export const tool: ToolModule<unknown, SageMakerProvider> = {
  name: meta.name,
  description: meta.description,
  schema: SagemakerEndpointHealthInput,
  handler: sagemakerEndpointHealthHandler as ToolModule<unknown, SageMakerProvider>["handler"],
};
