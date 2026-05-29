import type { ToolModule } from "@hugr/kernel/tool";
import type { LambdaProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { FunctionHealthSnapshotInput } from "./schema.js";
import { functionHealthSnapshotHandler } from "./handler.js";

export const tool: ToolModule<unknown, LambdaProvider> = {
  name: meta.name,
  description: meta.description,
  schema: FunctionHealthSnapshotInput,
  handler: functionHealthSnapshotHandler as ToolModule<unknown, LambdaProvider>["handler"],
};
