/**
 * Escape a user-supplied string for safe use as a Datadog search DSL VALUE.
 *
 * DD search DSL treats these characters as syntax: `:` `+` `-` `=` `&&` `||`
 * `!` `(` `)` `{` `}` `[` `]` `^` `"` `~` `*` `?` `\` `/` and whitespace.
 *
 * Strategy: wrap in double quotes + escape embedded quotes and backslashes.
 * This treats the value as a literal phrase, preventing operator injection.
 *
 * Example:
 *   escapeQueryValue('error OR debug') → '"error OR debug"'
 *   escapeQueryValue('foo "bar" baz')  → '"foo \\"bar\\" baz"'
 */
export function escapeQueryValue(value: string): string {
  if (typeof value !== "string") return '""';
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/**
 * Escape a user-supplied filter expression for inclusion in a DD query.
 *
 * If caller wants to use DSL operators intentionally (e.g. `service:foo`),
 * they should construct via a builder. This helper assumes the whole string
 * is a literal value the user wants to search for.
 */
export function escapeQueryFilter(query: string): string {
  return escapeQueryValue(query);
}
