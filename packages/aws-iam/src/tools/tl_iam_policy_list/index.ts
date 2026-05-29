import type { ToolModule } from "@hugr/kernel/tool";
import type { IAMProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { IamPolicyListInput } from "./schema.js";
import { iamPolicyListHandler } from "./handler.js";

export const tool: ToolModule<unknown, IAMProvider> = {
  name: meta.name,
  description: meta.description,
  schema: IamPolicyListInput,
  handler: iamPolicyListHandler as ToolModule<unknown, IAMProvider>["handler"],
};
