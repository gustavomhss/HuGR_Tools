import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  createLogger,
  nullLogSink,
  consoleLogSink,
  defaultLevelMapper,
  errorLevelMapper,
} from "../../src/mcp/logging.js";
import type { LogSink, ToolCallLogEntry } from "../../src/mcp/logging.js";

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeFields(
  overrides: Partial<Omit<ToolCallLogEntry, "ts" | "level" | "kind">> = {},
): Omit<ToolCallLogEntry, "ts" | "level" | "kind"> {
  return {
    requestId: 1,
    toolName: "cf_zone_readiness_check",
    userId: "u1",
    plan: "pro",
    durationMs: 342,
    status: "ok",
    ...overrides,
  };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("createLogger", () => {
  it("calls sink.write with correct shape on success", () => {
    const sink: LogSink = { write: vi.fn() };
    const log = createLogger(sink);
    log(makeFields());

    expect(sink.write).toHaveBeenCalledOnce();
    const entry = (sink.write as ReturnType<typeof vi.fn>).mock.calls[0]![0] as ToolCallLogEntry;
    expect(entry.kind).toBe("tool_call");
    expect(entry.level).toBe("info");
    expect(entry.toolName).toBe("cf_zone_readiness_check");
    expect(entry.userId).toBe("u1");
    expect(entry.plan).toBe("pro");
    expect(entry.durationMs).toBe(342);
    expect(entry.status).toBe("ok");
  });

  it("sets level to 'warn' on error status", () => {
    const sink: LogSink = { write: vi.fn() };
    const log = createLogger(sink);
    log(makeFields({ status: "error", errorCode: "provider_error" }));

    const entry = (sink.write as ReturnType<typeof vi.fn>).mock.calls[0]![0] as ToolCallLogEntry;
    expect(entry.level).toBe("warn");
    expect(entry.errorCode).toBe("provider_error");
  });

  it("emits a valid ISO-8601 timestamp", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-05-28T12:00:00.000Z"));

    const sink: LogSink = { write: vi.fn() };
    const log = createLogger(sink);
    log(makeFields());

    const entry = (sink.write as ReturnType<typeof vi.fn>).mock.calls[0]![0] as ToolCallLogEntry;
    expect(entry.ts).toBe("2026-05-28T12:00:00.000Z");

    vi.useRealTimers();
  });

  it("forwards requestId (including null)", () => {
    const sink: LogSink = { write: vi.fn() };
    const log = createLogger(sink);
    log(makeFields({ requestId: null }));

    const entry = (sink.write as ReturnType<typeof vi.fn>).mock.calls[0]![0] as ToolCallLogEntry;
    expect(entry.requestId).toBeNull();
  });

  it("uses nullLogSink by default (no error thrown)", () => {
    // nullLogSink is a no-op; this verifies createLogger doesn't require a sink argument.
    const log = createLogger();
    expect(() => log(makeFields())).not.toThrow();
  });

  it("nullLogSink.write is a no-op", () => {
    // Should not throw for any input.
    expect(() => nullLogSink.write(makeFields() as unknown as ToolCallLogEntry)).not.toThrow();
  });

  it("consoleLogSink.write outputs JSON to console", () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const log = createLogger(consoleLogSink);
    log(makeFields({ toolName: "my_tool" }));

    expect(spy).toHaveBeenCalledOnce();
    const raw = spy.mock.calls[0]![0] as string;
    const parsed = JSON.parse(raw) as ToolCallLogEntry;
    expect(parsed.toolName).toBe("my_tool");
    expect(parsed.kind).toBe("tool_call");

    spy.mockRestore();
  });

  it("stamps service when configured, leaving it unset otherwise", () => {
    const sink: LogSink = { write: vi.fn() };
    const stamped = createLogger(sink, { service: "hugr-cloudflare" });
    stamped(makeFields());
    const entry = (sink.write as ReturnType<typeof vi.fn>).mock.calls[0]![0] as ToolCallLogEntry;
    expect(entry.service).toBe("hugr-cloudflare");

    // Default logger leaves service undefined (per-service log stream).
    const sink2: LogSink = { write: vi.fn() };
    createLogger(sink2)(makeFields());
    const entry2 = (sink2.write as ReturnType<typeof vi.fn>).mock.calls[0]![0] as ToolCallLogEntry;
    expect(entry2.service).toBeUndefined();
  });

  it("per-call service wins over the configured default", () => {
    const sink: LogSink = { write: vi.fn() };
    const log = createLogger(sink, { service: "default-svc" });
    log(makeFields({ service: "override-svc" }));
    const entry = (sink.write as ReturnType<typeof vi.fn>).mock.calls[0]![0] as ToolCallLogEntry;
    expect(entry.service).toBe("override-svc");
  });

  it("errorLevelMapper promotes the error path to level 'error'", () => {
    const sink: LogSink = { write: vi.fn() };
    const log = createLogger(sink, { levelMapper: errorLevelMapper });
    log(makeFields({ status: "error", errorCode: "provider_error" }));
    const entry = (sink.write as ReturnType<typeof vi.fn>).mock.calls[0]![0] as ToolCallLogEntry;
    expect(entry.level).toBe("error");

    // Success stays at info under the same mapper.
    log(makeFields({ status: "ok" }));
    const ok = (sink.write as ReturnType<typeof vi.fn>).mock.calls[1]![0] as ToolCallLogEntry;
    expect(ok.level).toBe("info");
  });

  it("level mappers classify status correctly in isolation", () => {
    expect(defaultLevelMapper(makeFields({ status: "ok" }))).toBe("info");
    expect(defaultLevelMapper(makeFields({ status: "error" }))).toBe("warn");
    expect(errorLevelMapper(makeFields({ status: "ok" }))).toBe("info");
    expect(errorLevelMapper(makeFields({ status: "error" }))).toBe("error");
  });
});
