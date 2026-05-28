import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsDevopsProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SsmParameterExplorerInput } from "./schema.js";
import { ssmParameterExplorerHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsDevopsProvider> = {
  name: meta.name,
  description: meta.description,
  schema: SsmParameterExplorerInput,
  handler: ssmParameterExplorerHandler as ToolModule<unknown, AwsDevopsProvider>["handler"],
};
