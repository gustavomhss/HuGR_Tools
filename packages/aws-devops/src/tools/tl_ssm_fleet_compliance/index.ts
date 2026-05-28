import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsDevopsProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SsmFleetComplianceInput } from "./schema.js";
import { ssmFleetComplianceHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsDevopsProvider> = {
  name: meta.name,
  description: meta.description,
  schema: SsmFleetComplianceInput,
  handler: ssmFleetComplianceHandler as ToolModule<unknown, AwsDevopsProvider>["handler"],
};
