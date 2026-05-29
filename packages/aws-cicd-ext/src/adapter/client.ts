// Adapter for aws-cicd-ext. Wraps four AWS SDK clients (CodeArtifact,
// CodeCommit, CodeDeploy, Proton) in a provider struct so handlers can
// access each via ctx.provider.<slot>.

import { CodeartifactClient, type CodeartifactClientConfig } from "@aws-sdk/client-codeartifact";
import { CodeCommitClient, type CodeCommitClientConfig } from "@aws-sdk/client-codecommit";
import { CodeDeployClient, type CodeDeployClientConfig } from "@aws-sdk/client-codedeploy";
import { ProtonClient, type ProtonClientConfig } from "@aws-sdk/client-proton";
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

export interface AwsCicdExtProvider {
  codeartifact: CodeartifactClient;
  codecommit: CodeCommitClient;
  codedeploy: CodeDeployClient;
  proton: ProtonClient;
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

export function createCodeArtifactClient(config?: AwsClientConfig): CodeartifactClient {
  return new CodeartifactClient(buildBaseConfig(config) as CodeartifactClientConfig);
}

export function createCodeCommitClient(config?: AwsClientConfig): CodeCommitClient {
  return new CodeCommitClient(buildBaseConfig(config) as CodeCommitClientConfig);
}

export function createCodeDeployClient(config?: AwsClientConfig): CodeDeployClient {
  return new CodeDeployClient(buildBaseConfig(config) as CodeDeployClientConfig);
}

export function createProtonClient(config?: AwsClientConfig): ProtonClient {
  return new ProtonClient(buildBaseConfig(config) as ProtonClientConfig);
}

export function createAwsCicdExtProvider(config?: AwsClientConfig): AwsCicdExtProvider {
  const base = buildBaseConfig(config);
  return {
    codeartifact: new CodeartifactClient(base as CodeartifactClientConfig),
    codecommit: new CodeCommitClient(base as CodeCommitClientConfig),
    codedeploy: new CodeDeployClient(base as CodeDeployClientConfig),
    proton: new ProtonClient(base as ProtonClientConfig),
  };
}

export { CodeartifactClient, CodeCommitClient, CodeDeployClient, ProtonClient };
