// AWS S3 SDK client factory (adapter)
// Auth: AWS default credential chain (env vars, IAM role, SSO, etc.)
// SDK handles retry, backoff, and credential rotation automatically.

import { S3Client, type S3ClientConfig } from "@aws-sdk/client-s3";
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
 * Create an AWS S3Client with configurable credentials.
 *
 * Credential resolution order:
 * 1. Explicit credentials (if accessKeyId provided)
 * 2. AWS default credential chain:
 *    - Environment variables (AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY)
 *    - Shared credentials file (~/.aws/credentials)
 *    - IAM role (EC2/ECS/Lambda)
 *    - SSO credentials
 */
export interface S3Provider {
  s3: S3Client;
}

export function createAwsClient(config?: AwsClientConfig): S3Provider {
  const region = config?.region ?? AWS_DEFAULT_REGION;

  const clientConfig: S3ClientConfig = { region };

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

  return { s3: new S3Client(clientConfig) };
}

// Re-export the client class and config type for handler type annotations
export { S3Client };
export type { S3ClientConfig };
