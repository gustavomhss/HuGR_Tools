import { describe, it, expect } from "vitest";
import { sanitizeForError } from "../../src/formatter/sanitize.js";

// ============================================================
// sanitizeForError — comprehensive coverage of every redaction
// rule defined in sanitize.ts (closes F-MUT-01)
// ============================================================

describe("sanitizeForError — type coercion", () => {
  it("returns empty string for null", () => {
    expect(sanitizeForError(null)).toBe("");
  });

  it("returns empty string for undefined", () => {
    expect(sanitizeForError(undefined)).toBe("");
  });

  it("coerces number to string", () => {
    expect(sanitizeForError(42)).toBe("42");
  });

  it("coerces boolean to string", () => {
    expect(sanitizeForError(true)).toBe("true");
  });

  it("coerces object to string via String()", () => {
    expect(sanitizeForError({ x: 1 })).toBe("[object Object]");
  });

  it("coerces array to string via String()", () => {
    expect(sanitizeForError([1, 2, 3])).toBe("1,2,3");
  });
});

describe("sanitizeForError — happy path (clean input passes through)", () => {
  it("returns a plain message unchanged", () => {
    expect(sanitizeForError("something went wrong")).toBe("something went wrong");
  });

  it("returns an empty string unchanged", () => {
    expect(sanitizeForError("")).toBe("");
  });

  it("collapses multiple spaces into one", () => {
    // Whitespace collapsing is applied even on clean input
    const result = sanitizeForError("hello   world");
    expect(result).toBe("hello world");
  });

  it("trims leading and trailing whitespace", () => {
    expect(sanitizeForError("  hello  ")).toBe("hello");
  });
});

describe("sanitizeForError — XSS / HTML stripping", () => {
  it("strips <script> tags and their contents", () => {
    const input = "text <script>alert('xss')</script> end";
    expect(sanitizeForError(input)).not.toContain("<script>");
    expect(sanitizeForError(input)).not.toContain("alert");
  });

  it("strips arbitrary HTML tags", () => {
    const result = sanitizeForError("<b>bold</b> and <i>italic</i>");
    expect(result).not.toContain("<b>");
    expect(result).not.toContain("<i>");
    expect(result).toContain("bold");
    expect(result).toContain("italic");
  });

  it("strips URL-encoded <script> (%3Cscript%3E)", () => {
    const result = sanitizeForError("%3Cscript%3E");
    expect(result).not.toContain("%3Cscript%3E");
    expect(result).not.toContain("%3cscript%3e");
  });

  it("strips URL-encoded </script> (%3C/script%3E — literal forward slash form)", () => {
    const result = sanitizeForError("%3C/script%3E");
    expect(result).not.toContain("%3C/script%3E");
  });

  it("strips double-encoded </script> (%3C%2Fscript%3E — FIX-6, W14 sanitize gap)", () => {
    // FIX-6: %3C%2Fscript%3E is the fully URL-encoded form of </script>.
    // Previously a known gap (F-MUT-01 notes); now fixed.
    const result = sanitizeForError("%3C%2Fscript%3E");
    expect(result).not.toContain("%3C%2Fscript%3E");
  });

  it("strips double-encoded </script> in a realistic payload", () => {
    const payload = "safe text %3C%2Fscript%3E more text";
    const result = sanitizeForError(payload);
    expect(result).not.toContain("%3C%2Fscript%3E");
    expect(result).toContain("safe text");
    expect(result).toContain("more text");
  });

  it("strips generic URL-encoded tags (%3C...%3E)", () => {
    const result = sanitizeForError("%3Cimg%3E");
    expect(result).not.toContain("%3C");
  });

  it("strips inline event handlers (onclick=)", () => {
    const result = sanitizeForError('onclick="evil()"');
    expect(result).not.toContain("onclick=");
  });

  it("strips onerror= attribute", () => {
    const result = sanitizeForError("onerror=badFn()");
    expect(result).not.toContain("onerror=");
  });

  it("strips onload= attribute", () => {
    const result = sanitizeForError("onload=init()");
    expect(result).not.toContain("onload=");
  });

  it("strips onmouseover= attribute", () => {
    const result = sanitizeForError("onmouseover=spy()");
    expect(result).not.toContain("onmouseover=");
  });

  it("strips alert() calls", () => {
    const result = sanitizeForError("alert(document.cookie)");
    expect(result).not.toContain("alert(");
  });
});

describe("sanitizeForError — CRLF / header injection", () => {
  it("strips CRLF sequence and everything after it", () => {
    const result = sanitizeForError("msg\r\nInjected: value");
    expect(result).not.toContain("\r\n");
    expect(result).not.toContain("Injected:");
  });

  it("strips lone LF and everything after it", () => {
    const result = sanitizeForError("msg\nInjected: value");
    expect(result).not.toContain("\n");
    expect(result).not.toContain("Injected:");
  });

  it("strips lone CR and everything after it", () => {
    const result = sanitizeForError("msg\rInjected: value");
    expect(result).not.toContain("Injected:");
  });

  it("strips URL-encoded CRLF (%0d%0a) and everything after it", () => {
    const result = sanitizeForError("msg%0d%0aInjected: value");
    expect(result).not.toContain("Injected:");
  });

  it("strips Injected-Header pattern", () => {
    const result = sanitizeForError("Injected-Header: evil");
    expect(result).toContain("[FILTERED]");
    expect(result).not.toContain("evil");
  });

  it("strips X-Injected header pattern", () => {
    const result = sanitizeForError("X-Injected: evil");
    expect(result).toContain("[FILTERED]");
  });
});

describe("sanitizeForError — SQL injection", () => {
  it("strips DROP TABLE keyword (uppercase)", () => {
    const result = sanitizeForError("DROP TABLE users");
    expect(result).toContain("[FILTERED]");
    expect(result).not.toContain("DROP TABLE");
  });

  it("strips DROP TABLE keyword (mixed case)", () => {
    const result = sanitizeForError("drop table accounts");
    expect(result).toContain("[FILTERED]");
  });

  it("strips semicolon-comment SQL terminator (; --)", () => {
    const result = sanitizeForError("1; -- comment");
    expect(result).not.toContain("; --");
  });
});

describe("sanitizeForError — path traversal", () => {
  it("strips ../ path traversal sequences", () => {
    const result = sanitizeForError("../../etc/shadow");
    expect(result).not.toContain("../");
  });

  it("strips URL-encoded path traversal (%2e%2e%2f)", () => {
    const result = sanitizeForError("%2e%2e%2f");
    expect(result).not.toContain("%2e%2e%2f");
  });

  it("strips /etc/passwd", () => {
    const result = sanitizeForError("/etc/passwd");
    expect(result).toContain("[FILTERED]");
    expect(result).not.toContain("/etc/passwd");
  });

  it("strips URL-encoded /etc/passwd", () => {
    const result = sanitizeForError("%2fetc%2fpasswd");
    expect(result).toContain("[FILTERED]");
  });
});

describe("sanitizeForError — truncation", () => {
  it("truncates strings longer than 120 chars with ellipsis", () => {
    const long = "a".repeat(200);
    const result = sanitizeForError(long);
    expect(result.length).toBeLessThanOrEqual(124); // 120 + "..."
    expect(result.endsWith("...")).toBe(true);
  });

  it("does not truncate strings of exactly 120 chars", () => {
    const exactly = "a".repeat(120);
    const result = sanitizeForError(exactly);
    expect(result).toBe(exactly);
    expect(result.endsWith("...")).toBe(false);
  });

  it("does not truncate strings shorter than 120 chars", () => {
    const short = "a".repeat(50);
    const result = sanitizeForError(short);
    expect(result).toBe(short);
  });
});

describe("sanitizeForError — multiple occurrences in one string", () => {
  it("strips all occurrences of ../ in the same string", () => {
    const result = sanitizeForError("../../a/../b/../../c");
    expect(result).not.toContain("../");
  });

  it("strips both a script tag and a SQL injection in the same string", () => {
    const result = sanitizeForError("<script>x</script> DROP TABLE users");
    expect(result).not.toContain("<script>");
    expect(result).not.toContain("DROP TABLE");
  });
});

describe("sanitizeForError — combined / real-world payloads", () => {
  it("neutralises a realistic XSS payload", () => {
    const payload = '<img src=x onerror=alert(1)>';
    const result = sanitizeForError(payload);
    expect(result).not.toContain("<img");
    expect(result).not.toContain("onerror=");
    expect(result).not.toContain("alert(");
  });

  it("neutralises a realistic header-injection payload", () => {
    const payload = "ok\r\nSet-Cookie: session=evil; Path=/";
    const result = sanitizeForError(payload);
    expect(result).toBe("ok");
  });

  it("neutralises a realistic path traversal payload", () => {
    const payload = "file=/var/www/../../etc/passwd";
    const result = sanitizeForError(payload);
    expect(result).not.toContain("../");
    expect(result).not.toContain("/etc/passwd");
  });
});
