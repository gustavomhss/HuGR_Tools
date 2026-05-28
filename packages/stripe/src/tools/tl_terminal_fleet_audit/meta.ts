// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "stripe_terminal_fleet_audit" as const,
  description: `Audits Terminal readers at a location for configuration compliance by listing existing locations to validate naming conventions and confirm no duplicate entry exists, retrieving the corporate configuration object as the authoritative reference standard, listing all readers registered under the target location to confirm count and registration status, and retrieving each reader individually to verify that its configuration ID matches the corporate standard. Computes a per-reader compliance result — pass or fail with mismatch details — before store opening.`,
};
