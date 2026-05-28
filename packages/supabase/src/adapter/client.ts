// SupabaseManagementClient — adapter around @hugr/kernel's BaseHttpClient.
// Supabase Management API returns raw JSON (no envelope).
// Handlers call ctx.provider.supabase.get(path, params?) — legacy 2-arg signature.
// Overrides bridge that signature to BaseHttpClient's RequestOptions shape.

import { BaseHttpClient, type RequestOptions } from "@hugr/kernel/http";
import { ToolExecutionError, sanitizeForError } from "@hugr/kernel/formatter";

export const SB_API_BASE = "https://api.supabase.com";

// === Config ===

export interface SupabaseManagementClientConfig {
  apiToken: string;
  apiBase?: string;
}

// === Client ===

export class SupabaseManagementClient extends BaseHttpClient {
  constructor(config: SupabaseManagementClientConfig) {
    if (!config.apiToken || config.apiToken.length < 10) {
      throw new ToolExecutionError(
        "auth_failed",
        "Invalid SUPABASE_ACCESS_TOKEN: expected a valid access token.",
        "Check that SUPABASE_ACCESS_TOKEN is set and contains a valid token.",
      );
    }
    super({
      baseUrl: config.apiBase ?? SB_API_BASE,
      headers: {
        Authorization: `Bearer ${config.apiToken}`,
        "Content-Type": "application/json",
      },
    });
  }

  // Legacy signature: get(path, params?) — bridges to BaseHttpClient get(path, opts?)
  async get<T>(path: string, params?: Record<string, string>): Promise<T> {
    const opts: RequestOptions | undefined = params
      ? { query: params as Record<string, string | undefined> }
      : undefined;
    return this.parseSupabaseError(() => super.get<T>(path, opts), "GET", path);
  }

  async post<T>(path: string, body?: Record<string, unknown>, params?: Record<string, string>): Promise<T> {
    const opts: RequestOptions = {
      body,
      query: params as Record<string, string | undefined> | undefined,
    };
    return this.parseSupabaseError(() => super.post<T>(path, opts), "POST", path);
  }

  async put<T>(path: string, body?: Record<string, unknown>, params?: Record<string, string>): Promise<T> {
    const opts: RequestOptions = {
      body,
      query: params as Record<string, string | undefined> | undefined,
    };
    return this.parseSupabaseError(() => super.put<T>(path, opts), "PUT", path);
  }

  async patch<T>(path: string, body?: Record<string, unknown>, params?: Record<string, string>): Promise<T> {
    const opts: RequestOptions = {
      body,
      query: params as Record<string, string | undefined> | undefined,
    };
    return this.parseSupabaseError(() => super.patch<T>(path, opts), "PATCH", path);
  }

  async delete<T>(path: string, params?: Record<string, string>): Promise<T> {
    const opts: RequestOptions | undefined = params
      ? { query: params as Record<string, string | undefined> }
      : undefined;
    return this.parseSupabaseError(() => super.delete<T>(path, opts), "DELETE", path);
  }

  private async parseSupabaseError<T>(fn: () => Promise<T>, method: string, path: string): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof ToolExecutionError) throw error;
      const msg = error instanceof Error ? error.message : String(error);
      const safePath = sanitizeForError(path);
      const safeMsg = sanitizeForError(msg);
      throw new ToolExecutionError(
        "provider_error",
        `Supabase API error: ${safeMsg} (${method} ${safePath})`,
        "Check your SUPABASE_ACCESS_TOKEN and request parameters. See https://status.supabase.com/",
      );
    }
  }
}

// === Provider struct ===
// Imported lazily to avoid circular reference; GoTrueAdminClient is optional.
export type { GoTrueAdminClient } from "./gotrue.js";

export interface SupabaseProvider {
  supabase: SupabaseManagementClient;
  gotrue?: import("./gotrue.js").GoTrueAdminClient;
}
