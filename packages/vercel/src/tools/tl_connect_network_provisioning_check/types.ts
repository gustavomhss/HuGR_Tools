import type { ConnectNetworkProvisioningCheckParams } from "./schema.js";

export type { ConnectNetworkProvisioningCheckParams };

export interface ConnectNetworkItem {
  networkId: string;
  name: string;
  status: string;
  teamId: string;
  createdAt: string;
}

export interface ConnectNetworkDetail {
  networkId: string;
  name: string;
  status: string;
  teamId: string;
  createdAt: string;
}

export interface NetworkProject {
  id: string;
  name: string;
}

export interface ProjectItem {
  id: string;
  name: string;
  framework?: string | null;
  live?: boolean | null;
}

export interface LinkedProject {
  id: string;
  name: string;
  framework: string | null;
  live: boolean | null;
}

export interface ProjectScopingResult {
  verified: boolean | null;
  missing: string[];
  extra: string[];
}
