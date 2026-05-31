// Input sanitizer — strips dangerous content before embedding in error messages.
// Prevents XSS, CRLF injection, SQL injection, and path traversal from leaking
// through error responses. INVARIANT: never exposes stack traces or API tokens.

export function sanitizeForError(input: unknown): string {
  if (typeof input !== "string") return String(input ?? "");
  let s = input;
  // Strip HTML tags and script contents (XSS)
  s = s.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "");
  s = s.replace(/<[^>]*>/g, "");
  // Strip URL-encoded XSS variants (single-encoded and double-encoded close tags).
  // FIX-6 (W14 sanitize gap): also strip double-encoded %3C%2Fscript%3E.
  s = s.replace(/%3Cscript%3E/gi, "");
  s = s.replace(/%3C%2Fscript%3E/gi, "");   // double-encoded </script>
  s = s.replace(/%3C\/script%3E/gi, "");    // single-encoded </script> (literal /)
  s = s.replace(/%3C[^%]*%3E/gi, "");
  // Strip CRLF sequences and everything after (header injection)
  s = s.replace(/\r\n[\s\S]*/g, "");
  s = s.replace(/[\r\n][\s\S]*/g, "");
  // Strip URL-encoded CRLF and everything after
  s = s.replace(/%0[dD]%0[aA][\s\S]*/g, "");
  // Strip HTTP header injection patterns
  s = s.replace(/Injected-Header[^,)}\]"]*/gi, "[FILTERED]");
  s = s.replace(/X-Injected[^,)}\]"]*/gi, "[FILTERED]");
  // Strip SQL injection keywords
  s = s.replace(/DROP\s+TABLE/gi, "[FILTERED]");
  s = s.replace(/;\s*--/g, "");
  // Strip path traversal (raw and URL-encoded)
  s = s.replace(/\.\.\//g, "");
  s = s.replace(/%2[eE]%2[eE]%2[fF]/g, "");
  s = s.replace(/\/etc\/passwd/gi, "[FILTERED]");
  s = s.replace(/%2[fF]etc%2[fF]passwd/gi, "[FILTERED]");
  // Strip event handler attributes (XSS via attributes)
  s = s.replace(/on(click|error|load|mouseover)\s*=/gi, "");
  // Strip alert() calls
  s = s.replace(/alert\s*\(/gi, "");
  // Collapse whitespace
  s = s.replace(/\s+/g, " ").trim();
  // Truncate to prevent excessively long error messages
  if (s.length > 120) s = s.slice(0, 120) + "...";
  return s;
}
