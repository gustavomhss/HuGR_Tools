import type { ToolModule } from "@hugr/kernel/tool";
import type { IAMProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { PolicyOverprivilegeScanInput } from "./schema.js";
import { policyOverprivilegeScanHandler } from "./handler.js";

export const tool: ToolModule<unknown, IAMProvider> = {
  name: meta.name,
  description: meta.description,
  schema: PolicyOverprivilegeScanInput,
  handler: policyOverprivilegeScanHandler as ToolModule<unknown, IAMProvider>["handler"],
};
