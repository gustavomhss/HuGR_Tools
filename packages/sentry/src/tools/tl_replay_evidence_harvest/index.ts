import type { ToolModule } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ReplayEvidenceHarvestInput } from "./schema.js";
import { replayEvidenceHarvestHandler } from "./handler.js";

export const tool: ToolModule<unknown, SentryClient> = {
  name: meta.name,
  description: meta.description,
  schema: ReplayEvidenceHarvestInput,
  handler: replayEvidenceHarvestHandler as ToolModule<unknown, SentryClient>["handler"],
};
