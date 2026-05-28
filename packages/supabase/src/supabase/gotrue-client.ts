// GoTrue Admin API client — for auth user management endpoints
// Auth: service_role key via apikey + Authorization headers
// Base URL: https://{ref}.supabase.co/auth/v1
// Used by tools that need GoTrue Admin API (user lookup, MFA, session compromise, etc.)

import { API_CALL_TIMEOUT_MS } from "../constants.js";
import { ToolExecutionError } from "../formatter/errors.js";
import { sanitizeForOutput, sanitizePathSegments } from "../formatter/sanitize.js";

export interface GoTrueClientConfig {
  projectRef: string;
  serviceRoleKey: string;
}

export class GoTrueAdminClient {
  private readonly baseUrl: string;
  private readonly serviceRoleKey: string;

  constructor(config: GoTrueClientConfig) {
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
    this.baseUrl = `https://${config.projectRef}.supabase.co/auth/v1`;
    this.serviceRoleKey = config.serviceRoleKey;
  }

  async get<T>(path: string, params?: Record<string, string>): Promise<T> {
    return this.request<T>("GET", path, params);
  }

  async post<T>(path: string, body?: Record<string, unknown>, params?: Record<string, string>): Promise<T> {
    return this.request<T>("POST", path, params, body);
  }

  async put<T>(path: string, body?: Record<string, unknown>, params?: Record<string, string>): Promise<T> {
    return this.request<T>("PUT", path, params, body);
  }

  async delete<T>(path: string, params?: Record<string, string>): Promise<T> {
    return this.request<T>("DELETE", path, params);
  }

  private async request<T>(
    method: string,
    rawPath: string,
    params?: Record<string, string>,
    body?: Record<string, unknown>,
  ): Promise<T> {
    // Sanitize path segments to prevent injection into API requests and reflected error responses
    const path = sanitizePathSegments(rawPath);
    const base = this.baseUrl.endsWith("/") ? this.baseUrl.slice(0, -1) : this.baseUrl;
    const normalizedPath = path.startsWith("/") ? path : `/${path}`;
    const url = new URL(`${base}${normalizedPath}`);
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        url.searchParams.set(k, v);
      }
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), API_CALL_TIMEOUT_MS);

    try {
      const fetchOptions: RequestInit = {
        method,
        headers: {
          "apikey": this.serviceRoleKey,
          "Authorization": `Bearer ${this.serviceRoleKey}`,
          "Content-Type": "application/json",
        },
        signal: controller.signal,
      };

      if (body && (method === "POST" || method === "PUT" || method === "PATCH")) {
        fetchOptions.body = JSON.stringify(body);
      }

      const res = await fetch(url.toString(), fetchOptions);

      if (!res.ok) {
        let detail = res.statusText;
        try {
          const errorBody = await res.json() as { message?: string; error?: string; msg?: string };
          if (errorBody.message) detail = errorBody.message;
          else if (errorBody.msg) detail = errorBody.msg;
          else if (errorBody.error) detail = errorBody.error;
        } catch {
          // Ignore JSON parse failures on error responses
        }
        const safePath = sanitizeForOutput(path);
        const safeDetail = sanitizeForOutput(detail);
        throw new ToolExecutionError(
          `gotrue_error_${res.status}`,
          `GoTrue Admin API ${res.status}: ${safeDetail} (${method} ${safePath})`,
          `Check the request parameters for ${method} ${safePath}`,
        );
      }

      const data = (await res.json()) as T;
      return data;
    } catch (error) {
      if (error instanceof ToolExecutionError) throw error;
      if (error instanceof DOMException && error.name === "AbortError") {
        throw new ToolExecutionError(
          "gotrue_timeout",
          `GoTrue Admin API timeout after ${API_CALL_TIMEOUT_MS}ms (${method} ${sanitizeForOutput(path)})`,
          "The GoTrue Admin API did not respond in time. Retry later.",
        );
      }
      const msg = error instanceof Error ? error.message : String(error);
      throw new ToolExecutionError(
        "gotrue_error",
        `GoTrue Admin API error: ${sanitizeForOutput(msg)}`,
        "Check connectivity to the Supabase project.",
      );
    } finally {
      clearTimeout(timeout);
    }
  }
}
