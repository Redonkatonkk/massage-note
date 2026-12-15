export function apiResponse(value: object, status: number) {
  return Response.json(value, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
}

export const apiRoutes = new Map<string, () => Response>([
  ["GET /health", () => apiResponse({ status: "ok", service: "massage-note-api", timestamp: new Date().toISOString() }, 200)],
  ["GET /health/ready", () => apiResponse({ status: "unavailable", code: "CLOUDFLARE_BUSINESS_API_INCOMPLETE" }, 503)],
]);
