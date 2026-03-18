import type { PhishingTakedownParams } from "./schema.js";

export type { PhishingTakedownParams };

export interface AlertDetails {
  id: string;
  url: string;
  domain: string;
  matchConfidence: number;
  logoMatchScore: number;
  status: string;
  createdAt: string;
}

export interface LatestScan {
  scanId: string;
  url: string;
  time: string;
}

export interface ScanEvidence {
  scanId: string;
  scanUrl: string;
  scanTime: string;
  screenshotURL: string | null;
  ip: string | null;
  server: string | null;
  asn: string | null;
  asnName: string | null;
  country: string | null;
  malicious: boolean;
  verdictScore: number;
  categories: string[];
}

export interface RegistrarInfo {
  available: boolean;
  registrar: string | null;
  abuseContact: string | null;
  registrantOrg: string | null;
  registrantEmail: string | null;
  registrantCountry: string | null;
  createdDate: string | null;
  expiresDate: string | null;
  nameservers: string[];
}
