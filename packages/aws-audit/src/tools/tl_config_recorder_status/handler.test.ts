import { describe, it, expect, vi, afterEach } from "vitest";
import { configRecorderStatusHandler } from "./handler.js";

vi.mock("@aws-sdk/client-config-service", () => ({
  ConfigServiceClient: vi.fn(function () {}),
  DescribeConfigurationRecordersCommand: vi.fn(function () {}),
  DescribeConfigurationRecorderStatusCommand: vi.fn(function () {}),
}));

function makeCtx() { return { provider: { cloudtrail: { send: vi.fn() }, config: { send: vi.fn() } }, user: { id: "test", tier: "enterprise" } } as any; }

describe("configRecorderStatusHandler", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("returns recorder status", async () => {
    const ctx = makeCtx();
    ctx.provider.config.send
      .mockResolvedValueOnce({ ConfigurationRecorders: [{ name: "default", recordingGroup: { allSupported: true, includeGlobalResourceTypes: true } }] })
      .mockResolvedValueOnce({ ConfigurationRecordersStatus: [{ name: "default", recording: true, lastStatus: "SUCCESS" }] });
    const result = await configRecorderStatusHandler({}, ctx);
    expect(result.content).toContain("default");
    expect(result.content).toContain("YES");
  });
});
