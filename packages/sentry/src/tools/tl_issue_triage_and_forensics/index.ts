import type { ToolModule } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { IssueTriageAndForensicsInput } from "./schema.js";
import { issueTriageAndForensicsHandler } from "./handler.js";

export const tool: ToolModule<unknown, SentryClient> = {
  name: meta.name,
  description: meta.description,
  schema: IssueTriageAndForensicsInput,
  handler: issueTriageAndForensicsHandler as ToolModule<unknown, SentryClient>["handler"],
};
