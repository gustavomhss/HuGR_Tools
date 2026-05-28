import type { ToolModule } from "@hugr/kernel/tool";
import type { EC2Client } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SecurityGroupAuditInput } from "./schema.js";
import { securityGroupAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, EC2Client> = {
  name: meta.name,
  description: meta.description,
  schema: SecurityGroupAuditInput,
  handler: securityGroupAuditHandler as ToolModule<unknown, EC2Client>["handler"],
};
