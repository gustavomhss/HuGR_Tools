import type { ToolModule } from "@hugr/kernel/tool";
import type { IAMClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { IamUserDetailInput } from "./schema.js";
import { iamUserDetailHandler } from "./handler.js";

export const tool: ToolModule<unknown, IAMClient> = {
  name: meta.name,
  description: meta.description,
  schema: IamUserDetailInput,
  handler: iamUserDetailHandler as ToolModule<unknown, IAMClient>["handler"],
};
