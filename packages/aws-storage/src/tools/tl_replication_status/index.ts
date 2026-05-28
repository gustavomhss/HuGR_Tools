import type { ToolModule } from "@hugr/kernel/tool";
import type { EFSClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ReplicationStatusInput } from "./schema.js";
import { replicationStatusHandler } from "./handler.js";

export const tool: ToolModule<unknown, EFSClient> = {
  name: meta.name,
  description: meta.description,
  schema: ReplicationStatusInput,
  handler: replicationStatusHandler as ToolModule<unknown, EFSClient>["handler"],
};
