// Adapter for aws-streaming. Wraps three AWS SDK clients (Kafka + Kinesis + MQ)
// in a provider struct so handlers can access either via ctx.provider.<x>.

import { KafkaClient, type KafkaClientConfig } from "@aws-sdk/client-kafka";
import { KinesisClient, type KinesisClientConfig } from "@aws-sdk/client-kinesis";
import { MqClient, type MqClientConfig } from "@aws-sdk/client-mq";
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

export interface AwsStreamingProvider {
  kafka: KafkaClient;
  kinesis: KinesisClient;
  mq: MqClient;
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

export function createKafkaClient(config?: AwsClientConfig): KafkaClient {
  return new KafkaClient(buildBaseConfig(config) as KafkaClientConfig);
}

export function createKinesisClient(config?: AwsClientConfig): KinesisClient {
  return new KinesisClient(buildBaseConfig(config) as KinesisClientConfig);
}

export function createMqClient(config?: AwsClientConfig): MqClient {
  return new MqClient(buildBaseConfig(config) as MqClientConfig);
}

export function createAwsStreamingProvider(config?: AwsClientConfig): AwsStreamingProvider {
  const base = buildBaseConfig(config);
  return {
    kafka: new KafkaClient(base as KafkaClientConfig),
    kinesis: new KinesisClient(base as KinesisClientConfig),
    mq: new MqClient(base as MqClientConfig),
  };
}

export { KafkaClient, KinesisClient, MqClient };
