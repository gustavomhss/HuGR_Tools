// @hugr/aws-rds — entry point
export { handleRequest, listTools } from "./server.js";
export { tools, toolByName } from "./manifest.js";
export {
  createAwsClient,
  RDSClient,
} from "./adapter/client.js";
export type { AwsClientConfig, RDSProvider } from "./adapter/client.js";
