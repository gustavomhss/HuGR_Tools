// AWS Streaming SDK client factory
// Auth: AWS default credential chain (env vars, IAM role, SSO, etc.)
// SDK handles retry, backoff, and credential rotation automatically.

import { KinesisClient, type KinesisClientConfig } from "@aws-sdk/client-kinesis";
import { KafkaClient, type KafkaClientConfig } from "@aws-sdk/client-kafka";
import { MqClient, type MqClientConfig } from "@aws-sdk/client-mq";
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
 * Create an AWS KinesisClient with configurable credentials.
 *
 * Credential resolution order:
 * 1. Explicit credentials (if accessKeyId provided)
 * 2. AWS default credential chain:
 *    - Environment variables (AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY)
 *    - Shared credentials file (~/.aws/credentials)
 *    - IAM role (EC2/ECS/Lambda)
 *    - SSO credentials
 */
export function createKinesisClient(config?: AwsClientConfig): KinesisClient {
  const clientConfig: KinesisClientConfig = { region: getRegion(config) };
  const creds = buildCredentials(config);
  if (creds) clientConfig.credentials = creds;
  if (config?.endpoint) clientConfig.endpoint = config.endpoint;
  return new KinesisClient(clientConfig);
}

/** Create an AWS KafkaClient (MSK) with configurable credentials. */
export function createKafkaClient(config?: AwsClientConfig): KafkaClient {
  const clientConfig: KafkaClientConfig = { region: getRegion(config) };
  const creds = buildCredentials(config);
  if (creds) clientConfig.credentials = creds;
  if (config?.endpoint) clientConfig.endpoint = config.endpoint;
  return new KafkaClient(clientConfig);
}

/** Create an AWS MqClient (Amazon MQ) with configurable credentials. */
export function createMqClient(config?: AwsClientConfig): MqClient {
  const clientConfig: MqClientConfig = { region: getRegion(config) };
  const creds = buildCredentials(config);
  if (creds) clientConfig.credentials = creds;
  if (config?.endpoint) clientConfig.endpoint = config.endpoint;
  return new MqClient(clientConfig);
}

// Re-export the client classes for handler type annotations
export { KinesisClient, KafkaClient, MqClient };
export type { KinesisClientConfig, KafkaClientConfig, MqClientConfig };
