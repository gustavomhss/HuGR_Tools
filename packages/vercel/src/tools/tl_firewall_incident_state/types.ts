import type { FirewallIncidentStateParams } from "./schema.js";

export type { FirewallIncidentStateParams };

export interface AttackModeStatus {
  enabled: boolean;
  enabledAt: string | null;
  disabledAt: string | null;
}

export interface FirewallConfig {
  id: string;
  firewallEnabled: boolean;
  managedRulesetEnabled: boolean;
  updatedAt: string;
}

export interface BypassEntry {
  id: string;
  ip: string;
  action: string;
  note: string | null;
  createdAt: string;
}

export interface FirewallRule {
  id: string;
  name: string;
  action: string;
  condition: string;
  active: boolean;
}
