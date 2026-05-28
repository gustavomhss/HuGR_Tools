import type { ToolModule } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { VendorOffboardPrecheckInput } from "./schema.js";
import { vendorOffboardPrecheckHandler } from "./handler.js";

export const tool: ToolModule<unknown, VercelClient> = {
  name: meta.name,
  description: meta.description,
  schema: VendorOffboardPrecheckInput,
  handler: vendorOffboardPrecheckHandler as ToolModule<unknown, VercelClient>["handler"],
};
