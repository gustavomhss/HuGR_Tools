import type { ToolModule } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ServiceTopologySnapshotInput } from "./schema.js";
import { serviceTopologySnapshotHandler } from "./handler.js";

export const tool: ToolModule<unknown, PagerDutyClient> = {
  name: meta.name,
  description: meta.description,
  schema: ServiceTopologySnapshotInput,
  handler: serviceTopologySnapshotHandler as ToolModule<unknown, PagerDutyClient>["handler"],
};
