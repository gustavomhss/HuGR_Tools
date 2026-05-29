// Adapter for aws-security-ext. Wraps four AWS SDK clients (Detective + FMS + Macie2 + SSOAdmin)
// in a provider struct so handlers can access either via ctx.provider.<slot>.

import { DetectiveClient, type DetectiveClientConfig } from "@aws-sdk/client-detective";
import { FMSClient, type FMSClientConfig } from "@aws-sdk/client-fms";
import { Macie2Client, type Macie2ClientConfig } from "@aws-sdk/client-macie2";
import { SSOAdminClient, type SSOAdminClientConfig } from "@aws-sdk/client-sso-admin";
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

export interface AwsSecurityExtProvider {
  detective: DetectiveClient;
  fms: FMSClient;
  macie: Macie2Client;
  sso: SSOAdminClient;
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

export function createDetectiveClient(config?: AwsClientConfig): DetectiveClient {
  return new DetectiveClient(buildBaseConfig(config) as DetectiveClientConfig);
}

export function createFMSClient(config?: AwsClientConfig): FMSClient {
  return new FMSClient(buildBaseConfig(config) as FMSClientConfig);
}

export function createMacieClient(config?: AwsClientConfig): Macie2Client {
  return new Macie2Client(buildBaseConfig(config) as Macie2ClientConfig);
}

export function createSSOAdminClient(config?: AwsClientConfig): SSOAdminClient {
  return new SSOAdminClient(buildBaseConfig(config) as SSOAdminClientConfig);
}

export function createAwsSecurityExtProvider(config?: AwsClientConfig): AwsSecurityExtProvider {
  const base = buildBaseConfig(config);
  return {
    detective: new DetectiveClient(base as DetectiveClientConfig),
    fms: new FMSClient(base as FMSClientConfig),
    macie: new Macie2Client(base as Macie2ClientConfig),
    sso: new SSOAdminClient(base as SSOAdminClientConfig),
  };
}

export { DetectiveClient, FMSClient, Macie2Client, SSOAdminClient };
