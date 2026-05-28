import type { ToolModule } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { TeamMigrationVerifierInput } from "./schema.js";
import { teamMigrationVerifierHandler } from "./handler.js";

export const tool: ToolModule<unknown, SentryClient> = {
  name: meta.name,
  description: meta.description,
  schema: TeamMigrationVerifierInput,
  handler: teamMigrationVerifierHandler as ToolModule<unknown, SentryClient>["handler"],
};
