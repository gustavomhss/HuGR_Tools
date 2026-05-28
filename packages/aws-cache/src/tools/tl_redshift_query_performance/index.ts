import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCacheProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { RedshiftQueryPerformanceInput } from "./schema.js";
import { redshiftQueryPerformanceHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsCacheProvider> = {
  name: meta.name,
  description: meta.description,
  schema: RedshiftQueryPerformanceInput,
  handler: redshiftQueryPerformanceHandler as ToolModule<unknown, AwsCacheProvider>["handler"],
};
