import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsSecurityExtProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { MacieBucketInventoryInput } from "./schema.js";
import { macieBucketInventoryHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsSecurityExtProvider> = {
  name: meta.name,
  description: meta.description,
  schema: MacieBucketInventoryInput,
  handler: macieBucketInventoryHandler as ToolModule<unknown, AwsSecurityExtProvider>["handler"],
};
