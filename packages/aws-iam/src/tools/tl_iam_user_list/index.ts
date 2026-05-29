import type { ToolModule } from "@hugr/kernel/tool";
import type { IAMProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { IamUserListInput } from "./schema.js";
import { iamUserListHandler } from "./handler.js";

export const tool: ToolModule<unknown, IAMProvider> = {
  name: meta.name,
  description: meta.description,
  schema: IamUserListInput,
  handler: iamUserListHandler as ToolModule<unknown, IAMProvider>["handler"],
};
