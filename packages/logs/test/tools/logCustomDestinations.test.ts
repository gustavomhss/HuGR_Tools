import { describe, it, expect, vi } from "vitest";
import { logCustomDestinationsHandler } from "../../src/tools/logCustomDestinations.js";
import { createMockContext } from "./testHelpers.js";

describe("log_custom_destinations", () => {
  it("returns CSV with custom destinations", async () => {
    const ctx = createMockContext();
    (ctx.provider.listLogCustomDestinations as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          id: "dest-1",
          type: "custom_destination",
          attributes: {
            name: "Splunk Forward",
            type: "splunk_hec",
            query: "service:critical",
            enabled: true,
          },
        },
      ],
    });

    const result = await logCustomDestinationsHandler({ detail: "concise" }, ctx);

    expect(result.content).toContain("name,type,filter_query,enabled");
    expect(result.content).toContain("Splunk Forward");
    expect(result.hints).toContain("1 custom destinations configured");
  });

  it("handles empty destinations", async () => {
    const ctx = createMockContext();

    const result = await logCustomDestinationsHandler({ detail: "concise" }, ctx);

    expect(result.hints).toContain("0 custom destinations configured");
  });
});
