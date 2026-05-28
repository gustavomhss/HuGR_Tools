import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsDevopsProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { EcrLifecycleAuditInput } from "./schema.js";
import { ecrLifecycleAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsDevopsProvider> = {
  name: meta.name,
  description: meta.description,
  schema: EcrLifecycleAuditInput,
  handler: ecrLifecycleAuditHandler as ToolModule<unknown, AwsDevopsProvider>["handler"],
};
