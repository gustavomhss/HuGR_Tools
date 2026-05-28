import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCicdExtProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ArtifactDomainAuditInput } from "./schema.js";
import { artifactDomainAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsCicdExtProvider> = {
  name: meta.name,
  description: meta.description,
  schema: ArtifactDomainAuditInput,
  handler: artifactDomainAuditHandler as ToolModule<unknown, AwsCicdExtProvider>["handler"],
};
