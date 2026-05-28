import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsStreamingProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { MskClusterHealthInput } from "./schema.js";
import { mskClusterHealthHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsStreamingProvider> = {
  name: meta.name,
  description: meta.description,
  schema: MskClusterHealthInput,
  handler: mskClusterHealthHandler as ToolModule<unknown, AwsStreamingProvider>["handler"],
};
