// AWS Network Ext SDK client factory
// Auth: AWS default credential chain (env vars, IAM role, SSO, etc.)
// SDK handles retry, backoff, and credential rotation automatically.

import { EC2Client, type EC2ClientConfig } from "@aws-sdk/client-ec2";
import { DirectConnectClient, type DirectConnectClientConfig } from "@aws-sdk/client-direct-connect";
import { GlobalAcceleratorClient, type GlobalAcceleratorClientConfig } from "@aws-sdk/client-global-accelerator";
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
 * Create an AWS EC2Client with configurable credentials.
 *
 * Credential resolution order:
 * 1. Explicit credentials (if accessKeyId provided)
 * 2. AWS default credential chain:
 *    - Environment variables (AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY)
 *    - Shared credentials file (~/.aws/credentials)
 *    - IAM role (EC2/ECS/Lambda)
 *    - SSO credentials
 */
export function createEc2Client(config?: AwsClientConfig): EC2Client {
  const clientConfig: EC2ClientConfig = { region: getRegion(config) };
  const creds = buildCredentials(config);
  if (creds) clientConfig.credentials = creds;
  if (config?.endpoint) clientConfig.endpoint = config.endpoint;
  return new EC2Client(clientConfig);
}

/** Create an AWS DirectConnectClient with configurable credentials. */
export function createDirectConnectClient(config?: AwsClientConfig): DirectConnectClient {
  const clientConfig: DirectConnectClientConfig = { region: getRegion(config) };
  const creds = buildCredentials(config);
  if (creds) clientConfig.credentials = creds;
  if (config?.endpoint) clientConfig.endpoint = config.endpoint;
  return new DirectConnectClient(clientConfig);
}

/** Create an AWS GlobalAcceleratorClient with configurable credentials. */
export function createGlobalAcceleratorClient(config?: AwsClientConfig): GlobalAcceleratorClient {
  const clientConfig: GlobalAcceleratorClientConfig = { region: getRegion(config) };
  const creds = buildCredentials(config);
  if (creds) clientConfig.credentials = creds;
  if (config?.endpoint) clientConfig.endpoint = config.endpoint;
  return new GlobalAcceleratorClient(clientConfig);
}

// Re-export the client classes for handler type annotations
export { EC2Client, DirectConnectClient, GlobalAcceleratorClient };
export type { EC2ClientConfig, DirectConnectClientConfig, GlobalAcceleratorClientConfig };
