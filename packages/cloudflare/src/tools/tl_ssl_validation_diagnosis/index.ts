import type { ToolModule } from "@hugr/kernel/tool";
import type { CloudflareClient } from "../../adapter/client";
import { meta } from "./meta.js";
import { SslValidationDiagnosisInput } from "./schema.js";
import { sslValidationDiagnosisHandler } from "./handler.js";
import { FREE_TOOLS } from "../../constants.js";

export const tool: ToolModule<unknown, CloudflareClient> = {
  name: meta.name,
  description: meta.description,
  schema: SslValidationDiagnosisInput,
  handler: sslValidationDiagnosisHandler as ToolModule<unknown, CloudflareClient>["handler"],
  premium: !FREE_TOOLS.some((n) => n === meta.name),
};
