import type { ToolModule } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { RedirectCollectionAuditInput } from "./schema.js";
import { redirectCollectionAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, VercelClient> = {
  name: meta.name,
  description: meta.description,
  schema: RedirectCollectionAuditInput,
  handler: redirectCollectionAuditHandler as ToolModule<unknown, VercelClient>["handler"],
};
