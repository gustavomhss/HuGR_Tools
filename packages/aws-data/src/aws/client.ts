// AWS Data/Analytics SDK client factory
// Auth: AWS default credential chain (env vars, IAM role, SSO, etc.)
// SDK handles retry, backoff, and credential rotation automatically.

import { GlueClient, type GlueClientConfig } from "@aws-sdk/client-glue";
import { AthenaClient, type AthenaClientConfig } from "@aws-sdk/client-athena";
import { EMRClient, type EMRClientConfig } from "@aws-sdk/client-emr";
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

// === Combined client bundle ===

export interface DataClient {
  glue: GlueClient;
  athena: AthenaClient;
  emr: EMRClient;
}

// === Client factory ===

/**
 * Create AWS data/analytics clients (Glue, Athena, EMR) with configurable credentials.
 *
 * Credential resolution order:
 * 1. Explicit credentials (if accessKeyId provided)
 * 2. AWS default credential chain:
 *    - Environment variables (AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY)
 *    - Shared credentials file (~/.aws/credentials)
 *    - IAM role (EC2/ECS/Lambda)
 *    - SSO credentials
 */
export function createAwsClient(config?: AwsClientConfig): DataClient {
  const region = config?.region ?? process.env.AWS_REGION ?? AWS_DEFAULT_REGION;

  const baseConfig: { region: string; credentials?: { accessKeyId: string; secretAccessKey: string; sessionToken?: string }; endpoint?: string } = { region };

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
    glue: new GlueClient(baseConfig as GlueClientConfig),
    athena: new AthenaClient(baseConfig as AthenaClientConfig),
    emr: new EMRClient(baseConfig as EMRClientConfig),
  };
}

// Re-export client classes for handler type annotations
export { GlueClient, AthenaClient, EMRClient };
export type { GlueClientConfig, AthenaClientConfig, EMRClientConfig };
