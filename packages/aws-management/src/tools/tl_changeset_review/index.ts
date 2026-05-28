import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsManagementProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ChangesetReviewInput } from "./schema.js";
import { changesetReviewHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsManagementProvider> = {
  name: meta.name,
  description: meta.description,
  schema: ChangesetReviewInput,
  handler: changesetReviewHandler as ToolModule<unknown, AwsManagementProvider>["handler"],
};
