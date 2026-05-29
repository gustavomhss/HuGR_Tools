// Adapter for aws-management. Wraps three AWS SDK clients (CloudFormation + ServiceCatalog + Support)
// in a provider struct so handlers can access any via ctx.provider.<x>.

import { CloudFormationClient, type CloudFormationClientConfig } from "@aws-sdk/client-cloudformation";
import { ServiceCatalogClient, type ServiceCatalogClientConfig } from "@aws-sdk/client-service-catalog";
import { SupportClient, type SupportClientConfig } from "@aws-sdk/client-support";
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

export interface AwsManagementProvider {
  cloudformation: CloudFormationClient;
  servicecatalog: ServiceCatalogClient;
  support: SupportClient;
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

export function createCloudFormationClient(config?: AwsClientConfig): CloudFormationClient {
  return new CloudFormationClient(buildBaseConfig(config) as CloudFormationClientConfig);
}

export function createServiceCatalogClient(config?: AwsClientConfig): ServiceCatalogClient {
  return new ServiceCatalogClient(buildBaseConfig(config) as ServiceCatalogClientConfig);
}

export function createSupportClient(config?: AwsClientConfig): SupportClient {
  const base = buildBaseConfig(config);
  return new SupportClient({
    ...base,
    // AWS Support API is only available in us-east-1
    region: "us-east-1",
  } as SupportClientConfig);
}

export function createAwsManagementProvider(config?: AwsClientConfig): AwsManagementProvider {
  const base = buildBaseConfig(config);
  return {
    cloudformation: new CloudFormationClient(base as CloudFormationClientConfig),
    servicecatalog: new ServiceCatalogClient(base as ServiceCatalogClientConfig),
    support: new SupportClient({
      ...base,
      // AWS Support API is only available in us-east-1
      region: "us-east-1",
    } as SupportClientConfig),
  };
}

export { CloudFormationClient, ServiceCatalogClient, SupportClient };
