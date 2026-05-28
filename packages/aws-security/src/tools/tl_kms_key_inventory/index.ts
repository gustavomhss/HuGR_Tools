import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsSecurityProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { KmsKeyInventoryInput } from "./schema.js";
import { kmsKeyInventoryHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsSecurityProvider> = {
  name: meta.name,
  description: meta.description,
  schema: KmsKeyInventoryInput,
  handler: kmsKeyInventoryHandler as ToolModule<unknown, AwsSecurityProvider>["handler"],
};
