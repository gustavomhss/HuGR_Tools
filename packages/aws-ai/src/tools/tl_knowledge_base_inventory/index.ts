import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsAiProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { KnowledgeBaseInventoryInput } from "./schema.js";
import { knowledgeBaseInventoryHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsAiProvider> = {
  name: meta.name,
  description: meta.description,
  schema: KnowledgeBaseInventoryInput,
  handler: knowledgeBaseInventoryHandler as ToolModule<unknown, AwsAiProvider>["handler"],
};
