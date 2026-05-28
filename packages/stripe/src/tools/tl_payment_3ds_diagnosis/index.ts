import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { Payment3dsDiagnosisInput } from "./schema.js";
import { payment3dsDiagnosisHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: Payment3dsDiagnosisInput,
  handler: payment3dsDiagnosisHandler as ToolModule<unknown, StripeClient>["handler"],
};
