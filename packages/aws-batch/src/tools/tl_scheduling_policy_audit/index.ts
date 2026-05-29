import type { ToolModule } from "@hugr/kernel/tool";
import type { BatchProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SchedulingPolicyAuditInput } from "./schema.js";
import { schedulingPolicyAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, BatchProvider> = {
  name: meta.name,
  description: meta.description,
  schema: SchedulingPolicyAuditInput,
  handler: schedulingPolicyAuditHandler as ToolModule<unknown, BatchProvider>["handler"],
};
