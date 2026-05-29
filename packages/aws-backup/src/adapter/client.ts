// Adapter for aws-backup. Wraps three AWS SDK clients (Backup + FSx + Glacier)
// in a provider struct so handlers can access any via ctx.provider.<x>.

import { BackupClient, type BackupClientConfig } from "@aws-sdk/client-backup";
import { FSxClient, type FSxClientConfig } from "@aws-sdk/client-fsx";
import { GlacierClient, type GlacierClientConfig } from "@aws-sdk/client-glacier";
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

export interface AwsBackupProvider {
  backup: BackupClient;
  fsx: FSxClient;
  glacier: GlacierClient;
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

export function createBackupClient(config?: AwsClientConfig): BackupClient {
  return new BackupClient(buildBaseConfig(config) as BackupClientConfig);
}

export function createFSxClient(config?: AwsClientConfig): FSxClient {
  return new FSxClient(buildBaseConfig(config) as FSxClientConfig);
}

export function createGlacierClient(config?: AwsClientConfig): GlacierClient {
  return new GlacierClient(buildBaseConfig(config) as GlacierClientConfig);
}

export function createAwsBackupProvider(config?: AwsClientConfig): AwsBackupProvider {
  const base = buildBaseConfig(config);
  return {
    backup: new BackupClient(base as BackupClientConfig),
    fsx: new FSxClient(base as FSxClientConfig),
    glacier: new GlacierClient(base as GlacierClientConfig),
  };
}

export { BackupClient, FSxClient, GlacierClient };
