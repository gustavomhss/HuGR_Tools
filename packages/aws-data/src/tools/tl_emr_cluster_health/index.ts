import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsDataProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { EmrClusterHealthInput } from "./schema.js";
import { emrClusterHealthHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsDataProvider> = {
  name: meta.name,
  description: meta.description,
  schema: EmrClusterHealthInput,
  handler: emrClusterHealthHandler as ToolModule<unknown, AwsDataProvider>["handler"],
};
