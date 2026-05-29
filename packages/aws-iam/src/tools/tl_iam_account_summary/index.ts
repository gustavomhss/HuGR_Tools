import type { ToolModule } from "@hugr/kernel/tool";
import type { IAMProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { IamAccountSummaryInput } from "./schema.js";
import { iamAccountSummaryHandler } from "./handler.js";

export const tool: ToolModule<unknown, IAMProvider> = {
  name: meta.name,
  description: meta.description,
  schema: IamAccountSummaryInput,
  handler: iamAccountSummaryHandler as ToolModule<unknown, IAMProvider>["handler"],
};
