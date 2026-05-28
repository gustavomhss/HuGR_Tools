import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsDataProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { GlueEtlFailureTriageInput } from "./schema.js";
import { glueEtlFailureTriageHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsDataProvider> = {
  name: meta.name,
  description: meta.description,
  schema: GlueEtlFailureTriageInput,
  handler: glueEtlFailureTriageHandler as ToolModule<unknown, AwsDataProvider>["handler"],
};
