import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsContainersProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { EksFargateProfilesInput } from "./schema.js";
import { eksFargateProfilesHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsContainersProvider> = {
  name: meta.name,
  description: meta.description,
  schema: EksFargateProfilesInput,
  handler: eksFargateProfilesHandler as ToolModule<unknown, AwsContainersProvider>["handler"],
};
