import { NextRequest, NextResponse } from "next/server";
import { rateLimit } from "@/lib/rateLimit";
import { fetchNearbySnapshot, AdsbError, routeForSnapshot, prepareNearbyRoutes } from "@/lib/adsb";

import type { Aircraft } from "@/types/aircraft";
import { resolveAirport } from "@/lib/airportResolver";
import { getAirlineName } from "@/lib/airlines";

export async function GET(request: NextRequest) {
  const limited = rateLimit(request, "aircraft", 40);
  if (limited) return limited;

  const searchParams = request.nextUrl.searchParams;
  const lat = searchParams.get("lat");
  const lon = searchParams.get("lon");
  const radius = searchParams.get("radius");

  if (!lat || !lon) {
    return NextResponse.json(
      { error: "lat en lon parameters zijn verplicht", errorType: "VALIDATION" },
      { status: 400 }
    );
  }

  const latitude = parseFloat(lat);
  const longitude = parseFloat(lon);
  const radiusKm = radius ? parseFloat(radius) : 50;

  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180 || !Number.isFinite(radiusKm) || radiusKm < 1 || radiusKm > 463) {
    return NextResponse.json(
      { error: "Ongeldige coördinaten", errorType: "VALIDATION" },
      { status: 400 }
    );
  }

  try {
    const enriched = searchParams.get("routes") === "1";
    const scanRadius = enriched ? Math.min(463, radiusKm + 75) : radiusKm;
    const snapshot = await fetchNearbySnapshot(latitude, longitude, scanRadius, !enriched);
    if (!enriched) {
      return NextResponse.json({ ...snapshot, count: snapshot.aircraft.length });
    }
    const { local, approaching, nextPollSeconds } = prepareNearbyRoutes(snapshot, latitude, longitude, radiusKm);
    // The local list keeps its original meaning and route budget.
    const enrich = (a: Aircraft) => {
      const route = routeForSnapshot(a);
      const dep = route.departureAirport ? resolveAirport(route.departureAirport) : null;
      const arr = route.arrivalAirport ? resolveAirport(route.arrivalAirport) : null;
      return { ...a, detail: {
        airline: (a.callsign ? getAirlineName(a.callsign) : null) ?? a.operator,
        aircraftType: a.aircraftType, registration: a.registration,
        departureAirport: dep?.displayCode ?? null, arrivalAirport: arr?.displayCode ?? null,
        departureAirportName: dep?.name ?? null, arrivalAirportName: arr?.name ?? null,
        departureAirportCity: dep?.city ?? null, arrivalAirportCity: arr?.city ?? null,
        departureCoordinates: route.departureCoordinates ?? null, arrivalCoordinates: route.arrivalCoordinates ?? null,
        routeSource: route.routeSource ?? null,
        routeEstimated: Boolean(dep && arr),
      }};
    };
    const aircraft = local.slice(0, 80).map(enrich);
    const mapEnabled = searchParams.get("map") === "1";
    const focus = searchParams.get("focus")?.toLowerCase() || "";
    const localById = new Map(aircraft.map(a => [a.icao24, a]));
    // No second positions request: context is taken from the very same snapshot.
    // Outside the priority circle, only a deliberate selection may trigger enrichment.
    // Incoming flights are already queued by prepareNearbyRoutes.
    const mapAircraft = mapEnabled ? snapshot.aircraft.map(a => {
      const known = localById.get(a.icao24);
      if (known) return known;
      return /^[0-9a-f]{6}$/.test(focus) && a.icao24 === focus ? enrich(a) : a;
    }) : undefined;
    return NextResponse.json({ ...snapshot, aircraft, count: local.length, routeBatchVersion: 1, nextPollSeconds, prefetch: approaching.map(a=>({callsign:a.callsign,registration:a.registration,aircraftType:a.aircraftType,operator:a.operator})), ...(mapEnabled ? { mapVersion: 1, scanRadiusKm: scanRadius, mapAircraft } : {}) });
  } catch (error) {
    if (error instanceof AdsbError) {
      console.error(`[API /aircraft] ${error.type}: ${error.message}`);
      const status = error.type === "RATE_LIMIT" ? 429 : 502;
      return NextResponse.json(
        { error: error.message, errorType: error.type },
        { status }
      );
    }

    console.error(`[API /aircraft] Onverwachte fout:`, error);
    return NextResponse.json(
      { error: "Er ging iets mis bij het ophalen van vliegtuigdata.", errorType: "UNKNOWN" },
      { status: 500 }
    );
  }
}

