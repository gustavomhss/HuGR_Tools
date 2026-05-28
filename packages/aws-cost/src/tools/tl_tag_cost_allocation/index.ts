import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCostProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { TagCostAllocationInput } from "./schema.js";
import { tagCostAllocationHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsCostProvider> = {
  name: meta.name,
  description: meta.description,
  schema: TagCostAllocationInput,
  handler: tagCostAllocationHandler as ToolModule<unknown, AwsCostProvider>["handler"],
};
