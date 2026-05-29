import type { ToolModule } from "@hugr/kernel/tool";
import type { DynamoDBProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { CapacityUtilizationAuditInput } from "./schema.js";
import { capacityUtilizationAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, DynamoDBProvider> = {
  name: meta.name,
  description: meta.description,
  schema: CapacityUtilizationAuditInput,
  handler: capacityUtilizationAuditHandler as ToolModule<unknown, DynamoDBProvider>["handler"],
};
