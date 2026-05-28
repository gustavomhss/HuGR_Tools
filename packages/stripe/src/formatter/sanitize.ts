// Output sanitizer — strips dangerous characters and truncates.
// Applied to any user-supplied value before interpolation into error messages or output content.
// Fixes INV-S005 (never expose unsanitized user input in output).

// SQL keywords that should never appear verbatim from user input
const SQL_KEYWORDS = /\b(DROP|ALTER|DELETE|INSERT|UPDATE|TRUNCATE|EXEC|EXECUTE|UNION|SELECT)\s+(TABLE|DATABASE|INDEX|FROM|INTO|SET)\b/gi;

/**
 * Sanitize a value for safe inclusion in error messages and output content.
 *
 * Defense-in-depth approach:
 * 1. Truncates at first CR/LF — prevents CRLF header injection (discards injected content)
 * 2. Strips null bytes — prevents null-byte injection
 * 3. Removes path traversal sequences (../)
 * 4. Strips SQL injection patterns (DROP TABLE, etc.)
 * 5. Allows only safe characters (alphanumeric, common punctuation) — blocks XSS, code injection
 * 6. Collapses multiple spaces — cleans up after removals
 * 7. Truncates to 200 chars — prevents log/output flooding
 */
export function sanitizeForOutput(input: unknown): string {
  if (input === null || input === undefined) return "";
  const str = String(input);
  // 1. Truncate at first CR or LF — everything after is potential CRLF injection payload
  const firstCrlf = str.search(/[\r\n]/);
  const noCrlf = firstCrlf >= 0 ? str.slice(0, firstCrlf) : str;
  return noCrlf
    // 1b. Also truncate at literal \r\n sequences (escaped CRLF from upstream APIs like Stripe)
    .replace(/\\r\\n[\s\S]*/g, "")
    .replace(/\\r[\s\S]*/g, "")
    .replace(/\\n[\s\S]*/g, "")
    // 2. Strip null bytes
    .replace(/\x00/g, "")
    // 3. Remove path traversal sequences
    .replace(/\.\.\//g, "")
    // 4. Strip SQL injection patterns
    .replace(SQL_KEYWORDS, "[FILTERED]")
    // 4b. Strip unicode escape sequences (e.g., \u003C from Stripe API error responses)
    .replace(/\\u[0-9a-fA-F]{4}/g, "")
    // 5. Allow only safe characters: letters, digits, space, hyphen, underscore, dot, colon, @, comma, =, /, #, +
    //    This strips: < > ( ) { } ` ' " ; ! | \ & ^ ~ $ % * ? [ ] and other special chars
    .replace(/[^a-zA-Z0-9 \-_.:@,=\/#+]/g, "")
    // 6. Collapse multiple spaces
    .replace(/  +/g, " ")
    .trim()
    // 7. Truncate
    .slice(0, 200);
}

/**
 * Sanitize each segment of an API path to prevent injection via URL path parameters.
 * Strips CRLF, null bytes, HTML tags, and other dangerous characters from each segment
 * while preserving the path structure (slashes between segments).
 *
 * This prevents the API from reflecting unsanitized user input in error responses.
 */
export function sanitizePathSegments(path: string): string {
  return path
    .split("/")
    .map((segment) => {
      if (segment === "") return segment; // preserve leading/trailing/consecutive slashes
      return segment
        // Strip null bytes
        .replace(/\x00/g, "")
        // Strip CRLF (truncate at first occurrence)
        .replace(/[\r\n][\s\S]*/g, "")
        // Strip HTML tags
        .replace(/[<>]/g, "")
        // Strip path traversal
        .replace(/\.\./g, "")
        // Strip SQL injection characters
        .replace(/[;'"]/g, "")
        // Limit segment length (prevents URL overflow)
        .slice(0, 128);
    })
    .join("/");
}
