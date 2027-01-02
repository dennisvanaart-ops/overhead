import { NextRequest, NextResponse } from "next/server";

/**
 * Eenvoudige limiet per bezoeker en per route, in het geheugen van deze server.
 * De app draait op één instantie; een herstart begint met een lege telling.
 */
const windows = new Map<string, { count: number; resetAt: number }>();
const MAX_KEYS = 5000;

function clientKey(request: NextRequest): string {
  // x-real-ip wordt door de hostingproxy gezet. Van x-forwarded-for telt alleen
  // de laatste waarde, want eerdere waarden kan de bezoeker zelf meesturen.
  const real = request.headers.get("x-real-ip")?.trim();
  if (real) return real;
  const forwarded = request.headers.get("x-forwarded-for")?.split(",").pop()?.trim();
  return forwarded || "onbekend";
}

/**
 * Geeft een 429-antwoord terug wanneer de bezoeker over de limiet is, anders null.
 */
export function rateLimit(
  request: NextRequest,
  route: string,
  limit: number,
  windowMs = 60_000,
  now = Date.now()
): NextResponse | null {
  const key = `${route}:${clientKey(request)}`;
  const current = windows.get(key);
  if (!current || current.resetAt <= now) {
    if (windows.size >= MAX_KEYS) {
      for (const [k, v] of windows) if (v.resetAt <= now) windows.delete(k);
      if (windows.size >= MAX_KEYS) windows.clear();
    }
    windows.set(key, { count: 1, resetAt: now + windowMs });
    return null;
  }
  current.count += 1;
  if (current.count <= limit) return null;
  const retryAfter = Math.max(1, Math.ceil((current.resetAt - now) / 1000));
  return NextResponse.json(
    { error: "Te veel verzoeken. Probeer het zo opnieuw.", errorType: "RATE_LIMIT" },
    { status: 429, headers: { "Retry-After": String(retryAfter) } }
  );
}
