import type { ToolModule } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { CronCheckinDiagnosisInput } from "./schema.js";
import { cronCheckinDiagnosisHandler } from "./handler.js";

export const tool: ToolModule<unknown, SentryClient> = {
  name: meta.name,
  description: meta.description,
  schema: CronCheckinDiagnosisInput,
  handler: cronCheckinDiagnosisHandler as ToolModule<unknown, SentryClient>["handler"],
};
