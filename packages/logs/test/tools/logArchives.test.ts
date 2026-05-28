import { describe, it, expect, vi } from "vitest";
import { logArchivesHandler } from "../../src/tools/logArchives.js";
import { createMockContext } from "./testHelpers.js";

describe("log_archives", () => {
  it("returns CSV with archive configuration", async () => {
    const ctx = createMockContext();
    (ctx.provider.getLogArchiveOrder as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { attributes: { archive_ids: ["arch-1", "arch-2"] } },
    });
    (ctx.provider.listLogArchives as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        {
          id: "arch-1",
          type: "archives",
          attributes: {
            name: "Main Archive",
            destination: { type: "s3" },
            query: "service:*",
            rehydration_tags: ["env:prod"],
            state: "ACTIVE",
          },
        },
        {
          id: "arch-2",
          type: "archives",
          attributes: {
            name: "Compliance",
            destination: { type: "gcs" },
            query: "source:audit",
            rehydration_tags: [],
            state: "ACTIVE",
          },
        },
      ],
    });

    const result = await logArchivesHandler({ detail: "concise" }, ctx);

    expect(result.content).toContain("name,destination_type,filter_query,rehydration_tags,state");
    expect(result.content).toContain("Main Archive");
    expect(result.content).toContain("s3");
    expect(result.hints).toContain("2 archives configured");
  });

  it("handles empty archives", async () => {
    const ctx = createMockContext();

    const result = await logArchivesHandler({ detail: "concise" }, ctx);

    expect(result.hints).toContain("0 archives configured");
  });

  it("reports destination type breakdown", async () => {
    const ctx = createMockContext();
    (ctx.provider.getLogArchiveOrder as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { attributes: { archive_ids: ["a1", "a2", "a3"] } },
    });
    (ctx.provider.listLogArchives as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        { id: "a1", type: "archives", attributes: { name: "Archive A", destination: { type: "s3" }, query: "", rehydration_tags: [], state: "ACTIVE" } },
        { id: "a2", type: "archives", attributes: { name: "Archive B", destination: { type: "s3" }, query: "", rehydration_tags: [], state: "ACTIVE" } },
        { id: "a3", type: "archives", attributes: { name: "Archive C", destination: { type: "gcs" }, query: "", rehydration_tags: [], state: "ACTIVE" } },
      ],
    });

    const result = await logArchivesHandler({ detail: "concise" }, ctx);

    expect(result.hints).toContain("3 archives configured");
    // Destination breakdown hint: "Destinations: s3(2), gcs(1)"
    const destHint = result.hints.find((h: string) => h.includes("Destinations:"));
    expect(destHint).toBeDefined();
    expect(destHint).toContain("s3(2)");
    expect(destHint).toContain("gcs(1)");
  });

  it("calls both getLogArchiveOrder and listLogArchives", async () => {
    const ctx = createMockContext();

    await logArchivesHandler({ detail: "concise" }, ctx);

    expect(ctx.provider.getLogArchiveOrder).toHaveBeenCalledTimes(1);
    expect(ctx.provider.listLogArchives).toHaveBeenCalledTimes(1);
  });
});
