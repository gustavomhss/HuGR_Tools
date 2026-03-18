import type { ThreatTriageParams } from "./schema.js";

export type { ThreatTriageParams };

// ─── Domain types ─────────────────────────────────────────────────

export interface EmailSender {
  sender: string;
  sender_ip: string;
}

export interface EmailDetails {
  postfix_id: string;
  from: string;
  to: string[];
  subject: string;
  ts: string;
  final_disposition: string;
  senders: EmailSender[];
  scanTargetUrl: string | null;
}

export interface DetectionItem {
  name: string;
  detected: boolean;
  verdict: string;
  url: string;
  category: string;
}

export interface UrlScanVerdicts {
  overall: {
    malicious: boolean;
    score: number;
    categories: string[];
    brands: string[];
  };
}

export interface UrlScanTask {
  uuid: string;
  url: string;
  time: string;
  visibility: string;
  verdicts: UrlScanVerdicts;
}

export interface WhoisData {
  domain: string;
  registrar: string;
  registered_on: string;
  expires_on: string;
  nameservers: string[];
  registrant: string;
  registrant_org: string;
  registrant_country: string;
  registrant_email: string;
}

export interface TriageReport {
  severity: string;
  email: EmailDetails;
  detections: DetectionItem[];
  urlScan: UrlScanTask | null;
  whois: WhoisData | null;
  detectionCount: number;
  scanUrl: string | null;
}

// ─── API response shapes ──────────────────────────────────────────

export interface EmailMessageApiResult {
  postfix_id: string;
  from: string;
  to: string[];
  subject: string;
  ts: string;
  final_disposition: string;
  senders: EmailSender[];
  detections: { url: string[] };
}

export interface EmailMessageResponse {
  success: boolean;
  result: EmailMessageApiResult;
}

export interface EmailDetectionsResponse {
  success: boolean;
  result: DetectionItem[];
}

export interface UrlScanResponse {
  success: boolean;
  result: { tasks: UrlScanTask[] };
}

export interface WhoisResponse {
  success: boolean;
  result: WhoisData | null;
}
