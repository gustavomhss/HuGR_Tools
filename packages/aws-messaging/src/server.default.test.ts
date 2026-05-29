import { describe, it, expect } from "vitest";
import cfWorker from "./server.js";

describe("CF Worker default export", () => {
  it("default export exposes fetch handler", () => {
    expect(cfWorker).toBeDefined();
    expect(typeof cfWorker.fetch).toBe("function");
  });
});
