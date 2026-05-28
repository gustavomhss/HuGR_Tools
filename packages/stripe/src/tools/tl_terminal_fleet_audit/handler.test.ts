import { describe, it, expect, vi, afterEach } from "vitest";
import { terminalFleetAuditHandler } from "./handler.js";
import { StripeClient } from "../../stripe/client.js";
import type { ToolContext } from "../../server.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function makeCtx(): ToolContext {
  return { stripe: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

// ─── Tests ───────────────────────────────────────────────────────

describe("terminalFleetAuditHandler", () => {
  it("returns full compliance report with all readers passing when all have correct corporate config", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/v1/terminal/readers/tmr_rdr001")) {
        return jsonResponse({
          id: "tmr_rdr001", object: "terminal.reader", label: "Register 1",
          device_type: "bbpos_wisepos_e", serial_number: "SN-001", status: "online",
          location: "tml_loc003", configuration: "tmc_corp001",
          last_seen_at: 1710000000, ip_address: "192.168.1.10", action: null, livemode: true, metadata: {},
        });
      }
      if (u.includes("/v1/terminal/readers/tmr_rdr002")) {
        return jsonResponse({
          id: "tmr_rdr002", object: "terminal.reader", label: "Register 2",
          device_type: "bbpos_wisepos_e", serial_number: "SN-002", status: "online",
          location: "tml_loc003", configuration: "tmc_corp001",
          last_seen_at: 1710000100, ip_address: "192.168.1.11", action: null, livemode: true, metadata: {},
        });
      }
      if (u.includes("/v1/terminal/readers")) {
        return jsonResponse({
          object: "list",
          data: [
            { id: "tmr_rdr001", object: "terminal.reader", label: "Register 1", device_type: "bbpos_wisepos_e", serial_number: "SN-001", status: "online", location: "tml_loc003", configuration: "tmc_corp001", last_seen_at: 1710000000, metadata: {} },
            { id: "tmr_rdr002", object: "terminal.reader", label: "Register 2", device_type: "bbpos_wisepos_e", serial_number: "SN-002", status: "online", location: "tml_loc003", configuration: "tmc_corp001", last_seen_at: 1710000100, metadata: {} },
          ],
          has_more: false, url: "/v1/terminal/readers",
        });
      }
      if (u.includes("/v1/terminal/configurations/")) {
        return jsonResponse({
          id: "tmc_corp001", object: "terminal.configuration", is_account_default: true,
          livemode: true, bbpos_wisepose_e: { splashscreen: "https://example.com/splash.png" },
          stripe_s700: null, tipping: { usd: { percentages: [15, 20, 25] } }, offline: { enabled: true },
        });
      }
      if (u.includes("/v1/terminal/locations")) {
        return jsonResponse({
          object: "list",
          data: [
            { id: "tml_loc001", object: "terminal.location", display_name: "Downtown Store", address: {}, metadata: {} },
            { id: "tml_loc002", object: "terminal.location", display_name: "North Store", address: {}, metadata: {} },
          ],
          has_more: false, url: "/v1/terminal/locations",
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await terminalFleetAuditHandler(
      { location_id: "tml_loc003", corporate_config_id: "tmc_corp001", location_name: "West Side Store" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("2/2 readers compliant");
    expect(result.content).toContain("PASS");
    expect(result.content).toContain("Ready: true");
    expect(result.content).toContain("No remediation required.");
    expect(Array.isArray(result.hints)).toBe(true);
    // CSV headers
    expect(result.content).toContain("Reader ID");
    expect(result.content).toContain("Label");
    expect(result.content).toContain("Device Type");
    // Section headers
    expect(result.content).toContain("Compliance Summary");
    expect(result.content).toContain("Reader Compliance Results");
    // Static hints content
    expect(result.hints.some((h) => h.includes("terminal"))).toBe(true);
    expect(result.hints.some((h) => h.includes("configuration"))).toBe(true);

    expect(result.content).toContain("Reader ID");
    expect(result.content).toContain("Label");
    expect(result.content).toContain("Device Type");
    expect(result.hints.some(h => h.includes("cleared for pre-opening"))).toBe(true);
    expect(result.hints.some(h => h.includes("Duplicate detected"))).toBe(false);
  });

  it("raises error when corporate configuration ID is not found (404 on CRITICAL c2)", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/v1/terminal/configurations/")) {
        return new Response(
          JSON.stringify({ error: { type: "invalid_request_error", code: "resource_missing", message: "No such terminal configuration: 'tmc_nonexistent'" } }),
          { status: 404, headers: { "Content-Type": "application/json" } },
        );
      }
      if (u.includes("/v1/terminal/locations")) {
        return jsonResponse({ object: "list", data: [], has_more: false, url: "/v1/terminal/locations" });
      }
      return new Response("Not Found", { status: 404 });
    });

    await expect(
      terminalFleetAuditHandler(
        { location_id: "tml_loc003", corporate_config_id: "tmc_nonexistent" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("degrades gracefully when one reader GET_ONE fails returning UNKNOWN status for that reader", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/v1/terminal/readers/tmr_rdr001")) {
        return jsonResponse({
          id: "tmr_rdr001", object: "terminal.reader", label: "Register 1",
          device_type: "bbpos_wisepos_e", serial_number: "SN-001", status: "online",
          location: "tml_loc003", configuration: "tmc_corp001",
          last_seen_at: 1710000000, ip_address: "192.168.1.10", action: null, livemode: true, metadata: {},
        });
      }
      if (u.includes("/v1/terminal/readers/tmr_rdr002")) {
        return new Response(
          JSON.stringify({ error: { type: "invalid_request_error", code: "resource_missing", message: "No such terminal reader: 'tmr_rdr002'" } }),
          { status: 404, headers: { "Content-Type": "application/json" } },
        );
      }
      if (u.includes("/v1/terminal/readers")) {
        return jsonResponse({
          object: "list",
          data: [
            { id: "tmr_rdr001", object: "terminal.reader", label: "Register 1", device_type: "bbpos_wisepos_e", serial_number: "SN-001", status: "online", location: "tml_loc003", configuration: "tmc_corp001", last_seen_at: 1710000000, metadata: {} },
            { id: "tmr_rdr002", object: "terminal.reader", label: "Register 2", device_type: "bbpos_wisepos_e", serial_number: "SN-002", status: "offline", location: "tml_loc003", configuration: null, last_seen_at: 1709996400, metadata: {} },
          ],
          has_more: false, url: "/v1/terminal/readers",
        });
      }
      if (u.includes("/v1/terminal/configurations/")) {
        return jsonResponse({ id: "tmc_corp001", object: "terminal.configuration", is_account_default: true, livemode: true, bbpos_wisepose_e: null, stripe_s700: null, tipping: null, offline: null });
      }
      if (u.includes("/v1/terminal/locations")) {
        return jsonResponse({
          object: "list",
          data: [{ id: "tml_loc003", object: "terminal.location", display_name: "West Side Store", address: {}, metadata: {} }],
          has_more: false, url: "/v1/terminal/locations",
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await terminalFleetAuditHandler(
      { location_id: "tml_loc003", corporate_config_id: "tmc_corp001" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("UNKNOWN");
    expect(result.content).toContain("PASS");
    expect(result.content).toContain("Ready: false");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some(h => h.includes("could not be individually verified"))).toBe(true);
  });

  it("produces mixed PASS, FAIL, NO_CONFIG results when readers have mismatched and null configurations", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("/v1/terminal/readers/tmr_rdr001")) {
        return jsonResponse({
          id: "tmr_rdr001", object: "terminal.reader", label: "Register 1",
          device_type: "bbpos_wisepos_e", serial_number: "SN-001", status: "online",
          location: "tml_loc003", configuration: "tmc_corp001",
          last_seen_at: 1710000000, ip_address: "192.168.1.10", action: null, livemode: true, metadata: {},
        });
      }
      if (u.includes("/v1/terminal/readers/tmr_rdr002")) {
        return jsonResponse({
          id: "tmr_rdr002", object: "terminal.reader", label: "Register 2",
          device_type: "bbpos_wisepos_e", serial_number: "SN-002", status: "online",
          location: "tml_loc003", configuration: "tmc_other001",
          last_seen_at: 1710000100, ip_address: "192.168.1.11", action: null, livemode: true, metadata: {},
        });
      }
      if (u.includes("/v1/terminal/readers/tmr_rdr003")) {
        return jsonResponse({
          id: "tmr_rdr003", object: "terminal.reader", label: "Register 3",
          device_type: "stripe_m2", serial_number: "SN-003", status: "offline",
          location: "tml_loc003", configuration: null,
          last_seen_at: 1709996400, ip_address: null, action: null, livemode: true, metadata: {},
        });
      }
      if (u.includes("/v1/terminal/readers")) {
        return jsonResponse({
          object: "list",
          data: [
            { id: "tmr_rdr001", object: "terminal.reader", label: "Register 1", device_type: "bbpos_wisepos_e", serial_number: "SN-001", status: "online", location: "tml_loc003", configuration: "tmc_corp001", last_seen_at: 1710000000, metadata: {} },
            { id: "tmr_rdr002", object: "terminal.reader", label: "Register 2", device_type: "bbpos_wisepos_e", serial_number: "SN-002", status: "online", location: "tml_loc003", configuration: "tmc_other001", last_seen_at: 1710000100, metadata: {} },
            { id: "tmr_rdr003", object: "terminal.reader", label: "Register 3", device_type: "stripe_m2", serial_number: "SN-003", status: "offline", location: "tml_loc003", configuration: null, last_seen_at: 1709996400, metadata: {} },
          ],
          has_more: false, url: "/v1/terminal/readers",
        });
      }
      if (u.includes("/v1/terminal/configurations/")) {
        return jsonResponse({ id: "tmc_corp001", object: "terminal.configuration", is_account_default: true, livemode: true, bbpos_wisepose_e: null, stripe_s700: null, tipping: null, offline: null });
      }
      if (u.includes("/v1/terminal/locations")) {
        return jsonResponse({ object: "list", data: [], has_more: false, url: "/v1/terminal/locations" });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await terminalFleetAuditHandler(
      { location_id: "tml_loc003", corporate_config_id: "tmc_corp001" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("PASS");
    expect(result.content).toContain("FAIL");
    expect(result.content).toContain("NO_CONFIG");
    expect(result.content).toContain("tmc_other001");
    expect(result.content).toContain("tmc_corp001");
    expect(result.content).toContain("Ready: false");
    expect(result.content).toContain("1/3 readers compliant");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some(h => h.includes("non-standard configuration"))).toBe(true);
    expect(result.hints.some(h => h.includes("no configuration assigned"))).toBe(true);

  });

  it("context line shows compliance ratio", async () => { globalThis.fetch = vi.fn(async (url) => { const u=String(url); if(u.includes("/v1/terminal/readers/tmr_rdr001")) return jsonResponse({id:"tmr_rdr001",object:"terminal.reader",label:"R1",device_type:"bbpos_wisepos_e",serial_number:"SN-001",status:"online",location:"tml_loc003",configuration:"tmc_corp001",last_seen_at:1710000000,ip_address:"192.168.1.10",action:null,livemode:true,metadata:{}}); if(u.includes("/v1/terminal/readers")) return jsonResponse({object:"list",data:[{id:"tmr_rdr001",object:"terminal.reader",label:"R1",device_type:"bbpos_wisepos_e",serial_number:"SN-001",status:"online",location:"tml_loc003",configuration:"tmc_corp001",last_seen_at:1710000000,metadata:{}}],has_more:false,url:"/v1/terminal/readers"}); if(u.includes("/v1/terminal/configurations/")) return jsonResponse({id:"tmc_corp001",object:"terminal.configuration",is_account_default:true,livemode:true}); if(u.includes("/v1/terminal/locations")) return jsonResponse({object:"list",data:[],has_more:false,url:"/v1/terminal/locations"}); return new Response("Not Found",{status:404}); }); const r = await terminalFleetAuditHandler({location_id:"tml_loc003",corporate_config_id:"tmc_corp001"},makeCtx()); expect(r.content).toContain("1/1 readers compliant"); });
  it("compliance report table has correct headers", async () => { globalThis.fetch = vi.fn(async (url) => { const u=String(url); if(u.includes("/v1/terminal/readers/tmr_rdr001")) return jsonResponse({id:"tmr_rdr001",object:"terminal.reader",label:"R1",device_type:"bbpos_wisepos_e",serial_number:"SN-001",status:"online",location:"tml_loc003",configuration:"tmc_corp001",last_seen_at:1710000000,ip_address:"192.168.1.10",action:null,livemode:true,metadata:{}}); if(u.includes("/v1/terminal/readers")) return jsonResponse({object:"list",data:[{id:"tmr_rdr001",object:"terminal.reader",label:"R1",device_type:"bbpos_wisepos_e",serial_number:"SN-001",status:"online",location:"tml_loc003",configuration:"tmc_corp001",last_seen_at:1710000000,metadata:{}}],has_more:false,url:"/v1/terminal/readers"}); if(u.includes("/v1/terminal/configurations/")) return jsonResponse({id:"tmc_corp001",object:"terminal.configuration",is_account_default:true,livemode:true}); if(u.includes("/v1/terminal/locations")) return jsonResponse({object:"list",data:[],has_more:false,url:"/v1/terminal/locations"}); return new Response("Not Found",{status:404}); }); const r = await terminalFleetAuditHandler({location_id:"tml_loc003",corporate_config_id:"tmc_corp001"},makeCtx()); expect(r.content).toContain("Reader ID"); expect(r.content).toContain("Label"); expect(r.content).toContain("Device Type"); });
  it("Ready: true when all pass", async () => { globalThis.fetch = vi.fn(async (url) => { const u=String(url); if(u.includes("/v1/terminal/readers/tmr_rdr001")) return jsonResponse({id:"tmr_rdr001",object:"terminal.reader",label:"R1",device_type:"bbpos_wisepos_e",serial_number:"SN-001",status:"online",location:"tml_loc003",configuration:"tmc_corp001",last_seen_at:1710000000,ip_address:"192.168.1.10",action:null,livemode:true,metadata:{}}); if(u.includes("/v1/terminal/readers")) return jsonResponse({object:"list",data:[{id:"tmr_rdr001",object:"terminal.reader",label:"R1",device_type:"bbpos_wisepos_e",serial_number:"SN-001",status:"online",location:"tml_loc003",configuration:"tmc_corp001",last_seen_at:1710000000,metadata:{}}],has_more:false,url:"/v1/terminal/readers"}); if(u.includes("/v1/terminal/configurations/")) return jsonResponse({id:"tmc_corp001",object:"terminal.configuration",is_account_default:true,livemode:true}); if(u.includes("/v1/terminal/locations")) return jsonResponse({object:"list",data:[],has_more:false,url:"/v1/terminal/locations"}); return new Response("Not Found",{status:404}); }); const r = await terminalFleetAuditHandler({location_id:"tml_loc003",corporate_config_id:"tmc_corp001"},makeCtx()); expect(r.content).toContain("Ready: true"); expect(r.content).toContain("No remediation required"); });
  it("static hints present when compliant", async () => { globalThis.fetch = vi.fn(async (url) => { const u=String(url); if(u.includes("/v1/terminal/readers/tmr_rdr001")) return jsonResponse({id:"tmr_rdr001",object:"terminal.reader",label:"R1",device_type:"bbpos_wisepos_e",serial_number:"SN-001",status:"online",location:"tml_loc003",configuration:"tmc_corp001",last_seen_at:1710000000,ip_address:"192.168.1.10",action:null,livemode:true,metadata:{}}); if(u.includes("/v1/terminal/readers")) return jsonResponse({object:"list",data:[{id:"tmr_rdr001",object:"terminal.reader",label:"R1",device_type:"bbpos_wisepos_e",serial_number:"SN-001",status:"online",location:"tml_loc003",configuration:"tmc_corp001",last_seen_at:1710000000,metadata:{}}],has_more:false,url:"/v1/terminal/readers"}); if(u.includes("/v1/terminal/configurations/")) return jsonResponse({id:"tmc_corp001",object:"terminal.configuration",is_account_default:true,livemode:true}); if(u.includes("/v1/terminal/locations")) return jsonResponse({object:"list",data:[],has_more:false,url:"/v1/terminal/locations"}); return new Response("Not Found",{status:404}); }); const r = await terminalFleetAuditHandler({location_id:"tml_loc003",corporate_config_id:"tmc_corp001"},makeCtx()); expect(r.hints.some((h) => h.includes("cleared for pre-opening"))).toBe(true); });
  it("validates location_id and corporate_config_id required", async () => { await expect(terminalFleetAuditHandler({corporate_config_id:"tmc_corp001"},makeCtx())).rejects.toThrow(); await expect(terminalFleetAuditHandler({location_id:"tml_loc003"},makeCtx())).rejects.toThrow(); });

  it("duplicate location name detected triggers hint", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => { const u = String(url); if (u.includes("/v1/terminal/readers/tmr_rdr001")) return jsonResponse({ id: "tmr_rdr001", object: "terminal.reader", label: "R1", device_type: "bbpos_wisepos_e", serial_number: "SN-001", status: "online", location: "tml_loc003", configuration: "tmc_corp001", last_seen_at: 1710000000, ip_address: "192.168.1.10", action: null, livemode: true, metadata: {} }); if (u.includes("/v1/terminal/readers")) return jsonResponse({ object: "list", data: [{ id: "tmr_rdr001", object: "terminal.reader", label: "R1", device_type: "bbpos_wisepos_e", serial_number: "SN-001", status: "online", location: "tml_loc003", last_seen_at: 1710000000, metadata: {} }], has_more: false, url: "/v1/terminal/readers" }); if (u.includes("/v1/terminal/configurations/")) return jsonResponse({ id: "tmc_corp001", object: "terminal.configuration", is_account_default: true, livemode: true }); if (u.includes("/v1/terminal/locations")) return jsonResponse({ object: "list", data: [{ id: "tml_loc001", object: "terminal.location", display_name: "West Side Store", address: {}, metadata: {} }], has_more: false, url: "/v1/terminal/locations" }); return new Response("Not Found", { status: 404 }); });
    const r = await terminalFleetAuditHandler({ location_id: "tml_loc003", corporate_config_id: "tmc_corp001", location_name: "West Side Store" }, makeCtx());
    expect(r.hints.some((h: string) => h.includes("Duplicate location name detected"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Resolve naming conflict"))).toBe(true);
    expect(r.content).toContain("Duplicate detected: YES");
  });

  it("FAIL result shows mismatch detail and has_more triggers hint", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => { const u = String(url); if (u.includes("/v1/terminal/readers/tmr_rdr001")) return jsonResponse({ id: "tmr_rdr001", object: "terminal.reader", label: "R1", device_type: "bbpos_wisepos_e", serial_number: "SN-001", status: "online", location: "tml_loc003", configuration: "tmc_wrong", last_seen_at: 1710000000, ip_address: "192.168.1.10", action: null, livemode: true, metadata: {} }); if (u.includes("/v1/terminal/readers")) return jsonResponse({ object: "list", data: [{ id: "tmr_rdr001", object: "terminal.reader", label: "R1", device_type: "bbpos_wisepos_e", serial_number: "SN-001", status: "online", location: "tml_loc003", last_seen_at: 1710000000, metadata: {} }], has_more: true, url: "/v1/terminal/readers" }); if (u.includes("/v1/terminal/configurations/")) return jsonResponse({ id: "tmc_corp001", object: "terminal.configuration", is_account_default: true, livemode: true }); if (u.includes("/v1/terminal/locations")) return jsonResponse({ object: "list", data: [], has_more: false, url: "/v1/terminal/locations" }); return new Response("Not Found", { status: 404 }); });
    const r = await terminalFleetAuditHandler({ location_id: "tml_loc003", corporate_config_id: "tmc_corp001" }, makeCtx());
    expect(r.content).toContain("FAIL");
    expect(r.content).toContain("Expected tmc_corp001, found tmc_wrong");
    expect(r.content).toContain("0/1 readers compliant");
    expect(r.hints.some((h: string) => h.includes("has_more = true"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Increase the limit parameter"))).toBe(true);
  });

  it("location naming section shows correct fields", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => { const u = String(url); if (u.includes("/v1/terminal/readers/tmr_rdr001")) return jsonResponse({ id: "tmr_rdr001", object: "terminal.reader", label: "R1", device_type: "bbpos_wisepos_e", serial_number: "SN-001", status: "online", location: "tml_loc003", configuration: "tmc_corp001", last_seen_at: 1710000000, ip_address: "192.168.1.10", action: null, livemode: true, metadata: {} }); if (u.includes("/v1/terminal/readers")) return jsonResponse({ object: "list", data: [{ id: "tmr_rdr001", object: "terminal.reader", label: "R1", device_type: "bbpos_wisepos_e", serial_number: "SN-001", status: "online", location: "tml_loc003", last_seen_at: 1710000000, metadata: {} }], has_more: false, url: "/v1/terminal/readers" }); if (u.includes("/v1/terminal/configurations/")) return jsonResponse({ id: "tmc_corp001", object: "terminal.configuration", is_account_default: false, livemode: true, bbpos_wisepose_e: { splash: "x" }, stripe_s700: null, tipping: null, offline: null }); if (u.includes("/v1/terminal/locations")) return jsonResponse({ object: "list", data: [{ id: "tml_loc003", object: "terminal.location", display_name: "Main", address: {}, metadata: {} }], has_more: false, url: "/v1/terminal/locations" }); return new Response("Not Found", { status: 404 }); });
    const r = await terminalFleetAuditHandler({ location_id: "tml_loc003", corporate_config_id: "tmc_corp001" }, makeCtx());
    expect(r.content).toContain("## Location Naming Check");
    expect(r.content).toContain("Auditing location: tml_loc003");
    expect(r.content).toContain("Total existing locations: 1");
    expect(r.content).toContain("Duplicate check: SKIPPED");
    // Config section
    expect(r.content).toContain("Config ID: tmc_corp001");
    expect(r.content).toContain("Account default: false");
    expect(r.content).toContain("Live mode: true");
    expect(r.content).toContain("BBPOS WisePOS E: configured");
    expect(r.content).toContain("Stripe S700: not configured");
    expect(r.content).toContain("Tipping: not configured");
    expect(r.content).toContain("Offline: not configured");
    // Compliance summary
    expect(r.content).toContain("Total checked: 1");
    expect(r.content).toContain("Pass: 1");
    expect(r.content).toContain("Fail: 0");
    expect(r.content).toContain("No config: 0");
    expect(r.content).toContain("Unknown: 0");
    // Static hints full text
    expect(r.hints.some((h: string) => h.includes("Terminal configuration IDs use the prefix 'tmc_'"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("configuration field on a reader object holds the ID"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Reader status values: 'online'"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Bulk reader configuration assignment"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("If has_more is true in the readers list response"))).toBe(true);
  });

  it("kills string literal mutants: section headers and static hints", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => { const u = String(url); if (u.includes("/v1/terminal/readers/tmr_rdr001")) return jsonResponse({ id: "tmr_rdr001", object: "terminal.reader", label: "Register 1", device_type: "bbpos_wisepos_e", serial_number: "SN-001", status: "online", location: "tml_loc003", configuration: "tmc_corp001", last_seen_at: 1710000000, ip_address: "192.168.1.10", action: null, livemode: true, metadata: {} }); if (u.includes("/v1/terminal/readers")) return jsonResponse({ data: [{ id: "tmr_rdr001", object: "terminal.reader", label: "Register 1", device_type: "bbpos_wisepos_e", serial_number: "SN-001", status: "online", location: "tml_loc003", last_seen_at: 1710000000 }], has_more: false }); if (u.includes("/v1/terminal/configurations/tmc_corp001")) return jsonResponse({ id: "tmc_corp001", object: "terminal.configuration", livemode: true }); if (u.includes("/v1/terminal/locations")) return jsonResponse({ data: [{ id: "tml_loc003", display_name: "Main Store" }], has_more: false }); return new Response("Not Found", { status: 404 }); });
    const r = await terminalFleetAuditHandler({ location_id: "tml_loc003", corporate_config_id: "tmc_corp001" }, makeCtx());
    // Section headers
    expect(r.content).toContain("## Corporate Configuration Reference");
    expect(r.content).toContain("## Remediation Actions");
    // Static hints
    expect(r.hints.some((h: string) => h.includes("Terminal configuration IDs use the prefix"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("configuration field on a reader object"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Reader status values:"))).toBe(true);
    // Config labels
    expect(r.content).toContain("Expected Config");
    expect(r.content).toContain("Actual Config");
  });

  it("kills mutants: duplicate location name detection fires YES hint", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => { const u = String(url); if (u.includes("/v1/terminal/readers/tmr_rdr001")) return jsonResponse({ id: "tmr_rdr001", object: "terminal.reader", label: "R1", device_type: "bbpos_wisepos_e", serial_number: "SN-001", status: "online", location: "tml_loc003", configuration: "tmc_corp001", last_seen_at: 1710000000, ip_address: "192.168.1.10", action: null, livemode: true, metadata: {} }); if (u.includes("/v1/terminal/readers")) return jsonResponse({ object: "list", data: [{ id: "tmr_rdr001", object: "terminal.reader", label: "R1", device_type: "bbpos_wisepos_e", serial_number: "SN-001", status: "online", location: "tml_loc003", configuration: "tmc_corp001", last_seen_at: 1710000000, metadata: {} }], has_more: false, url: "/v1/terminal/readers" }); if (u.includes("/v1/terminal/configurations/")) return jsonResponse({ id: "tmc_corp001", object: "terminal.configuration", is_account_default: true, livemode: true }); if (u.includes("/v1/terminal/locations")) return jsonResponse({ object: "list", data: [{ id: "tml_other", object: "terminal.location", display_name: "Existing Store", address: {}, metadata: {} }], has_more: false, url: "/v1/terminal/locations" }); return new Response("Not Found", { status: 404 }); });
    const r = await terminalFleetAuditHandler({ location_id: "tml_loc003", corporate_config_id: "tmc_corp001", location_name: "Existing Store" }, makeCtx());
    expect(r.content).toContain("Duplicate detected: YES");
    expect(r.content).toContain("Requested name: Existing Store");
    expect(r.hints.some((h: string) => h.includes("Duplicate location name detected"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Resolve naming conflict"))).toBe(true);
    expect(r.content).not.toContain("Stryker was here");
  });

  it("kills mutants: config section configured vs not-configured labels", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => { const u = String(url); if (u.includes("/v1/terminal/readers/tmr_rdr001")) return jsonResponse({ id: "tmr_rdr001", object: "terminal.reader", label: "R1", device_type: "bbpos_wisepos_e", serial_number: "SN-001", status: "online", location: "tml_loc003", configuration: "tmc_corp001", last_seen_at: 1710000000, ip_address: "192.168.1.10", action: null, livemode: true, metadata: {} }); if (u.includes("/v1/terminal/readers")) return jsonResponse({ object: "list", data: [{ id: "tmr_rdr001", object: "terminal.reader", label: "R1", device_type: "bbpos_wisepos_e", serial_number: "SN-001", status: "online", location: "tml_loc003", configuration: "tmc_corp001", last_seen_at: 1710000000, metadata: {} }], has_more: false, url: "/v1/terminal/readers" }); if (u.includes("/v1/terminal/configurations/")) return jsonResponse({ id: "tmc_corp001", object: "terminal.configuration", is_account_default: false, livemode: false, bbpos_wisepose_e: null, stripe_s700: { x: 1 }, tipping: { y: 2 }, offline: { z: 3 } }); if (u.includes("/v1/terminal/locations")) return jsonResponse({ object: "list", data: [], has_more: false, url: "/v1/terminal/locations" }); return new Response("Not Found", { status: 404 }); });
    const r = await terminalFleetAuditHandler({ location_id: "tml_loc003", corporate_config_id: "tmc_corp001" }, makeCtx());
    expect(r.content).toContain("BBPOS WisePOS E: not configured");
    expect(r.content).toContain("Stripe S700: configured");
    expect(r.content).toContain("Tipping: configured");
    expect(r.content).toContain("Offline: configured");
    expect(r.content).toContain("Account default: false");
    expect(r.content).toContain("Live mode: false");
  });

  it("kills mutants: compliance results are sliced and NONE shown for null config", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => { const u = String(url); if (u.includes("/v1/terminal/readers/tmr_rdr001")) return jsonResponse({ id: "tmr_rdr001", object: "terminal.reader", label: "R1", device_type: "bbpos_wisepos_e", serial_number: "SN-001", status: "online", location: "tml_loc003", configuration: null, last_seen_at: 1710000000, ip_address: "192.168.1.10", action: null, livemode: true, metadata: {} }); if (u.includes("/v1/terminal/readers")) return jsonResponse({ object: "list", data: [{ id: "tmr_rdr001", object: "terminal.reader", label: "R1", device_type: "bbpos_wisepos_e", serial_number: "SN-001", status: "online", location: "tml_loc003", configuration: null, last_seen_at: 1710000000, metadata: {} }], has_more: false, url: "/v1/terminal/readers" }); if (u.includes("/v1/terminal/configurations/")) return jsonResponse({ id: "tmc_corp001", object: "terminal.configuration", is_account_default: null, livemode: true }); if (u.includes("/v1/terminal/locations")) return jsonResponse({ object: "list", data: [], has_more: false, url: "/v1/terminal/locations" }); return new Response("Not Found", { status: 404 }); });
    const r = await terminalFleetAuditHandler({ location_id: "tml_loc003", corporate_config_id: "tmc_corp001" }, makeCtx());
    expect(r.content).toContain("NONE");
    expect(r.content).toContain("NO_CONFIG");
    expect(r.content).toContain("Account default: N/A");
    expect(r.content).not.toContain("Stryker was here");
  });

  it("kills mutants: remediation list has dash-prefixed items for failing readers", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => { const u = String(url); if (u.includes("/v1/terminal/readers/tmr_rdr001")) return jsonResponse({ id: "tmr_rdr001", object: "terminal.reader", label: "Reg1", device_type: "bbpos_wisepos_e", serial_number: "SN-001", status: "online", location: "tml_loc003", configuration: "tmc_wrong", last_seen_at: 1710000000, ip_address: null, action: null, livemode: true, metadata: {} }); if (u.includes("/v1/terminal/readers")) return jsonResponse({ object: "list", data: [{ id: "tmr_rdr001", object: "terminal.reader", label: "Reg1", device_type: "bbpos_wisepos_e", serial_number: "SN-001", status: "online", location: "tml_loc003", configuration: "tmc_wrong", last_seen_at: 1710000000, metadata: {} }], has_more: false, url: "/v1/terminal/readers" }); if (u.includes("/v1/terminal/configurations/")) return jsonResponse({ id: "tmc_corp001", object: "terminal.configuration", is_account_default: true, livemode: true }); if (u.includes("/v1/terminal/locations")) return jsonResponse({ object: "list", data: [], has_more: false, url: "/v1/terminal/locations" }); return new Response("Not Found", { status: 404 }); });
    const r = await terminalFleetAuditHandler({ location_id: "tml_loc003", corporate_config_id: "tmc_corp001" }, makeCtx());
    expect(r.content).toContain("- Reg1 (tmr_rdr001): FAIL");
    expect(r.content).toContain("Expected tmc_corp001, found tmc_wrong");
    expect(r.hints.some((h: string) => h.includes("non-standard configuration assigned"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Update each failing reader"))).toBe(true);
  });

  it("kills mutants: .some() for duplicate vs .every() — non-matching name returns NO", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => { const u = String(url); if (u.includes("/v1/terminal/readers/tmr_rdr001")) return jsonResponse({ id: "tmr_rdr001", object: "terminal.reader", label: "R1", device_type: "bbpos_wisepos_e", serial_number: "SN-001", status: "online", location: "tml_loc003", configuration: "tmc_corp001", last_seen_at: 1710000000, ip_address: "192.168.1.10", action: null, livemode: true, metadata: {} }); if (u.includes("/v1/terminal/readers")) return jsonResponse({ object: "list", data: [{ id: "tmr_rdr001", object: "terminal.reader", label: "R1", device_type: "bbpos_wisepos_e", serial_number: "SN-001", status: "online", location: "tml_loc003", configuration: "tmc_corp001", last_seen_at: 1710000000, metadata: {} }], has_more: false, url: "/v1/terminal/readers" }); if (u.includes("/v1/terminal/configurations/")) return jsonResponse({ id: "tmc_corp001", object: "terminal.configuration", is_account_default: true, livemode: true }); if (u.includes("/v1/terminal/locations")) return jsonResponse({ object: "list", data: [{ id: "tml_other", object: "terminal.location", display_name: "Totally Different", address: {}, metadata: {} }], has_more: false, url: "/v1/terminal/locations" }); return new Response("Not Found", { status: 404 }); });
    const r = await terminalFleetAuditHandler({ location_id: "tml_loc003", corporate_config_id: "tmc_corp001", location_name: "Unique New Name" }, makeCtx());
    expect(r.content).toContain("Duplicate detected: NO");
    expect(r.hints.every((h: string) => !h.includes("Duplicate location name detected"))).toBe(true);
  });

});
