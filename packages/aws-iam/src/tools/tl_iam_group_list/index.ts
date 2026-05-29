import type { ToolModule } from "@hugr/kernel/tool";
import type { IAMProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { IamGroupListInput } from "./schema.js";
import { iamGroupListHandler } from "./handler.js";

export const tool: ToolModule<unknown, IAMProvider> = {
  name: meta.name,
  description: meta.description,
  schema: IamGroupListInput,
  handler: iamGroupListHandler as ToolModule<unknown, IAMProvider>["handler"],
};
