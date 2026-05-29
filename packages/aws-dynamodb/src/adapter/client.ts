// AWS DynamoDB adapter — factory function wrapping the AWS SDK DynamoDBClient.
// Auth: AWS default credential chain (env vars, IAM role, SSO, etc.).
// SDK handles retry, backoff, and credential rotation automatically.

import { DynamoDBClient, type DynamoDBClientConfig } from "@aws-sdk/client-dynamodb";
import { AWS_DEFAULT_REGION } from "../constants.js";

// === Client config ===

export interface AwsClientConfig {
  /** AWS region. Resolved from buildProvider env["AWS_REGION"]; falls back to AWS_DEFAULT_REGION constant when env does not provide it. */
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

// === Client factory ===

/**
 * Create an AWS DynamoDBClient with configurable credentials.
 *
 * Credential resolution order:
 * 1. Explicit credentials (if accessKeyId provided)
 * 2. AWS default credential chain:
 *    - Environment variables (AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY)
 *    - Shared credentials file (~/.aws/credentials)
 *    - IAM role (EC2/ECS/Lambda)
 *    - SSO credentials
 */
export interface DynamoDBProvider {
  dynamodb: DynamoDBClient;
}

export function createAwsClient(config?: AwsClientConfig): DynamoDBProvider {
  const region = config?.region ?? AWS_DEFAULT_REGION;

  const clientConfig: DynamoDBClientConfig = { region };

  // Explicit credentials override default chain
  if (config?.accessKeyId) {
    clientConfig.credentials = {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey!,
      sessionToken: config.sessionToken,
    };
  }

  // Endpoint override for local testing (e.g., LocalStack)
  if (config?.endpoint) {
    clientConfig.endpoint = config.endpoint;
  }

  return { dynamodb: new DynamoDBClient(clientConfig) };
}

// Re-export the client class and config type for handler type annotations
export { DynamoDBClient };
export type { DynamoDBClientConfig };
