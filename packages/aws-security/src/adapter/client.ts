// Adapter for aws-security. Wraps six AWS SDK clients (GuardDuty + Inspector2 + KMS +
// SecretsManager + SecurityHub + WAFV2) in a provider struct so handlers can access
// any of them via ctx.provider.<slot>.

import { GuardDutyClient, type GuardDutyClientConfig } from "@aws-sdk/client-guardduty";
import { Inspector2Client, type Inspector2ClientConfig } from "@aws-sdk/client-inspector2";
import { KMSClient, type KMSClientConfig } from "@aws-sdk/client-kms";
import { SecretsManagerClient, type SecretsManagerClientConfig } from "@aws-sdk/client-secrets-manager";
import { SecurityHubClient, type SecurityHubClientConfig } from "@aws-sdk/client-securityhub";
import { WAFV2Client, type WAFV2ClientConfig } from "@aws-sdk/client-wafv2";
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

export interface AwsSecurityProvider {
  guardduty: GuardDutyClient;
  inspector: Inspector2Client;
  kms: KMSClient;
  secrets: SecretsManagerClient;
  securityhub: SecurityHubClient;
  waf: WAFV2Client;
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

export function createGuardDutyClient(config?: AwsClientConfig): GuardDutyClient {
  return new GuardDutyClient(buildBaseConfig(config) as GuardDutyClientConfig);
}

export function createInspectorClient(config?: AwsClientConfig): Inspector2Client {
  return new Inspector2Client(buildBaseConfig(config) as Inspector2ClientConfig);
}

export function createKmsClient(config?: AwsClientConfig): KMSClient {
  return new KMSClient(buildBaseConfig(config) as KMSClientConfig);
}

export function createSecretsClient(config?: AwsClientConfig): SecretsManagerClient {
  return new SecretsManagerClient(buildBaseConfig(config) as SecretsManagerClientConfig);
}

export function createSecurityHubClient(config?: AwsClientConfig): SecurityHubClient {
  return new SecurityHubClient(buildBaseConfig(config) as SecurityHubClientConfig);
}

export function createWafClient(config?: AwsClientConfig): WAFV2Client {
  return new WAFV2Client(buildBaseConfig(config) as WAFV2ClientConfig);
}

export function createAwsSecurityProvider(config?: AwsClientConfig): AwsSecurityProvider {
  const base = buildBaseConfig(config);
  return {
    guardduty: new GuardDutyClient(base as GuardDutyClientConfig),
    inspector: new Inspector2Client(base as Inspector2ClientConfig),
    kms: new KMSClient(base as KMSClientConfig),
    secrets: new SecretsManagerClient(base as SecretsManagerClientConfig),
    securityhub: new SecurityHubClient(base as SecurityHubClientConfig),
    waf: new WAFV2Client(base as WAFV2ClientConfig),
  };
}

export { GuardDutyClient, Inspector2Client, KMSClient, SecretsManagerClient, SecurityHubClient, WAFV2Client };
