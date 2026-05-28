// AWS Bedrock SDK client factory

import { BedrockClient, type BedrockClientConfig } from "@aws-sdk/client-bedrock";
import { BedrockAgentClient, type BedrockAgentClientConfig } from "@aws-sdk/client-bedrock-agent";
import { AWS_DEFAULT_REGION } from "../constants.js";

export interface AwsClientConfig {
  region?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  sessionToken?: string;
  endpoint?: string;
}

export interface AiClients {
  bedrock: BedrockClient;
  bedrockAgent: BedrockAgentClient;
}

export function createAwsClients(config?: AwsClientConfig): AiClients {
  const region = config?.region ?? process.env.AWS_REGION ?? AWS_DEFAULT_REGION;

  const baseConfig: BedrockClientConfig = { region };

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
    bedrock: new BedrockClient(baseConfig),
    bedrockAgent: new BedrockAgentClient(baseConfig as BedrockAgentClientConfig),
  };
}

export { BedrockClient, BedrockAgentClient };
export type { BedrockClientConfig, BedrockAgentClientConfig };
