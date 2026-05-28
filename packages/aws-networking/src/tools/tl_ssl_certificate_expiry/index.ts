import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsNetworkingProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SslCertificateExpiryInput } from "./schema.js";
import { sslCertificateExpiryHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsNetworkingProvider> = {
  name: meta.name,
  description: meta.description,
  schema: SslCertificateExpiryInput,
  handler: sslCertificateExpiryHandler as ToolModule<unknown, AwsNetworkingProvider>["handler"],
};
