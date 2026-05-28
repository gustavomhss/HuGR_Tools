import type { ToolModule } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { OncallContactResolverInput } from "./schema.js";
import { oncallContactResolverHandler } from "./handler.js";

export const tool: ToolModule<unknown, PagerDutyClient> = {
  name: meta.name,
  description: meta.description,
  schema: OncallContactResolverInput,
  handler: oncallContactResolverHandler as ToolModule<unknown, PagerDutyClient>["handler"],
};
