// CORS helpers — provider-agnostic.

const DEFAULT_ALLOW_HEADERS = ["Content-Type", "Authorization"];

function buildAllowHeaders(extra?: string[]): string {
  const all = extra ? [...DEFAULT_ALLOW_HEADERS, ...extra] : DEFAULT_ALLOW_HEADERS;
  return all.join(", ");
}

export function corsResponse(extraHeaders?: string[]): Response {
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": buildAllowHeaders(extraHeaders),
      "Access-Control-Max-Age": "86400",
    },
  });
}

export function corsJsonHeaders(extraHeaders?: string[]): Record<string, string> {
  return {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": buildAllowHeaders(extraHeaders),
  };
}
