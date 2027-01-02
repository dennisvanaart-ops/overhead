import { NextRequest, NextResponse } from "next/server";
import { authorized, getOwnFlight, viewOwnFlight } from "@/lib/ownFlights";
import { renderOwnFlightMap } from "@/lib/ownFlightMap";

// The last few drawings; the TV asks again only when mapKey changes.
const cache = new Map<string, string>();

/** GET /api/own-flights/map?id=&tv=&theme=day|night — SVG map for one own flight. */
export async function GET(request: NextRequest) {
  if (!authorized(request)) return new NextResponse("Toegangscode nodig", { status: 401 });
  const flight = getOwnFlight(request.nextUrl.searchParams.get("id") ?? "");
  if (!flight) return new NextResponse("Vlucht niet gevonden", { status: 404 });
  const theme = request.nextUrl.searchParams.get("theme") === "night" ? "night" : "day";
  const key = `${theme}-${viewOwnFlight(flight).mapKey ?? `${flight.id}-leeg`}`;
  let svg = cache.get(key);
  if (!svg) {
    svg = renderOwnFlightMap(flight, theme);
    cache.set(key, svg);
    while (cache.size > 12) cache.delete(cache.keys().next().value as string);
  }
  return new NextResponse(svg, { headers: { "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "private, max-age=120" } });
}
