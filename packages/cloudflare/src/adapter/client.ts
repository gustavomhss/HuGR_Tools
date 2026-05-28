// CloudflareClient — adapter around @hugr/kernel's BaseHttpClient.
// Preserves the Cloudflare API response envelope: { success, errors, result }.
// Handlers continue to call ctx.provider.get(...) and read .result.

import { BaseHttpClient, type RequestOptions } from "@hugr/kernel/http";
import { ToolExecutionError, sanitizeForError } from "@hugr/kernel/formatter";

const CF_API_BASE = "https://api.cloudflare.com/client/v4";

// === Cloudflare response envelope ===

export interface CloudflareResponse<T> {
  success: boolean;
  errors: Array<{ code: number; message: string }>;
  messages: Array<{ code: number; message: string }>;
  result: T;
  result_info?: {
    page?: number;
    per_page?: number;
    total_pages?: number;
    count?: number;
    total_count?: number;
    cursor?: string;
  };
}

// === Client config ===

export interface CloudflareClientConfig {
  apiToken: string;
  apiBase?: string;
}

// === Client ===

export class CloudflareClient extends BaseHttpClient {
  constructor(config: CloudflareClientConfig) {
    if (!config.apiToken || config.apiToken.length < 10) {
      throw new ToolExecutionError(
        "auth_failed",
        "Invalid CLOUDFLARE_API_TOKEN: expected a valid API token.",
        "Check that CLOUDFLARE_API_TOKEN is set and contains a valid token.",
      );
    }
    super({
      baseUrl: config.apiBase ?? CF_API_BASE,
      headers: {
        Authorization: `Bearer ${config.apiToken}`,
        "Content-Type": "application/json",
      },
    });
  }

  async get<T>(path: string, opts?: RequestOptions): Promise<CloudflareResponse<T>> {
    return this.unwrap(await super.get<CloudflareResponse<T>>(path, opts), "GET", path);
  }
  async post<T>(path: string, opts?: RequestOptions): Promise<CloudflareResponse<T>> {
    return this.unwrap(await super.post<CloudflareResponse<T>>(path, opts), "POST", path);
  }
  async put<T>(path: string, opts?: RequestOptions): Promise<CloudflareResponse<T>> {
    return this.unwrap(await super.put<CloudflareResponse<T>>(path, opts), "PUT", path);
  }
  async patch<T>(path: string, opts?: RequestOptions): Promise<CloudflareResponse<T>> {
    return this.unwrap(await super.patch<CloudflareResponse<T>>(path, opts), "PATCH", path);
  }
  async delete<T>(path: string, opts?: RequestOptions): Promise<CloudflareResponse<T>> {
    return this.unwrap(await super.delete<CloudflareResponse<T>>(path, opts), "DELETE", path);
  }

  private unwrap<T>(resp: CloudflareResponse<T>, method: string, path: string): CloudflareResponse<T> {
    if (resp.success === false) {
      const msg = resp.errors?.[0]?.message ?? "Unknown Cloudflare error";
      const code = resp.errors?.[0]?.code ?? 0;
      throw new ToolExecutionError(
        "provider_error",
        `Cloudflare error ${code}: ${sanitizeForError(msg)} (${method} ${sanitizeForError(path)})`,
        "Check your API token permissions and the request parameters.",
      );
    }
    return resp;
  }
}
