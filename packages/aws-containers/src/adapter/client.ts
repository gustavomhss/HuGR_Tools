// Adapter for aws-containers. Wraps two AWS SDK clients (ECS + EKS)
// in a provider struct so handlers can access either via ctx.provider.<x>.

import { ECSClient, type ECSClientConfig } from "@aws-sdk/client-ecs";
import { EKSClient, type EKSClientConfig } from "@aws-sdk/client-eks";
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

export interface AwsContainersProvider {
  ecs: ECSClient;
  eks: EKSClient;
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

export function createEcsClient(config?: AwsClientConfig): ECSClient {
  return new ECSClient(buildBaseConfig(config) as ECSClientConfig);
}

export function createEksClient(config?: AwsClientConfig): EKSClient {
  return new EKSClient(buildBaseConfig(config) as EKSClientConfig);
}

export function createAwsContainersProvider(config?: AwsClientConfig): AwsContainersProvider {
  const base = buildBaseConfig(config);
  return {
    ecs: new ECSClient(base as ECSClientConfig),
    eks: new EKSClient(base as EKSClientConfig),
  };
}

export { ECSClient, EKSClient };
