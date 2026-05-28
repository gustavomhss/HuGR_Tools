import type { ToolModule } from "@hugr/kernel/tool";
import type { IAMClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { IamUserRiskAuditInput } from "./schema.js";
import { iamUserRiskAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, IAMClient> = {
  name: meta.name,
  description: meta.description,
  schema: IamUserRiskAuditInput,
  handler: iamUserRiskAuditHandler as ToolModule<unknown, IAMClient>["handler"],
};
