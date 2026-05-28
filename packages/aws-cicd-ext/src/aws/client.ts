// AWS CI/CD Ext SDK client factory
// Auth: AWS default credential chain (env vars, IAM role, SSO, etc.)
// SDK handles retry, backoff, and credential rotation automatically.

import { CodeDeployClient, type CodeDeployClientConfig } from "@aws-sdk/client-codedeploy";
import { CodeCommitClient, type CodeCommitClientConfig } from "@aws-sdk/client-codecommit";
import { CodeartifactClient, type CodeartifactClientConfig } from "@aws-sdk/client-codeartifact";
import { ProtonClient, type ProtonClientConfig } from "@aws-sdk/client-proton";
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
 * Create an AWS CodeDeployClient with configurable credentials.
 *
 * Credential resolution order:
 * 1. Explicit credentials (if accessKeyId provided)
 * 2. AWS default credential chain:
 *    - Environment variables (AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY)
 *    - Shared credentials file (~/.aws/credentials)
 *    - IAM role (EC2/ECS/Lambda)
 *    - SSO credentials
 */
export function createCodeDeployClient(config?: AwsClientConfig): CodeDeployClient {
  const clientConfig: CodeDeployClientConfig = { region: getRegion(config) };
  const creds = buildCredentials(config);
  if (creds) clientConfig.credentials = creds;
  if (config?.endpoint) clientConfig.endpoint = config.endpoint;
  return new CodeDeployClient(clientConfig);
}

/** Create an AWS CodeCommitClient with configurable credentials. */
export function createCodeCommitClient(config?: AwsClientConfig): CodeCommitClient {
  const clientConfig: CodeCommitClientConfig = { region: getRegion(config) };
  const creds = buildCredentials(config);
  if (creds) clientConfig.credentials = creds;
  if (config?.endpoint) clientConfig.endpoint = config.endpoint;
  return new CodeCommitClient(clientConfig);
}

/** Create an AWS CodeartifactClient with configurable credentials. */
export function createCodeArtifactClient(config?: AwsClientConfig): CodeartifactClient {
  const clientConfig: CodeartifactClientConfig = { region: getRegion(config) };
  const creds = buildCredentials(config);
  if (creds) clientConfig.credentials = creds;
  if (config?.endpoint) clientConfig.endpoint = config.endpoint;
  return new CodeartifactClient(clientConfig);
}

/** Create an AWS ProtonClient with configurable credentials. */
export function createProtonClient(config?: AwsClientConfig): ProtonClient {
  const clientConfig: ProtonClientConfig = { region: getRegion(config) };
  const creds = buildCredentials(config);
  if (creds) clientConfig.credentials = creds;
  if (config?.endpoint) clientConfig.endpoint = config.endpoint;
  return new ProtonClient(clientConfig);
}

// Re-export the client classes for handler type annotations
export { CodeDeployClient, CodeCommitClient, CodeartifactClient, ProtonClient };
export type { CodeDeployClientConfig, CodeCommitClientConfig, CodeartifactClientConfig, ProtonClientConfig };
