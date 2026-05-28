import type { ToolModule } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SessionCompromiseAssessmentInput } from "./schema.js";
import { sessionCompromiseAssessmentHandler } from "./handler.js";

export const tool: ToolModule<unknown, SupabaseProvider> = {
  name: meta.name,
  description: meta.description,
  schema: SessionCompromiseAssessmentInput,
  handler: sessionCompromiseAssessmentHandler as ToolModule<unknown, SupabaseProvider>["handler"],
};
