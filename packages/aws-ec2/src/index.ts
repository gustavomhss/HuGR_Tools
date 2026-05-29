// @hugr/aws-ec2 — entry point
export { handleRequest, listTools } from "./server.js";
export { tools, toolByName } from "./manifest.js";
export {
  createAwsClient,
  EC2Client,
} from "./adapter/client.js";
export type { AwsClientConfig, EC2Provider } from "./adapter/client.js";
