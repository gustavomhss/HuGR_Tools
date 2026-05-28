import type { ToolModule } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SandboxGovernanceReporterInput } from "./schema.js";
import { sandboxGovernanceReporterHandler } from "./handler.js";

export const tool: ToolModule<unknown, VercelClient> = {
  name: meta.name,
  description: meta.description,
  schema: SandboxGovernanceReporterInput,
  handler: sandboxGovernanceReporterHandler as ToolModule<unknown, VercelClient>["handler"],
};
