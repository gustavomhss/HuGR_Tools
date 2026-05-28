import type { ToolModule } from "@hugr/kernel/tool";
import type { LambdaClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { LambdaColdStartDiagnosisInput } from "./schema.js";
import { lambdaColdStartDiagnosisHandler } from "./handler.js";

export const tool: ToolModule<unknown, LambdaClient> = {
  name: meta.name,
  description: meta.description,
  schema: LambdaColdStartDiagnosisInput,
  handler: lambdaColdStartDiagnosisHandler as ToolModule<unknown, LambdaClient>["handler"],
};
