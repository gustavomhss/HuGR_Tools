// Adapter for aws-network-ext. Wraps three AWS SDK clients (EC2 + DirectConnect + GlobalAccelerator)
// in a provider struct so handlers can access either via ctx.provider.<x>.

import { EC2Client, type EC2ClientConfig } from "@aws-sdk/client-ec2";
import { DirectConnectClient, type DirectConnectClientConfig } from "@aws-sdk/client-direct-connect";
import { GlobalAcceleratorClient, type GlobalAcceleratorClientConfig } from "@aws-sdk/client-global-accelerator";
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

export interface AwsNetworkExtProvider {
  ec2: EC2Client;
  directconnect: DirectConnectClient;
  globalaccelerator: GlobalAcceleratorClient;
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

export function createAwsNetworkExtProvider(config?: AwsClientConfig): AwsNetworkExtProvider {
  const base = buildBaseConfig(config);
  return {
    ec2: new EC2Client(base as EC2ClientConfig),
    directconnect: new DirectConnectClient(base as DirectConnectClientConfig),
    globalaccelerator: new GlobalAcceleratorClient(base as GlobalAcceleratorClientConfig),
  };
}

export { EC2Client, DirectConnectClient, GlobalAcceleratorClient };
