import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsDevopsProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ContainerImageScanInput } from "./schema.js";
import { containerImageScanHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsDevopsProvider> = {
  name: meta.name,
  description: meta.description,
  schema: ContainerImageScanInput,
  handler: containerImageScanHandler as ToolModule<unknown, AwsDevopsProvider>["handler"],
};
