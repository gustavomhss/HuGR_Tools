import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCicdExtProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ProtonEnvironmentStatusInput } from "./schema.js";
import { protonEnvironmentStatusHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsCicdExtProvider> = {
  name: meta.name,
  description: meta.description,
  schema: ProtonEnvironmentStatusInput,
  handler: protonEnvironmentStatusHandler as ToolModule<unknown, AwsCicdExtProvider>["handler"],
};
