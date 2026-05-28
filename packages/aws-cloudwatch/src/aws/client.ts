// AWS CloudWatch + CloudWatch Logs SDK client factory
// Auth: AWS default credential chain (env vars, IAM role, SSO, etc.)
// SDK handles retry, backoff, and credential rotation automatically.

import {
  CloudWatchClient,
  type CloudWatchClientConfig,
} from "@aws-sdk/client-cloudwatch";
import {
  CloudWatchLogsClient,
  type CloudWatchLogsClientConfig,
} from "@aws-sdk/client-cloudwatch-logs";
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

/** Combined clients for both CloudWatch services */
export interface CloudWatchClients {
  metrics: CloudWatchClient;
  logs: CloudWatchLogsClient;
}

// === Client factory ===

/**
 * Create both CloudWatch and CloudWatch Logs clients with configurable credentials.
 *
 * Credential resolution order:
 * 1. Explicit credentials (if accessKeyId provided)
 * 2. AWS default credential chain:
 *    - Environment variables (AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY)
 *    - Shared credentials file (~/.aws/credentials)
 *    - IAM role (EC2/ECS/Lambda)
 *    - SSO credentials
 */
export function createAwsClients(config?: AwsClientConfig): CloudWatchClients {
  const region = config?.region ?? process.env.AWS_REGION ?? AWS_DEFAULT_REGION;

  const baseConfig: CloudWatchClientConfig = { region };

  // Explicit credentials override default chain
  if (config?.accessKeyId) {
    baseConfig.credentials = {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey!,
      sessionToken: config.sessionToken,
    };
  }

  // Endpoint override for local testing (e.g., LocalStack)
  if (config?.endpoint) {
    baseConfig.endpoint = config.endpoint;
  }

  return {
    metrics: new CloudWatchClient(baseConfig),
    logs: new CloudWatchLogsClient(baseConfig as CloudWatchLogsClientConfig),
  };
}

// Re-export client classes for handler type annotations
export { CloudWatchClient, CloudWatchLogsClient };
