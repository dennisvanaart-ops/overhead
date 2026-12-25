import { NextRequest, NextResponse } from "next/server";
import { fetchNearbySnapshot, AdsbError } from "@/lib/adsb";

export async function GET(request: NextRequest) {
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
    const snapshot = await fetchNearbySnapshot(latitude, longitude, radiusKm);
    return NextResponse.json({ ...snapshot, count: snapshot.aircraft.length });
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
