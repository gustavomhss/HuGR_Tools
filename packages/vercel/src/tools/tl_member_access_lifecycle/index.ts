import type { ToolModule } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { MemberAccessLifecycleInput } from "./schema.js";
import { memberAccessLifecycleHandler } from "./handler.js";

export const tool: ToolModule<unknown, VercelClient> = {
  name: meta.name,
  description: meta.description,
  schema: MemberAccessLifecycleInput,
  handler: memberAccessLifecycleHandler as ToolModule<unknown, VercelClient>["handler"],
};
