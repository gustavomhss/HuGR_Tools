import type { ToolModule } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ConnectionPoolDiagnosticsInput } from "./schema.js";
import { connectionPoolDiagnosticsHandler } from "./handler.js";

export const tool: ToolModule<unknown, SupabaseProvider> = {
  name: meta.name,
  description: meta.description,
  schema: ConnectionPoolDiagnosticsInput,
  handler: connectionPoolDiagnosticsHandler as ToolModule<unknown, SupabaseProvider>["handler"],
};
