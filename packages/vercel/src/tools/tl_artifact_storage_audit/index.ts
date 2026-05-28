import type { ToolModule } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ArtifactStorageAuditInput } from "./schema.js";
import { artifactStorageAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, VercelClient> = {
  name: meta.name,
  description: meta.description,
  schema: ArtifactStorageAuditInput,
  handler: artifactStorageAuditHandler as ToolModule<unknown, VercelClient>["handler"],
};
