import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsDataProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { GlueCatalogAuditInput } from "./schema.js";
import { glueCatalogAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsDataProvider> = {
  name: meta.name,
  description: meta.description,
  schema: GlueCatalogAuditInput,
  handler: glueCatalogAuditHandler as ToolModule<unknown, AwsDataProvider>["handler"],
};
