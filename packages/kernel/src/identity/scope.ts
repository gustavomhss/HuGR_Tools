// Scope authorization — does a caller's granted scope set satisfy a required scope?
//
// Default semantics are exact subset (a required scope must be present verbatim),
// but we also honor a **hierarchical wildcard** so an issuer can grant a whole
// branch with one entry. This is the convention the the introspection provider auth integration
// uses: a paid plan carries `hugr:toolkits:provider:*`, which covers every
// concrete `hugr:toolkits:provider:<x>` a tool requires — instead of enumerating
// all providers in the token. See docs/handoff/INTROSPECT_AUTH_INTEGRATION.md §4
// and docs/architecture/AUTH_PROD.md.
//
// Rules:
//   - exact: a granted scope equal to the required scope satisfies it.
//   - prefix wildcard: a granted scope `a:b:*` satisfies any required scope under
//     that prefix — `a:b:c`, `a:b:c:d`, etc. Checked at every prefix boundary, so
//     `a:*` also covers `a:b:c`. Wildcards only match at `:` segment boundaries,
//     so `a:b:*` does NOT satisfy `a:bc` (no partial-segment matches).
//   - NO global `*`: a bare `*` grants nothing (F2 hardening). Nothing legitimate
//     issues `*`, so honoring it would only amplify a smuggled scope to superuser.

/**
 * Returns true when `granted` (the caller's scope set) authorizes `required`.
 * Supports exact match and hierarchical `prefix:*` wildcards.
 *
 * Deliberately NO global `*` superuser: a lone `*` grants nothing. Nothing
 * legitimate ever issues `*` (the scope policy derives `prefix:*` wildcards like
 * `hugr:toolkits:provider:*`, never a bare `*`), so honoring `*` would only be an
 * amplification vector — a bearer that smuggled a `*` scope (e.g. via a leaked
 * local-verify signing key) would jump from "some access" to "all access". Closing
 * it here makes the gate the single chokepoint regardless of which auth mode ran.
 * See AUTH_PROD.md (F2 hardening) and identity/hugr-auth.ts (scopes are HuGR-derived
 * from plan, never taken from the token).
 */
export function scopeGranted(granted: ReadonlySet<string>, required: string): boolean {
  if (granted.has(required)) return true;
  // Walk each prefix boundary: for "a:b:c" test "a:b:*" then "a:*".
  let prefix = required;
  for (let cut = prefix.lastIndexOf(":"); cut !== -1; cut = prefix.lastIndexOf(":")) {
    prefix = prefix.slice(0, cut);
    if (granted.has(`${prefix}:*`)) return true;
  }
  return false;
}

/**
 * Returns the subset of `required` scopes NOT satisfied by `granted`. Empty array
 * means the caller is fully authorized. Mirrors the call site's "missing scopes"
 * error reporting.
 */
export function missingScopes(granted: ReadonlySet<string>, required: readonly string[]): string[] {
  return required.filter((s) => !scopeGranted(granted, s));
}
