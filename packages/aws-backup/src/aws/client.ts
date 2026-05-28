// AWS Backup SDK client factory (multi-client: Backup + Glacier + FSx)
// Auth: AWS default credential chain (env vars, IAM role, SSO, etc.)
// SDK handles retry, backoff, and credential rotation automatically.

import { BackupClient, type BackupClientConfig } from "@aws-sdk/client-backup";
import { GlacierClient, type GlacierClientConfig } from "@aws-sdk/client-glacier";
import { FSxClient, type FSxClientConfig } from "@aws-sdk/client-fsx";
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
 * Create an AWS BackupClient with configurable credentials.
 *
 * Credential resolution order:
 * 1. Explicit credentials (if accessKeyId provided)
 * 2. AWS default credential chain:
 *    - Environment variables (AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY)
 *    - Shared credentials file (~/.aws/credentials)
 *    - IAM role (EC2/ECS/Lambda)
 *    - SSO credentials
 */
export function createBackupClient(config?: AwsClientConfig): BackupClient {
  const clientConfig: BackupClientConfig = { region: getRegion(config) };
  const creds = buildCredentials(config);
  if (creds) clientConfig.credentials = creds;
  if (config?.endpoint) clientConfig.endpoint = config.endpoint;
  return new BackupClient(clientConfig);
}

/** Create an AWS GlacierClient with configurable credentials. */
export function createGlacierClient(config?: AwsClientConfig): GlacierClient {
  const clientConfig: GlacierClientConfig = { region: getRegion(config) };
  const creds = buildCredentials(config);
  if (creds) clientConfig.credentials = creds;
  if (config?.endpoint) clientConfig.endpoint = config.endpoint;
  return new GlacierClient(clientConfig);
}

/** Create an AWS FSxClient with configurable credentials. */
export function createFsxClient(config?: AwsClientConfig): FSxClient {
  const clientConfig: FSxClientConfig = { region: getRegion(config) };
  const creds = buildCredentials(config);
  if (creds) clientConfig.credentials = creds;
  if (config?.endpoint) clientConfig.endpoint = config.endpoint;
  return new FSxClient(clientConfig);
}

// Re-export the client classes for handler type annotations
export { BackupClient, GlacierClient, FSxClient };
export type { BackupClientConfig, GlacierClientConfig, FSxClientConfig };
