// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "stripe_card_provisioning_audit" as const,
  description: `Verifies the complete state of a batch card provisioning workflow by checking issuing program capacity on the connected account, detecting duplicate cards for new cardholders, and confirming all provisioned cards have reached the expected 'inactive' status with shipping initiated. Surfaces individual card failures with actionable error details for resubmission before the end-of-business deadline.`,
};
