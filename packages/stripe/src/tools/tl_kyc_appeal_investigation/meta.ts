// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "stripe_kyc_appeal_investigation" as const,
  description: `Assembles a regulatory-grade KYC appeal investigation package for a failed document verification. Retrieves the customer profile, reconstructs all prior VerificationSession history, fetches the target failed session and its VerificationReport details, and computes a cross-attempt rejection code consistency analysis to support formal written appeal decisions under a 24-hour SLA.`,
};
