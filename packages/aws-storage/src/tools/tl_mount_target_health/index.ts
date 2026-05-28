import type { ToolModule } from "@hugr/kernel/tool";
import type { EFSClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { MountTargetHealthInput } from "./schema.js";
import { mountTargetHealthHandler } from "./handler.js";

export const tool: ToolModule<unknown, EFSClient> = {
  name: meta.name,
  description: meta.description,
  schema: MountTargetHealthInput,
  handler: mountTargetHealthHandler as ToolModule<unknown, EFSClient>["handler"],
};
