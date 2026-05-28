import type { ToolModule } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { PostmortemBuilderInput } from "./schema.js";
import { postmortemBuilderHandler } from "./handler.js";

export const tool: ToolModule<unknown, SentryClient> = {
  name: meta.name,
  description: meta.description,
  schema: PostmortemBuilderInput,
  handler: postmortemBuilderHandler as ToolModule<unknown, SentryClient>["handler"],
};
