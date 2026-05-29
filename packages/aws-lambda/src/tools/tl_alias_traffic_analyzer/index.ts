import type { ToolModule } from "@hugr/kernel/tool";
import type { LambdaProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { AliasTrafficAnalyzerInput } from "./schema.js";
import { aliasTrafficAnalyzerHandler } from "./handler.js";

export const tool: ToolModule<unknown, LambdaProvider> = {
  name: meta.name,
  description: meta.description,
  schema: AliasTrafficAnalyzerInput,
  handler: aliasTrafficAnalyzerHandler as ToolModule<unknown, LambdaProvider>["handler"],
};
