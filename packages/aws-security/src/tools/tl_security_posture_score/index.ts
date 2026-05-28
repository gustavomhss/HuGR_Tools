import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsSecurityProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SecurityPostureScoreInput } from "./schema.js";
import { securityPostureScoreHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsSecurityProvider> = {
  name: meta.name,
  description: meta.description,
  schema: SecurityPostureScoreInput,
  handler: securityPostureScoreHandler as ToolModule<unknown, AwsSecurityProvider>["handler"],
};
