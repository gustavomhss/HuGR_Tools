// Decline-code taxonomy → recovery class and recovery prior.

export type DeclineClass =
  | "transient" // processor/issuer temporarily unavailable — retry works
  | "funds" // insufficient funds / limits — retry after payday + dunning
  | "card_data" // expired / wrong number — needs card update
  | "authentication" // SCA / 3DS required — customer must confirm
  | "issuer_hard" // do_not_honor / generic / fraud — low recovery
  | "unknown";

const MAP: Record<string, DeclineClass> = {
  processing_error: "transient",
  try_again_later: "transient",
  issuer_not_available: "transient",
  reenter_transaction: "transient",
  approve_with_id: "transient",
  call_issuer: "transient",
  rate_limit: "transient",
  insufficient_funds: "funds",
  card_velocity_exceeded: "funds",
  withdrawal_count_limit_exceeded: "funds",
  expired_card: "card_data",
  incorrect_number: "card_data",
  invalid_number: "card_data",
  invalid_expiry_month: "card_data",
  invalid_expiry_year: "card_data",
  incorrect_cvc: "card_data",
  invalid_cvc: "card_data",
  card_not_supported: "card_data",
  currency_not_supported: "card_data",
  authentication_required: "authentication",
  authentication_not_handled: "authentication",
  do_not_honor: "issuer_hard",
  generic_decline: "issuer_hard",
  transaction_not_allowed: "issuer_hard",
  fraudulent: "issuer_hard",
  lost_card: "issuer_hard",
  stolen_card: "issuer_hard",
  pickup_card: "issuer_hard",
  restricted_card: "issuer_hard",
  security_violation: "issuer_hard",
  service_not_allowed: "issuer_hard",
  stop_payment_order: "issuer_hard",
  revocation_of_authorization: "issuer_hard",
  no_action_taken: "issuer_hard",
  not_permitted: "issuer_hard",
  highest_risk_level: "issuer_hard",
};

export function declineClass(code: string | null | undefined): DeclineClass {
  if (!code) return "unknown";
  return MAP[code] ?? "unknown";
}

/**
 * Recovery priors (probability a reactivation/retry campaign recovers the revenue).
 * Industry-typical dunning recovery rates; override with your own history when available.
 */
export const RECOVERY_PRIOR: Record<DeclineClass | "infra_blocked" | "dispute", number> = {
  transient: 0.7,
  infra_blocked: 0.6,
  authentication: 0.5,
  card_data: 0.45,
  funds: 0.3,
  unknown: 0.25,
  issuer_hard: 0.15,
  dispute: 0,
};

/** Extract the most specific decline code from a charge. */
export function chargeDeclineCode(c: { outcome?: { reason?: string | null } | null; failure_code?: string | null }): string | null {
  const reason = c.outcome?.reason;
  if (reason && reason !== "generic_decline") return reason;
  return c.failure_code === "card_declined" ? (reason ?? "generic_decline") : (c.failure_code ?? reason ?? null);
}
