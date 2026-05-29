import type { ToolModule } from "@hugr/kernel/tool";
import type { EFSProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { AccessPointAuditInput } from "./schema.js";
import { accessPointAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, EFSProvider> = {
  name: meta.name,
  description: meta.description,
  schema: AccessPointAuditInput,
  handler: accessPointAuditHandler as ToolModule<unknown, EFSProvider>["handler"],
};
