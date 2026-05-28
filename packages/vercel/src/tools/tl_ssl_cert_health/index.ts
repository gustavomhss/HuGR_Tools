import type { ToolModule } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SslCertHealthInput } from "./schema.js";
import { sslCertHealthHandler } from "./handler.js";

export const tool: ToolModule<unknown, VercelClient> = {
  name: meta.name,
  description: meta.description,
  schema: SslCertHealthInput,
  handler: sslCertHealthHandler as ToolModule<unknown, VercelClient>["handler"],
};
