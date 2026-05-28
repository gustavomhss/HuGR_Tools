// AWS ElastiCache + Redshift SDK client factory

import { ElastiCacheClient, type ElastiCacheClientConfig } from "@aws-sdk/client-elasticache";
import { RedshiftClient, type RedshiftClientConfig } from "@aws-sdk/client-redshift";
import { AWS_DEFAULT_REGION } from "../constants.js";

export interface AwsClientConfig {
  region?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  sessionToken?: string;
  endpoint?: string;
}

export interface CacheClients {
  elasticache: ElastiCacheClient;
  redshift: RedshiftClient;
}

export function createAwsClients(config?: AwsClientConfig): CacheClients {
  const region = config?.region ?? process.env.AWS_REGION ?? AWS_DEFAULT_REGION;

  const baseConfig: ElastiCacheClientConfig = { region };

  if (config?.accessKeyId) {
    baseConfig.credentials = {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey!,
      sessionToken: config.sessionToken,
    };
  }

  if (config?.endpoint) {
    baseConfig.endpoint = config.endpoint;
  }

  return {
    elasticache: new ElastiCacheClient(baseConfig),
    redshift: new RedshiftClient(baseConfig as RedshiftClientConfig),
  };
}

export { ElastiCacheClient, RedshiftClient };
export type { ElastiCacheClientConfig, RedshiftClientConfig };
