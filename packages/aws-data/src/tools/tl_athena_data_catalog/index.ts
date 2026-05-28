import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsDataProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { AthenaDataCatalogInput } from "./schema.js";
import { athenaDataCatalogHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsDataProvider> = {
  name: meta.name,
  description: meta.description,
  schema: AthenaDataCatalogInput,
  handler: athenaDataCatalogHandler as ToolModule<unknown, AwsDataProvider>["handler"],
};
