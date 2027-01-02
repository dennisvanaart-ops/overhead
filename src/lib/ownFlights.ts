/**
 * "Eigen vlucht": up to three flights the user adds from a phone and follows
 * on the TV for the whole trip.
 *
 * Position sources, in order:
 *   1. adsb.fi lookup by callsign or registration (free, ground stations)
 *   2. Flightradar24 API, only when FR24_API_TOKEN is set (prepared, see below)
 *   3. An estimate along the great circle from the last measured position to
 *      the arrival airport. An estimate is always marked as such in the API.
 *
 * Upstream requests only happen while a screen is asking for the list, and
 * at most once per flight per interval (see lookupIntervalMs).
 */

import { promises as fs, readFileSync } from "node:fs";
import path from "node:path";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { geoInterpolate } from "d3-geo";
import type { Aircraft } from "@/types/aircraft";
import { fetchRoute, fetchScheduledRoute, fetchTrackedAircraft, type RouteResult } from "@/lib/adsb";
import { resolveAirport } from "@/lib/airportResolver";
import { getAirlineName } from "@/lib/airlines";
import { icaoPrefixesForIata } from "@/lib/airlineCodes";
import retiredVerificationScreens from "@/data/retiredVerificationScreens.json";
import rawCoordinates from "@/data/airportCoordinates.json";

const AIRPORT_COORDINATES = rawCoordinates as unknown as Record<string, [number, number]>;

export const MAX_OWN_FLIGHTS = 3;
const MAX_SCREENS = 8;
const RETIRED_VERIFICATION_SCREENS = new Set(retiredVerificationScreens.map(s => s.screenHash));
function retiredVerificationScreen(screen: string): boolean {
  return RETIRED_VERIFICATION_SCREENS.has(createHash("sha256").update(screen).digest("hex"));
}
const CRUISE_MS = 230; // m/s, used when the last measured speed is missing or implausible
const LIVE_SECONDS = 180;
const EARTH_KM = 6371;

export interface Place {
  code: string;
  icao: string | null;
  name: string | null;
  city: string | null;
  lat: number;
  lon: number;
}

export interface Fix {
  lat: number;
  lon: number;
  altitude: number | null; // metres
  velocity: number | null; // m/s
  track: number | null; // degrees
  verticalRate: number | null; // m/s
  onGround: boolean;
  at: number; // epoch ms of the measurement
  source: "adsb.fi" | "fr24";
}

export interface OwnFlight {
  id: string;
  label: string; // as typed, e.g. KL1234 or PH-BXA
  kind: "callsign" | "registration";
  candidates: string[]; // callsigns (or one registration) to look up
  candidate: number;
  flightNumber: string | null; // IATA flight number, for the Flightradar24 lookup
  date: string; // YYYY-MM-DD, day of departure
  addedAt: number;
  dep: Place | null;
  arr: Place | null;
  routeSource: "manual" | "adsb.im" | "adsbdb" | "fr24" | null;
  fix: Fix | null;
  callsign: string | null;
  icao24: string | null;
  registration: string | null;
  aircraftType: string | null;
  airborneAt: number | null;
  landedAt: number | null;
  landedMeasured: boolean;
  lookupAt: number;
  fr24At: number;
}

export type OwnStatus = "planned" | "waiting" | "ground" | "live" | "estimated" | "lost" | "landed";

export interface OwnFlightView {
  id: string;
  label: string;
  callsign: string | null;
  airline: string | null;
  date: string;
  status: OwnStatus;
  statusText: string;
  position: { lat: number; lon: number; track: number | null } | null;
  estimated: boolean;
  fixAgeSeconds: number | null;
  source: Fix["source"] | null;
  altitude: number | null;
  velocity: number | null;
  verticalRate: number | null;
  departure: Omit<Place, "lat" | "lon"> | null;
  arrival: Omit<Place, "lat" | "lon"> | null;
  progress: number | null; // 0..1 along the route
  remainingKm: number | null;
  arrivalAt: string | null; // expected or actual, ISO
  aircraftType: string | null;
  registration: string | null;
  mapKey: string | null;
}

interface Store {
  loaded: boolean;
  flights: OwnFlight[];
  screens: string[];
  saveTimer: ReturnType<typeof setTimeout> | null;
  refreshing: Set<string>;
}

// One store per process, also when Next loads this module for several routes.
const globalStore = globalThis as unknown as { __overheadOwnFlights?: Store };
const store: Store = globalStore.__overheadOwnFlights ??= { loaded: false, flights: [], screens: [], saveTimer: null, refreshing: new Set() };

function dataFile(): string {
  return path.join(process.env.OVERHEAD_DATA_DIR || path.join(process.cwd(), ".data"), "own-flights.json");
}

function load() {
  if (store.loaded) return;
  store.loaded = true;
  try {
    const saved = JSON.parse(readFileSync(dataFile(), "utf8")) as { flights?: OwnFlight[]; screens?: string[] };
    if (Array.isArray(saved.flights)) store.flights = saved.flights.filter(f => f && typeof f.id === "string").slice(0, MAX_OWN_FLIGHTS);
    if (Array.isArray(saved.screens)) {
      store.screens = saved.screens.filter(s => typeof s === "string" && SCREEN_ID.test(s) && !retiredVerificationScreen(s)).slice(-MAX_SCREENS);
      if (store.screens.length !== saved.screens.length) save();
    }
  } catch {
    // No file yet, or an unreadable one: start empty.
  }
}

function save() {
  if (store.saveTimer) return;
  store.saveTimer = setTimeout(async () => {
    store.saveTimer = null;
    const file = dataFile();
    try {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(`${file}.tmp`, JSON.stringify({ flights: store.flights, screens: store.screens }));
      await fs.rename(`${file}.tmp`, file);
    } catch (error) {
      console.warn("[eigen vlucht] Opslaan mislukt:", error instanceof Error ? error.message : error);
    }
  }, 1500);
  (store.saveTimer as unknown as { unref?: () => void }).unref?.();
}

// ── Access ───────────────────────────────────────────────────────────────────

const SCREEN_ID = /^[a-z0-9]{16,40}$/;

export function keyRequired(): boolean {
  return Boolean(process.env.OVERHEAD_OWN_KEY);
}

function keyMatches(value: string | null): boolean {
  const key = process.env.OVERHEAD_OWN_KEY;
  if (!key || !value) return false;
  const a = Buffer.from(value), b = Buffer.from(key);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** With OVERHEAD_OWN_KEY set, a request needs that key (phone) or the id of a
 * screen registered when its QR is drawn. The unguessable screen id grants
 * access to Overhead flights only; no owner code is needed after scanning. */
export function authorized(request: Request): boolean {
  load();
  if (keyMatches(request.headers.get("x-overhead-key"))) return true;
  const screen = request.headers.get("x-overhead-tv") ?? new URL(request.url).searchParams.get("tv") ?? "";
  return SCREEN_ID.test(screen) && store.screens.includes(screen);
}

export function hasKey(request: Request): boolean {
  return authorized(request);
}

export function pairScreen(screen: string): boolean {
  load();
  if (!SCREEN_ID.test(screen) || retiredVerificationScreen(screen)) return false;
  if (!store.screens.includes(screen)) {
    if (store.screens.length >= MAX_SCREENS) return false;
    store.screens.push(screen);
    save();
  }
  return true;
}

// ── Geometry ─────────────────────────────────────────────────────────────────

const RAD = Math.PI / 180;

export function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const a = Math.sin((lat2 - lat1) * RAD / 2) ** 2 +
    Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin((lon2 - lon1) * RAD / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.sqrt(Math.max(0, Math.min(1, a))));
}

function bearing(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const y = Math.sin((lon2 - lon1) * RAD) * Math.cos(lat2 * RAD);
  const x = Math.cos(lat1 * RAD) * Math.sin(lat2 * RAD) - Math.sin(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.cos((lon2 - lon1) * RAD);
  return (Math.atan2(y, x) / RAD + 360) % 360;
}

function advance(lat: number, lon: number, track: number, km: number): { lat: number; lon: number } {
  const d = km / EARTH_KM, t = track * RAD, p = lat * RAD;
  const lat2 = Math.asin(Math.sin(p) * Math.cos(d) + Math.cos(p) * Math.sin(d) * Math.cos(t));
  const lon2 = lon * RAD + Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(p), Math.cos(d) - Math.sin(p) * Math.sin(lat2));
  return { lat: lat2 / RAD, lon: ((lon2 / RAD + 540) % 360) - 180 };
}

// ── Input ────────────────────────────────────────────────────────────────────

export class OwnFlightError extends Error {}

function today(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam" }).format(new Date());
}

function placeFor(code: string | null | undefined, fallback?: { latitude: number; longitude: number }): Place | null {
  if (!code) return null;
  const airport = resolveAirport(code);
  const known = airport.icaoCode ? AIRPORT_COORDINATES[airport.icaoCode] : undefined;
  const lat = known?.[0] ?? fallback?.latitude, lon = known?.[1] ?? fallback?.longitude;
  if (typeof lat !== "number" || typeof lon !== "number") return null;
  return { code: airport.displayCode, icao: airport.icaoCode, name: airport.name, city: airport.city, lat, lon };
}

function parseFlight(raw: string): Pick<OwnFlight, "label" | "kind" | "candidates" | "flightNumber"> {
  const value = raw.trim().toUpperCase().replace(/\s+/g, "");
  if (!value) throw new OwnFlightError("Vul een vluchtnummer in, bijvoorbeeld KL1234.");
  if (value.length > 10 || !/^[A-Z0-9-]+$/.test(value)) throw new OwnFlightError("Dit vluchtnummer wordt niet herkend. Gebruik de vorm KL1234.");
  // Registration: PH-BXA, G-EUUU, or a US N-number.
  if (/^[A-Z0-9]{1,2}-[A-Z0-9]{2,5}$/.test(value) || /^N[1-9][0-9A-Z]{1,4}$/.test(value)) {
    return { label: value, kind: "registration", candidates: [value], flightNumber: null };
  }
  // ICAO callsign as transmitted: KLM1234, KLM52M.
  if (/^[A-Z]{3}[0-9][A-Z0-9]{0,4}$/.test(value)) {
    return { label: value, kind: "callsign", candidates: [value], flightNumber: null };
  }
  // IATA flight number as printed on the ticket: KL1234, U2 7904.
  const ticket = /^([A-Z][A-Z0-9]|[0-9][A-Z])0*([1-9][0-9]{0,3}[A-Z]?)$/.exec(value);
  if (ticket) {
    const prefixes = icaoPrefixesForIata(ticket[1]);
    if (!prefixes.length) {
      throw new OwnFlightError(`Maatschappij ${ticket[1]} staat niet in de lijst. Vul de callsign in (bijvoorbeeld KLM1234) of de registratie van het toestel.`);
    }
    return { label: `${ticket[1]}${ticket[2]}`, kind: "callsign", candidates: prefixes.map(p => `${p}${ticket[2]}`), flightNumber: `${ticket[1]}${ticket[2]}` };
  }
  throw new OwnFlightError("Dit vluchtnummer wordt niet herkend. Gebruik de vorm KL1234, een callsign (KLM1234) of een registratie (PH-BXA).");
}

function manualPlace(raw: unknown, what: string): Place | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const code = raw.trim().toUpperCase();
  const place = /^[A-Z0-9]{3,4}$/.test(code) ? placeFor(code) : null;
  if (!place) throw new OwnFlightError(`Luchthaven "${code}" (${what}) is onbekend. Gebruik de drieletterige code, bijvoorbeeld AMS.`);
  return place;
}

export async function addOwnFlight(input: { flight?: unknown; date?: unknown; from?: unknown; to?: unknown }): Promise<OwnFlightView> {
  load();
  prune();
  if (store.flights.length >= MAX_OWN_FLIGHTS) throw new OwnFlightError(`Er staan al ${MAX_OWN_FLIGHTS} vluchten. Verwijder er eerst een.`);
  const parsed = parseFlight(typeof input.flight === "string" ? input.flight : "");
  const date = typeof input.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.date) && !Number.isNaN(Date.parse(input.date)) ? input.date : today();
  if (Date.parse(date) < Date.now() - 3 * 86_400_000) throw new OwnFlightError("De vertrekdatum ligt te ver in het verleden.");
  if (store.flights.some(f => f.label === parsed.label && f.date === date)) throw new OwnFlightError("Deze vlucht staat al in de lijst.");
  const dep = manualPlace(input.from, "vertrek"), arr = manualPlace(input.to, "aankomst");
  if ((dep && !arr) || (!dep && arr)) throw new OwnFlightError("Vul vertrek en aankomst allebei in, of laat beide leeg.");
  if (dep && arr && dep.code === arr.code) throw new OwnFlightError("Vertrek en aankomst zijn gelijk.");
  const flight: OwnFlight = {
    id: randomBytes(6).toString("hex"), ...parsed, candidate: 0, date, addedAt: Date.now(),
    dep, arr, routeSource: dep && arr ? "manual" : null, fix: null,
    callsign: parsed.kind === "callsign" ? parsed.candidates[0] : null, icao24: null,
    registration: parsed.kind === "registration" ? parsed.candidates[0] : null, aircraftType: null,
    airborneAt: null, landedAt: null, landedMeasured: false, lookupAt: 0, fr24At: 0,
  };
  if (!flight.routeSource && flight.kind === "callsign") {
    for (const callsign of flight.candidates) {
      if (applyRoute(flight, await fetchScheduledRoute(callsign))) break;
    }
  }
  store.flights.push(flight);
  save();
  void refresh(flight);
  return view(flight);
}

export function removeOwnFlight(id: string): boolean {
  load();
  const before = store.flights.length;
  store.flights = store.flights.filter(f => f.id !== id);
  if (store.flights.length !== before) save();
  return store.flights.length !== before;
}

export function getOwnFlight(id: string): OwnFlight | undefined {
  load();
  return store.flights.find(f => f.id === id);
}

/** Current list. Starts any lookup that is due, without waiting for it. */
export function listOwnFlights(): OwnFlightView[] {
  load();
  prune();
  for (const flight of store.flights) void refresh(flight);
  return store.flights.map(f => view(f));
}

function prune() {
  const now = Date.now(), before = store.flights.length;
  // A landed flight stays on screen for a day; a flight that never appeared
  // leaves two days after its departure date.
  store.flights = store.flights.filter(f => {
    if (f.landedAt) return now - f.landedAt < 24 * 3_600_000;
    return f.fix ? now - f.fix.at < 48 * 3_600_000 : now < Date.parse(f.date) + 62 * 3_600_000;
  });
  if (store.flights.length !== before) save();
}

// ── Position and estimate ────────────────────────────────────────────────────

interface Estimate {
  status: OwnStatus;
  position: { lat: number; lon: number; track: number | null } | null;
  estimated: boolean;
  remainingKm: number | null;
  arrivalAt: number | null;
}

/** Descent and approach are slower than cruise; a fixed allowance keeps the
 * estimate from arriving early. */
function approachAllowanceMs(remainingKm: number): number {
  return remainingKm > 200 ? 8 * 60_000 : 3 * 60_000;
}

export function estimate(f: OwnFlight, now = Date.now()): Estimate {
  const fix = f.fix;
  if (!fix) {
    const planned = now < Date.parse(f.date) - 14 * 3_600_000;
    return { status: planned ? "planned" : "waiting", position: f.dep ? { lat: f.dep.lat, lon: f.dep.lon, track: null } : null, estimated: false, remainingKm: f.dep && f.arr ? distanceKm(f.dep.lat, f.dep.lon, f.arr.lat, f.arr.lon) : null, arrivalAt: null };
  }
  if (f.landedAt && f.landedMeasured) {
    return { status: "landed", position: { lat: fix.lat, lon: fix.lon, track: fix.track }, estimated: false, remainingKm: 0, arrivalAt: f.landedAt };
  }
  if (fix.onGround) {
    return { status: "ground", position: { lat: fix.lat, lon: fix.lon, track: fix.track }, estimated: false, remainingKm: f.arr ? distanceKm(fix.lat, fix.lon, f.arr.lat, f.arr.lon) : null, arrivalAt: null };
  }
  const ageMs = Math.max(0, now - fix.at);
  const speed = fix.velocity && fix.velocity > 60 ? fix.velocity : CRUISE_MS;
  const travelledKm = speed * ageMs / 1_000_000;
  const live = ageMs <= LIVE_SECONDS * 1000;
  if (f.arr) {
    const fromFix = distanceKm(fix.lat, fix.lon, f.arr.lat, f.arr.lon);
    const arrivalAt = fix.at + fromFix / speed * 1_000_000 + approachAllowanceMs(fromFix);
    if (travelledKm >= fromFix || fromFix < 1) {
      // Past the expected arrival without a measurement on the ground.
      return { status: now >= arrivalAt ? "landed" : "estimated", position: { lat: f.arr.lat, lon: f.arr.lon, track: null }, estimated: true, remainingKm: 0, arrivalAt };
    }
    const [lon, lat] = geoInterpolate([fix.lon, fix.lat], [f.arr.lon, f.arr.lat])(travelledKm / fromFix);
    return {
      status: live ? "live" : "estimated",
      position: { lat, lon, track: live && fix.track != null ? fix.track : bearing(lat, lon, f.arr.lat, f.arr.lon) },
      estimated: !live, remainingKm: fromFix - travelledKm, arrivalAt,
    };
  }
  // No arrival airport: follow the last measured track for at most 20 minutes.
  if (live || (fix.track != null && ageMs <= 20 * 60_000)) {
    const position = fix.track != null ? advance(fix.lat, fix.lon, fix.track, travelledKm) : { lat: fix.lat, lon: fix.lon };
    return { status: live ? "live" : "estimated", position: { ...position, track: fix.track }, estimated: !live, remainingKm: null, arrivalAt: null };
  }
  const last = fix.track != null ? advance(fix.lat, fix.lon, fix.track, speed * 1200 / 1000) : { lat: fix.lat, lon: fix.lon };
  return { status: "lost", position: { ...last, track: fix.track }, estimated: true, remainingKm: null, arrivalAt: null };
}

function clock(ms: number): string {
  return new Intl.DateTimeFormat("nl-NL", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Amsterdam" }).format(new Date(ms));
}

function dayText(date: string): string {
  return new Intl.DateTimeFormat("nl-NL", { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`));
}

function view(f: OwnFlight, now = Date.now()): OwnFlightView {
  const e = estimate(f, now);
  const fixAge = f.fix ? Math.round((now - f.fix.at) / 1000) : null;
  let statusText: string;
  switch (e.status) {
    case "planned": statusText = `Gepland op ${dayText(f.date)}`; break;
    case "waiting": statusText = "Wacht op vertrek"; break;
    case "ground": statusText = "Aan de grond"; break;
    case "live": statusText = "Gemeten positie"; break;
    case "estimated": statusText = `Geschatte positie · laatste meting ${clock(f.fix?.at ?? now)}`; break;
    case "lost": statusText = `Buiten bereik · laatste meting ${clock(f.fix?.at ?? now)}`; break;
    default: statusText = f.landedMeasured && f.landedAt ? `Geland om ${clock(f.landedAt)}` : "Vermoedelijk geland";
  }
  let progress: number | null = null;
  if (f.dep && f.arr && e.position) {
    const done = distanceKm(f.dep.lat, f.dep.lon, e.position.lat, e.position.lon);
    const left = distanceKm(e.position.lat, e.position.lon, f.arr.lat, f.arr.lon);
    progress = e.status === "landed" ? 1 : e.status === "waiting" || e.status === "planned" || e.status === "ground" && !f.airborneAt ? 0 : done + left > 0 ? done / (done + left) : 0;
  }
  const airborne = e.status === "live" || e.status === "estimated";
  const strip = (p: Place | null) => p ? { code: p.code, icao: p.icao, name: p.name, city: p.city } : null;
  const callsign = f.callsign ?? (f.kind === "callsign" ? f.candidates[f.candidate] : null);
  return {
    id: f.id, label: f.label, callsign, airline: callsign ? getAirlineName(callsign) : null, date: f.date,
    status: e.status, statusText, position: e.position, estimated: e.estimated, fixAgeSeconds: fixAge, source: f.fix?.source ?? null,
    altitude: airborne ? f.fix?.altitude ?? null : null,
    velocity: airborne ? f.fix?.velocity ?? null : null,
    verticalRate: e.status === "live" ? f.fix?.verticalRate ?? null : null,
    departure: strip(f.dep), arrival: strip(f.arr), progress,
    remainingKm: e.remainingKm != null ? Math.round(e.remainingKm) : null,
    arrivalAt: e.arrivalAt ? new Date(e.arrivalAt).toISOString() : null,
    aircraftType: f.aircraftType, registration: f.registration,
    // The map is redrawn when the position moved about 10 km or the status changed.
    mapKey: e.position ? `${f.id}-${e.status}-${e.position.lat.toFixed(1)}-${e.position.lon.toFixed(1)}-${f.dep?.code ?? ""}-${f.arr?.code ?? ""}` : null,
  };
}

export function viewOwnFlight(f: OwnFlight): OwnFlightView {
  return view(f);
}

// ── Upstream lookups ─────────────────────────────────────────────────────────

/** How long to wait between lookups for one flight; null stops them. */
function lookupIntervalMs(f: OwnFlight, now: number): number | null {
  const e = estimate(f, now);
  if (e.status === "landed" && (f.landedMeasured || now - (e.arrivalAt ?? now) > 60 * 60_000)) return null;
  if (!f.fix) {
    const day = Date.parse(f.date);
    // Only around the day of departure, in any time zone.
    return now > day - 14 * 3_600_000 && now < day + 38 * 3_600_000 ? 5 * 60_000 : null;
  }
  if (f.fix.onGround) return 3 * 60_000;
  const age = now - f.fix.at;
  if (age > 36 * 3_600_000) return null;
  // Between two measurements the estimate carries the position, so two
  // minutes is enough while in range; out of range the source is asked less often.
  return age > 10 * 60_000 ? 5 * 60_000 : 2 * 60_000;
}

function applyRoute(f: OwnFlight, route: RouteResult): boolean {
  if (f.routeSource === "manual" || !route.departureAirport || !route.arrivalAirport) return false;
  const dep = placeFor(route.departureAirport, route.departureCoordinates);
  const arr = placeFor(route.arrivalAirport, route.arrivalCoordinates);
  if (!dep || !arr) return false;
  f.dep = dep; f.arr = arr; f.routeSource = route.routeSource ?? "adsbdb";
  return true;
}

function applyFix(f: OwnFlight, fix: Fix, identity: { callsign?: string | null; icao24?: string | null; registration?: string | null; aircraftType?: string | null }) {
  if (f.fix && fix.at <= f.fix.at) return;
  f.fix = fix;
  if (identity.callsign) f.callsign = identity.callsign.trim().toUpperCase();
  if (identity.icao24) f.icao24 = identity.icao24;
  if (identity.registration) f.registration = identity.registration;
  if (identity.aircraftType) f.aircraftType = identity.aircraftType;
  if (!fix.onGround && !f.airborneAt) f.airborneAt = fix.at;
  if (fix.onGround && f.airborneAt && (!f.arr || distanceKm(fix.lat, fix.lon, f.arr.lat, f.arr.lon) < 15)) {
    f.landedAt = fix.at; f.landedMeasured = true;
  }
}

function fixFromAircraft(a: Aircraft, ageSeconds: number): Fix | null {
  if (a.latitude == null || a.longitude == null) return null;
  return {
    lat: a.latitude, lon: a.longitude, altitude: a.baroAltitude ?? a.geoAltitude, velocity: a.velocity,
    track: a.trueTrack, verticalRate: a.verticalRate, onGround: a.onGround,
    at: Date.now() - ageSeconds * 1000, source: "adsb.fi",
  };
}

async function refresh(f: OwnFlight): Promise<void> {
  const now = Date.now();
  const interval = lookupIntervalMs(f, now);
  if (interval === null || now - f.lookupAt < interval || store.refreshing.has(f.id)) return;
  store.refreshing.add(f.id);
  f.lookupAt = now;
  try {
    const result = await fetchTrackedAircraft({ kind: f.kind, value: f.candidates[f.candidate] });
    if (result.status === "busy") {
      f.lookupAt = now - interval + 30_000; // radar had the slot; try again in half a minute
      return;
    }
    if (result.status === "found") {
      const fix = fixFromAircraft(result.aircraft, result.ageSeconds);
      if (fix) applyFix(f, fix, result.aircraft);
      if (f.routeSource !== "manual" && f.callsign && fix && !fix.onGround) {
        applyRoute(f, await fetchRoute(f.callsign, fix.lat, fix.lon));
      }
    } else {
      // Airlines with several operating certificates: next prefix next time.
      if (!f.fix && f.candidates.length > 1) f.candidate = (f.candidate + 1) % f.candidates.length;
      await refreshFromFlightradar(f);
    }
    // A flight that passed its expected arrival without a measurement on the ground.
    const e = estimate(f);
    if (e.status === "landed" && !f.landedAt) f.landedAt = e.arrivalAt ?? Date.now();
    save();
  } catch (error) {
    console.warn("[eigen vlucht] Opvraging mislukt:", error instanceof Error ? error.message : error);
  } finally {
    store.refreshing.delete(f.id);
  }
}

// ── Flightradar24 (prepared) ─────────────────────────────────────────────────
//
// Switched on by FR24_API_TOKEN. Written from the public API description and
// not yet run against a paid subscription: check the first responses in the
// log before relying on it. It is only asked when adsb.fi has no recent
// measurement, at most once per FR24_INTERVAL_SECONDS (default 300) per flight,
// because every request costs credits.

interface Fr24Position {
  lat?: number; lon?: number; track?: number; alt?: number; gspeed?: number; vspeed?: number;
  timestamp?: string; hex?: string; callsign?: string; reg?: string; type?: string;
  orig_icao?: string; dest_icao?: string; orig_iata?: string; dest_iata?: string;
}

let fr24BackoffUntil = 0;

async function refreshFromFlightradar(f: OwnFlight): Promise<void> {
  const token = process.env.FR24_API_TOKEN;
  const now = Date.now();
  if (!token || now < fr24BackoffUntil) return;
  const interval = Math.max(60, Number(process.env.FR24_INTERVAL_SECONDS) || 300) * 1000;
  if (now - f.fr24At < interval || (f.fix && now - f.fix.at < 5 * 60_000)) return;
  f.fr24At = now;
  const query = f.kind === "registration" ? `registrations=${encodeURIComponent(f.candidates[0])}`
    : f.flightNumber ? `flights=${encodeURIComponent(f.flightNumber)}`
    : `callsigns=${encodeURIComponent(f.candidates[f.candidate])}`;
  try {
    const res = await fetch(`https://fr24api.flightradar24.com/api/live/flight-positions/full?${query}`, {
      headers: { Accept: "application/json", "Accept-Version": "v1", Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(8000), cache: "no-store", redirect: "error",
    });
    if (!res.ok) {
      fr24BackoffUntil = Date.now() + 30 * 60_000;
      console.warn(`[fr24] HTTP ${res.status}; 30 minuten gepauzeerd`);
      return;
    }
    const rows = ((await res.json()) as { data?: Fr24Position[] } | null)?.data;
    const row = Array.isArray(rows) ? rows.find(r => typeof r?.lat === "number" && typeof r?.lon === "number") : undefined;
    if (!row) return;
    const at = row.timestamp ? Date.parse(row.timestamp) : NaN;
    const altitude = typeof row.alt === "number" ? row.alt * 0.3048 : null;
    applyFix(f, {
      lat: row.lat!, lon: row.lon!, altitude,
      velocity: typeof row.gspeed === "number" ? row.gspeed * 0.514444 : null,
      track: typeof row.track === "number" ? row.track : null,
      verticalRate: typeof row.vspeed === "number" ? row.vspeed * 0.00508 : null,
      onGround: altitude !== null && altitude <= 0 && (row.gspeed ?? 0) < 50,
      at: Number.isFinite(at) ? Math.min(at, Date.now()) : Date.now(), source: "fr24",
    }, { callsign: row.callsign, icao24: row.hex?.toLowerCase(), registration: row.reg, aircraftType: row.type });
    if (applyRoute(f, { departureAirport: row.orig_icao ?? row.orig_iata ?? null, arrivalAirport: row.dest_icao ?? row.dest_iata ?? null, routeSource: null })) {
      f.routeSource = "fr24";
    }
  } catch (error) {
    fr24BackoffUntil = Date.now() + 5 * 60_000;
    console.warn("[fr24] Niet bereikbaar:", error instanceof Error ? error.message : error);
  }
}
