import type { ToolModule } from "@hugr/kernel/tool";
import type { LambdaProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { LambdaColdStartDiagnosisInput } from "./schema.js";
import { lambdaColdStartDiagnosisHandler } from "./handler.js";

export const tool: ToolModule<unknown, LambdaProvider> = {
  name: meta.name,
  description: meta.description,
  schema: LambdaColdStartDiagnosisInput,
  handler: lambdaColdStartDiagnosisHandler as ToolModule<unknown, LambdaProvider>["handler"],
};
