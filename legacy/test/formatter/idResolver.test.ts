import { describe, it, expect } from "vitest";
import { IdResolver } from "../../src/formatter/idResolver.js";

const UUID_1 = "a1b2c3d4-e5f6-7890-abcd-ef1234567890";
const UUID_2 = "11111111-2222-3333-4444-555555555555";
const UUID_3 = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

describe("IdResolver", () => {
  describe("register and resolve", () => {
    it("resolves a registered UUID to its name", () => {
      const resolver = new IdResolver();
      resolver.register(UUID_1, "web-api");
      expect(resolver.resolve(UUID_1)).toBe("web-api");
    });

    it("is case-insensitive for UUIDs", () => {
      const resolver = new IdResolver();
      resolver.register(UUID_1.toUpperCase(), "web-api");
      expect(resolver.resolve(UUID_1.toLowerCase())).toBe("web-api");
    });

    it("abbreviates unregistered UUIDs to first 8 chars", () => {
      const resolver = new IdResolver();
      expect(resolver.resolve(UUID_1)).toBe("a1b2c3d4...");
    });

    it("returns non-UUID strings unchanged", () => {
      const resolver = new IdResolver();
      expect(resolver.resolve("web-api")).toBe("web-api");
      expect(resolver.resolve("not-a-uuid")).toBe("not-a-uuid");
      expect(resolver.resolve("12345")).toBe("12345");
    });

    it("overwrites previous registration for same UUID", () => {
      const resolver = new IdResolver();
      resolver.register(UUID_1, "old-name");
      resolver.register(UUID_1, "new-name");
      expect(resolver.resolve(UUID_1)).toBe("new-name");
    });
  });

  describe("registerBatch", () => {
    it("registers multiple UUID→name mappings", () => {
      const resolver = new IdResolver();
      resolver.registerBatch([
        { id: UUID_1, name: "service-a" },
        { id: UUID_2, name: "service-b" },
      ]);
      expect(resolver.resolve(UUID_1)).toBe("service-a");
      expect(resolver.resolve(UUID_2)).toBe("service-b");
    });
  });

  describe("resolveInText", () => {
    it("replaces registered UUIDs in text with their names", () => {
      const resolver = new IdResolver();
      resolver.register(UUID_1, "web-api");
      const text = `Service ${UUID_1} is down`;
      expect(resolver.resolveInText(text)).toBe("Service web-api is down");
    });

    it("handles multiple UUIDs in the same text", () => {
      const resolver = new IdResolver();
      resolver.register(UUID_1, "web-api");
      resolver.register(UUID_2, "auth-svc");
      const text = `${UUID_1} calls ${UUID_2}`;
      expect(resolver.resolveInText(text)).toBe("web-api calls auth-svc");
    });

    it("abbreviates unregistered UUIDs in text", () => {
      const resolver = new IdResolver();
      const text = `Unknown service ${UUID_3}`;
      expect(resolver.resolveInText(text)).toBe("Unknown service aaaaaaaa...");
    });

    it("leaves text without UUIDs unchanged", () => {
      const resolver = new IdResolver();
      const text = "No UUIDs here, just text.";
      expect(resolver.resolveInText(text)).toBe(text);
    });

    it("handles mixed registered and unregistered UUIDs", () => {
      const resolver = new IdResolver();
      resolver.register(UUID_1, "known-svc");
      const text = `${UUID_1} and ${UUID_2}`;
      expect(resolver.resolveInText(text)).toBe("known-svc and 11111111...");
    });

    it("handles UUIDs in uppercase within text", () => {
      const resolver = new IdResolver();
      resolver.register(UUID_1, "web-api");
      const text = `Service ${UUID_1.toUpperCase()} is running`;
      expect(resolver.resolveInText(text)).toBe("Service web-api is running");
    });
  });

  describe("abbreviateUUID (via resolve)", () => {
    it("abbreviates to first 8 chars plus '...'", () => {
      const resolver = new IdResolver();
      // UUID starts with "a1b2c3d4"
      const result = resolver.resolve(UUID_1);
      expect(result).toBe("a1b2c3d4...");
      expect(result).toHaveLength(11); // 8 chars + "..."
    });

    it("abbreviates different UUIDs to different prefixes", () => {
      const resolver = new IdResolver();
      expect(resolver.resolve(UUID_1)).toBe("a1b2c3d4...");
      expect(resolver.resolve(UUID_2)).toBe("11111111...");
      expect(resolver.resolve(UUID_3)).toBe("aaaaaaaa...");
    });
  });

  describe("clear", () => {
    it("removes all registered mappings", () => {
      const resolver = new IdResolver();
      resolver.register(UUID_1, "web-api");
      expect(resolver.resolve(UUID_1)).toBe("web-api");
      resolver.clear();
      expect(resolver.resolve(UUID_1)).toBe("a1b2c3d4...");
    });

    it("resets size to 0", () => {
      const resolver = new IdResolver();
      resolver.register(UUID_1, "a");
      resolver.register(UUID_2, "b");
      expect(resolver.size).toBe(2);
      resolver.clear();
      expect(resolver.size).toBe(0);
    });
  });

  describe("size", () => {
    it("returns 0 for a new resolver", () => {
      const resolver = new IdResolver();
      expect(resolver.size).toBe(0);
    });

    it("increments with each unique registration", () => {
      const resolver = new IdResolver();
      resolver.register(UUID_1, "a");
      expect(resolver.size).toBe(1);
      resolver.register(UUID_2, "b");
      expect(resolver.size).toBe(2);
    });

    it("does not increment for duplicate UUIDs", () => {
      const resolver = new IdResolver();
      resolver.register(UUID_1, "a");
      resolver.register(UUID_1, "b");
      expect(resolver.size).toBe(1);
    });
  });
});
