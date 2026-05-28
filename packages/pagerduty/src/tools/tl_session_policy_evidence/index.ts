import type { ToolModule } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SessionPolicyEvidenceInput } from "./schema.js";
import { sessionPolicyEvidenceHandler } from "./handler.js";

export const tool: ToolModule<unknown, PagerDutyClient> = {
  name: meta.name,
  description: meta.description,
  schema: SessionPolicyEvidenceInput,
  handler: sessionPolicyEvidenceHandler as ToolModule<unknown, PagerDutyClient>["handler"],
};
