// AWS Audit SDK client factory
// Auth: AWS default credential chain (env vars, IAM role, SSO, etc.)
// SDK handles retry, backoff, and credential rotation automatically.

import { CloudTrailClient, type CloudTrailClientConfig } from "@aws-sdk/client-cloudtrail";
import { ConfigServiceClient, type ConfigServiceClientConfig } from "@aws-sdk/client-config-service";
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

// === Client factories ===

/**
 * Create an AWS CloudTrailClient with configurable credentials.
 *
 * Credential resolution order:
 * 1. Explicit credentials (if accessKeyId provided)
 * 2. AWS default credential chain:
 *    - Environment variables (AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY)
 *    - Shared credentials file (~/.aws/credentials)
 *    - IAM role (EC2/ECS/Lambda)
 *    - SSO credentials
 */
export function createCloudTrailClient(config?: AwsClientConfig): CloudTrailClient {
  const region = config?.region ?? process.env.AWS_REGION ?? AWS_DEFAULT_REGION;

  const clientConfig: CloudTrailClientConfig = { region };

  if (config?.accessKeyId) {
    clientConfig.credentials = {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey!,
      sessionToken: config.sessionToken,
    };
  }

  if (config?.endpoint) {
    clientConfig.endpoint = config.endpoint;
  }

  return new CloudTrailClient(clientConfig);
}

/**
 * Create an AWS ConfigServiceClient with configurable credentials.
 */
export function createConfigClient(config?: AwsClientConfig): ConfigServiceClient {
  const region = config?.region ?? process.env.AWS_REGION ?? AWS_DEFAULT_REGION;

  const clientConfig: ConfigServiceClientConfig = { region };

  if (config?.accessKeyId) {
    clientConfig.credentials = {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey!,
      sessionToken: config.sessionToken,
    };
  }

  if (config?.endpoint) {
    clientConfig.endpoint = config.endpoint;
  }

  return new ConfigServiceClient(clientConfig);
}

// Re-export the client classes for handler type annotations
export { CloudTrailClient, ConfigServiceClient };
export type { CloudTrailClientConfig, ConfigServiceClientConfig };
