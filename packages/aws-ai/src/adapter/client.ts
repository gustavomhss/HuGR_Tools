// Adapter for aws-ai. Wraps two AWS SDK clients (Bedrock + BedrockAgent)
// in a provider struct so handlers can access either via ctx.provider.<x>.

import { BedrockClient, type BedrockClientConfig } from "@aws-sdk/client-bedrock";
import { BedrockAgentClient, type BedrockAgentClientConfig } from "@aws-sdk/client-bedrock-agent";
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

export interface AwsAiProvider {
  bedrock: BedrockClient;
  bedrockAgent: BedrockAgentClient;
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

export function createBedrockClient(config?: AwsClientConfig): BedrockClient {
  return new BedrockClient(buildBaseConfig(config) as BedrockClientConfig);
}

export function createBedrockAgentClient(config?: AwsClientConfig): BedrockAgentClient {
  return new BedrockAgentClient(buildBaseConfig(config) as BedrockAgentClientConfig);
}

export function createAwsAiProvider(config?: AwsClientConfig): AwsAiProvider {
  const base = buildBaseConfig(config);
  return {
    bedrock: new BedrockClient(base as BedrockClientConfig),
    bedrockAgent: new BedrockAgentClient(base as BedrockAgentClientConfig),
  };
}

export { BedrockClient, BedrockAgentClient };
