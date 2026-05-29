// Adapter for aws-cloudwatch. Wraps two AWS SDK clients (CloudWatch + CloudWatchLogs)
// in a provider struct so handlers can access either via ctx.provider.<x>.

import { CloudWatchClient, type CloudWatchClientConfig } from "@aws-sdk/client-cloudwatch";
import { CloudWatchLogsClient, type CloudWatchLogsClientConfig } from "@aws-sdk/client-cloudwatch-logs";
import { AWS_DEFAULT_REGION } from "../constants.js";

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

export interface AwsCloudWatchProvider {
  metrics: CloudWatchClient;
  logs: CloudWatchLogsClient;
}

function buildBaseConfig(config?: AwsClientConfig) {
  const region = config?.region ?? AWS_DEFAULT_REGION;
  const credentials = config?.accessKeyId
    ? {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey!,
        sessionToken: config.sessionToken,
      }
    : undefined;
  const endpoint = config?.endpoint;
  return { region, ...(credentials ? { credentials } : {}), ...(endpoint ? { endpoint } : {}) };
}

export function createCloudWatchClient(config?: AwsClientConfig): CloudWatchClient {
  return new CloudWatchClient(buildBaseConfig(config) as CloudWatchClientConfig);
}

export function createCloudWatchLogsClient(config?: AwsClientConfig): CloudWatchLogsClient {
  return new CloudWatchLogsClient(buildBaseConfig(config) as CloudWatchLogsClientConfig);
}

export function createAwsCloudWatchProvider(config?: AwsClientConfig): AwsCloudWatchProvider {
  const base = buildBaseConfig(config);
  return {
    metrics: new CloudWatchClient(base as CloudWatchClientConfig),
    logs: new CloudWatchLogsClient(base as CloudWatchLogsClientConfig),
  };
}

export { CloudWatchClient, CloudWatchLogsClient };
