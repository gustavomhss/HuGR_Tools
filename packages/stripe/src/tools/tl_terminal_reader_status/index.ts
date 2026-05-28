import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { TerminalReaderStatusInput } from "./schema.js";
import { terminalReaderStatusHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: TerminalReaderStatusInput,
  handler: terminalReaderStatusHandler as ToolModule<unknown, StripeClient>["handler"],
};
