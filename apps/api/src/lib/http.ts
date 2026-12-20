export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...headers,
    },
  });
}

export function apiError(
  status: number,
  error: string,
  headers: Record<string, string> = {},
): Response {
  return json({ error }, status, headers);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isUuid = (value: unknown): value is string =>
  typeof value === "string" && UUID.test(value);

/**
 * CSRF guard. A cross-site form can't send JSON, and a cross-site fetch with JSON needs a CORS
 * preflight this Worker never answers; the Origin check catches anything else.
 */
export function sameOriginJson(request: Request): boolean {
  if (!request.headers.get("content-type")?.includes("application/json")) return false;
  return sameOrigin(request);
}

/** The request carries an Origin header naming this host. */
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    return new URL(origin).host === new URL(request.url).host;
  } catch {
    return false;
  }
}

/** The body as a JSON object, or the error response to send. */
export async function readJsonObject(
  request: Request,
  maxBytes: number,
): Promise<Record<string, unknown> | Response> {
  if (Number(request.headers.get("content-length") ?? 0) > maxBytes) {
    return apiError(413, "too_long");
  }
  const text = await request.text();
  if (new TextEncoder().encode(text).length > maxBytes) {
    return apiError(413, "too_long");
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return apiError(400, "bad_request");
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return apiError(400, "bad_request");
  }
  return body as Record<string, unknown>;
}
