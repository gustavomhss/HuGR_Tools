import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsSecurityProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SecretsRotationComplianceInput } from "./schema.js";
import { secretsRotationComplianceHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsSecurityProvider> = {
  name: meta.name,
  description: meta.description,
  schema: SecretsRotationComplianceInput,
  handler: secretsRotationComplianceHandler as ToolModule<unknown, AwsSecurityProvider>["handler"],
};
