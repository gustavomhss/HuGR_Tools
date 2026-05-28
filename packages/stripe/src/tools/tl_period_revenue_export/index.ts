import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { PeriodRevenueExportInput } from "./schema.js";
import { periodRevenueExportHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: PeriodRevenueExportInput,
  handler: periodRevenueExportHandler as ToolModule<unknown, StripeClient>["handler"],
};
