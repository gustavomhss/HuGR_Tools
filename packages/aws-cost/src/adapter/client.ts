// Adapter for aws-cost. Wraps two AWS SDK clients (CostExplorer + Organizations)
// in a provider struct so handlers can access either via ctx.provider.<x>.

import { CostExplorerClient, type CostExplorerClientConfig } from "@aws-sdk/client-cost-explorer";
import { OrganizationsClient, type OrganizationsClientConfig } from "@aws-sdk/client-organizations";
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

export interface AwsCostProvider {
  costexplorer: CostExplorerClient;
  organizations: OrganizationsClient;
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

export function createCostExplorerClient(config?: AwsClientConfig): CostExplorerClient {
  return new CostExplorerClient(buildBaseConfig(config) as CostExplorerClientConfig);
}

export function createOrganizationsClient(config?: AwsClientConfig): OrganizationsClient {
  return new OrganizationsClient(buildBaseConfig(config) as OrganizationsClientConfig);
}

export function createAwsCostProvider(config?: AwsClientConfig): AwsCostProvider {
  const base = buildBaseConfig(config);
  return {
    costexplorer: new CostExplorerClient(base as CostExplorerClientConfig),
    organizations: new OrganizationsClient(base as OrganizationsClientConfig),
  };
}

export { CostExplorerClient, OrganizationsClient };
