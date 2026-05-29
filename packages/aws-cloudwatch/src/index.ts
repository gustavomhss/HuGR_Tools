// @hugr/aws-cloudwatch — entry point
export { handleRequest, listTools } from "./server.js";
export { tools, toolByName } from "./manifest.js";
export {
  createCloudWatchClient,
  createCloudWatchLogsClient,
  createAwsCloudWatchProvider,
  CloudWatchClient,
  CloudWatchLogsClient,
} from "./adapter/client.js";
export type { AwsClientConfig, AwsCloudWatchProvider } from "./adapter/client.js";
