/**
 * Schema validation tests (N3 + N4)
 *
 * N3: projectRefSchema enforces exactly 20 lowercase alphanumeric chars.
 * N4: mode fields use z.enum and reject unknown values.
 */

import { describe, it, expect } from "vitest";
import { projectRefSchema } from "../../schemas/common.js";
import { SslPolicyCheckInput } from "../tl_ssl_policy_check/schema.js";
import { IncidentTriageInput } from "../tl_incident_triage/schema.js";
import { JwtSigningKeyAuditInput } from "../tl_jwt_signing_key_audit/schema.js";
import { AdvisorBriefInput } from "../tl_advisor_brief/schema.js";

// ─── N3 — projectRefSchema ────────────────────────────────────────

describe("projectRefSchema (N3)", () => {
  const VALID_REF = "abcdefghij0123456789"; // exactly 20 lowercase alphanumeric

  it("accepts a valid 20-char lowercase alphanumeric ref", () => {
    expect(() => projectRefSchema.parse(VALID_REF)).not.toThrow();
    expect(projectRefSchema.parse(VALID_REF)).toBe(VALID_REF);
  });

  it("rejects a 19-char ref (too short)", () => {
    expect(() => projectRefSchema.parse("abcdefghij012345678")).toThrow();
  });

  it("rejects a 21-char ref (too long)", () => {
    expect(() => projectRefSchema.parse("abcdefghij01234567890")).toThrow();
  });

  it("rejects an empty string", () => {
    expect(() => projectRefSchema.parse("")).toThrow();
  });

  it("rejects uppercase characters", () => {
    expect(() => projectRefSchema.parse("ABCDEFGHIJ0123456789")).toThrow();
  });

  it("rejects refs containing hyphens", () => {
    expect(() => projectRefSchema.parse("abcdefghij01234-6789")).toThrow();
  });
});

// ─── N3 — SslPolicyCheckInput uses projectRefSchema ───────────────

describe("SslPolicyCheckInput.project_ref (N3)", () => {
  it("accepts a valid ref", () => {
    const result = SslPolicyCheckInput.safeParse({
      project_ref: "pmsvnyeehkrykfxmkkjg",
    });
    expect(result.success).toBe(true);
  });

  it("rejects an empty ref", () => {
    const result = SslPolicyCheckInput.safeParse({ project_ref: "" });
    expect(result.success).toBe(false);
  });

  it("rejects a 10-char ref", () => {
    const result = SslPolicyCheckInput.safeParse({ project_ref: "abcde12345" });
    expect(result.success).toBe(false);
  });
});

// ─── N3 — AdvisorBriefInput uses projectRefSchema ─────────────────

describe("AdvisorBriefInput.project_ref (N3)", () => {
  it("accepts a valid ref", () => {
    const result = AdvisorBriefInput.safeParse({
      project_ref: "pmsvnyeehkrykfxmkkjg",
    });
    expect(result.success).toBe(true);
  });

  it("rejects a 21-char ref", () => {
    const result = AdvisorBriefInput.safeParse({
      project_ref: "pmsvnyeehkrykfxmkkjg1",
    });
    expect(result.success).toBe(false);
  });
});

// ─── N4 — IncidentTriageInput mode enum ───────────────────────────

describe("IncidentTriageInput.mode enum (N4)", () => {
  const VALID_PARAMS = {
    project_ref: "pmsvnyeehkrykfxmkkjg",
  };

  it("accepts 'api_error' mode", () => {
    const result = IncidentTriageInput.safeParse({ ...VALID_PARAMS, mode: "api_error" });
    expect(result.success).toBe(true);
  });

  it("accepts 'edge_function' mode", () => {
    const result = IncidentTriageInput.safeParse({ ...VALID_PARAMS, mode: "edge_function" });
    expect(result.success).toBe(true);
  });

  it("rejects garbage mode value 'garbage_mode'", () => {
    const result = IncidentTriageInput.safeParse({ ...VALID_PARAMS, mode: "garbage_mode" });
    expect(result.success).toBe(false);
  });

  it("uses default 'api_error' when mode is omitted", () => {
    const result = IncidentTriageInput.safeParse(VALID_PARAMS);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.mode).toBe("api_error");
    }
  });
});

// ─── N4 — JwtSigningKeyAuditInput rotation_mode enum ─────────────

describe("JwtSigningKeyAuditInput.rotation_mode enum (N4)", () => {
  const VALID_PARAMS = {
    project_ref: "pmsvnyeehkrykfxmkkjg",
  };

  it("accepts 'planned' rotation_mode", () => {
    const result = JwtSigningKeyAuditInput.safeParse({
      ...VALID_PARAMS,
      rotation_mode: "planned",
    });
    expect(result.success).toBe(true);
  });

  it("accepts 'emergency' rotation_mode", () => {
    const result = JwtSigningKeyAuditInput.safeParse({
      ...VALID_PARAMS,
      rotation_mode: "emergency",
    });
    expect(result.success).toBe(true);
  });

  it("rejects invalid rotation_mode 'urgent'", () => {
    const result = JwtSigningKeyAuditInput.safeParse({
      ...VALID_PARAMS,
      rotation_mode: "urgent",
    });
    expect(result.success).toBe(false);
  });
});
