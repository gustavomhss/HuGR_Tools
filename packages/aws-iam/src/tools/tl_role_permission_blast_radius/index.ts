import type { ToolModule } from "@hugr/kernel/tool";
import type { IAMClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { RolePermissionBlastRadiusInput } from "./schema.js";
import { rolePermissionBlastRadiusHandler } from "./handler.js";

export const tool: ToolModule<unknown, IAMClient> = {
  name: meta.name,
  description: meta.description,
  schema: RolePermissionBlastRadiusInput,
  handler: rolePermissionBlastRadiusHandler as ToolModule<unknown, IAMClient>["handler"],
};
