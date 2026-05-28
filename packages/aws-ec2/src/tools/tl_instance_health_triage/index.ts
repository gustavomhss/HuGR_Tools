import type { ToolModule } from "@hugr/kernel/tool";
import type { EC2Client } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { InstanceHealthTriageInput } from "./schema.js";
import { instanceHealthTriageHandler } from "./handler.js";

export const tool: ToolModule<unknown, EC2Client> = {
  name: meta.name,
  description: meta.description,
  schema: InstanceHealthTriageInput,
  handler: instanceHealthTriageHandler as ToolModule<unknown, EC2Client>["handler"],
};
