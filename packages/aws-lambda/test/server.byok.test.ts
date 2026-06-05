// BYOK contract for the AWS Lambda worker: credentials come PER REQUEST via the
// AWS-ACCESS-KEY-ID / AWS-SECRET-ACCESS-KEY / AWS-REGION headers (plus optional
// AWS-SESSION-TOKEN for STS), never from a worker-stored env key or the your
// default credential chain. A missing required header fails closed; present ones are
// signed (SigV4) by the SDK for THAT caller.

import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock the AWS SDK so no real network/credential-chain resolution happens. We capture
// the LambdaClient config the worker built and make `send` return a function list, so
// a request that gets PAST buildProvider produces a tool result instead of throwing.
let lastClientConfig: { region?: string; credentials?: { accessKeyId?: string; secretAccessKey?: string; sessionToken?: string } } | null = null;
const sendMock = vi.fn(async () => ({ Functions: [{ FunctionName: "demo-fn", Runtime: "python3.12" }], NextMarker: undefined }));

vi.mock("@aws-sdk/client-lambda", () => {
  class LambdaClient {
    constructor(config: typeof lastClientConfig) {
      lastClientConfig = config;
    }
    send = sendMock;
  }
  // The handler under test instantiates ListFunctionsCommand; a passthrough stub is enough.
  class ListFunctionsCommand {
    constructor(public input: unknown) {}
  }
  return { LambdaClient, ListFunctionsCommand };
});

const { handleRequest } = await import("../src/server.js");

// base64(JSON) pro-user fixture (same shape the other provider BYOK tests use).
const PRO_USER_TOKEN =
  "eyJzdWIiOiJ0ZXN0LXVzZXIiLCJlbWFpbCI6InRlc3RAZXhhbXBsZS5jb20iLCJwbGFuIjoicHJvIiwic2NvcGVzIjpbImh1Z3I6dG9vbHMiXX0=";
const INTROSPECT_URL = "https://auth.hugr.dev/introspect";
const ENV = { HUGR_INTROSPECT_URL: INTROSPECT_URL };

const AWS_ACCESS_KEY_ID = "AKIAIOSFODNN7EXAMPLE";
const AWS_SECRET_ACCESS_KEY = "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY";
const AWS_REGION = "eu-west-1";

beforeEach(() => {
  lastClientConfig = null;
  sendMock.mockClear();
  // Only the introspect call should hit fetch; the SDK is mocked above.
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: unknown, init?: { body?: string }) => {
      const url = typeof input === "string" ? input : String((input as { url?: string }).url ?? input);
      if (url.includes("/introspect")) {
        const key = JSON.parse(init?.body ?? "{}").key as string;
        const payload = JSON.parse(atob(key)) as Record<string, unknown>;
        return new Response(
          JSON.stringify({ active: true, claims: { client_id: payload["sub"], plan: payload["plan"], scopes: payload["scopes"], ...payload } }),
          { status: 200 },
        );
      }
      throw new Error(`unexpected fetch to ${url}`);
    }),
  );
});

function call(headers: Record<string, string>): Promise<Response> {
  return handleRequest(
    new Request("https://localhost/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${PRO_USER_TOKEN}`, ...headers },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "aws_lambda_function_list_overview", arguments: {} } }),
    }),
    ENV,
  );
}

describe("aws-lambda — BYOK credentials", () => {
  it("fails closed when no AWS headers are sent (no env / default-chain fallback)", async () => {
    const res = await call({});
    const body = (await res.json()) as unknown;
    // buildProvider throws before the handler runs — auth_missing surfaces in the response.
    expect(JSON.stringify(body)).toContain("Missing AWS credentials");
    // The AWS SDK is never even constructed, let alone invoked.
    expect(lastClientConfig).toBeNull();
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("fails closed when AWS-REGION is missing (region is required, no safe default)", async () => {
    const res = await call({ "AWS-ACCESS-KEY-ID": AWS_ACCESS_KEY_ID, "AWS-SECRET-ACCESS-KEY": AWS_SECRET_ACCESS_KEY });
    const body = (await res.json()) as unknown;
    expect(JSON.stringify(body)).toContain("Missing AWS credentials");
    expect(lastClientConfig).toBeNull();
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("constructs the LambdaClient with the caller's creds and gets past buildProvider", async () => {
    const res = await call({
      "AWS-ACCESS-KEY-ID": AWS_ACCESS_KEY_ID,
      "AWS-SECRET-ACCESS-KEY": AWS_SECRET_ACCESS_KEY,
      "AWS-REGION": AWS_REGION,
    });
    const body = JSON.stringify((await res.json()) as unknown);

    // Got past auth/buildProvider: no auth_missing, and the SDK was actually invoked.
    expect(body).not.toContain("Missing AWS credentials");
    expect(sendMock).toHaveBeenCalled();

    // The client was signed with THIS caller's credentials and region — not the your.
    expect(lastClientConfig).not.toBeNull();
    expect(lastClientConfig!.region).toBe(AWS_REGION);
    expect(lastClientConfig!.credentials?.accessKeyId).toBe(AWS_ACCESS_KEY_ID);
    expect(lastClientConfig!.credentials?.secretAccessKey).toBe(AWS_SECRET_ACCESS_KEY);
    expect(lastClientConfig!.credentials?.sessionToken).toBeUndefined();
  });

  it("passes an optional AWS-SESSION-TOKEN (STS temporary credentials) through", async () => {
    await call({
      "AWS-ACCESS-KEY-ID": AWS_ACCESS_KEY_ID,
      "AWS-SECRET-ACCESS-KEY": AWS_SECRET_ACCESS_KEY,
      "AWS-REGION": AWS_REGION,
      "AWS-SESSION-TOKEN": "FQoGZXIvYXdzEXAMPLEsessiontoken",
    });
    expect(lastClientConfig!.credentials?.sessionToken).toBe("FQoGZXIvYXdzEXAMPLEsessiontoken");
  });
});
