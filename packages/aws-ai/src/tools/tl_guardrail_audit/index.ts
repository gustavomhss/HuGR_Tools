import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsAiProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { GuardrailAuditInput } from "./schema.js";
import { guardrailAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsAiProvider> = {
  name: meta.name,
  description: meta.description,
  schema: GuardrailAuditInput,
  handler: guardrailAuditHandler as ToolModule<unknown, AwsAiProvider>["handler"],
};
