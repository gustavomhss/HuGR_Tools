import type { ToolModule } from "@hugr/kernel/tool";
import type { SageMakerClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SagemakerNotebookAuditInput } from "./schema.js";
import { sagemakerNotebookAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, SageMakerClient> = {
  name: meta.name,
  description: meta.description,
  schema: SagemakerNotebookAuditInput,
  handler: sagemakerNotebookAuditHandler as ToolModule<unknown, SageMakerClient>["handler"],
};
