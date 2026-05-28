import type { ToolModule } from "@hugr/kernel/tool";
import type { IAMClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { IamUserListInput } from "./schema.js";
import { iamUserListHandler } from "./handler.js";

export const tool: ToolModule<unknown, IAMClient> = {
  name: meta.name,
  description: meta.description,
  schema: IamUserListInput,
  handler: iamUserListHandler as ToolModule<unknown, IAMClient>["handler"],
};
