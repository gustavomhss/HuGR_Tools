import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsSecurityExtProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SSOAccountAssignmentReviewInput } from "./schema.js";
import { ssoAccountAssignmentReviewHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsSecurityExtProvider> = {
  name: meta.name,
  description: meta.description,
  schema: SSOAccountAssignmentReviewInput,
  handler: ssoAccountAssignmentReviewHandler as ToolModule<unknown, AwsSecurityExtProvider>["handler"],
};
