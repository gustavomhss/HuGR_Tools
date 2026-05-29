// Adapter for aws-data. Wraps three AWS SDK clients (Athena + EMR + Glue)
// in a provider struct so handlers can access either via ctx.provider.<x>.

import { AthenaClient, type AthenaClientConfig } from "@aws-sdk/client-athena";
import { EMRClient, type EMRClientConfig } from "@aws-sdk/client-emr";
import { GlueClient, type GlueClientConfig } from "@aws-sdk/client-glue";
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

export interface AwsDataProvider {
  athena: AthenaClient;
  emr: EMRClient;
  glue: GlueClient;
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

export function createAthenaClient(config?: AwsClientConfig): AthenaClient {
  return new AthenaClient(buildBaseConfig(config) as AthenaClientConfig);
}

export function createEMRClient(config?: AwsClientConfig): EMRClient {
  return new EMRClient(buildBaseConfig(config) as EMRClientConfig);
}

export function createGlueClient(config?: AwsClientConfig): GlueClient {
  return new GlueClient(buildBaseConfig(config) as GlueClientConfig);
}

export function createAwsDataProvider(config?: AwsClientConfig): AwsDataProvider {
  const base = buildBaseConfig(config);
  return {
    athena: new AthenaClient(base as AthenaClientConfig),
    emr: new EMRClient(base as EMRClientConfig),
    glue: new GlueClient(base as GlueClientConfig),
  };
}

export { AthenaClient, EMRClient, GlueClient };
