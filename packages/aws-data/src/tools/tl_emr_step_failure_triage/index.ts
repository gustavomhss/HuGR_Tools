import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsDataProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { EmrStepFailureTriageInput } from "./schema.js";
import { emrStepFailureTriageHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsDataProvider> = {
  name: meta.name,
  description: meta.description,
  schema: EmrStepFailureTriageInput,
  handler: emrStepFailureTriageHandler as ToolModule<unknown, AwsDataProvider>["handler"],
};
