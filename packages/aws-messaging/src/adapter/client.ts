// Adapter for aws-messaging. Wraps four AWS SDK clients (EventBridge + SFN + SNS + SQS)
// in a provider struct so handlers can access each via ctx.provider.<slot>.

import { EventBridgeClient, type EventBridgeClientConfig } from "@aws-sdk/client-eventbridge";
import { SFNClient, type SFNClientConfig } from "@aws-sdk/client-sfn";
import { SNSClient, type SNSClientConfig } from "@aws-sdk/client-sns";
import { SQSClient, type SQSClientConfig } from "@aws-sdk/client-sqs";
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

export interface AwsMessagingProvider {
  eventbridge: EventBridgeClient;
  sfn: SFNClient;
  sns: SNSClient;
  sqs: SQSClient;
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

export function createEventBridgeClient(config?: AwsClientConfig): EventBridgeClient {
  return new EventBridgeClient(buildBaseConfig(config) as EventBridgeClientConfig);
}

export function createSfnClient(config?: AwsClientConfig): SFNClient {
  return new SFNClient(buildBaseConfig(config) as SFNClientConfig);
}

export function createSnsClient(config?: AwsClientConfig): SNSClient {
  return new SNSClient(buildBaseConfig(config) as SNSClientConfig);
}

export function createSqsClient(config?: AwsClientConfig): SQSClient {
  return new SQSClient(buildBaseConfig(config) as SQSClientConfig);
}

export function createAwsMessagingProvider(config?: AwsClientConfig): AwsMessagingProvider {
  const base = buildBaseConfig(config);
  return {
    eventbridge: new EventBridgeClient(base as EventBridgeClientConfig),
    sfn: new SFNClient(base as SFNClientConfig),
    sns: new SNSClient(base as SNSClientConfig),
    sqs: new SQSClient(base as SQSClientConfig),
  };
}

export { EventBridgeClient, SFNClient, SNSClient, SQSClient };
