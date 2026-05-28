// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "pd_rotation_setup_validator" as const,
  description: `Validates a team's on-call rotation setup across pre-write and post-write phases. Checks schedule layer users against team membership, identifies schedule coverage gaps, detects vacation override conflicts, and verifies escalation policy wiring. Supports ROTATION_SETUP mode for new rotation creation and OVERRIDE_VALIDATION mode for vacation override verification.`,
};
