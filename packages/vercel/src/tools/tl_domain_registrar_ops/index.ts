import type { ToolModule } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DomainRegistrarOpsInput } from "./schema.js";
import { domainRegistrarOpsHandler } from "./handler.js";

export const tool: ToolModule<unknown, VercelClient> = {
  name: meta.name,
  description: meta.description,
  schema: DomainRegistrarOpsInput,
  handler: domainRegistrarOpsHandler as ToolModule<unknown, VercelClient>["handler"],
};
