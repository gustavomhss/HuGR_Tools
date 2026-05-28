import type { ToolModule } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DetectorHealthCheckInput } from "./schema.js";
import { detectorHealthCheckHandler } from "./handler.js";

export const tool: ToolModule<unknown, SentryClient> = {
  name: meta.name,
  description: meta.description,
  schema: DetectorHealthCheckInput,
  handler: detectorHealthCheckHandler as ToolModule<unknown, SentryClient>["handler"],
};
