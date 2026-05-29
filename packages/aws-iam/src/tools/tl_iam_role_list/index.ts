import type { ToolModule } from "@hugr/kernel/tool";
import type { IAMProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { IamRoleListInput } from "./schema.js";
import { iamRoleListHandler } from "./handler.js";

export const tool: ToolModule<unknown, IAMProvider> = {
  name: meta.name,
  description: meta.description,
  schema: IamRoleListInput,
  handler: iamRoleListHandler as ToolModule<unknown, IAMProvider>["handler"],
};
