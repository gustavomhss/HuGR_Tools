import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCacheProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { RedshiftClusterStatusInput } from "./schema.js";
import { redshiftClusterStatusHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsCacheProvider> = {
  name: meta.name,
  description: meta.description,
  schema: RedshiftClusterStatusInput,
  handler: redshiftClusterStatusHandler as ToolModule<unknown, AwsCacheProvider>["handler"],
};
