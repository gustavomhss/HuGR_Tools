import type { ToolModule } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ExtensionHealthDiagnosisInput } from "./schema.js";
import { extensionHealthDiagnosisHandler } from "./handler.js";

export const tool: ToolModule<unknown, PagerDutyClient> = {
  name: meta.name,
  description: meta.description,
  schema: ExtensionHealthDiagnosisInput,
  handler: extensionHealthDiagnosisHandler as ToolModule<unknown, PagerDutyClient>["handler"],
};
