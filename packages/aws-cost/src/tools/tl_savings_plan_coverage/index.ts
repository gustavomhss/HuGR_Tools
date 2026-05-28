import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCostProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SavingsPlanCoverageInput } from "./schema.js";
import { savingsPlanCoverageHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsCostProvider> = {
  name: meta.name,
  description: meta.description,
  schema: SavingsPlanCoverageInput,
  handler: savingsPlanCoverageHandler as ToolModule<unknown, AwsCostProvider>["handler"],
};
