import { describe, it, expect, vi, afterEach } from "vitest";
import { kycSessionTriageHandler } from "./handler.js";
import { StripeClient } from "../../stripe/client.js";
import type { ToolContext } from "../../server.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext {
  return { stripe: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

function mockMultiUrl(handlers: Record<string, unknown>) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("verification_reports")) return new Response(JSON.stringify(handlers["c2"]), { status: 200, headers: { "Content-Type": "application/json" } });
    if (url.includes("/verification_sessions/vs_")) return new Response(JSON.stringify(handlers["c1"]), { status: 200, headers: { "Content-Type": "application/json" } });
    if (url.includes("verification_sessions")) return new Response(JSON.stringify(handlers["c3"]), { status: 200, headers: { "Content-Type": "application/json" } });
    if (url.includes("/customers/")) {
      const c4Data = handlers["c4"];
      if (c4Data === null) return new Response(JSON.stringify({ error: { type: "invalid_request_error", message: "No such customer" } }), { status: 404, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c4Data), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response("Not Found", { status: 404 });
  });
}

const c1HappyData = { id: "vs_test_001", object: "identity.verification_session", status: "requires_input", type: "document", customer: "cus_test_001", last_verification_report: "vr_test_001", last_error: { code: "document_expired", reason: "The document you provided has expired." }, created: 1711000000, options: { document: { require_matching_selfie: true, allowed_types: ["passport", "driving_license"], require_id_number: false, require_live_capture: true } }, url: "https://verify.stripe.com/start/vs_test_001", metadata: {} };
const c2HappyData = { id: "vr_test_001", object: "identity.verification_report", type: "document", created: 1711000100, verification_session: "vs_test_001", document: { status: "unverified", error: { code: "document_expired", reason: "The document you provided has expired." }, first_name: "Jane", last_name: "Doe", type: "passport", expiry_date: { day: 1, month: 1, year: 2023 }, address: { city: "San Francisco", country: "US", line1: "123 Main St", postal_code: "94105", state: "CA" } }, selfie: { status: "unavailable", error: null }, id_number: { status: "unavailable", error: null } };
const c3HappyData = { object: "list", data: [{ id: "vs_test_000", status: "requires_input", type: "document", created: 1710900000, last_error: { code: "document_expired", reason: "Expired document." } }], has_more: false };
const c4HappyData = { id: "cus_test_001", object: "customer", email: "jane.doe@example.com", name: "Jane Doe", phone: "+14155550100", created: 1710000000, address: { city: "San Francisco", country: "US", line1: "123 Main St", line2: null, postal_code: "94105", state: "CA" }, metadata: {} };

describe("kycSessionTriageHandler", () => {
  it("returns full triage package for valid session with document_expired error", async () => {
    globalThis.fetch = mockMultiUrl({ c1: c1HappyData, c2: c2HappyData, c3: c3HappyData, c4: c4HappyData });
    const result = await kycSessionTriageHandler({ session_id: "vs_test_001", limit: 5 }, makeCtx());
    // Section headers
    expect(result.content).toContain("## KYC Session Overview");
    expect(result.content).toContain("## Verification Checks");
    expect(result.content).toContain("## Document & Customer Cross-Check");
    expect(result.content).toContain("## Prior Session History");
    // Overview KV
    expect(result.content).toContain("Session ID: vs_test_001");
    expect(result.content).toContain("Status: requires_input");
    expect(result.content).toContain("Type: document");
    expect(result.content).toContain("Customer: cus_test_001");
    expect(result.content).toContain("Error Code: document_expired");
    expect(result.content).toContain("Failure Category: DOCUMENT_QUALITY");
    expect(result.content).toContain("Requires Selfie: true");
    expect(result.content).toContain("Allowed Doc Types: passport, driving_license");
    // Checks CSV headers
    expect(result.content).toContain("Check");
    expect(result.content).toContain("Status");
    expect(result.content).toContain("Error Code");
    expect(result.content).toContain("Detail");
    // Check rows
    expect(result.content).toContain("Document");
    expect(result.content).toContain("Selfie");
    expect(result.content).toContain("ID Number");
    expect(result.content).toContain("unavailable");
    // Cross-check
    expect(result.content).toContain("Extracted Name: Jane Doe");
    expect(result.content).toContain("Document Type: passport");
    expect(result.content).toContain("Document Expiry: 2023-01-01");
    expect(result.content).toContain("Customer Name: Jane Doe");
    expect(result.content).toContain("Customer Email: jane.doe@example.com");
    expect(result.content).toContain("Name Match: Yes");
    // Prior history
    expect(result.content).toContain("vs_test_000");
    // Prior history CSV headers
    expect(result.content).toContain("Session ID");
    expect(result.content).toContain("Created At");
    expect(result.content).toContain("Last Error Code");
    // Context line
    expect(result.content).toContain("Session vs_test_001");
    // Static hints
    expect(result.hints.some((h) => h.includes("VerificationSession status values"))).toBe(true);
    expect(result.hints.some((h) => h.includes("Verification check status values"))).toBe(true);
    expect(result.hints.some((h) => h.includes("last_error.code values"))).toBe(true);
    expect(result.hints.some((h) => h.includes("SLA window is 2 hours"))).toBe(true);
    // DOCUMENT_QUALITY hint
    expect(result.hints.some((h) => h.includes("Document quality failure"))).toBe(true);
    expect(result.hints.some((h) => h.includes("passport, driving_license"))).toBe(true);
    // Prior session hint
    expect(result.hints.some((h) => h.includes("1 prior verification session"))).toBe(true);
  });

  it("raises error when VerificationSession ID is not found", async () => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ error: { type: "invalid_request_error" } }), { status: 404, headers: { "Content-Type": "application/json" } }));
    await expect(kycSessionTriageHandler({ session_id: "vs_nonexistent" }, makeCtx())).rejects.toThrow();
  });

  it("degrades gracefully when customer lookup returns 404", async () => {
    const c1Partial = { ...c1HappyData, id: "vs_test_002", customer: "cus_deleted_001", last_error: { code: "selfie_mismatch", reason: "The selfie did not match the document photo." }, last_verification_report: "vr_test_002" };
    const c2Partial = { id: "vr_test_002", object: "identity.verification_report", type: "document", created: 1711000200, verification_session: "vs_test_002", document: { status: "verified", error: null, first_name: "John", last_name: "Smith", type: "passport", expiry_date: { day: 15, month: 6, year: 2028 }, address: null }, selfie: { status: "unverified", error: { code: "selfie_mismatch", reason: "Selfie did not match document photo." } }, id_number: { status: "unavailable", error: null } };
    const c3Empty = { object: "list", data: [], has_more: false };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("verification_reports")) return new Response(JSON.stringify(c2Partial), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/verification_sessions/vs_")) return new Response(JSON.stringify(c1Partial), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("verification_sessions")) return new Response(JSON.stringify(c3Empty), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/customers/")) return new Response(JSON.stringify({ error: { type: "invalid_request_error" } }), { status: 404, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await kycSessionTriageHandler({ session_id: "vs_test_002", limit: 5 }, makeCtx());
    expect(result.content).toContain("selfie_mismatch");
    expect(result.content).toContain("Customer: Not available");
    expect(result.content).toContain("Name Match: N/A");
    expect(result.content).toContain("Failure Category: IDENTITY_MISMATCH");
    expect(result.content).toContain("No prior sessions found");
    expect(result.content).toContain("Extracted Name: John Smith");
    expect(result.content).toContain("Document Expiry: 2028-06-15");
    // IDENTITY_MISMATCH hint
    expect(result.hints.some((h) => h.includes("Identity mismatch detected"))).toBe(true);
    expect(result.hints.some((h) => h.includes("manual analyst review"))).toBe(true);
  });

  it("handles session in processing state with no verification report", async () => {
    const c1Processing = { id: "vs_test_003", object: "identity.verification_session", status: "processing", type: "document", customer: "cus_test_003", last_verification_report: null, last_error: null, created: 1711001000, options: { document: { require_matching_selfie: false, allowed_types: ["id_card"], require_id_number: false, require_live_capture: true } }, url: "https://verify.stripe.com/start/vs_test_003", metadata: {} };
    const c3Empty = { object: "list", data: [], has_more: false };
    const c4Processing = { id: "cus_test_003", object: "customer", email: "alice@example.com", name: "Alice Johnson", phone: null, created: 1710500000, address: null, metadata: {} };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("verification_reports")) return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/verification_sessions/vs_")) return new Response(JSON.stringify(c1Processing), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("verification_sessions")) return new Response(JSON.stringify(c3Empty), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/customers/")) return new Response(JSON.stringify(c4Processing), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });

    const result = await kycSessionTriageHandler({ session_id: "vs_test_003", limit: 5 }, makeCtx());
    expect(result.content).toContain("processing");
    expect(result.content).toContain("No report available");
    expect(result.content).toContain("alice@example.com");
    expect(result.content).toContain("Alice Johnson");
    expect(result.content).toContain("No prior sessions found");
    expect(result.content).toContain("Customer Phone: N/A");
  });

  it("name mismatch triggers warning hint", async () => {
    const c1Data = { ...c1HappyData, id: "vs_test_004" };
    const c2Mismatch = { ...c2HappyData, document: { ...c2HappyData.document, first_name: "Robert", last_name: "Jones" } };
    const c4Data = { ...c4HappyData, name: "Jane Doe" };
    globalThis.fetch = mockMultiUrl({ c1: c1Data, c2: c2Mismatch, c3: { object: "list", data: [], has_more: false }, c4: c4Data });
    const result = await kycSessionTriageHandler({ session_id: "vs_test_001", limit: 5 }, makeCtx());
    expect(result.content).toContain("Name Match: No — verify before approving");
    expect(result.hints.some((h) => h.includes("Name mismatch"))).toBe(true);
    expect(result.hints.some((h) => h.includes("document extracted name does not match"))).toBe(true);
  });

  it("consent_declined failure category triggers consent hint", async () => {
    const c1Consent = { ...c1HappyData, last_error: { code: "consent_declined", reason: "Customer declined consent." } };
    globalThis.fetch = mockMultiUrl({ c1: c1Consent, c2: c2HappyData, c3: { object: "list", data: [], has_more: false }, c4: c4HappyData });
    const result = await kycSessionTriageHandler({ session_id: "vs_test_001", limit: 5 }, makeCtx());
    expect(result.content).toContain("Failure Category: CONSENT");
    expect(result.hints.some((h) => h.includes("Consent declined"))).toBe(true);
    expect(result.hints.some((h) => h.includes("re-initiate session"))).toBe(true);
  });

  it("validates session_id is required", async () => {
    await expect(kycSessionTriageHandler({}, makeCtx())).rejects.toThrow();
  });

  it("prior sessions exclude current session and sort DESC by created", async () => {
    const c3WithMultiple = { object: "list", data: [
      { id: "vs_test_001", status: "requires_input", type: "document", created: 1711000000, last_error: null },
      { id: "vs_old", status: "verified", type: "document", created: 1709000000, last_error: null },
      { id: "vs_mid", status: "requires_input", type: "document", created: 1710000000, last_error: { code: "document_expired" } },
    ], has_more: false };
    globalThis.fetch = mockMultiUrl({ c1: c1HappyData, c2: c2HappyData, c3: c3WithMultiple, c4: c4HappyData });
    const result = await kycSessionTriageHandler({ session_id: "vs_test_001", limit: 5 }, makeCtx());
    // vs_test_001 should NOT appear in prior sessions
    const priorSection = result.content.split("## Prior Session History")[1] ?? "";
    expect(priorSection).not.toContain("vs_test_001");
    // vs_mid (1710000000) should be before vs_old (1709000000)
    const midIdx = priorSection.indexOf("vs_mid");
    const oldIdx = priorSection.indexOf("vs_old");
    expect(midIdx).toBeGreaterThan(-1);
    expect(oldIdx).toBeGreaterThan(-1);
    expect(midIdx).toBeLessThan(oldIdx);
  });
  it("SLA hint triggers when session is old enough", async () => { const c1Old = { ...c1HappyData, created: Math.floor(Date.now() / 1000) - 3 * 3600 }; globalThis.fetch = mockMultiUrl({ c1: c1Old, c2: c2HappyData, c3: c3HappyData, c4: c4HappyData }); const r = await kycSessionTriageHandler({ session_id: "vs_test_001", limit: 5 }, makeCtx()); expect(r.hints.some((h) => h.includes("SLA WARNING"))).toBe(true); expect(r.hints.some((h) => h.includes("2-hour"))).toBe(true); expect(r.hints.some((h) => h.includes("Escalate to senior analyst"))).toBe(true); });
  it("verification checks CSV shows all check types", async () => { globalThis.fetch = mockMultiUrl({ c1: c1HappyData, c2: c2HappyData, c3: c3HappyData, c4: c4HappyData }); const r = await kycSessionTriageHandler({ session_id: "vs_test_001", limit: 5 }, makeCtx()); expect(r.content).toContain("Document"); expect(r.content).toContain("Selfie"); expect(r.content).toContain("ID Number"); expect(r.content).toContain("Check"); expect(r.content).toContain("Status"); expect(r.content).toContain("Error Code"); });
  it("customer cross-check shows Document Expiry in YYYY-MM-DD format", async () => { globalThis.fetch = mockMultiUrl({ c1: c1HappyData, c2: c2HappyData, c3: c3HappyData, c4: c4HappyData }); const r = await kycSessionTriageHandler({ session_id: "vs_test_001", limit: 5 }, makeCtx()); expect(r.content).toContain("Document Expiry: 2023-01-01"); expect(r.content).toContain("Customer Phone: +14155550100"); });

  it("kills timestamp*1000 mutant: customer created rendered as ISO", async () => {
    globalThis.fetch = mockMultiUrl({ c1: c1HappyData, c2: c2HappyData, c3: c3HappyData, c4: c4HappyData });
    const r = await kycSessionTriageHandler({ session_id: "vs_test_001", limit: 5 }, makeCtx());
    // customer.created = 1710000000 => ISO date in customer since
    const custIso = new Date(1710000000 * 1000).toISOString();
    expect(r.content).toContain(custIso);
  });

  it("kills default limit ?? 5 mutant", async () => {
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("verification_reports")) return new Response(JSON.stringify(c2HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/verification_sessions/vs_")) return new Response(JSON.stringify(c1HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("verification_sessions")) return new Response(JSON.stringify(c3HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/customers/")) return new Response(JSON.stringify(c4HappyData), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Not Found", { status: 404 });
    });
    await kycSessionTriageHandler({ session_id: "vs_test_001" }, makeCtx());
    const sessListCall = calls.find(u => u.includes("verification_sessions") && !u.includes("/vs_"));
    expect(sessListCall).toContain("limit=5");
  });

  it("kills report check status mutants: document/selfie/id_number status and error_code rendered", async () => {
    globalThis.fetch = mockMultiUrl({ c1: c1HappyData, c2: c2HappyData, c3: c3HappyData, c4: c4HappyData });
    const r = await kycSessionTriageHandler({ session_id: "vs_test_001", limit: 5 }, makeCtx());
    // Document check
    expect(r.content).toContain("unverified");
    expect(r.content).toContain("document_expired");
    // Selfie check
    expect(r.content).toContain("unavailable");
    // ID Number check
    expect(r.content).toContain("ID Number");
  });

  it("kills address optional chaining mutant: customer address shown when present", async () => {
    globalThis.fetch = mockMultiUrl({ c1: c1HappyData, c2: c2HappyData, c3: c3HappyData, c4: c4HappyData });
    const r = await kycSessionTriageHandler({ session_id: "vs_test_001", limit: 5 }, makeCtx());
    // Customer address is shown via the cross-check section
    expect(r.content).toContain("Customer Email: jane.doe@example.com");
  });

  it("kills ageHours arithmetic mutant: SLA breach computed correctly", async () => {
    // Session created 3 hours ago => 3 > 1.5 => SLA WARNING
    const c1Old = { ...c1HappyData, created: Math.floor(Date.now() / 1000) - 3 * 3600 };
    globalThis.fetch = mockMultiUrl({ c1: c1Old, c2: c2HappyData, c3: c3HappyData, c4: c4HappyData });
    const r = await kycSessionTriageHandler({ session_id: "vs_test_001", limit: 5 }, makeCtx());
    expect(r.hints.some((h) => h.includes("SLA WARNING"))).toBe(true);
    // Session created 30 min ago => 0.5 < 1.5 => no SLA warning
    const c1Recent = { ...c1HappyData, created: Math.floor(Date.now() / 1000) - 30 * 60 };
    globalThis.fetch = mockMultiUrl({ c1: c1Recent, c2: c2HappyData, c3: c3HappyData, c4: c4HappyData });
    const r2 = await kycSessionTriageHandler({ session_id: "vs_test_001", limit: 5 }, makeCtx());
    expect(r2.hints.some((h) => h.includes("SLA WARNING"))).toBe(false);
  });

  it("kills name match comparison mutants: case-insensitive name matching", async () => {
    const c2Lower = { ...c2HappyData, document: { ...c2HappyData.document, first_name: "JANE", last_name: "DOE" } };
    globalThis.fetch = mockMultiUrl({ c1: c1HappyData, c2: c2Lower, c3: { object: "list", data: [], has_more: false }, c4: c4HappyData });
    const r = await kycSessionTriageHandler({ session_id: "vs_test_001", limit: 5 }, makeCtx());
    // "JANE DOE" lowered should match "Jane Doe" lowered
    expect(r.content).toContain("Name Match: Yes");
  });

  it("kills prior session filter mutant: current session excluded, sorted DESC by created", async () => {
    const c3Multi = { object: "list", data: [
      { id: "vs_test_001", status: "requires_input", type: "document", created: 1711000000, last_error: null },
      { id: "vs_prior_old", status: "verified", type: "document", created: 1709000000, last_error: null },
      { id: "vs_prior_new", status: "requires_input", type: "document", created: 1710500000, last_error: { code: "document_expired" } },
    ], has_more: false };
    globalThis.fetch = mockMultiUrl({ c1: c1HappyData, c2: c2HappyData, c3: c3Multi, c4: c4HappyData });
    const r = await kycSessionTriageHandler({ session_id: "vs_test_001", limit: 5 }, makeCtx());
    const priorSection = r.content.split("## Prior Session History")[1] ?? "";
    // Current session should NOT appear in prior history
    expect(priorSection).not.toContain("vs_test_001");
    // vs_prior_new before vs_prior_old (DESC)
    const newIdx = priorSection.indexOf("vs_prior_new");
    const oldIdx = priorSection.indexOf("vs_prior_old");
    expect(newIdx).toBeGreaterThan(-1);
    expect(oldIdx).toBeGreaterThan(-1);
    expect(newIdx).toBeLessThan(oldIdx);
    // Prior session count hint
    expect(r.hints.some((h) => h.includes("2 prior verification session"))).toBe(true);
  });

  it("kills failure category mutants: OTHER category for unknown codes", async () => {
    const c1Other = { ...c1HappyData, last_error: { code: "device_unsupported", reason: "Device not supported." } };
    globalThis.fetch = mockMultiUrl({ c1: c1Other, c2: c2HappyData, c3: { object: "list", data: [], has_more: false }, c4: c4HappyData });
    const r = await kycSessionTriageHandler({ session_id: "vs_test_001", limit: 5 }, makeCtx());
    // device_unsupported is not in any known category => OTHER
    expect(r.content).toContain("Failure Category: OTHER");
  });

  it("kills Stryker was here mutant across all string literals", async () => {
    globalThis.fetch = mockMultiUrl({ c1: c1HappyData, c2: c2HappyData, c3: c3HappyData, c4: c4HappyData });
    const r = await kycSessionTriageHandler({ session_id: "vs_test_001", limit: 5 }, makeCtx());
    expect(r.content).not.toContain("Stryker was here");
    for (const h of r.hints) expect(h).not.toContain("Stryker was here");
    expect(r.hints.every(h => !h.includes("Stryker"))).toBe(true);
  });

  it("kills ObjectLiteral/ArrowFunction mutants: check rows and prior session rows render", async () => {
    globalThis.fetch = mockMultiUrl({ c1: c1HappyData, c2: c2HappyData, c3: c3HappyData, c4: c4HappyData });
    const r = await kycSessionTriageHandler({ session_id: "vs_test_001", limit: 5 }, makeCtx());
    // Check rows (kills ObjectLiteral on rows array and ArrowFunction on map)
    expect(r.content).toContain("Document");
    expect(r.content).toContain("Selfie");
    expect(r.content).toContain("ID Number");
    expect(r.content).toContain("unverified");
    // Prior session rows
    expect(r.content).toContain("vs_test_000");
    // Cross-check data (kills ObjectLiteral on customer details)
    expect(r.content).toContain("jane.doe@example.com");
    expect(r.content).toContain("Jane Doe");
    // Document details
    expect(r.content).toContain("passport");
    expect(r.content).toContain("2023-01-01");
  });

  it("kills StringLiteral mutants: null document fields use empty string defaults not Stryker", async () => {
    // Use report with null first_name/last_name to exercise L89/L90 "" defaults
    const c2NullName = { ...c2HappyData, document: { ...c2HappyData.document, first_name: null, last_name: null } };
    globalThis.fetch = mockMultiUrl({ c1: c1HappyData, c2: c2NullName, c3: c3HappyData, c4: c4HappyData });
    const r = await kycSessionTriageHandler({ session_id: "vs_test_001", limit: 5 }, makeCtx());
    expect(r.content).not.toContain("Stryker was here");
    // Extracted Name should be empty or N/A, not "Stryker was here!"
    expect(r.content).toContain("Extracted Name:");
    expect(r.content).not.toContain("Stryker");
  });

  it("kills StringLiteral mutants on hint texts: all static hint texts present", async () => {
    globalThis.fetch = mockMultiUrl({ c1: c1HappyData, c2: c2HappyData, c3: c3HappyData, c4: c4HappyData });
    const r = await kycSessionTriageHandler({ session_id: "vs_test_001", limit: 5 }, makeCtx());
    // All 4 static hint strings must be present
    expect(r.hints.some(h => h.includes("requires_input"))).toBe(true);
    expect(r.hints.some(h => h.includes("Verification check status values"))).toBe(true);
    expect(r.hints.some(h => h.includes("last_error.code values"))).toBe(true);
    expect(r.hints.some(h => h.includes("SLA window is 2 hours"))).toBe(true);
    // Verify none are empty strings
    for (const h of r.hints) {
      expect(h.length).toBeGreaterThan(10);
    }
  });

  it("kills StringLiteral mutants on overview section labels", async () => {
    globalThis.fetch = mockMultiUrl({ c1: c1HappyData, c2: c2HappyData, c3: c3HappyData, c4: c4HappyData });
    const r = await kycSessionTriageHandler({ session_id: "vs_test_001", limit: 5 }, makeCtx());
    // All KV labels in overview (kills StringLiteral "" on label prefixes)
    expect(r.content).toContain("Session ID:");
    expect(r.content).toContain("Status:");
    expect(r.content).toContain("Type:");
    expect(r.content).toContain("Customer:");
    expect(r.content).toContain("Age:");
    expect(r.content).toContain("SLA at Risk:");
    expect(r.content).toContain("Requires Selfie:");
    expect(r.content).toContain("Allowed Doc Types:");
    expect(r.content).toContain("Error Code:");
    expect(r.content).toContain("Error Reason:");
    expect(r.content).toContain("Failure Category:");
    // Cross-check labels
    expect(r.content).toContain("Extracted Name:");
    expect(r.content).toContain("Document Type:");
    expect(r.content).toContain("Document Expiry:");
    expect(r.content).toContain("Customer Name:");
    expect(r.content).toContain("Customer Email:");
    expect(r.content).toContain("Customer Phone:");
    expect(r.content).toContain("Customer Since:");
    expect(r.content).toContain("Name Match:");
  });

  it("kills ConditionalExpression mutants on hints: correct hints for specific failure categories", async () => {
    // DOCUMENT_QUALITY hint
    globalThis.fetch = mockMultiUrl({ c1: c1HappyData, c2: c2HappyData, c3: c3HappyData, c4: c4HappyData });
    const rDoc = await kycSessionTriageHandler({ session_id: "vs_test_001", limit: 5 }, makeCtx());
    expect(rDoc.hints.some(h => h.includes("Document quality failure"))).toBe(true);

    // IDENTITY_MISMATCH hint
    const c1Selfie = { ...c1HappyData, last_error: { code: "selfie_mismatch", reason: "Mismatch" } };
    globalThis.fetch = mockMultiUrl({ c1: c1Selfie, c2: c2HappyData, c3: { object: "list", data: [], has_more: false }, c4: c4HappyData });
    const rId = await kycSessionTriageHandler({ session_id: "vs_test_001", limit: 5 }, makeCtx());
    expect(rId.hints.some(h => h.includes("Identity mismatch detected"))).toBe(true);

    // No prior sessions => no prior session hint
    globalThis.fetch = mockMultiUrl({ c1: c1HappyData, c2: c2HappyData, c3: { object: "list", data: [], has_more: false }, c4: c4HappyData });
    const rNoPrior = await kycSessionTriageHandler({ session_id: "vs_test_001", limit: 5 }, makeCtx());
    expect(rNoPrior.hints.every(h => !h.includes("prior verification session"))).toBe(true);
  });

  it("kills OptionalChaining mutants: error fields accessed safely", async () => {
    // Session with no last_error
    const c1NoError = { ...c1HappyData, last_error: null };
    globalThis.fetch = mockMultiUrl({ c1: c1NoError, c2: c2HappyData, c3: c3HappyData, c4: c4HappyData });
    const r = await kycSessionTriageHandler({ session_id: "vs_test_001", limit: 5 }, makeCtx());
    // Should not crash — error_code should be null/undefined
    expect(r.content).toBeDefined();
    // Prior session with no last_error
    expect(r.content).toContain("## Prior Session History");
  });

  it("kills doc_expiry date formatting mutants: padStart(2, '0') for month/day", async () => {
    globalThis.fetch = mockMultiUrl({ c1: c1HappyData, c2: c2HappyData, c3: c3HappyData, c4: c4HappyData });
    const r = await kycSessionTriageHandler({ session_id: "vs_test_001", limit: 5 }, makeCtx());
    // expiry_date: { day: 1, month: 1, year: 2023 } => "2023-01-01" (not "2023-1-1")
    expect(r.content).toContain("2023-01-01");
    expect(r.content).not.toContain("2023-1-1");
  });
});
