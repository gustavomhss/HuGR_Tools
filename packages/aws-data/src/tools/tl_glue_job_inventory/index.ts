import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsDataProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { GlueJobInventoryInput } from "./schema.js";
import { glueJobInventoryHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsDataProvider> = {
  name: meta.name,
  description: meta.description,
  schema: GlueJobInventoryInput,
  handler: glueJobInventoryHandler as ToolModule<unknown, AwsDataProvider>["handler"],
};
