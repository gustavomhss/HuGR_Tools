// AWS Cost Explorer + Organizations SDK client factory

import { CostExplorerClient, type CostExplorerClientConfig } from "@aws-sdk/client-cost-explorer";
import { OrganizationsClient, type OrganizationsClientConfig } from "@aws-sdk/client-organizations";
import { AWS_DEFAULT_REGION } from "../constants.js";

export interface AwsClientConfig {
  region?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  sessionToken?: string;
  endpoint?: string;
}

export interface CostClients {
  costexplorer: CostExplorerClient;
  organizations: OrganizationsClient;
}

export function createAwsClients(config?: AwsClientConfig): CostClients {
  const region = config?.region ?? process.env.AWS_REGION ?? AWS_DEFAULT_REGION;

  const baseConfig: CostExplorerClientConfig = { region };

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
    costexplorer: new CostExplorerClient(baseConfig),
    organizations: new OrganizationsClient(baseConfig as OrganizationsClientConfig),
  };
}

export { CostExplorerClient, OrganizationsClient };
export type { CostExplorerClientConfig, OrganizationsClientConfig };
