import type { ToolModule } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ProjectBootstrapVerifyInput } from "./schema.js";
import { projectBootstrapVerifyHandler } from "./handler.js";

export const tool: ToolModule<unknown, VercelClient> = {
  name: meta.name,
  description: meta.description,
  schema: ProjectBootstrapVerifyInput,
  handler: projectBootstrapVerifyHandler as ToolModule<unknown, VercelClient>["handler"],
};
