import type { ToolModule } from "@hugr/kernel/tool";
import type { EC2Client } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { KeyPairInventoryInput } from "./schema.js";
import { keyPairInventoryHandler } from "./handler.js";

export const tool: ToolModule<unknown, EC2Client> = {
  name: meta.name,
  description: meta.description,
  schema: KeyPairInventoryInput,
  handler: keyPairInventoryHandler as ToolModule<unknown, EC2Client>["handler"],
};
