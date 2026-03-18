import type { BotDefenseTuningParams } from "./schema.js";

export type { BotDefenseTuningParams };

export interface BotManagementResult {
  enable_js: boolean;
  fight_mode: boolean;
  optimize_wordpress: boolean;
  sbfm_definitely_automated: string;
  sbfm_likely_automated: string;
  sbfm_verified_bots: string;
  sbfm_static_resource_protection: boolean;
  auto_update_model: boolean;
  suppress_session_score: boolean;
}

export interface TurnstileWidget {
  sitekey: string;
  name: string;
  mode: string;
  domains: string[];
  region: string;
  bot_fight_mode: boolean;
  clearance_level: string;
  offlabel: boolean;
  created_on: string;
  modified_on: string;
}
