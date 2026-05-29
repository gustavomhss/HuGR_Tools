import type { ToolModule } from "@hugr/kernel/tool";
import type { EFSProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { MountTargetHealthInput } from "./schema.js";
import { mountTargetHealthHandler } from "./handler.js";

export const tool: ToolModule<unknown, EFSProvider> = {
  name: meta.name,
  description: meta.description,
  schema: MountTargetHealthInput,
  handler: mountTargetHealthHandler as ToolModule<unknown, EFSProvider>["handler"],
};
