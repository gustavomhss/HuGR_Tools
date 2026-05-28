import type { ToolModule } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { MemberAccessProfileInput } from "./schema.js";
import { memberAccessProfileHandler } from "./handler.js";

export const tool: ToolModule<unknown, SentryClient> = {
  name: meta.name,
  description: meta.description,
  schema: MemberAccessProfileInput,
  handler: memberAccessProfileHandler as ToolModule<unknown, SentryClient>["handler"],
};
