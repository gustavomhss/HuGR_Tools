import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { CancellationSpikeAnalysisInput } from "./schema.js";
import { cancellationSpikeAnalysisHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: CancellationSpikeAnalysisInput,
  handler: cancellationSpikeAnalysisHandler as ToolModule<unknown, StripeClient>["handler"],
};
