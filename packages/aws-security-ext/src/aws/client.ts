// AWS Security Extended SDK client factory
// Auth: AWS default credential chain (env vars, IAM role, SSO, etc.)
// SDK handles retry, backoff, and credential rotation automatically.

import { Macie2Client, type Macie2ClientConfig } from "@aws-sdk/client-macie2";
import { DetectiveClient, type DetectiveClientConfig } from "@aws-sdk/client-detective";
import { SSOAdminClient, type SSOAdminClientConfig } from "@aws-sdk/client-sso-admin";
import { FMSClient, type FMSClientConfig } from "@aws-sdk/client-fms";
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
 * Create an AWS Macie2Client with configurable credentials.
 *
 * Credential resolution order:
 * 1. Explicit credentials (if accessKeyId provided)
 * 2. AWS default credential chain:
 *    - Environment variables (AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY)
 *    - Shared credentials file (~/.aws/credentials)
 *    - IAM role (EC2/ECS/Lambda)
 *    - SSO credentials
 */
export function createMacieClient(config?: AwsClientConfig): Macie2Client {
  const clientConfig: Macie2ClientConfig = { region: getRegion(config) };
  const creds = buildCredentials(config);
  if (creds) clientConfig.credentials = creds;
  if (config?.endpoint) clientConfig.endpoint = config.endpoint;
  return new Macie2Client(clientConfig);
}

/** Create an AWS DetectiveClient with configurable credentials. */
export function createDetectiveClient(config?: AwsClientConfig): DetectiveClient {
  const clientConfig: DetectiveClientConfig = { region: getRegion(config) };
  const creds = buildCredentials(config);
  if (creds) clientConfig.credentials = creds;
  if (config?.endpoint) clientConfig.endpoint = config.endpoint;
  return new DetectiveClient(clientConfig);
}

/** Create an AWS SSOAdminClient with configurable credentials. */
export function createSSOAdminClient(config?: AwsClientConfig): SSOAdminClient {
  const clientConfig: SSOAdminClientConfig = { region: getRegion(config) };
  const creds = buildCredentials(config);
  if (creds) clientConfig.credentials = creds;
  if (config?.endpoint) clientConfig.endpoint = config.endpoint;
  return new SSOAdminClient(clientConfig);
}

/** Create an AWS FMSClient with configurable credentials. */
export function createFMSClient(config?: AwsClientConfig): FMSClient {
  const clientConfig: FMSClientConfig = { region: getRegion(config) };
  const creds = buildCredentials(config);
  if (creds) clientConfig.credentials = creds;
  if (config?.endpoint) clientConfig.endpoint = config.endpoint;
  return new FMSClient(clientConfig);
}

// Re-export the client classes for handler type annotations
export { Macie2Client, DetectiveClient, SSOAdminClient, FMSClient };
export type { Macie2ClientConfig, DetectiveClientConfig, SSOAdminClientConfig, FMSClientConfig };
