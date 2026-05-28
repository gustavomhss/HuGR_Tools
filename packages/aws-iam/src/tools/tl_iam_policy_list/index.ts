import type { ToolModule } from "@hugr/kernel/tool";
import type { IAMClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { IamPolicyListInput } from "./schema.js";
import { iamPolicyListHandler } from "./handler.js";

export const tool: ToolModule<unknown, IAMClient> = {
  name: meta.name,
  description: meta.description,
  schema: IamPolicyListInput,
  handler: iamPolicyListHandler as ToolModule<unknown, IAMClient>["handler"],
};
