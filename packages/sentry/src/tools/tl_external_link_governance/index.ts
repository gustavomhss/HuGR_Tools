import type { ToolModule } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ExternalLinkGovernanceInput } from "./schema.js";
import { externalLinkGovernanceHandler } from "./handler.js";

export const tool: ToolModule<unknown, SentryClient> = {
  name: meta.name,
  description: meta.description,
  schema: ExternalLinkGovernanceInput,
  handler: externalLinkGovernanceHandler as ToolModule<unknown, SentryClient>["handler"],
};
