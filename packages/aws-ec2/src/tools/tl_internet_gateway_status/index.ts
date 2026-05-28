import type { ToolModule } from "@hugr/kernel/tool";
import type { EC2Client } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { InternetGatewayStatusInput } from "./schema.js";
import { internetGatewayStatusHandler } from "./handler.js";

export const tool: ToolModule<unknown, EC2Client> = {
  name: meta.name,
  description: meta.description,
  schema: InternetGatewayStatusInput,
  handler: internetGatewayStatusHandler as ToolModule<unknown, EC2Client>["handler"],
};
