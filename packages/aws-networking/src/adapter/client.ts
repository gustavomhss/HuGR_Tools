// Adapter for aws-networking. Wraps four AWS SDK clients (APIGateway + CloudFront + ELB + Route53)
// in a provider struct so handlers can access any via ctx.provider.<slot>.

import { APIGatewayClient, type APIGatewayClientConfig } from "@aws-sdk/client-api-gateway";
import { CloudFrontClient, type CloudFrontClientConfig } from "@aws-sdk/client-cloudfront";
import { ElasticLoadBalancingV2Client, type ElasticLoadBalancingV2ClientConfig } from "@aws-sdk/client-elastic-load-balancing-v2";
import { Route53Client, type Route53ClientConfig } from "@aws-sdk/client-route-53";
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

export interface AwsNetworkingProvider {
  apigateway: APIGatewayClient;
  cloudfront: CloudFrontClient;
  elb: ElasticLoadBalancingV2Client;
  route53: Route53Client;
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

export function createApiGatewayClient(config?: AwsClientConfig): APIGatewayClient {
  return new APIGatewayClient(buildBaseConfig(config) as APIGatewayClientConfig);
}

export function createCloudFrontClient(config?: AwsClientConfig): CloudFrontClient {
  return new CloudFrontClient(buildBaseConfig(config) as CloudFrontClientConfig);
}

export function createElbClient(config?: AwsClientConfig): ElasticLoadBalancingV2Client {
  return new ElasticLoadBalancingV2Client(buildBaseConfig(config) as ElasticLoadBalancingV2ClientConfig);
}

export function createRoute53Client(config?: AwsClientConfig): Route53Client {
  return new Route53Client(buildBaseConfig(config) as Route53ClientConfig);
}

export function createAwsNetworkingProvider(config?: AwsClientConfig): AwsNetworkingProvider {
  const base = buildBaseConfig(config);
  return {
    apigateway: new APIGatewayClient(base as APIGatewayClientConfig),
    cloudfront: new CloudFrontClient(base as CloudFrontClientConfig),
    elb: new ElasticLoadBalancingV2Client(base as ElasticLoadBalancingV2ClientConfig),
    route53: new Route53Client(base as Route53ClientConfig),
  };
}

export { APIGatewayClient, CloudFrontClient, ElasticLoadBalancingV2Client, Route53Client };
