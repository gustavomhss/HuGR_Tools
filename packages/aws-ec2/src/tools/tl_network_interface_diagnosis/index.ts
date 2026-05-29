import type { ToolModule } from "@hugr/kernel/tool";
import type { EC2Provider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { NetworkInterfaceDiagnosisInput } from "./schema.js";
import { networkInterfaceDiagnosisHandler } from "./handler.js";

export const tool: ToolModule<unknown, EC2Provider> = {
  name: meta.name,
  description: meta.description,
  schema: NetworkInterfaceDiagnosisInput,
  handler: networkInterfaceDiagnosisHandler as ToolModule<unknown, EC2Provider>["handler"],
};
