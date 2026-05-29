// Adapter for aws-devops. Wraps six AWS SDK clients (AutoScaling + CodeBuild +
// CodePipeline + ECR + SSM + X-Ray) in a provider struct so handlers can
// access any of them via ctx.provider.<slot>.

import { AutoScalingClient, type AutoScalingClientConfig } from "@aws-sdk/client-auto-scaling";
import { CodeBuildClient, type CodeBuildClientConfig } from "@aws-sdk/client-codebuild";
import { CodePipelineClient, type CodePipelineClientConfig } from "@aws-sdk/client-codepipeline";
import { ECRClient, type ECRClientConfig } from "@aws-sdk/client-ecr";
import { SSMClient, type SSMClientConfig } from "@aws-sdk/client-ssm";
import { XRayClient, type XRayClientConfig } from "@aws-sdk/client-xray";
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

export interface AwsDevopsProvider {
  autoscaling: AutoScalingClient;
  codebuild: CodeBuildClient;
  codepipeline: CodePipelineClient;
  ecr: ECRClient;
  ssm: SSMClient;
  xray: XRayClient;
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

export function createAutoScalingClient(config?: AwsClientConfig): AutoScalingClient {
  return new AutoScalingClient(buildBaseConfig(config) as AutoScalingClientConfig);
}

export function createCodeBuildClient(config?: AwsClientConfig): CodeBuildClient {
  return new CodeBuildClient(buildBaseConfig(config) as CodeBuildClientConfig);
}

export function createCodePipelineClient(config?: AwsClientConfig): CodePipelineClient {
  return new CodePipelineClient(buildBaseConfig(config) as CodePipelineClientConfig);
}

export function createEcrClient(config?: AwsClientConfig): ECRClient {
  return new ECRClient(buildBaseConfig(config) as ECRClientConfig);
}

export function createSsmClient(config?: AwsClientConfig): SSMClient {
  return new SSMClient(buildBaseConfig(config) as SSMClientConfig);
}

export function createXrayClient(config?: AwsClientConfig): XRayClient {
  return new XRayClient(buildBaseConfig(config) as XRayClientConfig);
}

export function createAwsDevopsProvider(config?: AwsClientConfig): AwsDevopsProvider {
  const base = buildBaseConfig(config);
  return {
    autoscaling: new AutoScalingClient(base as AutoScalingClientConfig),
    codebuild: new CodeBuildClient(base as CodeBuildClientConfig),
    codepipeline: new CodePipelineClient(base as CodePipelineClientConfig),
    ecr: new ECRClient(base as ECRClientConfig),
    ssm: new SSMClient(base as SSMClientConfig),
    xray: new XRayClient(base as XRayClientConfig),
  };
}

export {
  AutoScalingClient,
  CodeBuildClient,
  CodePipelineClient,
  ECRClient,
  SSMClient,
  XRayClient,
};
