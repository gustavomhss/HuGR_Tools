// AWS Networking SDK client factory
// Auth: AWS default credential chain (env vars, IAM role, SSO, etc.)
// SDK handles retry, backoff, and credential rotation automatically.

import { ElasticLoadBalancingV2Client, type ElasticLoadBalancingV2ClientConfig } from "@aws-sdk/client-elastic-load-balancing-v2";
import { Route53Client, type Route53ClientConfig } from "@aws-sdk/client-route-53";
import { CloudFrontClient, type CloudFrontClientConfig } from "@aws-sdk/client-cloudfront";
import { APIGatewayClient, type APIGatewayClientConfig } from "@aws-sdk/client-api-gateway";
import { AWS_DEFAULT_REGION } from "../constants.js";

// === Client config ===

export interface AwsClientConfig {
  /** AWS region. Defaults to AWS_REGION env var, then "us-east-1". */
  region?: string;
  /** Explicit access key ID. If omitted, SDK uses default credential chain. */
  accessKeyId?: string;
  /** Explicit secret access key. Required if accessKeyId is provided. */
  secretAccessKey?: string;
  /** Optional session token for temporary credentials (STS). */
  sessionToken?: string;
  /** Optional endpoint override for testing (e.g., LocalStack). */
  endpoint?: string;
}

// === Shared credential builder ===

function buildCredentials(config?: AwsClientConfig) {
  if (config?.accessKeyId) {
    return {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey!,
      sessionToken: config.sessionToken,
    };
  }
  return undefined;
}

function getRegion(config?: AwsClientConfig): string {
  return config?.region ?? process.env.AWS_REGION ?? AWS_DEFAULT_REGION;
}

// === Client factories ===

/**
 * Create an AWS ElasticLoadBalancingV2Client with configurable credentials.
 *
 * Credential resolution order:
 * 1. Explicit credentials (if accessKeyId provided)
 * 2. AWS default credential chain:
 *    - Environment variables (AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY)
 *    - Shared credentials file (~/.aws/credentials)
 *    - IAM role (EC2/ECS/Lambda)
 *    - SSO credentials
 */
export function createElbClient(config?: AwsClientConfig): ElasticLoadBalancingV2Client {
  const clientConfig: ElasticLoadBalancingV2ClientConfig = { region: getRegion(config) };
  const creds = buildCredentials(config);
  if (creds) clientConfig.credentials = creds;
  if (config?.endpoint) clientConfig.endpoint = config.endpoint;
  return new ElasticLoadBalancingV2Client(clientConfig);
}

/** Create an AWS Route53Client with configurable credentials. */
export function createRoute53Client(config?: AwsClientConfig): Route53Client {
  const clientConfig: Route53ClientConfig = { region: getRegion(config) };
  const creds = buildCredentials(config);
  if (creds) clientConfig.credentials = creds;
  if (config?.endpoint) clientConfig.endpoint = config.endpoint;
  return new Route53Client(clientConfig);
}

/** Create an AWS CloudFrontClient with configurable credentials. */
export function createCloudFrontClient(config?: AwsClientConfig): CloudFrontClient {
  const clientConfig: CloudFrontClientConfig = { region: getRegion(config) };
  const creds = buildCredentials(config);
  if (creds) clientConfig.credentials = creds;
  if (config?.endpoint) clientConfig.endpoint = config.endpoint;
  return new CloudFrontClient(clientConfig);
}

/** Create an AWS APIGatewayClient with configurable credentials. */
export function createApiGatewayClient(config?: AwsClientConfig): APIGatewayClient {
  const clientConfig: APIGatewayClientConfig = { region: getRegion(config) };
  const creds = buildCredentials(config);
  if (creds) clientConfig.credentials = creds;
  if (config?.endpoint) clientConfig.endpoint = config.endpoint;
  return new APIGatewayClient(clientConfig);
}

// Re-export the client classes for handler type annotations
export { ElasticLoadBalancingV2Client, Route53Client, CloudFrontClient, APIGatewayClient };
export type { ElasticLoadBalancingV2ClientConfig, Route53ClientConfig, CloudFrontClientConfig, APIGatewayClientConfig };
