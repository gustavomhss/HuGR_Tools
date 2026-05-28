import { describe, it, expect, vi, afterEach } from "vitest";
import { terminalReaderStatusHandler } from "./handler.js";
import { StripeClient } from "../../stripe/client.js";
import type { ToolContext } from "../../server.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function mockApiResponse(data: unknown) {
  return vi.fn(async () => {
    return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
  });
}

function makeCtx(): ToolContext {
  return { stripe: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

// ─── Tests ───────────────────────────────────────────────────────

describe("terminalReaderStatusHandler", () => {
  it("returns reader detail and location context when reader is offline with backup available", async () => {
    let callCount = 0;
    globalThis.fetch = vi.fn(async () => {
      callCount++;
      if (callCount === 1) {
        return new Response(
          JSON.stringify({
            id: "tmr_abc123",
            object: "terminal.reader",
            status: "offline",
            label: "Register 1",
            device_type: "bbpos_wisepos_e",
            serial_number: "SN-00001",
            location: "tml_loc001",
            last_seen_at: 1710000000,
            ip_address: "192.168.1.10",
            action: null,
            livemode: true,
            metadata: {},
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          object: "list",
          data: [
            {
              id: "tmr_abc123",
              object: "terminal.reader",
              status: "offline",
              label: "Register 1",
              device_type: "bbpos_wisepos_e",
              serial_number: "SN-00001",
              location: "tml_loc001",
              last_seen_at: 1710000000,
            },
            {
              id: "tmr_def456",
              object: "terminal.reader",
              status: "online",
              label: "Register 2",
              device_type: "bbpos_wisepos_e",
              serial_number: "SN-00002",
              location: "tml_loc001",
              last_seen_at: 1710003600,
            },
          ],
          has_more: false,
          url: "/v1/terminal/readers",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const result = await terminalReaderStatusHandler(
      { reader_id: "tmr_abc123" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("offline");
    expect(result.content).toContain("Register 1");
    expect(result.content).toContain("Reader Status");
    expect(result.content).toContain("Location Readers");
    expect(result.content).toContain("SN-00001");
    expect(result.content).toContain("1 online");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.content).not.toContain("Stryker was here");
    // CSV headers
    expect(result.content).toContain("Label");
    expect(result.content).toContain("Status");
    expect(result.content).toContain("Device Type");
    expect(result.content).toContain("Serial Number");
    // Section headers
    expect(result.content).toContain("Location Readers");
    // Static hints content
    expect(result.hints.some((h) => h.includes("reader"))).toBe(true);
    expect(result.hints.some((h) => h.includes("offline"))).toBe(true);

    expect(result.hints.some((h) => h.includes("backup reader"))).toBe(true);

  });

  it("returns informational response when reader_id not found and no readers exist", async () => {
    let callCount = 0;
    globalThis.fetch = vi.fn(async () => {
      callCount++;
      if (callCount === 1) {
        // First call: reader lookup fails with 404
        return new Response(
          JSON.stringify({
            error: {
              type: "invalid_request_error",
              code: "resource_missing",
              message: "No such terminal reader: 'tmr_nonexistent'",
              param: "reader",
            },
          }),
          { status: 404, headers: { "Content-Type": "application/json" } },
        );
      }
      // Second call: list readers returns empty
      return new Response(
        JSON.stringify({ object: "list", data: [], has_more: false, url: "/v1/terminal/readers" }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const result = await terminalReaderStatusHandler(
      { reader_id: "tmr_nonexistent" },
      makeCtx(),
    ) as { content: string; hints: string[] };

    expect(result.content).toContain("tmr_nonexistent");
    expect(result.content).toContain("not found");
    expect(result.content).toContain("No terminal readers are registered");
    expect(result.hints.some((h: string) => h.includes("No terminal readers found"))).toBe(true);
  });

  it("returns reader detail when location list fails (graceful degradation)", async () => {
    let callCount = 0;
    globalThis.fetch = vi.fn(async () => {
      callCount++;
      if (callCount === 1) {
        return new Response(
          JSON.stringify({
            id: "tmr_abc123",
            object: "terminal.reader",
            status: "offline",
            label: "Register 1",
            device_type: "stripe_m2",
            serial_number: "SN-00001",
            location: "tml_loc001",
            last_seen_at: 1710000000,
            ip_address: null,
            action: null,
            livemode: true,
            metadata: {},
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("Internal Server Error", { status: 500 });
    });

    const result = await terminalReaderStatusHandler(
      { reader_id: "tmr_abc123" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("offline");
    expect(result.content).toContain("Reader Status");
    expect(result.content).toContain("0 online / 0 offline across 0 readers");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("unavailable"))).toBe(true);
  });

  it("returns correct output when reader is online (non-incident scenario)", async () => {
    let callCount = 0;
    globalThis.fetch = vi.fn(async () => {
      callCount++;
      if (callCount === 1) {
        return new Response(
          JSON.stringify({
            id: "tmr_abc123",
            object: "terminal.reader",
            status: "online",
            label: "Register 1",
            device_type: "bbpos_wisepos_e",
            serial_number: "SN-00001",
            location: "tml_loc001",
            last_seen_at: 1710003600,
            ip_address: "192.168.1.10",
            action: null,
            livemode: true,
            metadata: {},
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          object: "list",
          data: [
            {
              id: "tmr_abc123",
              object: "terminal.reader",
              status: "online",
              label: "Register 1",
              device_type: "bbpos_wisepos_e",
              serial_number: "SN-00001",
              location: "tml_loc001",
              last_seen_at: 1710003600,
            },
          ],
          has_more: false,
          url: "/v1/terminal/readers",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const result = await terminalReaderStatusHandler(
      { reader_id: "tmr_abc123" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("online");
    expect(result.content).toContain("no action required");
    expect(result.content).toContain("1 online / 0 offline");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("exceeds 10-min SLA"))).toBe(false);

  });

  it("handles all readers offline at location with zero backup available", async () => {
    let callCount = 0;
    globalThis.fetch = vi.fn(async () => {
      callCount++;
      if (callCount === 1) {
        return new Response(
          JSON.stringify({
            id: "tmr_abc123",
            object: "terminal.reader",
            status: "offline",
            label: "Register 1",
            device_type: "bbpos_wisepos_e",
            serial_number: "SN-00001",
            location: "tml_loc001",
            last_seen_at: 1709996400,
            ip_address: null,
            action: null,
            livemode: true,
            metadata: {},
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          object: "list",
          data: [
            {
              id: "tmr_abc123",
              object: "terminal.reader",
              status: "offline",
              label: "Register 1",
              device_type: "bbpos_wisepos_e",
              serial_number: "SN-00001",
              location: "tml_loc001",
              last_seen_at: 1709996400,
            },
            {
              id: "tmr_def456",
              object: "terminal.reader",
              status: "offline",
              label: "Register 2",
              device_type: "bbpos_wisepos_e",
              serial_number: "SN-00002",
              location: "tml_loc001",
              last_seen_at: 1709996400,
            },
          ],
          has_more: false,
          url: "/v1/terminal/readers",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const result = await terminalReaderStatusHandler(
      { reader_id: "tmr_abc123", location_id: "tml_loc001" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("0 online / 2 offline across 2 readers");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("Full location outage"))).toBe(true);
    expect(result.hints.some((h) => h.includes("No online readers"))).toBe(true);

  });

  it("reader status section shows device details", async () => { let cc=0; globalThis.fetch = vi.fn(async()=>{ cc++; if(cc===1) return new Response(JSON.stringify({id:"tmr_abc123",object:"terminal.reader",status:"offline",label:"R1",device_type:"bbpos_wisepos_e",serial_number:"SN-00001",location:"tml_loc001",last_seen_at:1710000000,ip_address:"192.168.1.10",action:null,livemode:true,metadata:{}}),{status:200,headers:{"Content-Type":"application/json"}}); return new Response(JSON.stringify({object:"list",data:[{id:"tmr_abc123",object:"terminal.reader",status:"offline",label:"R1",device_type:"bbpos_wisepos_e",serial_number:"SN-00001",location:"tml_loc001",last_seen_at:1710000000}],has_more:false,url:"/v1/terminal/readers"}),{status:200,headers:{"Content-Type":"application/json"}}); }); const r = await terminalReaderStatusHandler({reader_id:"tmr_abc123"},makeCtx()); expect(r.content).toContain("Reader Status"); expect(r.content).toContain("SN-00001"); expect(r.content).toContain("bbpos_wisepos_e"); expect(r.content).toContain("192.168.1.10"); });
  it("location context shows online/offline counts", async () => { let cc=0; globalThis.fetch = vi.fn(async()=>{ cc++; if(cc===1) return new Response(JSON.stringify({id:"tmr_abc123",object:"terminal.reader",status:"online",label:"R1",device_type:"bbpos_wisepos_e",serial_number:"SN-00001",location:"tml_loc001",last_seen_at:1710003600,ip_address:"192.168.1.10",action:null,livemode:true,metadata:{}}),{status:200,headers:{"Content-Type":"application/json"}}); return new Response(JSON.stringify({object:"list",data:[{id:"tmr_abc123",object:"terminal.reader",status:"online",label:"R1",device_type:"bbpos_wisepos_e",serial_number:"SN-00001",location:"tml_loc001",last_seen_at:1710003600},{id:"tmr_def456",object:"terminal.reader",status:"offline",label:"R2",device_type:"bbpos_wisepos_e",serial_number:"SN-00002",location:"tml_loc001",last_seen_at:1710000000}],has_more:false,url:"/v1/terminal/readers"}),{status:200,headers:{"Content-Type":"application/json"}}); }); const r = await terminalReaderStatusHandler({reader_id:"tmr_abc123"},makeCtx()); expect(r.content).toContain("1 online / 1 offline across 2 readers"); });
  it("static hints always present", async () => { let cc=0; globalThis.fetch = vi.fn(async()=>{ cc++; if(cc===1) return new Response(JSON.stringify({id:"tmr_abc123",object:"terminal.reader",status:"online",label:"R1",device_type:"bbpos_wisepos_e",serial_number:"SN-00001",location:"tml_loc001",last_seen_at:1710003600,ip_address:"192.168.1.10",action:null,livemode:true,metadata:{}}),{status:200,headers:{"Content-Type":"application/json"}}); return new Response(JSON.stringify({object:"list",data:[{id:"tmr_abc123",object:"terminal.reader",status:"online",label:"R1",device_type:"bbpos_wisepos_e",serial_number:"SN-00001",location:"tml_loc001",last_seen_at:1710003600}],has_more:false,url:"/v1/terminal/readers"}),{status:200,headers:{"Content-Type":"application/json"}}); }); const r = await terminalReaderStatusHandler({reader_id:"tmr_abc123"},makeCtx()); expect(Array.isArray(r.hints)).toBe(true); expect(r.hints.length).toBeGreaterThan(0); });
  it("validates reader_id required", async () => { await expect(terminalReaderStatusHandler({},makeCtx())).rejects.toThrow(); });

  it("offline reader >10min shows SLA hint and recommendation text", async () => {
    // Use a last_seen_at far in the past to ensure > 10 min offline
    let cc = 0;
    globalThis.fetch = vi.fn(async () => {
      cc++;
      if (cc === 1) return new Response(JSON.stringify({ id: "tmr_offline", object: "terminal.reader", status: "offline", label: "OffReader", device_type: "stripe_m2", serial_number: "SN-99", location: "tml_loc002", last_seen_at: 1700000000, ip_address: null, action: null, livemode: true, metadata: {} }), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify({ object: "list", data: [{ id: "tmr_offline", object: "terminal.reader", status: "offline", label: "OffReader", device_type: "stripe_m2", serial_number: "SN-99", location: "tml_loc002", last_seen_at: 1700000000 }], has_more: false, url: "/v1/terminal/readers" }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const r = await terminalReaderStatusHandler({ reader_id: "tmr_offline" }, makeCtx());
    expect(r.content).toContain("Recommendation: Reader offline >10 min");
    expect(r.content).toContain("activate available backup reader");
    expect(r.hints.some((h: string) => h.includes("exceeds 10-min SLA threshold"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Activate a backup reader immediately"))).toBe(true);
    // All offline → outage hint
    expect(r.hints.some((h: string) => h.includes("Full location outage"))).toBe(true);
    // No online readers → escalate
    expect(r.hints.some((h: string) => h.includes("No online readers available"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Escalate to terminal operations"))).toBe(true);
  });

  it("online reader recommendation text", async () => {
    let cc = 0;
    globalThis.fetch = vi.fn(async () => {
      cc++;
      if (cc === 1) return new Response(JSON.stringify({ id: "tmr_on", object: "terminal.reader", status: "online", label: "OnReader", device_type: "bbpos_wisepos_e", serial_number: "SN-01", location: "tml_loc001", last_seen_at: Math.floor(Date.now() / 1000) - 60, ip_address: "10.0.0.1", action: null, livemode: true, metadata: {} }), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify({ object: "list", data: [{ id: "tmr_on", object: "terminal.reader", status: "online", label: "OnReader", device_type: "bbpos_wisepos_e", serial_number: "SN-01", location: "tml_loc001", last_seen_at: Math.floor(Date.now() / 1000) - 60 }], has_more: false, url: "/v1/terminal/readers" }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const r = await terminalReaderStatusHandler({ reader_id: "tmr_on" }, makeCtx());
    expect(r.content).toContain("Recommendation: Reader is online");
    expect(r.content).toContain("no action required");
    expect(r.content).toContain("Status: online");
    // Offline duration should be N/A for online reader
    expect(r.content).toContain("Offline Duration: N/A");
  });

  it("offline with backup shows backup hint", async () => {
    let cc = 0;
    globalThis.fetch = vi.fn(async () => {
      cc++;
      if (cc === 1) return new Response(JSON.stringify({ id: "tmr_off", object: "terminal.reader", status: "offline", label: "R1", device_type: "bbpos_wisepos_e", serial_number: "SN-01", location: "tml_loc001", last_seen_at: 1700000000, ip_address: null, action: null, livemode: true, metadata: {} }), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify({ object: "list", data: [{ id: "tmr_off", object: "terminal.reader", status: "offline", label: "R1", device_type: "bbpos_wisepos_e", serial_number: "SN-01", location: "tml_loc001", last_seen_at: 1700000000 }, { id: "tmr_on", object: "terminal.reader", status: "online", label: "R2", device_type: "bbpos_wisepos_e", serial_number: "SN-02", location: "tml_loc001", last_seen_at: Math.floor(Date.now() / 1000) }], has_more: false, url: "/v1/terminal/readers" }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const r = await terminalReaderStatusHandler({ reader_id: "tmr_off" }, makeCtx());
    expect(r.hints.some((h: string) => h.includes("backup reader(s) currently online"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Direct customers to an available unit"))).toBe(true);
    // Context line shows the offline part
    expect(r.content).toContain("is offline");
    expect(r.content).toContain("offline");
    // Location readers sorted: online before offline (alphabetical status)
    expect(r.content).toContain("1 online / 1 offline across 2 readers");
    // No location readers section shows CSV
    expect(r.content).toContain("## Location Readers");
    expect(r.content).toContain("Label");
  });

  it("no location readers shows empty message", async () => {
    let cc = 0;
    globalThis.fetch = vi.fn(async () => {
      cc++;
      if (cc === 1) return new Response(JSON.stringify({ id: "tmr_abc", object: "terminal.reader", status: "online", label: "R1", device_type: "bbpos_wisepos_e", serial_number: "SN-01", location: null, last_seen_at: Math.floor(Date.now() / 1000), ip_address: "10.0.0.1", action: null, livemode: true, metadata: {} }), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify({ object: "list", data: [], has_more: false, url: "/v1/terminal/readers" }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const r = await terminalReaderStatusHandler({ reader_id: "tmr_abc" }, makeCtx());
    expect(r.content).toContain("No readers found at this location");
    expect(r.content).toContain("Location: N/A");
  });

  it("kills string literal mutants: recommendation text, KV labels, static hints", async () => {
    let cc=0; globalThis.fetch = vi.fn(async()=>{ cc++; if(cc===1) return new Response(JSON.stringify({id:"tmr_abc123",object:"terminal.reader",status:"offline",label:"R1",device_type:"bbpos_wisepos_e",serial_number:"SN-00001",location:"tml_loc001",last_seen_at:1710000000,ip_address:"192.168.1.10",action:null,livemode:true,metadata:{}}),{status:200,headers:{"Content-Type":"application/json"}}); return new Response(JSON.stringify({object:"list",data:[{id:"tmr_abc123",object:"terminal.reader",status:"offline",label:"R1",device_type:"bbpos_wisepos_e",serial_number:"SN-00001",location:"tml_loc001",last_seen_at:1710000000}],has_more:false,url:"/v1/terminal/readers"}),{status:200,headers:{"Content-Type":"application/json"}}); });
    const r = await terminalReaderStatusHandler({reader_id:"tmr_abc123"},makeCtx());
    // KV labels
    expect(r.content).toContain("ID: tmr_abc123");
    expect(r.content).toContain("Label: R1");
    expect(r.content).toContain("Device Type: bbpos_wisepos_e");
    expect(r.content).toContain("Serial Number: SN-00001");
    expect(r.content).toContain("Location: tml_loc001");
    expect(r.content).toContain("IP Address: 192.168.1.10");
    expect(r.content).toContain("Offline Duration:");
    expect(r.content).toContain("Recommendation:");
    // Location readers CSV headers
    expect(r.content).toContain("Last Seen (min ago)");
    // Static hints full text
    expect(r.hints.some((h: string) => h.includes("device_type values include:"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("last_seen_at is a Unix timestamp"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Stripe Terminal readers must be registered"))).toBe(true);
  });

});
