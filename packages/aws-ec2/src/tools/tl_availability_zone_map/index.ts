import type { ToolModule } from "@hugr/kernel/tool";
import type { EC2Provider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { AvailabilityZoneMapInput } from "./schema.js";
import { availabilityZoneMapHandler } from "./handler.js";

export const tool: ToolModule<unknown, EC2Provider> = {
  name: meta.name,
  description: meta.description,
  schema: AvailabilityZoneMapInput,
  handler: availabilityZoneMapHandler as ToolModule<unknown, EC2Provider>["handler"],
};
