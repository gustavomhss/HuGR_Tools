import type { ToolModule } from "@hugr/kernel/tool";
import type { StripeClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { RegulatoryAuditEvidencePackageInput } from "./schema.js";
import { regulatoryAuditEvidencePackageHandler } from "./handler.js";

export const tool: ToolModule<unknown, StripeClient> = {
  name: meta.name,
  description: meta.description,
  schema: RegulatoryAuditEvidencePackageInput,
  handler: regulatoryAuditEvidencePackageHandler as ToolModule<unknown, StripeClient>["handler"],
};
