import { NextRequest, NextResponse } from "next/server";
import QRCode from "qrcode";
import { pairScreen } from "@/lib/ownFlights";

/** GET /api/own-flights/qr?tv= — QR code that opens the phone page for this
 * screen. The code holds only the public address and the screen's own id. */
export async function GET(request: NextRequest) {
  const tv = request.nextUrl.searchParams.get("tv") ?? "";
  if (!/^[a-z0-9]{16,40}$/.test(tv)) return new NextResponse("Ongeldig scherm", { status: 400 });
  if (!pairScreen(tv)) return new NextResponse("Maximum aantal schermen bereikt", { status: 409 });
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? request.nextUrl.host;
  const proto = request.headers.get("x-forwarded-proto")?.split(",")[0] ?? (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  const svg = await QRCode.toString(`${proto}://${host}/tv/vlucht.html?tv=${tv}`, {
    type: "svg", errorCorrectionLevel: "M", margin: 2, color: { dark: "#102b45", light: "#ffffff" },
  });
  return new NextResponse(svg, { headers: { "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "private, max-age=86400" } });
}
