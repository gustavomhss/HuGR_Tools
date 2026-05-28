import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsDevopsProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { BuildFailureTriageInput } from "./schema.js";
import { buildFailureTriageHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsDevopsProvider> = {
  name: meta.name,
  description: meta.description,
  schema: BuildFailureTriageInput,
  handler: buildFailureTriageHandler as ToolModule<unknown, AwsDevopsProvider>["handler"],
};
