import { describe, it, expect, vi, afterEach } from "vitest";
import { macieSensitiveDataScanHandler } from "./handler.js";
vi.mock("@aws-sdk/client-macie2", () => ({ Macie2Client: vi.fn(function () {}), ListClassificationJobsCommand: vi.fn(function () {}) }));
function makeCtx() { return { provider: { detective: { send: vi.fn() }, fms: { send: vi.fn() }, macie: { send: vi.fn() }, sso: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any; }
describe("macieSensitiveDataScanHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it("returns classification jobs", async () => {
    const ctx = makeCtx();
    ctx.provider.macie.send.mockResolvedValueOnce({ items: [{ jobId: "job-1", name: "PII Scan", jobStatus: "COMPLETE", jobType: "SCHEDULED", createdAt: new Date("2026-01-01") }] });
    const result = await macieSensitiveDataScanHandler({}, ctx);
    expect(result.content).toContain("job-1");
    expect(result.content).toContain("PII Scan");
    expect(result.content).toContain("COMPLETE");
  });
  it("throws noDataError when no jobs exist", async () => {
    const ctx = makeCtx();
    ctx.provider.macie.send.mockResolvedValueOnce({ items: [] });
    await expect(macieSensitiveDataScanHandler({}, ctx)).rejects.toThrow("No data found");
  });
  it("filters by job status", async () => {
    const ctx = makeCtx();
    ctx.provider.macie.send.mockResolvedValueOnce({ items: [{ jobId: "job-2", name: "Active Scan", jobStatus: "RUNNING", jobType: "ONE_TIME", createdAt: new Date("2026-01-15") }] });
    const result = await macieSensitiveDataScanHandler({ job_status: "running" }, ctx);
    expect(result.content).toContain("RUNNING");
  });
});
