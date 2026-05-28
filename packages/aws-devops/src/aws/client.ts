// AWS DevOps SDK client factory
// Auth: AWS default credential chain (env vars, IAM role, SSO, etc.)
// SDK handles retry, backoff, and credential rotation automatically.

import { CodePipelineClient, type CodePipelineClientConfig } from "@aws-sdk/client-codepipeline";
import { CodeBuildClient, type CodeBuildClientConfig } from "@aws-sdk/client-codebuild";
import { ECRClient, type ECRClientConfig } from "@aws-sdk/client-ecr";
import { SSMClient, type SSMClientConfig } from "@aws-sdk/client-ssm";
import { AutoScalingClient, type AutoScalingClientConfig } from "@aws-sdk/client-auto-scaling";
import { XRayClient, type XRayClientConfig } from "@aws-sdk/client-xray";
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
 * Create an AWS CodePipelineClient with configurable credentials.
 *
 * Credential resolution order:
 * 1. Explicit credentials (if accessKeyId provided)
 * 2. AWS default credential chain:
 *    - Environment variables (AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY)
 *    - Shared credentials file (~/.aws/credentials)
 *    - IAM role (EC2/ECS/Lambda)
 *    - SSO credentials
 */
export function createCodePipelineClient(config?: AwsClientConfig): CodePipelineClient {
  const clientConfig: CodePipelineClientConfig = { region: getRegion(config) };
  const creds = buildCredentials(config);
  if (creds) clientConfig.credentials = creds;
  if (config?.endpoint) clientConfig.endpoint = config.endpoint;
  return new CodePipelineClient(clientConfig);
}

/** Create an AWS CodeBuildClient with configurable credentials. */
export function createCodeBuildClient(config?: AwsClientConfig): CodeBuildClient {
  const clientConfig: CodeBuildClientConfig = { region: getRegion(config) };
  const creds = buildCredentials(config);
  if (creds) clientConfig.credentials = creds;
  if (config?.endpoint) clientConfig.endpoint = config.endpoint;
  return new CodeBuildClient(clientConfig);
}

/** Create an AWS ECRClient with configurable credentials. */
export function createEcrClient(config?: AwsClientConfig): ECRClient {
  const clientConfig: ECRClientConfig = { region: getRegion(config) };
  const creds = buildCredentials(config);
  if (creds) clientConfig.credentials = creds;
  if (config?.endpoint) clientConfig.endpoint = config.endpoint;
  return new ECRClient(clientConfig);
}

/** Create an AWS SSMClient with configurable credentials. */
export function createSsmClient(config?: AwsClientConfig): SSMClient {
  const clientConfig: SSMClientConfig = { region: getRegion(config) };
  const creds = buildCredentials(config);
  if (creds) clientConfig.credentials = creds;
  if (config?.endpoint) clientConfig.endpoint = config.endpoint;
  return new SSMClient(clientConfig);
}

/** Create an AWS AutoScalingClient with configurable credentials. */
export function createAutoScalingClient(config?: AwsClientConfig): AutoScalingClient {
  const clientConfig: AutoScalingClientConfig = { region: getRegion(config) };
  const creds = buildCredentials(config);
  if (creds) clientConfig.credentials = creds;
  if (config?.endpoint) clientConfig.endpoint = config.endpoint;
  return new AutoScalingClient(clientConfig);
}

/** Create an AWS XRayClient with configurable credentials. */
export function createXrayClient(config?: AwsClientConfig): XRayClient {
  const clientConfig: XRayClientConfig = { region: getRegion(config) };
  const creds = buildCredentials(config);
  if (creds) clientConfig.credentials = creds;
  if (config?.endpoint) clientConfig.endpoint = config.endpoint;
  return new XRayClient(clientConfig);
}

// Re-export the client classes for handler type annotations
export { CodePipelineClient, CodeBuildClient, ECRClient, SSMClient, AutoScalingClient, XRayClient };
export type { CodePipelineClientConfig, CodeBuildClientConfig, ECRClientConfig, SSMClientConfig, AutoScalingClientConfig, XRayClientConfig };
