import type { ToolModule } from "@hugr/kernel/tool";
import type { EC2Provider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SecurityGroupAuditInput } from "./schema.js";
import { securityGroupAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, EC2Provider> = {
  name: meta.name,
  description: meta.description,
  schema: SecurityGroupAuditInput,
  handler: securityGroupAuditHandler as ToolModule<unknown, EC2Provider>["handler"],
};
