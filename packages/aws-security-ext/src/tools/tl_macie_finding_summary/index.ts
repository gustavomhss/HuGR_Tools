import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsSecurityExtProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { MacieFindingSummaryInput } from "./schema.js";
import { macieFindingSummaryHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsSecurityExtProvider> = {
  name: meta.name,
  description: meta.description,
  schema: MacieFindingSummaryInput,
  handler: macieFindingSummaryHandler as ToolModule<unknown, AwsSecurityExtProvider>["handler"],
};
