import type { ToolModule } from "@hugr/kernel/tool";
import type { EC2Client } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SnapshotLifecycleAuditInput } from "./schema.js";
import { snapshotLifecycleAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, EC2Client> = {
  name: meta.name,
  description: meta.description,
  schema: SnapshotLifecycleAuditInput,
  handler: snapshotLifecycleAuditHandler as ToolModule<unknown, EC2Client>["handler"],
};
