import type { WebhookRegistrationCheckParams } from "./schema.js";

export type { WebhookRegistrationCheckParams };

export interface WebhookItem {
  id: string;
  url: string;
  events: string[];
  teamId: string;
  createdAt: number;
}

export interface WebhookDetail {
  id: string;
  url: string;
  events: string[];
  teamId: string;
  createdAt: number;
}

export interface RegistrationAssessment {
  registrationFound: boolean;
  hasEvents: boolean;
  eventCount: number;
  events: string[];
  webhookId: string | null;
  webhookUrl: string;
  createdAt: number | null;
  daysSinceCreation: number;
  verdict:
    | "REGISTRATION_OK_ESCALATE_RECEIVER"
    | "REGISTRATION_MISCONFIGURED_NO_EVENTS"
    | "REGISTRATION_MISSING";
}
