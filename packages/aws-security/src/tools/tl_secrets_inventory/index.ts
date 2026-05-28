import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsSecurityProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SecretsInventoryInput } from "./schema.js";
import { secretsInventoryHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsSecurityProvider> = {
  name: meta.name,
  description: meta.description,
  schema: SecretsInventoryInput,
  handler: secretsInventoryHandler as ToolModule<unknown, AwsSecurityProvider>["handler"],
};
