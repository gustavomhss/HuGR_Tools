// Internal types for ssl certificate expiry handler

export interface SslCertificateExpiryResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
