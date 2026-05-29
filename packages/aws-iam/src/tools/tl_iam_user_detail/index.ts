import type { ToolModule } from "@hugr/kernel/tool";
import type { IAMProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { IamUserDetailInput } from "./schema.js";
import { iamUserDetailHandler } from "./handler.js";

export const tool: ToolModule<unknown, IAMProvider> = {
  name: meta.name,
  description: meta.description,
  schema: IamUserDetailInput,
  handler: iamUserDetailHandler as ToolModule<unknown, IAMProvider>["handler"],
};
