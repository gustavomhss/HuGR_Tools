import type { ToolModule } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { IncidentHealthSnapshotInput } from "./schema.js";
import { incidentHealthSnapshotHandler } from "./handler.js";

export const tool: ToolModule<unknown, PagerDutyClient> = {
  name: meta.name,
  description: meta.description,
  schema: IncidentHealthSnapshotInput,
  handler: incidentHealthSnapshotHandler as ToolModule<unknown, PagerDutyClient>["handler"],
};
