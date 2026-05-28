import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCostProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { OUHierarchyMapInput } from "./schema.js";
import { ouHierarchyMapHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsCostProvider> = {
  name: meta.name,
  description: meta.description,
  schema: OUHierarchyMapInput,
  handler: ouHierarchyMapHandler as ToolModule<unknown, AwsCostProvider>["handler"],
};
