// AWS EC2 SDK client factory — adapter for @hugr/kernel
// Auth: AWS default credential chain (env vars, IAM role, SSO, etc.)
// SDK handles retry, backoff, and credential rotation automatically.

import { EC2Client, type EC2ClientConfig } from "@aws-sdk/client-ec2";
import { CloudWatchClient } from "@aws-sdk/client-cloudwatch";
import { CloudWatchLogsClient } from "@aws-sdk/client-cloudwatch-logs";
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
export interface EC2Provider {
  ec2: EC2Client;
  /** CloudWatch metrics (composite tools: instance health triage). Optional → degraded when absent. */
  cloudwatch?: CloudWatchClient;
  /** CloudWatch Logs (VPC Flow Logs Insights join in the security group audit). Optional. */
  logs?: CloudWatchLogsClient;
  /** Datadog read client (BYOK via DD-API-KEY / DD-APPLICATION-KEY headers). Optional. */
  datadog?: DatadogReader;
  /** "configured" | "absent" | "invalid" — lets tools explain a missing Datadog join. */
  datadogStatus?: "configured" | "absent" | "invalid";
  /** Region the clients were built for (memory keys, CLI commands). */
  region?: string;
}

/** Read-only Datadog surface; `DatadogClient` from @hugr-datadog/shared satisfies it. */
export interface DatadogReader {
  _get<T>(path: string, params?: Record<string, string>): Promise<T>;
}

export function createAwsClient(config?: AwsClientConfig): EC2Provider {
  const region = config?.region ?? AWS_DEFAULT_REGION;

  const clientConfig: EC2ClientConfig = { region };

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

  // CloudWatch / Logs share the exact same credentials + region (read-only calls only).
  const shared = { region, credentials: clientConfig.credentials, endpoint: clientConfig.endpoint };
  return {
    ec2: new EC2Client(clientConfig),
    cloudwatch: new CloudWatchClient(shared),
    logs: new CloudWatchLogsClient(shared),
    region,
  };
}

// Re-export the client class and config type for handler type annotations
export { EC2Client };
export type { EC2ClientConfig };
