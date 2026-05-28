import { describe, it, expect, vi, afterEach } from "vitest";
import { kycAppealInvestigationHandler } from "./handler.js";
import { StripeClient } from "../../stripe/client.js";
import type { ToolContext } from "../../server.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext {
  return { stripe: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

type UrlMock = { match: string; data: unknown; status?: number };

function mockByUrl(mocks: UrlMock[]) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : (input as Request).url;
    for (const mock of mocks) {
      if (url.includes(mock.match)) {
        return new Response(JSON.stringify(mock.data), { status: mock.status ?? 200, headers: { "Content-Type": "application/json" } });
      }
    }
    return new Response("Not Found", { status: 404 });
  });
}

const c5Customer = { id: "cus_test01", email: "jane.doe@example.com", name: "Jane Doe", phone: "+5511999999999", created: 1700000000, metadata: {} };

describe("kycAppealInvestigationHandler", () => {
  it("returns full appeal package with systematic rejection across 3 sessions", async () => {
    const c1Data = { data: [
      { id: "vs_abc123", status: "requires_input", type: "document", created: 1710000000, customer: "cus_test01", last_error: { code: "document_expired", reason: "The provided identity document has expired." }, last_verification_report: "vr_report3" },
      { id: "vs_abc122", status: "requires_input", type: "document", created: 1709000000, customer: "cus_test01", last_error: { code: "document_expired", reason: "The provided identity document has expired." }, last_verification_report: "vr_report2" },
      { id: "vs_abc121", status: "requires_input", type: "document", created: 1708000000, customer: "cus_test01", last_error: { code: "document_expired", reason: "The provided identity document has expired." }, last_verification_report: "vr_report1" },
    ], has_more: false };
    const c2Data = { id: "vs_abc123", status: "requires_input", type: "document", created: 1710000000, customer: "cus_test01", client_reference_id: "internal_kyc_ticket_001", last_error: { code: "document_expired", reason: "The provided identity document has expired." }, last_verification_report: "vr_report3", options: { document: { allowed_types: ["passport", "id_card"], require_live_capture: true, require_matching_selfie: true, require_id_number: false } } };
    const c3Data = { data: [{ id: "vr_report3", type: "document", created: 1710001000, verification_session: "vs_abc123", document: { status: "unverified", error: { code: "document_expired", reason: "The provided identity document has expired." } }, selfie: { status: "unverified", error: { code: "selfie_mismatch", reason: "Selfie does not match document photo." } } }], has_more: false };
    const c4Data = { id: "vr_report3", type: "document", created: 1710001000, verification_session: "vs_abc123", document: { status: "unverified", error: { code: "document_expired", reason: "The provided identity document has expired." }, type: "passport", issuing_country: "BR" }, selfie: { status: "unverified", error: { code: "selfie_mismatch", reason: "Selfie does not match document photo." } } };

    globalThis.fetch = mockByUrl([
      { match: "/verification_sessions/vs_abc123", data: c2Data },
      { match: "/verification_sessions", data: c1Data },
      { match: "/verification_reports/vr_report3", data: c4Data },
      { match: "/verification_reports", data: c3Data },
      { match: "/customers/cus_test01", data: c5Customer },
    ]);

    const result = await kycAppealInvestigationHandler({ customer_id: "cus_test01", session_id: "vs_abc123", history_limit: 10 }, makeCtx());
    // Section headers
    expect(result.content).toContain("## Customer Identity");
    expect(result.content).toContain("## Failed Session Detail");
    expect(result.content).toContain("## Verification Session History");
    expect(result.content).toContain("## Report Findings");
    expect(result.content).toContain("## Rejection Consistency Analysis");
    // Customer KV
    expect(result.content).toContain("Customer ID: cus_test01");
    expect(result.content).toContain("Email: jane.doe@example.com");
    expect(result.content).toContain("Name: Jane Doe");
    expect(result.content).toContain("Phone: +5511999999999");
    // Session detail KV
    expect(result.content).toContain("Session ID: vs_abc123");
    expect(result.content).toContain("Status: requires_input");
    expect(result.content).toContain("Type: document");
    expect(result.content).toContain("Error Code: document_expired");
    expect(result.content).toContain("Client Reference ID: internal_kyc_ticket_001");
    expect(result.content).toContain("Allowed Document Types: passport, id_card");
    expect(result.content).toContain("Require Live Capture: true");
    expect(result.content).toContain("Require Matching Selfie: true");
    expect(result.content).toContain("Require ID Number: false");
    // Report findings CSV headers
    expect(result.content).toContain("Check Type");
    expect(result.content).toContain("Document");
    expect(result.content).toContain("Selfie");
    expect(result.content).toContain("selfie_mismatch");
    // Rejection consistency
    expect(result.content).toContain("Is Systematic: true");
    expect(result.content).toContain("Dominant Code: document_expired");
    expect(result.content).toContain("Total Failed Sessions: 3");
    expect(result.content).toContain("document_expired: 3");
    // Session history CSV headers
    expect(result.content).toContain("Session ID");
    expect(result.content).toContain("Error Code");
    expect(result.content).toContain("Error Reason");
    expect(result.content).toContain("Date");
    // Context line
    expect(result.content).toContain("KYC Appeal Investigation");
    expect(result.content).toContain("3 prior sessions reconstructed");
    expect(result.content).toContain("3 failures");
    expect(result.content).toContain("rejection systematic: true");
    // Static hints
    expect(result.hints.some((h) => h.includes("VerificationSession status values"))).toBe(true);
    expect(result.hints.some((h) => h.includes("VerificationReport document error codes"))).toBe(true);
    expect(result.hints.some((h) => h.includes("VerificationReport selfie error codes"))).toBe(true);
    expect(result.hints.some((h) => h.includes("client_reference_id field"))).toBe(true);
    // Conditional hints
    expect(result.hints.some((h) => h.includes("systematic rejection pattern"))).toBe(true);
    expect(result.hints.some((h) => h.includes("document_expired"))).toBe(true);
    expect(result.hints.some((h) => h.includes("3 prior verification attempts"))).toBe(true);
    expect(result.hints.some((h) => h.includes("requires_input"))).toBe(true);
    expect(result.hints.some((h) => h.includes("still be actionable"))).toBe(true);
  });

  it("raises error when session_id does not exist in Stripe", async () => {
    globalThis.fetch = mockByUrl([
      { match: "/verification_sessions/vs_notexist", data: { error: { type: "invalid_request_error", code: "resource_missing" } }, status: 404 },
      { match: "/verification_sessions", data: { data: [], has_more: false } },
      { match: "/verification_reports", data: { data: [], has_more: false } },
      { match: "/customers/cus_test01", data: c5Customer },
    ]);
    await expect(kycAppealInvestigationHandler({ customer_id: "cus_test01", session_id: "vs_notexist", history_limit: 10 }, makeCtx())).rejects.toThrow();
  });

  it("degrades gracefully when VerificationReport detail fetch fails", async () => {
    const c1Data = { data: [{ id: "vs_abc123", status: "requires_input", type: "document", created: 1710000000, customer: "cus_test01", last_error: { code: "document_unverified_other", reason: "Verification could not be completed." }, last_verification_report: "vr_report3" }], has_more: false };
    const c2Data = { id: "vs_abc123", status: "requires_input", type: "document", created: 1710000000, customer: "cus_test01", client_reference_id: null, last_error: { code: "document_unverified_other", reason: "Verification could not be completed." }, last_verification_report: "vr_report3", options: { document: { allowed_types: ["passport"], require_live_capture: true, require_matching_selfie: false, require_id_number: false } } };
    const c3Data = { data: [{ id: "vr_report3", type: "document", created: 1710001000, verification_session: "vs_abc123", document: { status: "unverified", error: { code: "document_unverified_other", reason: "Verification could not be completed." } }, selfie: null }], has_more: false };

    globalThis.fetch = mockByUrl([
      { match: "/verification_sessions/vs_abc123", data: c2Data },
      { match: "/verification_sessions", data: c1Data },
      { match: "/verification_reports/vr_report3", data: { error: "Internal server error" }, status: 500 },
      { match: "/verification_reports", data: c3Data },
      { match: "/customers/cus_test01", data: c5Customer },
    ]);

    const result = await kycAppealInvestigationHandler({ customer_id: "cus_test01", session_id: "vs_abc123", history_limit: 10 }, makeCtx());
    expect(result.content).toContain("Report findings unavailable.");
    expect(result.content).toContain("Client Reference ID: N/A");
    expect(result.hints.some((h) => h.includes("VerificationReport detail unavailable"))).toBe(true);
    expect(result.hints.some((h) => h.includes("session-level last_error fields only"))).toBe(true);
  });

  it("handles first-time appellant with single session — is_systematic false", async () => {
    const c1Data = { data: [{ id: "vs_abc123", status: "requires_input", type: "document", created: 1710000000, customer: "cus_test01", last_error: { code: "id_number_mismatch", reason: "ID number does not match document." }, last_verification_report: "vr_report1" }], has_more: false };
    const c2Data = { id: "vs_abc123", status: "requires_input", type: "document", created: 1710000000, customer: "cus_test01", client_reference_id: "kyc_ticket_002", last_error: { code: "id_number_mismatch", reason: "ID number does not match document." }, last_verification_report: "vr_report1", options: { document: { allowed_types: ["id_card"], require_live_capture: false, require_matching_selfie: false, require_id_number: true } } };
    const c4Data = { id: "vr_report1", type: "document", created: 1710001000, verification_session: "vs_abc123", document: { status: "unverified", error: { code: "id_number_mismatch", reason: "ID number does not match document." }, type: "id_card", issuing_country: "BR" }, selfie: null };
    const c5Data = { id: "cus_test01", email: "john.smith@example.com", name: "John Smith", phone: null, created: 1709990000, metadata: {} };

    globalThis.fetch = mockByUrl([
      { match: "/verification_sessions/vs_abc123", data: c2Data },
      { match: "/verification_sessions", data: c1Data },
      { match: "/verification_reports/vr_report1", data: c4Data },
      { match: "/verification_reports", data: { data: [{ id: "vr_report1", type: "document", created: 1710001000, verification_session: "vs_abc123", document: { status: "unverified", error: { code: "id_number_mismatch" } }, selfie: null }], has_more: false } },
      { match: "/customers/cus_test01", data: c5Data },
    ]);

    const result = await kycAppealInvestigationHandler({ customer_id: "cus_test01", session_id: "vs_abc123", history_limit: 10 }, makeCtx());
    expect(result.content).toContain("Is Systematic: false");
    expect(result.content).toContain("Total Failed Sessions: 1");
    expect(result.content).toContain("id_number_mismatch");
    expect(result.content).toContain("kyc_ticket_002");
    expect(result.content).toContain("john.smith@example.com");
    expect(result.content).toContain("Phone: N/A");
    expect(result.content).toContain("Require ID Number: true");
    expect(result.hints.some((h) => h.includes("systematic rejection pattern"))).toBe(false);
    expect(result.hints.every((h) => !h.includes("3 prior verification attempts"))).toBe(true);
  });

  it("validates required customer_id and session_id", async () => {
    await expect(kycAppealInvestigationHandler({ session_id: "vs_1" }, makeCtx())).rejects.toThrow();
    await expect(kycAppealInvestigationHandler({ customer_id: "cus_1" }, makeCtx())).rejects.toThrow();
  });

  it("sessions sorted DESC by created in history output", async () => {
    const c1Data = { data: [
      { id: "vs_old", status: "requires_input", type: "document", created: 1708000000, customer: "cus_test01", last_error: { code: "document_expired", reason: "Expired" }, last_verification_report: null },
      { id: "vs_new", status: "requires_input", type: "document", created: 1710000000, customer: "cus_test01", last_error: { code: "document_expired", reason: "Expired" }, last_verification_report: null },
    ], has_more: false };
    const c2Data = { id: "vs_new", status: "requires_input", type: "document", created: 1710000000, customer: "cus_test01", client_reference_id: null, last_error: { code: "document_expired", reason: "Expired" }, options: null };

    globalThis.fetch = mockByUrl([
      { match: "/verification_sessions/vs_new", data: c2Data },
      { match: "/verification_sessions", data: c1Data },
      { match: "/verification_reports", data: { data: [], has_more: false } },
      { match: "/customers/cus_test01", data: c5Customer },
    ]);

    const result = await kycAppealInvestigationHandler({ customer_id: "cus_test01", session_id: "vs_new", history_limit: 10 }, makeCtx());
    // vs_new (1710000000) should appear before vs_old (1708000000) in sorted output
    const newIdx = result.content.indexOf("vs_new");
    const oldIdx = result.content.indexOf("vs_old");
    expect(newIdx).toBeGreaterThan(-1);
    expect(oldIdx).toBeGreaterThan(-1);
    expect(newIdx).toBeLessThan(oldIdx);
  });
  it("report findings shows document check with issuing_country and type", async () => { const c1Data = { data: [{ id: "vs_abc123", status: "requires_input", type: "document", created: 1710000000, customer: "cus_test01", last_error: { code: "document_expired", reason: "Expired" }, last_verification_report: "vr_report3" }], has_more: false }; const c2Data = { id: "vs_abc123", status: "requires_input", type: "document", created: 1710000000, customer: "cus_test01", client_reference_id: null, last_error: { code: "document_expired", reason: "Expired" }, options: null }; const c4Data = { id: "vr_report3", type: "document", created: 1710001000, verification_session: "vs_abc123", document: { status: "unverified", error: { code: "document_expired", reason: "Expired" }, type: "passport", issuing_country: "BR" }, selfie: null }; globalThis.fetch = mockByUrl([{ match: "/verification_sessions/vs_abc123", data: c2Data }, { match: "/verification_sessions", data: c1Data }, { match: "/verification_reports/vr_report3", data: c4Data }, { match: "/verification_reports", data: { data: [{ id: "vr_report3", type: "document", created: 1710001000 }], has_more: false } }, { match: "/customers/cus_test01", data: c5Customer }]); const r = await kycAppealInvestigationHandler({ customer_id: "cus_test01", session_id: "vs_abc123", history_limit: 10 }, makeCtx()); expect(r.content).toContain("## Report Findings"); expect(r.content).toContain("Check Type"); expect(r.content).toContain("Document"); expect(r.content).toContain("document_expired"); });
  it("account created shown in customer identity section", async () => { const c1Data = { data: [{ id: "vs_abc123", status: "requires_input", type: "document", created: 1710000000, customer: "cus_test01", last_error: { code: "document_expired", reason: "Expired" }, last_verification_report: null }], has_more: false }; const c2Data = { id: "vs_abc123", status: "requires_input", type: "document", created: 1710000000, customer: "cus_test01", client_reference_id: null, last_error: { code: "document_expired", reason: "Expired" }, options: null }; globalThis.fetch = mockByUrl([{ match: "/verification_sessions/vs_abc123", data: c2Data }, { match: "/verification_sessions", data: c1Data }, { match: "/verification_reports", data: { data: [], has_more: false } }, { match: "/customers/cus_test01", data: c5Customer }]); const r = await kycAppealInvestigationHandler({ customer_id: "cus_test01", session_id: "vs_abc123", history_limit: 10 }, makeCtx()); expect(r.content).toContain("Account Created:"); expect(r.content).toContain("Customer ID: cus_test01"); });
  it("error code frequencies shown in rejection consistency", async () => { const c1Data = { data: [{ id: "vs_abc123", status: "requires_input", type: "document", created: 1710000000, customer: "cus_test01", last_error: { code: "document_expired", reason: "Expired" }, last_verification_report: null }, { id: "vs_abc122", status: "requires_input", type: "document", created: 1709000000, customer: "cus_test01", last_error: { code: "document_expired", reason: "Expired" }, last_verification_report: null }], has_more: false }; const c2Data = { id: "vs_abc123", status: "requires_input", type: "document", created: 1710000000, customer: "cus_test01", client_reference_id: null, last_error: { code: "document_expired", reason: "Expired" }, options: null }; globalThis.fetch = mockByUrl([{ match: "/verification_sessions/vs_abc123", data: c2Data }, { match: "/verification_sessions", data: c1Data }, { match: "/verification_reports", data: { data: [], has_more: false } }, { match: "/customers/cus_test01", data: c5Customer }]); const r = await kycAppealInvestigationHandler({ customer_id: "cus_test01", session_id: "vs_abc123", history_limit: 10 }, makeCtx()); expect(r.content).toContain("Error Code Frequencies:"); expect(r.content).toContain("document_expired: 2"); expect(r.content).toContain("Target Error Code: document_expired"); });
  it("all five static hints always present", async () => { const c1Data = { data: [{ id: "vs_abc123", status: "verified", type: "document", created: 1710000000, customer: "cus_test01", last_error: null, last_verification_report: null }], has_more: false }; const c2Data = { id: "vs_abc123", status: "verified", type: "document", created: 1710000000, customer: "cus_test01", client_reference_id: null, last_error: null, options: null }; globalThis.fetch = mockByUrl([{ match: "/verification_sessions/vs_abc123", data: c2Data }, { match: "/verification_sessions", data: c1Data }, { match: "/verification_reports", data: { data: [], has_more: false } }, { match: "/customers/cus_test01", data: c5Customer }]); const r = await kycAppealInvestigationHandler({ customer_id: "cus_test01", session_id: "vs_abc123", history_limit: 10 }, makeCtx()); expect(r.hints.some((h) => h.includes("requires_input"))).toBe(true); expect(r.hints.some((h) => h.includes("document_expired"))).toBe(true); expect(r.hints.some((h) => h.includes("selfie_mismatch"))).toBe(true); expect(r.hints.some((h) => h.includes("multiple VerificationReports"))).toBe(true); expect(r.hints.some((h) => h.includes("client_reference_id"))).toBe(true); });

  it("kills timestamp*1000 mutant: created timestamps rendered as ISO dates", async () => {
    const c1Data = { data: [{ id: "vs_abc123", status: "requires_input", type: "document", created: 1710000000, customer: "cus_test01", last_error: { code: "document_expired", reason: "Expired" }, last_verification_report: null }], has_more: false };
    const c2Data = { id: "vs_abc123", status: "requires_input", type: "document", created: 1710000000, customer: "cus_test01", client_reference_id: null, last_error: { code: "document_expired", reason: "Expired" }, options: null };
    globalThis.fetch = mockByUrl([{ match: "/verification_sessions/vs_abc123", data: c2Data }, { match: "/verification_sessions", data: c1Data }, { match: "/verification_reports", data: { data: [], has_more: false } }, { match: "/customers/cus_test01", data: c5Customer }]);
    const r = await kycAppealInvestigationHandler({ customer_id: "cus_test01", session_id: "vs_abc123", history_limit: 10 }, makeCtx());
    // customer.created = 1700000000 => ISO date
    const custDate = new Date(1700000000 * 1000).toISOString();
    expect(r.content).toContain(custDate.split("T")[0]!);
    // session.created = 1710000000 => ISO date
    const sessDate = new Date(1710000000 * 1000).toISOString();
    expect(r.content).toContain(sessDate.split("T")[0]!);
  });

  it("kills default history_limit ?? 10 mutant", async () => {
    const calls: string[] = [];
    const c1Data = { data: [{ id: "vs_abc123", status: "verified", type: "document", created: 1710000000, customer: "cus_test01", last_error: null, last_verification_report: null }], has_more: false };
    const c2Data = { id: "vs_abc123", status: "verified", type: "document", created: 1710000000, customer: "cus_test01", client_reference_id: null, last_error: null, options: null };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : (input as Request).url;
      calls.push(url);
      if (url.includes("/verification_sessions/vs_abc123")) return new Response(JSON.stringify(c2Data), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/verification_sessions")) return new Response(JSON.stringify(c1Data), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/verification_reports")) return new Response(JSON.stringify({ data: [], has_more: false }), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/customers/")) return new Response(JSON.stringify(c5Customer), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });
    await kycAppealInvestigationHandler({ customer_id: "cus_test01", session_id: "vs_abc123" }, makeCtx());
    const sessCall = calls.find(u => u.includes("/verification_sessions") && !u.includes("/vs_abc123"));
    expect(sessCall).toContain("limit=10");
  });

  it("kills dominant code logic mutants: highest count wins, ties broken alphabetically", async () => {
    const c1Data = { data: [
      { id: "vs_1", status: "requires_input", type: "document", created: 1710000000, customer: "cus_test01", last_error: { code: "code_b", reason: "B" }, last_verification_report: null },
      { id: "vs_2", status: "requires_input", type: "document", created: 1709000000, customer: "cus_test01", last_error: { code: "code_a", reason: "A" }, last_verification_report: null },
      { id: "vs_3", status: "requires_input", type: "document", created: 1708000000, customer: "cus_test01", last_error: { code: "code_b", reason: "B" }, last_verification_report: null },
    ], has_more: false };
    const c2Data = { id: "vs_1", status: "requires_input", type: "document", created: 1710000000, customer: "cus_test01", client_reference_id: null, last_error: { code: "code_b", reason: "B" }, options: null };
    globalThis.fetch = mockByUrl([{ match: "/verification_sessions/vs_1", data: c2Data }, { match: "/verification_sessions", data: c1Data }, { match: "/verification_reports", data: { data: [], has_more: false } }, { match: "/customers/cus_test01", data: c5Customer }]);
    const r = await kycAppealInvestigationHandler({ customer_id: "cus_test01", session_id: "vs_1", history_limit: 10 }, makeCtx());
    // code_b appears 2x, code_a 1x => dominant = code_b
    expect(r.content).toContain("Dominant Code: code_b");
    expect(r.content).toContain("code_b: 2");
    expect(r.content).toContain("code_a: 1");
    expect(r.content).toContain("Is Systematic: true");
  });

  it("kills report findings mutants: selfie check shown with error details", async () => {
    const c1Data = { data: [{ id: "vs_abc123", status: "requires_input", type: "document", created: 1710000000, customer: "cus_test01", last_error: { code: "selfie_mismatch", reason: "Selfie mismatch" }, last_verification_report: "vr_report3" }], has_more: false };
    const c2Data = { id: "vs_abc123", status: "requires_input", type: "document", created: 1710000000, customer: "cus_test01", client_reference_id: null, last_error: { code: "selfie_mismatch", reason: "Selfie mismatch" }, last_verification_report: "vr_report3", options: null };
    const c4Data = { id: "vr_report3", type: "document", created: 1710001000, verification_session: "vs_abc123", document: { status: "verified", error: null, type: "id_card", issuing_country: "US" }, selfie: { status: "unverified", error: { code: "selfie_mismatch", reason: "Selfie did not match" } } };
    globalThis.fetch = mockByUrl([{ match: "/verification_sessions/vs_abc123", data: c2Data }, { match: "/verification_sessions", data: c1Data }, { match: "/verification_reports/vr_report3", data: c4Data }, { match: "/verification_reports", data: { data: [{ id: "vr_report3", type: "document", created: 1710001000 }], has_more: false } }, { match: "/customers/cus_test01", data: c5Customer }]);
    const r = await kycAppealInvestigationHandler({ customer_id: "cus_test01", session_id: "vs_abc123", history_limit: 10 }, makeCtx());
    expect(r.content).toContain("Selfie");
    expect(r.content).toContain("selfie_mismatch");
    expect(r.content).toContain("Selfie did not match");
    // Check Type column shows Document and Selfie in report findings table
    expect(r.content).toContain("Check Type");
    expect(r.content).toContain("Document");
  });

  it("kills Stryker was here mutant across all string literals", async () => {
    const c1Data = { data: [{ id: "vs_abc123", status: "requires_input", type: "document", created: 1710000000, customer: "cus_test01", last_error: { code: "document_expired", reason: "Expired" }, last_verification_report: "vr_report3" }], has_more: false };
    const c2Data = { id: "vs_abc123", status: "requires_input", type: "document", created: 1710000000, customer: "cus_test01", client_reference_id: "ref_001", last_error: { code: "document_expired", reason: "Expired" }, last_verification_report: "vr_report3", options: { document: { allowed_types: ["passport"], require_live_capture: true, require_matching_selfie: true, require_id_number: false } } };
    const c4Data = { id: "vr_report3", type: "document", created: 1710001000, verification_session: "vs_abc123", document: { status: "unverified", error: { code: "document_expired", reason: "Expired" }, type: "passport", issuing_country: "BR" }, selfie: { status: "unverified", error: { code: "selfie_mismatch", reason: "Mismatch" } } };
    globalThis.fetch = mockByUrl([{ match: "/verification_sessions/vs_abc123", data: c2Data }, { match: "/verification_sessions", data: c1Data }, { match: "/verification_reports/vr_report3", data: c4Data }, { match: "/verification_reports", data: { data: [{ id: "vr_report3", type: "document", created: 1710001000 }], has_more: false } }, { match: "/customers/cus_test01", data: c5Customer }]);
    const r = await kycAppealInvestigationHandler({ customer_id: "cus_test01", session_id: "vs_abc123", history_limit: 10 }, makeCtx());
    expect(r.content).not.toContain("Stryker was here");
    for (const h of r.hints) expect(h).not.toContain("Stryker was here");
    expect(r.hints.every(h => !h.includes("Stryker"))).toBe(true);
  });
});
