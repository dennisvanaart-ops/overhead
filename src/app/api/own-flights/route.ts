import { NextRequest, NextResponse } from "next/server";
import { addOwnFlight, authorized, hasKey, keyRequired, listOwnFlights, removeOwnFlight, MAX_OWN_FLIGHTS, OwnFlightError } from "@/lib/ownFlights";

const denied = () => NextResponse.json({ error: "Toegangscode nodig", keyRequired: true }, { status: 401 });

/** GET /api/own-flights — list for the TV (paired screen) or the phone (key). */
export async function GET(request: NextRequest) {
  if (!authorized(request)) return denied();
  return NextResponse.json(
    { keyRequired: keyRequired(), max: MAX_OWN_FLIGHTS, flights: listOwnFlights() },
    { headers: { "Cache-Control": "no-store" } },
  );
}

/** POST /api/own-flights  { flight, date?, from?, to? } — phone only. */
export async function POST(request: NextRequest) {
  if (!hasKey(request)) return denied();
  let body: unknown;
  try { body = await request.json(); } catch { body = null; }
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Ongeldige aanvraag" }, { status: 400 });
  try {
    return NextResponse.json({ flight: await addOwnFlight(body as Record<string, unknown>) }, { status: 201 });
  } catch (error) {
    if (error instanceof OwnFlightError) return NextResponse.json({ error: error.message }, { status: 400 });
    console.error("[API /own-flights]", error);
    return NextResponse.json({ error: "Toevoegen is mislukt." }, { status: 500 });
  }
}

/** DELETE /api/own-flights?id= — phone only. */
export async function DELETE(request: NextRequest) {
  if (!hasKey(request)) return denied();
  const id = request.nextUrl.searchParams.get("id") ?? "";
  return removeOwnFlight(id) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Vlucht niet gevonden" }, { status: 404 });
}
