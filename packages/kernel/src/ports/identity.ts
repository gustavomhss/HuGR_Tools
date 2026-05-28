// Identity port — abstract interface injected by the host.
// The kernel consumes User; it does not validate tokens or talk to auth backends.

export type Plan = "free" | "pro" | "team" | "enterprise";

export interface User {
  id: string;
  plan: Plan;
  scopes: string[];
  extras?: Record<string, unknown>;
}

export interface IdentityProvider {
  /**
   * Authenticate the inbound request and return a User.
   * Must throw ToolExecutionError("auth_missing" | "auth_invalid") on failure.
   */
  authenticate(request: Request, env: Record<string, unknown>): User | Promise<User>;
}
