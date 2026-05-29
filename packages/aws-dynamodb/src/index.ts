// @hugr/aws-dynamodb — entry point
export { handleRequest, listTools } from "./server.js";
export { tools, toolByName } from "./manifest.js";
export {
  createAwsClient,
  DynamoDBClient,
} from "./adapter/client.js";
export type { AwsClientConfig, DynamoDBProvider } from "./adapter/client.js";
