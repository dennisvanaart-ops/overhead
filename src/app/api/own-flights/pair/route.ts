import { NextRequest, NextResponse } from "next/server";
import { hasKey, pairScreen } from "@/lib/ownFlights";

/** POST /api/own-flights/pair  { tv } — a phone with the key admits a screen. */
export async function POST(request: NextRequest) {
  if (!hasKey(request)) return NextResponse.json({ error: "Toegangscode nodig", keyRequired: true }, { status: 401 });
  let tv = "";
  try { tv = String(((await request.json()) as { tv?: unknown })?.tv ?? ""); } catch { /* empty body */ }
  return pairScreen(tv) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Ongeldig scherm" }, { status: 400 });
}
