import type { ToolModule } from "@hugr/kernel/tool";
import type { EC2Client } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { NatGatewayOverviewInput } from "./schema.js";
import { natGatewayOverviewHandler } from "./handler.js";

export const tool: ToolModule<unknown, EC2Client> = {
  name: meta.name,
  description: meta.description,
  schema: NatGatewayOverviewInput,
  handler: natGatewayOverviewHandler as ToolModule<unknown, EC2Client>["handler"],
};
