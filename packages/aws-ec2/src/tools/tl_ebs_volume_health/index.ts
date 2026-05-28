import type { ToolModule } from "@hugr/kernel/tool";
import type { EC2Client } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { EbsVolumeHealthInput } from "./schema.js";
import { ebsVolumeHealthHandler } from "./handler.js";

export const tool: ToolModule<unknown, EC2Client> = {
  name: meta.name,
  description: meta.description,
  schema: EbsVolumeHealthInput,
  handler: ebsVolumeHealthHandler as ToolModule<unknown, EC2Client>["handler"],
};
