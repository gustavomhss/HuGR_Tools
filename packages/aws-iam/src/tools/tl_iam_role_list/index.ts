import type { ToolModule } from "@hugr/kernel/tool";
import type { IAMClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { IamRoleListInput } from "./schema.js";
import { iamRoleListHandler } from "./handler.js";

export const tool: ToolModule<unknown, IAMClient> = {
  name: meta.name,
  description: meta.description,
  schema: IamRoleListInput,
  handler: iamRoleListHandler as ToolModule<unknown, IAMClient>["handler"],
};
