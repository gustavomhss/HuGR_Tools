import type { ToolModule } from "@hugr/kernel/tool";
import type { LambdaClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { CodeSigningComplianceInput } from "./schema.js";
import { codeSigningComplianceHandler } from "./handler.js";

export const tool: ToolModule<unknown, LambdaClient> = {
  name: meta.name,
  description: meta.description,
  schema: CodeSigningComplianceInput,
  handler: codeSigningComplianceHandler as ToolModule<unknown, LambdaClient>["handler"],
};
