// Adapter for aws-cache. Wraps two AWS SDK clients (ElastiCache + Redshift)
// in a provider struct so handlers can access either via ctx.provider.<x>.

import { ElastiCacheClient, type ElastiCacheClientConfig } from "@aws-sdk/client-elasticache";
import { RedshiftClient, type RedshiftClientConfig } from "@aws-sdk/client-redshift";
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

export interface AwsCacheProvider {
  elasticache: ElastiCacheClient;
  redshift: RedshiftClient;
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

export function createElastiCacheClient(config?: AwsClientConfig): ElastiCacheClient {
  return new ElastiCacheClient(buildBaseConfig(config) as ElastiCacheClientConfig);
}

export function createRedshiftClient(config?: AwsClientConfig): RedshiftClient {
  return new RedshiftClient(buildBaseConfig(config) as RedshiftClientConfig);
}

export function createAwsCacheProvider(config?: AwsClientConfig): AwsCacheProvider {
  const base = buildBaseConfig(config);
  return {
    elasticache: new ElastiCacheClient(base as ElastiCacheClientConfig),
    redshift: new RedshiftClient(base as RedshiftClientConfig),
  };
}

export { ElastiCacheClient, RedshiftClient };
