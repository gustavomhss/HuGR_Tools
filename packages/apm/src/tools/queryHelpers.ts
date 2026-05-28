// Datadog query value escaping utility
// Prevents query-language injection when user-provided strings
// are interpolated into Datadog search query syntax.

/**
 * Escapes a value for safe interpolation into Datadog query syntax.
 * Wraps in double quotes if the value contains metacharacters
 * (spaces, colons, parens, brackets, quotes, backslashes, wildcards).
 * Simple alphanumeric/hyphen/dot values pass through unquoted.
 */
export function escapeQueryValue(value: string): string {
  if (/[\s:()[\]"\\*?{}]/.test(value)) {
    const escaped = value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    return `"${escaped}"`;
  }
  return value;
}
