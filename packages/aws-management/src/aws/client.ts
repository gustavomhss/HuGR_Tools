// AWS Management SDK client factory
// Auth: AWS default credential chain (env vars, IAM role, SSO, etc.)
// SDK handles retry, backoff, and credential rotation automatically.

import { CloudFormationClient, type CloudFormationClientConfig } from "@aws-sdk/client-cloudformation";
import { ServiceCatalogClient, type ServiceCatalogClientConfig } from "@aws-sdk/client-service-catalog";
import { SupportClient, type SupportClientConfig } from "@aws-sdk/client-support";
import { AWS_DEFAULT_REGION } from "../constants.js";

// === Client config ===

export interface AwsClientConfig {
  /** AWS region. Defaults to AWS_REGION env var, then "us-east-1". */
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

// === Context type ===

export interface ManagementClients {
  cloudformation: CloudFormationClient;
  servicecatalog: ServiceCatalogClient;
  support: SupportClient;
}

// === Client factory ===

/**
 * Create all three AWS management clients with configurable credentials.
 *
 * Credential resolution order:
 * 1. Explicit credentials (if accessKeyId provided)
 * 2. AWS default credential chain:
 *    - Environment variables (AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY)
 *    - Shared credentials file (~/.aws/credentials)
 *    - IAM role (EC2/ECS/Lambda)
 *    - SSO credentials
 */
export function createAwsClients(config?: AwsClientConfig): ManagementClients {
  const region = config?.region ?? process.env.AWS_REGION ?? AWS_DEFAULT_REGION;

  const baseConfig: CloudFormationClientConfig = { region };

  // Explicit credentials override default chain
  if (config?.accessKeyId) {
    baseConfig.credentials = {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey!,
      sessionToken: config.sessionToken,
    };
  }

  // Endpoint override for local testing (e.g., LocalStack)
  if (config?.endpoint) {
    baseConfig.endpoint = config.endpoint;
  }

  return {
    cloudformation: new CloudFormationClient(baseConfig),
    servicecatalog: new ServiceCatalogClient(baseConfig as ServiceCatalogClientConfig),
    support: new SupportClient({
      ...baseConfig,
      // AWS Support API is only available in us-east-1
      region: "us-east-1",
    } as SupportClientConfig),
  };
}

// Re-export client classes for handler type annotations
export { CloudFormationClient, ServiceCatalogClient, SupportClient };
