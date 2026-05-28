import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsSecurityExtProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DetectiveGraphInvestigationInput } from "./schema.js";
import { detectiveGraphInvestigationHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsSecurityExtProvider> = {
  name: meta.name,
  description: meta.description,
  schema: DetectiveGraphInvestigationInput,
  handler: detectiveGraphInvestigationHandler as ToolModule<unknown, AwsSecurityExtProvider>["handler"],
};
