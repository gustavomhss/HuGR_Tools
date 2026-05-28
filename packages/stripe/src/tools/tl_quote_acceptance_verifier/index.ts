import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { QuoteAcceptanceVerifierInput } from "./schema.js";
import { quoteAcceptanceVerifierHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: QuoteAcceptanceVerifierInput,
  handler: quoteAcceptanceVerifierHandler as ToolModule<unknown, StripeClient>["handler"],
};
