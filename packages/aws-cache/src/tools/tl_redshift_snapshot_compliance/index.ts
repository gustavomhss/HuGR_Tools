import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCacheProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { RedshiftSnapshotComplianceInput } from "./schema.js";
import { redshiftSnapshotComplianceHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsCacheProvider> = {
  name: meta.name,
  description: meta.description,
  schema: RedshiftSnapshotComplianceInput,
  handler: redshiftSnapshotComplianceHandler as ToolModule<unknown, AwsCacheProvider>["handler"],
};
