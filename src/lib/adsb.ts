/**
 * ADS-B aircraft position client: adsb.fi primary, adsb.lol limited reserve
 *
 * Endpoint: GET https://opendata.adsb.fi/api/v3/lat/{lat}/lon/{lon}/dist/{nm}
 * - dist is in nautical miles (1 km ≈ 0.53996 nm)
 * - No authentication required
 * - Free, community-run ADS-B aggregator
 *
 * Response units (readsb format):
 *   alt_baro / alt_geom : feet  (or string "ground")
 *   gs                  : knots
 *   baro_rate / geom_rate : ft/min
 *   track               : degrees true
 *
 * Internal units (our Aircraft type):
 *   altitude : metres
 *   velocity : m/s
 *   verticalRate : m/s
 */

import type { Aircraft } from "@/types/aircraft";

const KM_TO_NM = 0.539957;

// ────────────────────────────────────────────────────────────────────────────
// Error types
// ────────────────────────────────────────────────────────────────────────────

export type AdsbErrorType =
  | "TIMEOUT"
  | "NETWORK"
  | "INVALID_RESPONSE"
  | "SERVER_ERROR"
  | "RATE_LIMIT";

const ERROR_MESSAGES: Record<AdsbErrorType, string> = {
  TIMEOUT: "Vliegtuigdata-server reageert niet. Mogelijk tijdelijk overbelast.",
  NETWORK: "Kan geen verbinding maken met de vliegtuigdata-bron.",
  INVALID_RESPONSE: "Onverwacht antwoord van de vliegtuigdata-bron.",
  SERVER_ERROR: "De vliegtuigdata-bron heeft een serverfout.",
  RATE_LIMIT: "Te veel verzoeken. Even geduld, data wordt automatisch opnieuw opgehaald.",
};

export class AdsbError extends Error {
  type: AdsbErrorType;
  constructor(type: AdsbErrorType, message: string) {
    super(message);
    this.type = type;
    this.name = "AdsbError";
  }
}

// ────────────────────────────────────────────────────────────────────────────
// Raw response types (adsb.lol / readsb format)
// ────────────────────────────────────────────────────────────────────────────

interface AdsbAc {
  hex: string;
  flight?: string;
  r?: string;          // registration
  t?: string;          // ICAO type code (e.g. "A320")
  desc?: string;       // human-readable description (e.g. "Airbus A320")
  alt_baro?: number | "ground";
  alt_geom?: number;
  gs?: number;         // ground speed in knots
  track?: number;      // true track in degrees
  baro_rate?: number;  // ft/min
  lat?: number;
  lon?: number;
  squawk?: string;
  on_ground?: boolean;
  ownOp?: string;      // operator
  category?: string;
  seen_pos?: number; // age of reported position in seconds
}

interface AdsbResponse {
  ac?: AdsbAc[];
  now?: number;
  total?: number;
}

// ────────────────────────────────────────────────────────────────────────────
// Normalisation
// ────────────────────────────────────────────────────────────────────────────

function feetToMeters(feet: number): number {
  return feet * 0.3048;
}

function knotsToMs(knots: number): number {
  return knots * 0.514444;
}

function ftMinToMs(ftMin: number): number {
  return ftMin * 0.00508;
}

function normalise(ac: AdsbAc): Aircraft {
  const onGround = ac.alt_baro === "ground" || ac.on_ground === true;
  const altBaroRaw = typeof ac.alt_baro === "number" ? ac.alt_baro : null;

  return {
    icao24: ac.hex.toLowerCase(),
    callsign: ac.flight ? ac.flight.trim() || null : null,
    originCountry: null,
    latitude: ac.lat ?? null,
    longitude: ac.lon ?? null,
    baroAltitude: altBaroRaw !== null ? feetToMeters(altBaroRaw) : null,
    geoAltitude: ac.alt_geom != null ? feetToMeters(ac.alt_geom) : null,
    onGround,
    velocity: ac.gs != null ? knotsToMs(ac.gs) : null,
    trueTrack: ac.track ?? null,
    verticalRate: ac.baro_rate != null ? ftMinToMs(ac.baro_rate) : null,
    squawk: ac.squawk ?? null,
    registration: ac.r ?? null,
    aircraftType: ac.desc ?? ac.t ?? null,
    operator: ac.ownOp ?? null,
  };
}

// ────────────────────────────────────────────────────────────────────────────
// Route lookup
// ────────────────────────────────────────────────────────────────────────────

export interface AirportCoordinates { latitude: number; longitude: number }

export interface RouteResult {
  departureAirport: string | null;
  arrivalAirport: string | null;
  routeSource?: "adsb.im" | "adsbdb" | null;
  departureCoordinates?: AirportCoordinates;
  arrivalCoordinates?: AirportCoordinates;
}

type RouteCacheEntry = { result: RouteResult; expires: number };
type RoutePlane = { callsign: string; lat: number; lng: number; icao?: string };
// 0 = inside the priority circle or about to enter it, 1 = elsewhere on the map.
type RoutePriority = 0 | 1;

// ADSB.im requires a contactable User-Agent, non-commercial use, HTTP,
// and collecting callsigns for at least 30 seconds before a routeset POST.
// Requests contain only public aircraft positions, never the viewer's location.
const ROUTE_URL = "http://adsb.im/api/0/routeset";
const ROUTE_AGENT = "Overhead/1.1 (+https://github.com/dennisvanaart-ops/overhead)";
const ROUTE_WINDOW_MS = 35_000;
// A route belongs to one flight; 15 minutes keeps the wider map from asking
// for the same callsign again while the aircraft is still in view.
const ROUTE_TTL_MS = 15 * 60_000;
const UNKNOWN_TTL_MS = 2 * 60_000;
const MAX_BATCH = 50;
const primaryCache = new Map<string, RouteCacheEntry>();
const fallbackCache = new Map<string, RouteCacheEntry>();
const MAX_QUEUE = 300;
const queue = new Map<string, RoutePlane & { touchedAt: number; priority: RoutePriority }>();
const inBatch = new Set<string>();
const fallbackInFlight = new Map<string, Promise<RouteResult>>();
let batchTimer: ReturnType<typeof setTimeout> | null = null;
let batchRunning = false;
let batchBackoffUntil = 0;
let fallbackBackoffUntil = 0;
let fallbackRequests: number[] = [];

function unknownRoute(): RouteResult {
  return { departureAirport: null, arrivalAirport: null, routeSource: null };
}

function callsignKey(value: unknown): string {
  if (typeof value !== "string") return "";
  const key = value.trim().toUpperCase();
  return /^[A-Z0-9]{2,12}$/.test(key) ? key : "";
}

function validPosition(lat: unknown, lon: unknown): boolean {
  return typeof lat === "number" && Number.isFinite(lat) && Math.abs(lat) <= 90 &&
    typeof lon === "number" && Number.isFinite(lon) && Math.abs(lon) <= 180;
}

function cacheGet(cache: Map<string, RouteCacheEntry>, key: string): RouteResult | undefined {
  const entry = cache.get(key);
  if (!entry || entry.expires <= Date.now()) {
    cache.delete(key);
    return undefined;
  }
  return entry.result;
}

function cacheSet(cache: Map<string, RouteCacheEntry>, key: string, result: RouteResult, expiry?: number) {
  const ttl = result.departureAirport && result.arrivalAirport ? ROUTE_TTL_MS : UNKNOWN_TTL_MS;
  cache.delete(key);
  cache.set(key, { result, expires: Math.min(Date.now() + ttl, expiry ?? Infinity) });
  // Small, temporary in-process caches; no route database or bulk publication.
  if (cache.size > 512) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
}

function airportCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const code = value.trim().toUpperCase();
  return /^[A-Z0-9]{3,4}$/.test(code) ? code : null;
}

function pair(codes: unknown, routeSource: "adsb.im" | "adsbdb"): RouteResult {
  if (typeof codes !== "string") return unknownRoute();
  const parts = codes.split("-");
  // Never guess a current leg from an ambiguous multi-stop route.
  if (parts.length !== 2) return unknownRoute();
  const departureAirport = airportCode(parts[0]);
  const arrivalAirport = airportCode(parts[1]);
  if (!departureAirport || !arrivalAirport || departureAirport === arrivalAirport) return unknownRoute();
  return { departureAirport, arrivalAirport, routeSource };
}

interface BatchRoute {
  callsign?: string;
  airport_codes?: string;
  _airport_codes_iata?: string;
  current_leg?: string;
  current_leg_expires?: number;
  plausible?: boolean | number;
  _airports?: unknown;
}

function withBatchCoordinates(route: RouteResult, airports: unknown): RouteResult {
  // Match by airport code, never by array order: current_leg may be a different
  // leg of a multi-stop flight. Unmatched/invalid coordinates remain absent.
  if (!route.departureAirport || !route.arrivalAirport || !Array.isArray(airports)) return route;
  function find(code: string): AirportCoordinates | undefined {
    for (const raw of airports as unknown[]) {
      if (!raw || typeof raw !== "object") continue;
      const a = raw as { icao?: unknown; iata?: unknown; lat?: unknown; lon?: unknown };
      if (airportCode(a.icao) !== code && airportCode(a.iata) !== code) continue;
      if (typeof a.lat === "number" && typeof a.lon === "number" && validPosition(a.lat, a.lon)) {
        return { latitude: a.lat, longitude: a.lon };
      }
    }
    return undefined;
  }
  const departureCoordinates = find(route.departureAirport);
  const arrivalCoordinates = find(route.arrivalAirport);
  return departureCoordinates && arrivalCoordinates ? { ...route, departureCoordinates, arrivalCoordinates } : route;
}

// The provider supplies inferred routes, not guaranteed flight plans.
// Only show routes that the provider judged plausible for the transmitted position.
export function parseBatchRoute(row: unknown, now = Date.now()): RouteResult {
  if (!row || typeof row !== "object") return unknownRoute();
  const item = row as BatchRoute;
  if (item.plausible !== true && item.plausible !== 1) return unknownRoute();
  if (item.current_leg && typeof item.current_leg_expires === "number" &&
      item.current_leg_expires * 1000 > now) {
    const current = pair(item.current_leg, "adsb.im");
    if (current.departureAirport) return withBatchCoordinates(current, item._airports);
  }
  const route = pair(item.airport_codes, "adsb.im");
  if (route.departureAirport) return withBatchCoordinates(route, item._airports);
  return withBatchCoordinates(pair(item._airport_codes_iata, "adsb.im"), item._airports);
}

function scheduleBatch() {
  if (batchTimer || batchRunning || !queue.size) return;
  const delay = Math.max(ROUTE_WINDOW_MS, batchBackoffUntil - Date.now());
  batchTimer = setTimeout(() => {
    batchTimer = null;
    void flushBatch();
  }, delay);
  // Node service runs continuously; do not keep a build/test process alive solely for a route job.
  (batchTimer as unknown as { unref?: () => void }).unref?.();
}

function enqueueRoute(callsign: unknown, lat: number, lon: number, icao?: string, priority: RoutePriority = 0) {
  const key = callsignKey(callsign);
  if (!key || !validPosition(lat, lon) || cacheGet(primaryCache, key) || inBatch.has(key)) return;
  if (!queue.has(key) && queue.size >= MAX_QUEUE) {
    for (const [cs, item] of queue) {
      if (Date.now() - item.touchedAt > 120_000) queue.delete(cs);
    }
    if (queue.size >= MAX_QUEUE) return;
  }
  queue.set(key, {
    callsign: key,
    touchedAt: Date.now(),
    // A flight that was first seen far away keeps its place in the Map; the
    // priority moves it forward once it enters the priority circle.
    priority: Math.min(priority, queue.get(key)?.priority ?? 1) as RoutePriority,
    lat: Math.round(lat * 10_000) / 10_000,
    lng: Math.round(lon * 10_000) / 10_000,
    ...(typeof icao === "string" && /^[0-9a-f]{6}$/i.test(icao) ? { icao: icao.toLowerCase() } : {}),
  });
  scheduleBatch();
}

function retryWait(response: Response, defaultMs: number): number {
  const header = response.headers.get("retry-after");
  if (!header) return defaultMs;
  const seconds = Number(header);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now();
  return Number.isFinite(ms) ? Math.max(defaultMs, Math.min(24 * 60 * 60_000, ms)) : defaultMs;
}

async function flushBatch() {
  if (batchRunning || !queue.size) return;
  for (const [cs, item] of queue) {
    if (Date.now() - item.touchedAt > 120_000) queue.delete(cs);
  }
  if (!queue.size) return;
  batchRunning = true;
  // Stable sort: nearby and approaching flights first, then the rest of the map.
  const planes: RoutePlane[] = [...queue.values()].sort((a, b) => a.priority - b.priority).slice(0, MAX_BATCH)
    .map(({ touchedAt: _touchedAt, priority: _priority, ...plane }) => plane);
  for (const plane of planes) {
    queue.delete(plane.callsign);
    inBatch.add(plane.callsign);
  }
  try {
    const res = await fetch(ROUTE_URL, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json", "User-Agent": ROUTE_AGENT },
      body: JSON.stringify({ planes }),
      signal: AbortSignal.timeout(8_000),
      redirect: "error",
      cache: "no-store",
    });
    if (!res.ok) {
      batchBackoffUntil = Date.now() + retryWait(res, res.status === 403 ? 30 * 60_000 : res.status === 429 ? 10 * 60_000 : 2 * 60_000);
      console.warn(`[adsb.im route] HTTP ${res.status}; batching gepauzeerd`);
      return;
    }
    const data: unknown = await res.json();
    if (!Array.isArray(data)) throw new Error("Onverwachte route-response");
    const results = new Map<string, BatchRoute>();
    for (const row of data) {
      if (!row || typeof row !== "object") continue;
      const key = callsignKey((row as BatchRoute).callsign);
      if (key && inBatch.has(key)) results.set(key, row as BatchRoute);
    }
    let plausible = 0;
    for (const plane of planes) {
      const row = results.get(plane.callsign);
      const result = parseBatchRoute(row);
      const expiry = row?.current_leg_expires;
      const expires = typeof expiry === "number" && expiry * 1000 > Date.now() ? expiry * 1000 : undefined;
      cacheSet(primaryCache, plane.callsign, result, expires);
      if (result.departureAirport) plausible++;
    }
    console.info(`[adsb.im route] ${plausible}/${planes.length} plausibele routes`);
  } catch (error) {
    batchBackoffUntil = Date.now() + 2 * 60_000;
    console.warn("[adsb.im route] Tijdelijk niet bereikbaar:", error instanceof Error ? error.message : "onbekende fout");
  } finally {
    for (const plane of planes) inBatch.delete(plane.callsign);
    batchRunning = false;
    scheduleBatch();
  }
}

interface DirectoryAirport {
  icao_code?: string;
  iata_code?: string;
  latitude?: number;
  longitude?: number;
}
interface DirectoryRoute {
  callsign?: string;
  callsign_icao?: string;
  callsign_iata?: string;
  origin?: DirectoryAirport;
  midpoint?: DirectoryAirport;
  destination?: DirectoryAirport;
}
function distance(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const rad = Math.PI / 180;
  const a = Math.sin((lat2 - lat1) * rad / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin((lon2 - lon1) * rad / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.max(0, Math.min(1, a))));
}

// A callsign directory is a scheduled-route estimate only. A conservative
// geographic check avoids showing a route that clearly cannot fit this flight.
export function parseDirectoryRoute(body: unknown, key: string, lat: number, lon: number): RouteResult {
  if (!body || typeof body !== "object" || !validPosition(lat, lon)) return unknownRoute();
  const route = (body as { response?: { flightroute?: DirectoryRoute } }).response?.flightroute;
  if (!route || route.midpoint || !route.origin || !route.destination) return unknownRoute();
  if (![route.callsign, route.callsign_icao, route.callsign_iata].some(c => callsignKey(c) === key)) return unknownRoute();
  const a = route.origin, b = route.destination;
  if (!validPosition(a.latitude, a.longitude) || !validPosition(b.latitude, b.longitude)) return unknownRoute();
  const length = distance(a.latitude!, a.longitude!, b.latitude!, b.longitude!);
  const via = distance(a.latitude!, a.longitude!, lat, lon) + distance(lat, lon, b.latitude!, b.longitude!);
  if (length < 10 || via > length + Math.max(120, length * 0.15)) return unknownRoute();
  const matched = pair(`${airportCode(a.icao_code) ?? airportCode(a.iata_code) ?? ""}-${airportCode(b.icao_code) ?? airportCode(b.iata_code) ?? ""}`, "adsbdb");
  return matched.departureAirport && matched.arrivalAirport ? {
    ...matched,
    departureCoordinates: { latitude: a.latitude!, longitude: a.longitude! },
    arrivalCoordinates: { latitude: b.latitude!, longitude: b.longitude! },
  } : matched;
}

async function lookupDirectory(key: string, lat: number, lon: number): Promise<RouteResult> {
  const cached = cacheGet(fallbackCache, key);
  if (cached) return cached;
  const running = fallbackInFlight.get(key);
  if (running) return running;
  // Only conventional airline callsigns, modest rate and no automated scraping/bulk storage.
  if (!/^[A-Z]{3}[0-9][A-Z0-9]{0,5}$/.test(key) || Date.now() < fallbackBackoffUntil) return unknownRoute();
  fallbackRequests = fallbackRequests.filter(t => Date.now() - t < 60_000);
  if (fallbackRequests.length >= 10 || fallbackInFlight.size >= 4) return unknownRoute();
  fallbackRequests.push(Date.now());
  const task = (async () => {
    let result = unknownRoute();
    try {
      const res = await fetch(`https://api.adsbdb.com/v0/callsign/${encodeURIComponent(key)}`, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(3_500),
        cache: "no-store",
        redirect: "error",
      });
      if (res.ok) {
        result = parseDirectoryRoute(await res.json(), key, lat, lon);
      } else if (res.status === 429 || res.status === 403) {
        fallbackBackoffUntil = Date.now() + retryWait(res, 5 * 60_000);
      }
    } catch {
      // The radar must keep working even if both route sources are unavailable.
    }
    cacheSet(fallbackCache, key, result);
    return result;
  })();
  fallbackInFlight.set(key, task);
  try { return await task; }
  finally { fallbackInFlight.delete(key); }
}

export async function fetchRoute(callsign: string, lat: number, lon: number): Promise<RouteResult> {
  const key = callsignKey(callsign);
  if (!key || !validPosition(lat, lon)) return unknownRoute();
  const primary = cacheGet(primaryCache, key);
  if (primary?.departureAirport) return primary;
  enqueueRoute(key, lat, lon);
  return lookupDirectory(key, lat, lon);
}


/** Enrich a position snapshot without waiting for a route provider.
 * The existing nearby request already queues callsigns for a 35-second batch.
 * All clients share those in-process results and the directory rate limit.
 */
export function routeForSnapshot(a: Aircraft, directoryFallback = true): RouteResult {
  const key = callsignKey(a.callsign);
  if (!key || key.startsWith("LIFELN") || a.latitude == null || a.longitude == null ||
      !validPosition(a.latitude, a.longitude)) return unknownRoute();
  const primary = cacheGet(primaryCache, key);
  if (primary?.departureAirport && primary.arrivalAirport) return primary;
  const fallback = cacheGet(fallbackCache, key);
  enqueueRoute(key, a.latitude, a.longitude, a.icao24, directoryFallback ? 0 : 1);
  if (fallback?.departureAirport && fallback.arrivalAirport) return fallback;
  // Give the bulk source the first chance. Only a negative answer or provider
  // backoff permits the bounded directory fallback; never await a per-flight
  // lookup in this endpoint. lookupDirectory deduplicates and rate limits.
  if (directoryFallback && !fallback && (primary || batchBackoffUntil > Date.now())) {
    void lookupDirectory(key, a.latitude, a.longitude).catch(() => undefined);
  }
  return unknownRoute();
}

// ────────────────────────────────────────────────────────────────────────────
// Public API
// ────────────────────────────────────────────────────────────────────────────


export type PositionSource = "adsb.fi" | "adsb.lol";
export interface NearbySnapshot {
  aircraft: Aircraft[];
  source: PositionSource;
  sourceUrl: string;
  observedAt: string;
}

const POSITION_PROVIDERS = {
  "adsb.fi": { base: "https://opendata.adsb.fi/api/v3", home: "https://adsb.fi/", intervalMs: 2000 },
  // Keyless adsb.lol permits 500 per day. At most 432/day on a single server,
  // only when the independent primary provider is unavailable.
  "adsb.lol": { base: "https://api.adsb.lol/v2", home: "https://www.adsb.lol/", intervalMs: 200_000 },
} as const;
const positionState: Record<PositionSource, { nextAt: number; backoffUntil: number; pending?: boolean }> = {
  "adsb.fi": { nextAt: 0, backoffUntil: 0 },
  "adsb.lol": { nextAt: 0, backoffUntil: 0 },
};
// Use a monotone clock and recheck after every timer wakeup. A request may
// start only after the previous response plus the unchanged provider interval.
// This also prevents fetch setup time from shortening the on-wire interval.
async function takePositionSlot(source: PositionSource, maxWait: number): Promise<boolean> {
  const state = positionState[source], started = performance.now();
  while (true) {
    if (state.pending || state.backoffUntil > Date.now()) return false;
    const now = performance.now(), wait = Math.max(0, state.nextAt - now);
    if (wait > 0 && now - started + wait > maxWait) return false;
    if (wait > 0) {
      await new Promise(resolve => setTimeout(resolve, Math.ceil(wait)));
      continue;
    }
    state.pending = true;
    return true;
  }
}
function releasePositionSlot(source: PositionSource): void {
  const state = positionState[source];
  state.nextAt = performance.now() + POSITION_PROVIDERS[source].intervalMs;
  state.pending = false;
}
const POSITION_CACHE_MS = 15_000;
const positionCache = new Map<string, { snapshot: NearbySnapshot; expires: number }>();
const positionInFlight = new Map<string, Promise<NearbySnapshot>>();

function providerRetryMs(response: Response, defaultMs: number): number {
  const header = response.headers.get("retry-after");
  if (!header) return defaultMs;
  const seconds = Number(header);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now();
  return Number.isFinite(ms) ? Math.max(defaultMs, ms) : defaultMs;
}

function readAircraft(data: unknown, lat: number, lon: number, radiusKm: number): Aircraft[] {
  if (!data || typeof data !== "object" || !Array.isArray((data as AdsbResponse).ac)) {
    throw new AdsbError("INVALID_RESPONSE", ERROR_MESSAGES.INVALID_RESPONSE);
  }
  const timestamp = (data as AdsbResponse).now;
  if (typeof timestamp === "number") {
    const millis = timestamp < 1e12 ? timestamp * 1000 : timestamp;
    if (Date.now() - millis > 60_000 || millis - Date.now() > 60_000) {
      throw new AdsbError("INVALID_RESPONSE", "Vliegtuigposities zijn niet actueel.");
    }
  }
  return (data as Required<Pick<AdsbResponse, "ac">>).ac
    .filter((ac) => ac && typeof ac.hex === "string" && /^~?[0-9a-f]{6}$/i.test(ac.hex)
      && validPosition(ac.lat, ac.lon)
      && (ac.seen_pos === undefined || (typeof ac.seen_pos === "number" && ac.seen_pos >= 0 && ac.seen_pos <= 60))
      && (ac.flight === undefined || typeof ac.flight === "string"))
    .map(normalise)
    .filter((a) => !a.onGround && a.latitude != null && a.longitude != null
      && distance(lat, lon, a.latitude, a.longitude) <= radiusKm + 0.1);
}

async function requestPositions(source: PositionSource, lat: number, lon: number, radiusKm: number): Promise<NearbySnapshot> {
  const config = POSITION_PROVIDERS[source], state = positionState[source];
  const now = Date.now();
  if (state.backoffUntil > now) throw new AdsbError("RATE_LIMIT", ERROR_MESSAGES.RATE_LIMIT);
  // Keep the existing maximum queue waits and provider quotas.
  if (!await takePositionSlot(source, source === "adsb.fi" ? 3000 : 0)) throw new AdsbError("RATE_LIMIT", ERROR_MESSAGES.RATE_LIMIT);

  const nm = Math.min(250, Math.ceil(radiusKm * KM_TO_NM));
  const url = `${config.base}/lat/${lat.toFixed(4)}/lon/${lon.toFixed(4)}/dist/${nm}`;
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": "Overhead/1.2 (+https://github.com/dennisvanaart-ops/overhead)" },
      signal: AbortSignal.timeout(6000),
      cache: "no-store",
      redirect: "error",
    });
  } catch (error) {
    state.backoffUntil = Date.now() + 30_000;
    console.warn(`[${source}] Positiebron niet bereikbaar`);
    throw new AdsbError(error instanceof DOMException && error.name === "TimeoutError" ? "TIMEOUT" : "NETWORK", ERROR_MESSAGES.NETWORK);
  } finally {
    releasePositionSlot(source);
  }
  if (response.status === 429 || response.status === 403) {
    state.backoffUntil = Date.now() + providerRetryMs(response, source === "adsb.lol" ? 24 * 60 * 60_000 : (response.status === 403 ? 24 * 60 * 60_000 : 60_000));
    console.warn(`[${source}] HTTP ${response.status}; respecteren wachttijd databron`);
    throw new AdsbError("RATE_LIMIT", ERROR_MESSAGES.RATE_LIMIT);
  }
  if (!response.ok) {
    state.backoffUntil = Date.now() + (response.status >= 500 ? 30_000 : 60 * 60_000);
    console.warn(`[${source}] HTTP ${response.status}`);
    throw new AdsbError("SERVER_ERROR", ERROR_MESSAGES.SERVER_ERROR);
  }
  try {
    const aircraft = readAircraft(await response.json(), lat, lon, radiusKm);
    return { aircraft, source, sourceUrl: config.home, observedAt: new Date().toISOString() };
  } catch (error) {
    state.backoffUntil = Date.now() + 30_000;
    if (error instanceof AdsbError) throw error;
    throw new AdsbError("INVALID_RESPONSE", ERROR_MESSAGES.INVALID_RESPONSE);
  }
}

export async function fetchNearbySnapshot(lat: number, lon: number, radiusKm = 50, queueRoutes = true): Promise<NearbySnapshot> {
  if (!validPosition(lat, lon) || !Number.isFinite(radiusKm) || radiusKm < 1 || radiusKm > 463) {
    throw new AdsbError("INVALID_RESPONSE", "Ongeldige positie of straal.");
  }
  // Exact same area combines concurrent calls; short cache expires rather than
  // returning obsolete positions as live to the existing Nest client.
  const key = `${lat.toFixed(4)}:${lon.toFixed(4)}:${radiusKm}:${queueRoutes ? "default" : "predict"}`;
  const cached = positionCache.get(key);
  if (cached && cached.expires > Date.now()) return cached.snapshot;
  const running = positionInFlight.get(key);
  if (running) return running;
  if (positionInFlight.size >= 4) throw new AdsbError("RATE_LIMIT", ERROR_MESSAGES.RATE_LIMIT);
  const task = (async () => {
    let snapshot: NearbySnapshot;
    try {
      snapshot = await requestPositions("adsb.fi", lat, lon, radiusKm);
    } catch (primaryError) {
      // Only fall back after failure or a provider-issued backoff. A local
      // request burst must not turn into additional traffic at the other source.
      if (positionState["adsb.fi"].backoffUntil <= Date.now()) throw primaryError;
      try {
        snapshot = await requestPositions("adsb.lol", lat, lon, radiusKm);
      } catch {
        throw primaryError;
      }
    }
    positionCache.delete(key);
    positionCache.set(key, { snapshot, expires: Date.now() + POSITION_CACHE_MS });
    while (positionCache.size > 64) {
      const oldest = positionCache.keys().next().value;
      if (oldest === undefined) break;
      positionCache.delete(oldest);
    }
    for (const a of queueRoutes ? snapshot.aircraft.slice(0, MAX_BATCH) : []) {
      if (a.callsign && a.latitude != null && a.longitude != null) {
        enqueueRoute(a.callsign, a.latitude, a.longitude, a.icao24);
      }
    }
    return snapshot;
  })();
  positionInFlight.set(key, task);
  try { return await task; }
  finally { positionInFlight.delete(key); }
}


/** Prioritize aircraft actually in range, then aircraft predicted to enter
 * within five minutes, using measured track/groundspeed only. Never publish
 * extrapolated positions. The next snapshot re-evaluates changed tracks. */
export function prepareNearbyRoutes(snapshot: NearbySnapshot, lat: number, lon: number, radiusKm: number): { local: Aircraft[]; approaching: Aircraft[]; nextPollSeconds: number } {
  const local: { a: Aircraft; d: number }[] = [];
  const approaching: { a: Aircraft; eta: number }[] = [];
  for (const a of snapshot.aircraft) {
    if (a.latitude == null || a.longitude == null) continue;
    const d = distance(lat, lon, a.latitude, a.longitude);
    if (d <= radiusKm + 0.1) { local.push({a,d}); continue; }
    if (a.trueTrack == null || a.velocity == null || !Number.isFinite(a.trueTrack) ||
        !Number.isFinite(a.velocity) || a.velocity <= 10) continue;
    const east = ((a.longitude - lon + 540) % 360 - 180) * 111.195 * Math.cos(lat * Math.PI / 180);
    const north = (a.latitude - lat) * 111.195;
    const h = a.trueTrack * Math.PI / 180, speed = a.velocity / 1000;
    const vx = Math.sin(h) * speed, vy = Math.cos(h) * speed;
    const v2 = vx * vx + vy * vy, dot = east * vx + north * vy;
    const c = east * east + north * north - radiusKm * radiusKm;
    const discriminant = dot * dot - v2 * c;
    if (dot >= 0 || discriminant < 0) continue;
    const eta = (-dot - Math.sqrt(discriminant)) / v2;
    if (eta >= 0 && eta <= 300) approaching.push({a,eta});
  }
  local.sort((a,b)=>a.d-b.d); approaching.sort((a,b)=>a.eta-b.eta);
  // Nearby flights first, then incoming aircraft. The rest of the snapshot
  // follows at low priority via routeForSnapshot(a, false) in the API route.
  // Outside the radar, do not initiate individual directory fallback calls.
  for (const a of [...local.map(x=>x.a), ...approaching.map(x=>x.a)].slice(0, MAX_BATCH)) {
    if (a.callsign && !a.callsign.startsWith("LIFELN") && a.latitude != null && a.longitude != null)
      enqueueRoute(a.callsign, a.latitude, a.longitude, a.icao24, 0);
  }
  const eta = approaching[0]?.eta ?? Infinity;
  // Keep the radar at 15s while traffic is visible or imminent; in quiet
  // periods relax to at most 45s, so unexpected new transponders are still found.
  const nextPollSeconds = local.length ? 15 : Math.max(15, Math.min(45, Math.floor(eta / 2 / 5) * 5));
  return { local: local.map(x=>x.a), approaching: approaching.slice(0,12).map(x=>x.a), nextPollSeconds };
}

// ────────────────────────────────────────────────────────────────────────────
// Single-flight lookups for "Eigen vlucht"
// ────────────────────────────────────────────────────────────────────────────

export type TrackedLookup = { kind: "callsign" | "registration"; value: string };
export type TrackedResult =
  | { status: "found"; aircraft: Aircraft; ageSeconds: number }
  | { status: "none" }
  | { status: "busy" };

let trackedBackoffUntil = 0;

/** One aircraft by callsign or registration, anywhere adsb.fi has coverage.
 * Shares the adsb.fi request slot with the radar and steps aside when the
 * radar is waiting, so this never adds a burst at the source. */
export async function fetchTrackedAircraft(lookup: TrackedLookup): Promise<TrackedResult> {
  const value = lookup.value.trim().toUpperCase();
  if (!/^[A-Z0-9-]{2,12}$/.test(value)) return { status: "none" };
  const state = positionState["adsb.fi"], config = POSITION_PROVIDERS["adsb.fi"];
  const now = Date.now();
  if (state.backoffUntil > now || trackedBackoffUntil > now) return { status: "busy" };
  if (!await takePositionSlot("adsb.fi", 1000)) return { status: "busy" };
  let response: Response;
  try {
    response = await fetch(`https://opendata.adsb.fi/api/v2/${lookup.kind}/${encodeURIComponent(value)}`, {
      headers: { Accept: "application/json", "User-Agent": "Overhead/1.3 (+https://github.com/dennisvanaart-ops/overhead)" },
      signal: AbortSignal.timeout(6000),
      cache: "no-store",
      redirect: "error",
    });
  } catch {
    trackedBackoffUntil = Date.now() + 60_000;
    return { status: "busy" };
  } finally {
    releasePositionSlot("adsb.fi");
  }
  if (response.status === 429 || response.status === 403) {
    // Same consequence as for the radar: the source asked this server to wait.
    state.backoffUntil = Date.now() + providerRetryMs(response, response.status === 403 ? 24 * 60 * 60_000 : 60_000);
    return { status: "busy" };
  }
  if (!response.ok) {
    // adsb.fi counts 4xx answers toward a temporary restriction; do not repeat them.
    trackedBackoffUntil = Date.now() + 15 * 60_000;
    console.warn(`[adsb.fi] Vluchtopvraging HTTP ${response.status}`);
    return { status: "busy" };
  }
  let data: unknown;
  try { data = await response.json(); } catch { return { status: "none" }; }
  const rows = (data as AdsbResponse | null)?.ac;
  if (!Array.isArray(rows)) return { status: "none" };
  let best: AdsbAc | null = null;
  for (const ac of rows) {
    if (!ac || typeof ac.hex !== "string" || !/^~?[0-9a-f]{6}$/i.test(ac.hex) || !validPosition(ac.lat, ac.lon)) continue;
    const age = typeof ac.seen_pos === "number" && ac.seen_pos >= 0 ? ac.seen_pos : 0;
    if (age > 600) continue;
    if (!best || age < (best.seen_pos ?? 0)) best = ac;
  }
  if (!best) return { status: "none" };
  return { status: "found", aircraft: normalise(best), ageSeconds: Math.round(best.seen_pos ?? 0) };
}

/** Scheduled route for a callsign the user named, without a position to test
 * it against. Same directory, same rate limit as the radar fallback. */
export async function fetchScheduledRoute(callsign: string): Promise<RouteResult> {
  const key = callsignKey(callsign);
  if (!/^[A-Z]{3}[0-9][A-Z0-9]{0,5}$/.test(key) || Date.now() < fallbackBackoffUntil) return unknownRoute();
  fallbackRequests = fallbackRequests.filter(t => Date.now() - t < 60_000);
  if (fallbackRequests.length >= 10) return unknownRoute();
  fallbackRequests.push(Date.now());
  try {
    const res = await fetch(`https://api.adsbdb.com/v0/callsign/${encodeURIComponent(key)}`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(3_500),
      cache: "no-store",
      redirect: "error",
    });
    if (res.status === 429 || res.status === 403) fallbackBackoffUntil = Date.now() + retryWait(res, 5 * 60_000);
    if (!res.ok) return unknownRoute();
    const route = ((await res.json()) as { response?: { flightroute?: DirectoryRoute } } | null)?.response?.flightroute;
    if (!route || route.midpoint || !route.origin || !route.destination) return unknownRoute();
    const a = route.origin, b = route.destination;
    const matched = pair(`${airportCode(a.icao_code) ?? airportCode(a.iata_code) ?? ""}-${airportCode(b.icao_code) ?? airportCode(b.iata_code) ?? ""}`, "adsbdb");
    if (!matched.departureAirport || !validPosition(a.latitude, a.longitude) || !validPosition(b.latitude, b.longitude)) return matched;
    return {
      ...matched,
      departureCoordinates: { latitude: a.latitude!, longitude: a.longitude! },
      arrivalCoordinates: { latitude: b.latitude!, longitude: b.longitude! },
    };
  } catch {
    return unknownRoute();
  }
}

// Preserve the original exported helper for any existing server clients.
export async function fetchNearbyAircraft(lat: number, lon: number, radiusKm = 50): Promise<Aircraft[]> {
  return (await fetchNearbySnapshot(lat, lon, radiusKm)).aircraft;
}

