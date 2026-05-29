// Adapter for aws-audit. Wraps two AWS SDK clients (CloudTrail + Config)
// in a provider struct so handlers can access either via ctx.provider.<x>.

import { CloudTrailClient, type CloudTrailClientConfig } from "@aws-sdk/client-cloudtrail";
import { ConfigServiceClient, type ConfigServiceClientConfig } from "@aws-sdk/client-config-service";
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

export interface AwsAuditProvider {
  cloudtrail: CloudTrailClient;
  config: ConfigServiceClient;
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

export function createCloudTrailClient(config?: AwsClientConfig): CloudTrailClient {
  return new CloudTrailClient(buildBaseConfig(config) as CloudTrailClientConfig);
}

export function createConfigServiceClient(config?: AwsClientConfig): ConfigServiceClient {
  return new ConfigServiceClient(buildBaseConfig(config) as ConfigServiceClientConfig);
}

export function createAwsAuditProvider(config?: AwsClientConfig): AwsAuditProvider {
  const base = buildBaseConfig(config);
  return {
    cloudtrail: new CloudTrailClient(base as CloudTrailClientConfig),
    config: new ConfigServiceClient(base as ConfigServiceClientConfig),
  };
}

export { CloudTrailClient, ConfigServiceClient };
