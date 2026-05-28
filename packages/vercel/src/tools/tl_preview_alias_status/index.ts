import type { ToolModule } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { PreviewAliasStatusInput } from "./schema.js";
import { previewAliasStatusHandler } from "./handler.js";

export const tool: ToolModule<unknown, VercelClient> = {
  name: meta.name,
  description: meta.description,
  schema: PreviewAliasStatusInput,
  handler: previewAliasStatusHandler as ToolModule<unknown, VercelClient>["handler"],
};
