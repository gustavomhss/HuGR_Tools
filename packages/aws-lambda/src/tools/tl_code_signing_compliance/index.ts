import type { ToolModule } from "@hugr/kernel/tool";
import type { LambdaProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { CodeSigningComplianceInput } from "./schema.js";
import { codeSigningComplianceHandler } from "./handler.js";

export const tool: ToolModule<unknown, LambdaProvider> = {
  name: meta.name,
  description: meta.description,
  schema: CodeSigningComplianceInput,
  handler: codeSigningComplianceHandler as ToolModule<unknown, LambdaProvider>["handler"],
};
