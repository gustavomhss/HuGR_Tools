// GoTrueAdminClient — adapter around @hugr/kernel's BaseHttpClient.
// Auth: service_role key via apikey + Authorization headers.
// Base URL: https://{projectRef}.supabase.co/auth/v1
// Handlers call ctx.provider.gotrue?.get(path, params?) — legacy 2-arg signature.

import { BaseHttpClient, type RequestOptions } from "@hugr/kernel/http";
import { ToolExecutionError, sanitizeForError } from "@hugr/kernel/formatter";

// === Config ===

export interface GoTrueAdminClientConfig {
  projectRef: string;
  serviceRoleKey: string;
}

// === Client ===

export class GoTrueAdminClient extends BaseHttpClient {
  constructor(config: GoTrueAdminClientConfig) {
    if (!config.projectRef || config.projectRef.length < 5) {
      throw new ToolExecutionError(
        "auth_failed",
        "Invalid projectRef: expected a valid Supabase project reference.",
        "Check that SUPABASE_PROJECT_REF is set correctly.",
      );
    }
    if (!config.serviceRoleKey || config.serviceRoleKey.length < 10) {
      throw new ToolExecutionError(
        "auth_failed",
        "Invalid serviceRoleKey: expected a valid Supabase service_role key.",
        "Check that SUPABASE_SERVICE_ROLE_KEY is set correctly.",
      );
    }
    super({
      baseUrl: `https://${config.projectRef}.supabase.co/auth/v1`,
      headers: {
        "apikey": config.serviceRoleKey,
        "Authorization": `Bearer ${config.serviceRoleKey}`,
        "Content-Type": "application/json",
      },
    });
  }

  // Legacy signature: get(path, params?) — bridges to BaseHttpClient get(path, opts?)
  async get<T>(path: string, params?: Record<string, string>): Promise<T> {
    const opts: RequestOptions | undefined = params
      ? { query: params as Record<string, string | undefined> }
      : undefined;
    return this.parseGoTrueError(() => super.get<T>(path, opts), "GET", path);
  }

  async post<T>(path: string, body?: Record<string, unknown>, params?: Record<string, string>): Promise<T> {
    const opts: RequestOptions = {
      body,
      query: params as Record<string, string | undefined> | undefined,
    };
    return this.parseGoTrueError(() => super.post<T>(path, opts), "POST", path);
  }

  async put<T>(path: string, body?: Record<string, unknown>, params?: Record<string, string>): Promise<T> {
    const opts: RequestOptions = {
      body,
      query: params as Record<string, string | undefined> | undefined,
    };
    return this.parseGoTrueError(() => super.put<T>(path, opts), "PUT", path);
  }

  async delete<T>(path: string, params?: Record<string, string>): Promise<T> {
    const opts: RequestOptions | undefined = params
      ? { query: params as Record<string, string | undefined> }
      : undefined;
    return this.parseGoTrueError(() => super.delete<T>(path, opts), "DELETE", path);
  }

  private async parseGoTrueError<T>(fn: () => Promise<T>, method: string, path: string): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof ToolExecutionError) throw error;
      const msg = error instanceof Error ? error.message : String(error);
      const safePath = sanitizeForError(path);
      const safeMsg = sanitizeForError(msg);
      throw new ToolExecutionError(
        "provider_error",
        `GoTrue Admin API error: ${safeMsg} (${method} ${safePath})`,
        "Check SUPABASE_PROJECT_REF and SUPABASE_SERVICE_ROLE_KEY. Verify connectivity to the Supabase project.",
      );
    }
  }
}
