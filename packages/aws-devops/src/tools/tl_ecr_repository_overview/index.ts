import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsDevopsProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { EcrRepositoryOverviewInput } from "./schema.js";
import { ecrRepositoryOverviewHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsDevopsProvider> = {
  name: meta.name,
  description: meta.description,
  schema: EcrRepositoryOverviewInput,
  handler: ecrRepositoryOverviewHandler as ToolModule<unknown, AwsDevopsProvider>["handler"],
};
