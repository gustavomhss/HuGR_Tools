import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DisputePortfolioReviewInput } from "./schema.js";
import { disputePortfolioReviewHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: DisputePortfolioReviewInput,
  handler: disputePortfolioReviewHandler as ToolModule<unknown, StripeClient>["handler"],
};
