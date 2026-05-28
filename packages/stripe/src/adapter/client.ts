// StripeClient — adapter around @hugr/kernel's BaseHttpClient.
// Stripe returns raw JSON (no envelope). Methods return T directly.
// Error parsing: inspects { error: { message, type, code } } on non-2xx.
// Overrides bridge the legacy 2-arg (path, params) signature used by all 50
// handlers to BaseHttpClient's RequestOptions { query } shape.

import { BaseHttpClient, HttpError, type RequestOptions } from "@hugr/kernel/http";
import { ToolExecutionError, sanitizeForError } from "@hugr/kernel/formatter";

const STRIPE_API_BASE = "https://api.stripe.com";

export interface StripeClientConfig {
  apiToken: string;
  apiBase?: string;
}

type LegacyParams = Record<string, string | number | boolean | undefined> | undefined;

function toOpts(params: LegacyParams): RequestOptions | undefined {
  if (!params) return undefined;
  const query: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    query[k] = String(v);
  }
  return { query };
}

export class StripeClient extends BaseHttpClient {
  constructor(config: StripeClientConfig) {
    if (!config.apiToken || config.apiToken.length < 10) {
      throw new ToolExecutionError(
        "auth_failed",
        "Invalid STRIPE_API_KEY: expected a valid API key.",
        "Check that STRIPE_API_KEY is set and contains a valid key.",
      );
    }
    super({
      baseUrl: config.apiBase ?? STRIPE_API_BASE,
      headers: {
        Authorization: `Bearer ${config.apiToken}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
    });
  }

  // Legacy 2-arg signature: (path, params)
  async get<T>(path: string, params?: LegacyParams): Promise<T> {
    try {
      return await super.get<T>(path, toOpts(params));
    } catch (err) {
      throw this.parseStripeError(err, "GET", path);
    }
  }
  async post<T>(path: string, params?: LegacyParams): Promise<T> {
    try {
      return await super.post<T>(path, toOpts(params));
    } catch (err) {
      throw this.parseStripeError(err, "POST", path);
    }
  }
  async put<T>(path: string, params?: LegacyParams): Promise<T> {
    try {
      return await super.put<T>(path, toOpts(params));
    } catch (err) {
      throw this.parseStripeError(err, "PUT", path);
    }
  }
  async patch<T>(path: string, params?: LegacyParams): Promise<T> {
    try {
      return await super.patch<T>(path, toOpts(params));
    } catch (err) {
      throw this.parseStripeError(err, "PATCH", path);
    }
  }
  async delete<T>(path: string, params?: LegacyParams): Promise<T> {
    try {
      return await super.delete<T>(path, toOpts(params));
    } catch (err) {
      throw this.parseStripeError(err, "DELETE", path);
    }
  }

  private parseStripeError(err: unknown, method: string, path: string): unknown {
    if (err instanceof HttpError) {
      const body = err.body as { error?: { message?: string; type?: string; code?: string } } | undefined;
      const stripeMsg = body?.error?.message;
      const stripeType = body?.error?.type ?? "";
      const detail = stripeMsg ?? err.message;
      const safePath = sanitizeForError(path);
      const safeDetail = sanitizeForError(detail);
      const errorCode = stripeType ? `api_${stripeType}` : `api_error_${err.status}`;
      return new ToolExecutionError(
        errorCode,
        `Stripe API ${err.status}: ${safeDetail} (${method} ${safePath})`,
        stripeType
          ? `Stripe error type: ${stripeType}. Check request parameters.`
          : `Check the request parameters for ${method} ${safePath}`,
      );
    }
    return err;
  }
}
