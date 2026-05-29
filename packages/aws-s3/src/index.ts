// @hugr/aws-s3 — entry point
export { handleRequest, listTools } from "./server.js";
export { tools, toolByName } from "./manifest.js";
export {
  createAwsClient,
  S3Client,
} from "./adapter/client.js";
export type { AwsClientConfig, S3Provider } from "./adapter/client.js";
