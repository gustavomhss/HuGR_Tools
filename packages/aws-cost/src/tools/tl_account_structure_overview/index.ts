import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCostProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { AccountStructureOverviewInput } from "./schema.js";
import { accountStructureOverviewHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsCostProvider> = {
  name: meta.name,
  description: meta.description,
  schema: AccountStructureOverviewInput,
  handler: accountStructureOverviewHandler as ToolModule<unknown, AwsCostProvider>["handler"],
};
