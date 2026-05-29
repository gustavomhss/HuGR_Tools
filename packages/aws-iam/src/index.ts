// @hugr/aws-iam — entry point
export { handleRequest, listTools } from "./server.js";
export { tools, toolByName } from "./manifest.js";
export {
  createAwsClient,
  IAMClient,
} from "./adapter/client.js";
export type { AwsClientConfig, IAMProvider } from "./adapter/client.js";
