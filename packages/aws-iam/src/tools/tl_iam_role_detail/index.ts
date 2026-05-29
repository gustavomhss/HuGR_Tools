import type { ToolModule } from "@hugr/kernel/tool";
import type { IAMProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { IamRoleDetailInput } from "./schema.js";
import { iamRoleDetailHandler } from "./handler.js";

export const tool: ToolModule<unknown, IAMProvider> = {
  name: meta.name,
  description: meta.description,
  schema: IamRoleDetailInput,
  handler: iamRoleDetailHandler as ToolModule<unknown, IAMProvider>["handler"],
};
