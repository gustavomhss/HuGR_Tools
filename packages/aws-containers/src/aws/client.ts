// AWS ECS + EKS SDK client factory
// Auth: AWS default credential chain (env vars, IAM role, SSO, etc.)
// SDK handles retry, backoff, and credential rotation automatically.

import { ECSClient, type ECSClientConfig } from "@aws-sdk/client-ecs";
import { EKSClient, type EKSClientConfig } from "@aws-sdk/client-eks";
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
 * Create an AWS ECSClient with configurable credentials.
 *
 * Credential resolution order:
 * 1. Explicit credentials (if accessKeyId provided)
 * 2. AWS default credential chain:
 *    - Environment variables (AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY)
 *    - Shared credentials file (~/.aws/credentials)
 *    - IAM role (EC2/ECS/Lambda)
 *    - SSO credentials
 */
export function createEcsClient(config?: AwsClientConfig): ECSClient {
  const region = config?.region ?? process.env.AWS_REGION ?? AWS_DEFAULT_REGION;

  const clientConfig: ECSClientConfig = { region };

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

  return new ECSClient(clientConfig);
}

/**
 * Create an AWS EKSClient with configurable credentials.
 * Same credential resolution as createEcsClient.
 */
export function createEksClient(config?: AwsClientConfig): EKSClient {
  const region = config?.region ?? process.env.AWS_REGION ?? AWS_DEFAULT_REGION;

  const clientConfig: EKSClientConfig = { region };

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

  return new EKSClient(clientConfig);
}

// Re-export the client classes for handler type annotations
export { ECSClient, EKSClient };
export type { ECSClientConfig, EKSClientConfig };
