// AWS Security SDK client factory
// Auth: AWS default credential chain (env vars, IAM role, SSO, etc.)
// SDK handles retry, backoff, and credential rotation automatically.

import { GuardDutyClient, type GuardDutyClientConfig } from "@aws-sdk/client-guardduty";
import { SecurityHubClient, type SecurityHubClientConfig } from "@aws-sdk/client-securityhub";
import { WAFV2Client, type WAFV2ClientConfig } from "@aws-sdk/client-wafv2";
import { Inspector2Client, type Inspector2ClientConfig } from "@aws-sdk/client-inspector2";
import { KMSClient, type KMSClientConfig } from "@aws-sdk/client-kms";
import { SecretsManagerClient, type SecretsManagerClientConfig } from "@aws-sdk/client-secrets-manager";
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
 * Create an AWS GuardDutyClient with configurable credentials.
 *
 * Credential resolution order:
 * 1. Explicit credentials (if accessKeyId provided)
 * 2. AWS default credential chain:
 *    - Environment variables (AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY)
 *    - Shared credentials file (~/.aws/credentials)
 *    - IAM role (EC2/ECS/Lambda)
 *    - SSO credentials
 */
export function createGuardDutyClient(config?: AwsClientConfig): GuardDutyClient {
  const clientConfig: GuardDutyClientConfig = { region: getRegion(config) };
  const creds = buildCredentials(config);
  if (creds) clientConfig.credentials = creds;
  if (config?.endpoint) clientConfig.endpoint = config.endpoint;
  return new GuardDutyClient(clientConfig);
}

/** Create an AWS SecurityHubClient with configurable credentials. */
export function createSecurityHubClient(config?: AwsClientConfig): SecurityHubClient {
  const clientConfig: SecurityHubClientConfig = { region: getRegion(config) };
  const creds = buildCredentials(config);
  if (creds) clientConfig.credentials = creds;
  if (config?.endpoint) clientConfig.endpoint = config.endpoint;
  return new SecurityHubClient(clientConfig);
}

/** Create an AWS WAFV2Client with configurable credentials. */
export function createWafClient(config?: AwsClientConfig): WAFV2Client {
  const clientConfig: WAFV2ClientConfig = { region: getRegion(config) };
  const creds = buildCredentials(config);
  if (creds) clientConfig.credentials = creds;
  if (config?.endpoint) clientConfig.endpoint = config.endpoint;
  return new WAFV2Client(clientConfig);
}

/** Create an AWS Inspector2Client with configurable credentials. */
export function createInspectorClient(config?: AwsClientConfig): Inspector2Client {
  const clientConfig: Inspector2ClientConfig = { region: getRegion(config) };
  const creds = buildCredentials(config);
  if (creds) clientConfig.credentials = creds;
  if (config?.endpoint) clientConfig.endpoint = config.endpoint;
  return new Inspector2Client(clientConfig);
}

/** Create an AWS KMSClient with configurable credentials. */
export function createKmsClient(config?: AwsClientConfig): KMSClient {
  const clientConfig: KMSClientConfig = { region: getRegion(config) };
  const creds = buildCredentials(config);
  if (creds) clientConfig.credentials = creds;
  if (config?.endpoint) clientConfig.endpoint = config.endpoint;
  return new KMSClient(clientConfig);
}

/** Create an AWS SecretsManagerClient with configurable credentials. */
export function createSecretsClient(config?: AwsClientConfig): SecretsManagerClient {
  const clientConfig: SecretsManagerClientConfig = { region: getRegion(config) };
  const creds = buildCredentials(config);
  if (creds) clientConfig.credentials = creds;
  if (config?.endpoint) clientConfig.endpoint = config.endpoint;
  return new SecretsManagerClient(clientConfig);
}

// Re-export the client classes for handler type annotations
export { GuardDutyClient, SecurityHubClient, WAFV2Client, Inspector2Client, KMSClient, SecretsManagerClient };
export type { GuardDutyClientConfig, SecurityHubClientConfig, WAFV2ClientConfig, Inspector2ClientConfig, KMSClientConfig, SecretsManagerClientConfig };
