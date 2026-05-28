import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsDataProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { EmrInstanceFleetStatusInput } from "./schema.js";
import { emrInstanceFleetStatusHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsDataProvider> = {
  name: meta.name,
  description: meta.description,
  schema: EmrInstanceFleetStatusInput,
  handler: emrInstanceFleetStatusHandler as ToolModule<unknown, AwsDataProvider>["handler"],
};
