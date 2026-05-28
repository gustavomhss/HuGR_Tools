import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsSecurityExtProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { MacieSensitiveDataScanInput } from "./schema.js";
import { macieSensitiveDataScanHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsSecurityExtProvider> = {
  name: meta.name,
  description: meta.description,
  schema: MacieSensitiveDataScanInput,
  handler: macieSensitiveDataScanHandler as ToolModule<unknown, AwsSecurityExtProvider>["handler"],
};
