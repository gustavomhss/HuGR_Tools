import type { ToolModule } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SsoLockoutDiagnosisInput } from "./schema.js";
import { ssoLockoutDiagnosisHandler } from "./handler.js";

export const tool: ToolModule<unknown, VercelClient> = {
  name: meta.name,
  description: meta.description,
  schema: SsoLockoutDiagnosisInput,
  handler: ssoLockoutDiagnosisHandler as ToolModule<unknown, VercelClient>["handler"],
};
