import type { ToolModule } from "@hugr/kernel/tool";
import type { EC2Provider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { VpcTopologySnapshotInput } from "./schema.js";
import { vpcTopologySnapshotHandler } from "./handler.js";

export const tool: ToolModule<unknown, EC2Provider> = {
  name: meta.name,
  description: meta.description,
  schema: VpcTopologySnapshotInput,
  handler: vpcTopologySnapshotHandler as ToolModule<unknown, EC2Provider>["handler"],
};
