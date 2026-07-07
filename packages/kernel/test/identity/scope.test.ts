import { describe, it, expect } from "vitest";
import { scopeGranted, missingScopes } from "../../src/identity/scope.js";

const set = (...xs: string[]) => new Set(xs);

describe("scopeGranted", () => {
  it("exact match satisfies", () => {
    expect(scopeGranted(set("hugr:toolkits:read"), "hugr:toolkits:read")).toBe(true);
  });

  it("absent exact scope is not satisfied", () => {
    expect(scopeGranted(set("hugr:toolkits:read"), "hugr:toolkits:premium")).toBe(false);
  });

  it("a lone global '*' grants NOTHING (F2: no superuser via a smuggled scope)", () => {
    // Deliberate: `*` is never issued by the scope policy, so honoring it would only
    // be an amplification vector for a bearer that smuggled it in. It must not match.
    expect(scopeGranted(set("*"), "hugr:toolkits:provider:aws")).toBe(false);
    expect(scopeGranted(set("*"), "hugr:toolkits:read")).toBe(false);
    // A real grant must name the prefix wildcard or the exact scope.
    expect(scopeGranted(set("*", "hugr:toolkits:read"), "hugr:toolkits:read")).toBe(true);
  });

  it("a prefix wildcard covers a concrete child scope", () => {
    // The introspection provider grants `provider:*` for paid plans; a tool requires `provider:aws`.
    expect(scopeGranted(set("hugr:toolkits:provider:*"), "hugr:toolkits:provider:aws")).toBe(true);
    expect(scopeGranted(set("hugr:toolkits:provider:*"), "hugr:toolkits:provider:datadog")).toBe(true);
  });

  it("a prefix wildcard covers deeper descendants", () => {
    expect(scopeGranted(set("hugr:toolkits:*"), "hugr:toolkits:provider:aws")).toBe(true);
    expect(scopeGranted(set("a:*"), "a:b:c:d")).toBe(true);
  });

  it("a prefix wildcard does NOT match a different branch", () => {
    expect(scopeGranted(set("hugr:toolkits:provider:*"), "hugr:toolkits:premium")).toBe(false);
  });

  it("wildcards only match at segment boundaries (no partial-segment match)", () => {
    // `a:b:*` must not satisfy `a:bc` — `b` is not a full segment of `bc`.
    expect(scopeGranted(set("a:b:*"), "a:bc")).toBe(false);
    expect(scopeGranted(set("hugr:toolkits:provider:*"), "hugr:toolkits:providerX")).toBe(false);
  });

  it("a bare wildcard token without a prefix does not leak", () => {
    // ":*" or a stray "*" mid-set still only grants via the documented rules.
    expect(scopeGranted(set("hugr:*"), "other:thing")).toBe(false);
  });

  it("empty granted set satisfies nothing", () => {
    expect(scopeGranted(set(), "hugr:toolkits:read")).toBe(false);
  });
});

describe("missingScopes", () => {
  it("returns [] when all required are granted (mix of exact + wildcard)", () => {
    const granted = set("hugr:toolkits:read", "hugr:toolkits:premium", "hugr:toolkits:provider:*");
    expect(
      missingScopes(granted, ["hugr:toolkits:read", "hugr:toolkits:premium", "hugr:toolkits:provider:aws"]),
    ).toEqual([]);
  });

  it("lists exactly the unsatisfied required scopes", () => {
    const granted = set("hugr:toolkits:read");
    expect(
      missingScopes(granted, ["hugr:toolkits:read", "hugr:toolkits:premium", "hugr:toolkits:provider:aws"]),
    ).toEqual(["hugr:toolkits:premium", "hugr:toolkits:provider:aws"]);
  });

  it("a paid the introspection provider user (read+premium+provider:*) covers a premium provider tool", () => {
    // End-to-end of the §4 mapping: this is the scope set scopesForPlan() derives for a paid plan.
    const paid = set("hugr:toolkits:read", "hugr:toolkits:premium", "hugr:toolkits:provider:*");
    expect(missingScopes(paid, ["hugr:toolkits:read", "hugr:toolkits:provider:cloudflare", "hugr:toolkits:premium"])).toEqual([]);
  });

  it("a free user (read only) is denied a premium/provider tool", () => {
    const free = set("hugr:toolkits:read");
    expect(missingScopes(free, ["hugr:toolkits:read", "hugr:toolkits:provider:aws"])).toEqual([
      "hugr:toolkits:provider:aws",
    ]);
  });
});
