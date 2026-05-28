import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsContainersProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { EksNodegroupHealthInput } from "./schema.js";
import { eksNodegroupHealthHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsContainersProvider> = {
  name: meta.name,
  description: meta.description,
  schema: EksNodegroupHealthInput,
  handler: eksNodegroupHealthHandler as ToolModule<unknown, AwsContainersProvider>["handler"],
};
