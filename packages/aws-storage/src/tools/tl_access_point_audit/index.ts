import type { ToolModule } from "@hugr/kernel/tool";
import type { EFSClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { AccessPointAuditInput } from "./schema.js";
import { accessPointAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, EFSClient> = {
  name: meta.name,
  description: meta.description,
  schema: AccessPointAuditInput,
  handler: accessPointAuditHandler as ToolModule<unknown, EFSClient>["handler"],
};
