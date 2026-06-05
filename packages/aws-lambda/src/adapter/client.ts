// AWS Lambda adapter — factory function for LambdaClient.
// BYOK: credentials and region are supplied PER REQUEST by the caller (see
// server.ts buildProvider). createAwsClient always receives explicit creds, so the
// SDK signs SigV4 with the caller's credentials and never falls back to the
// your default credential chain (env vars, ~/.aws, IAM role, SSO).
// SDK handles retry, backoff, and credential rotation automatically.

import { LambdaClient, type LambdaClientConfig } from "@aws-sdk/client-lambda";

// === Client config ===

export interface AwsClientConfig {
  /** AWS region for the caller's request (BYOK — supplied from the AWS-REGION header). */
  region: string;
  /** Caller's access key ID (BYOK — supplied from the AWS-ACCESS-KEY-ID header). */
  accessKeyId: string;
  /** Caller's secret access key (BYOK — supplied from the AWS-SECRET-ACCESS-KEY header). */
  secretAccessKey: string;
  /** Optional session token for temporary credentials (STS — AWS-SESSION-TOKEN header). */
  sessionToken?: string;
  /** Optional endpoint override for testing (e.g., LocalStack). */
  endpoint?: string;
}

// === Client factory ===

/**
 * Create an AWS LambdaClient signed with the caller's BYOK credentials.
 *
 * Credentials are always explicit: the SDK uses exactly the passed creds and
 * never reaches for the your default credential chain.
 */
export interface LambdaProvider {
  lambda: LambdaClient;
}

export function createAwsClient(config: AwsClientConfig): LambdaProvider {
  const clientConfig: LambdaClientConfig = {
    region: config.region,
    // Explicit credentials — pins the SDK to the caller's creds, no default chain.
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
      sessionToken: config.sessionToken,
    },
  };

  // Endpoint override for local testing (e.g., LocalStack)
  if (config.endpoint) {
    clientConfig.endpoint = config.endpoint;
  }

  return { lambda: new LambdaClient(clientConfig) };
}

// Re-export the client class and config type for handler type annotations
export { LambdaClient };
export type { LambdaClientConfig };
