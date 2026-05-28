import type { ToolModule } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ProjectDsnAuditInput } from "./schema.js";
import { projectDsnAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, SentryClient> = {
  name: meta.name,
  description: meta.description,
  schema: ProjectDsnAuditInput,
  handler: projectDsnAuditHandler as ToolModule<unknown, SentryClient>["handler"],
};
