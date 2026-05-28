import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsSecurityProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { InspectorFindingDetailsInput } from "./schema.js";
import { inspectorFindingDetailsHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsSecurityProvider> = {
  name: meta.name,
  description: meta.description,
  schema: InspectorFindingDetailsInput,
  handler: inspectorFindingDetailsHandler as ToolModule<unknown, AwsSecurityProvider>["handler"],
};
