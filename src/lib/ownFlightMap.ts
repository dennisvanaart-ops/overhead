/**
 * Map for one "Eigen vlucht", drawn on the server as SVG so the TV only has to
 * show an image. Same frame as the Rotterdam map (1024 × 576), in the colours
 * of the layout that asks for it, with the aircraft in the part of the screen
 * that the cards leave free.
 *
 * Zoom: the closest of five levels at which at least three named places lie
 * in the free part of the screen. Above land that gives a regional map; above
 * open ocean the view widens until coasts and cities come into the frame.
 *
 * Data: Natural Earth (public domain) via the world-atlas package, and
 * Natural Earth populated places with Dutch names in src/data/cities.json.
 * No map tiles are requested from anyone.
 */

import { geoAzimuthalEquidistant, geoCentroid, geoDistance, geoInterpolate, geoPath, type GeoProjection } from "d3-geo";
import { feature } from "topojson-client";
import type { Feature, FeatureCollection, Geometry, Position } from "geojson";
import type { Topology, GeometryCollection } from "topojson-specification";
import world10 from "world-atlas/countries-10m.json";
import world50 from "world-atlas/countries-50m.json";
import world110 from "world-atlas/countries-110m.json";
import rawCities from "@/data/cities.json";
import { estimate, distanceKm, type OwnFlight } from "@/lib/ownFlights";

const W = 1024, H = 576;
const EARTH_KM = 6371;

interface Rect { x0: number; y0: number; x1: number; y1: number }
/** Colours and free screen area of one TV layout. */
interface Theme {
  focus: [number, number]; // where the aircraft sits
  stage: Rect; // part of the frame that header, cards and footer leave free
  labels: Rect;
  inset: Rect;
  sea: string; land: string; border: string; coast: string;
  ink: string; label: string; halo: string; accent: string; route: string;
  ringFill: string; markFill: string; insetEdge: string;
}
export type MapTheme = "day" | "night";
const THEMES: Record<MapTheme, Theme> = {
  // day.html: cards cover the left 60%, the aircraft sits where Rotterdam does.
  day: {
    focus: [837, 273], stage: { x0: 655, y0: 70, x1: 1012, y1: 488 }, labels: { x0: 622, y0: 66, x1: 1014, y1: 492 }, inset: { x0: 856, y0: 390, x1: 1012, y1: 488 },
    sea: "#94c1e0", land: "#eef2f5", border: "#c3d1dc", coast: "#86aeca",
    ink: "#102b45", label: "#476071", halo: "#eef3f6", accent: "#c76825", route: "#102b45",
    ringFill: `fill="#fff" fill-opacity=".9"`, markFill: "#fff", insetEdge: "#fff",
  },
  // index.html (dark): a 28vw column on the left, the footer across the bottom.
  night: {
    focus: [728, 262], stage: { x0: 444, y0: 80, x1: 1012, y1: 448 }, labels: { x0: 436, y0: 76, x1: 1014, y1: 452 }, inset: { x0: 852, y0: 348, x1: 1012, y1: 448 },
    sea: "#0c1a26", land: "#1a3245", border: "#2c4b60", coast: "#2c4b60",
    ink: "#dbe6ec", label: "#849eae", halo: "#0c1a26", accent: "#6fe3ee", route: "#6fe3ee",
    ringFill: `fill="#6fe3ee" fill-opacity=".14"`, markFill: "#08161f", insetEdge: "#3a5b70",
  },
};

type Resolution = "10m" | "50m" | "110m";
interface Level { km: number; rank: number; need: number; resolution: Resolution }
// km = width of the free part of the screen; rank = Natural Earth scale rank
// of the places that count (0 = world city, 8 = regional town).
const LEVELS: Level[] = [
  { km: 400, rank: 8, need: 3, resolution: "10m" },
  { km: 900, rank: 7, need: 3, resolution: "10m" },
  { km: 2000, rank: 4, need: 3, resolution: "50m" },
  { km: 4500, rank: 2, need: 2, resolution: "50m" },
  { km: 8000, rank: 1, need: 0, resolution: "110m" },
];

type City = [name: string, lat: number, lon: number, rank: number];
const CITIES = rawCities as unknown as City[];

interface Shape { feature: Feature<Geometry>; centre: [number, number]; radius: number }
const layers = new Map<Resolution, Shape[]>();

function eachPosition(geometry: Geometry, visit: (p: Position) => void) {
  if (geometry.type === "Polygon") geometry.coordinates.forEach(ring => ring.forEach(visit));
  else if (geometry.type === "MultiPolygon") geometry.coordinates.forEach(poly => poly.forEach(ring => ring.forEach(visit)));
}

/** Countries of one resolution, each with a bounding circle so a regional map
 * only projects the countries that can reach the frame. */
function layer(resolution: Resolution): Shape[] {
  const known = layers.get(resolution);
  if (known) return known;
  const topology = (resolution === "10m" ? world10 : resolution === "50m" ? world50 : world110) as unknown as Topology;
  const collection = feature(topology, topology.objects.countries as GeometryCollection) as FeatureCollection<Geometry>;
  const shapes = collection.features.map(f => {
    const centre = geoCentroid(f);
    let radius = 0, index = 0;
    eachPosition(f.geometry, p => {
      if (index++ % 4 === 0) radius = Math.max(radius, geoDistance(centre, p as [number, number]));
    });
    return { feature: f, centre, radius: radius + 0.01 };
  });
  layers.set(resolution, shapes);
  return shapes;
}

function reachPixels(t: Theme): number {
  return Math.hypot(Math.max(t.focus[0], W - t.focus[0]), Math.max(t.focus[1], H - t.focus[1]));
}

function projectionFor(t: Theme, lat: number, lon: number, stageKm: number): GeoProjection {
  const pixelsPerKm = (t.stage.x1 - t.stage.x0) / stageKm;
  const reachKm = reachPixels(t) / pixelsPerKm;
  return geoAzimuthalEquidistant()
    .rotate([-lon, -lat])
    .scale(EARTH_KM * pixelsPerKm)
    .translate(t.focus)
    .clipAngle(Math.min(179, reachKm / EARTH_KM * 180 / Math.PI + 3))
    .clipExtent([[0, 0], [W, H]]);
}

function inBox(p: [number, number] | null, box: Rect): p is [number, number] {
  return !!p && p[0] >= box.x0 && p[0] <= box.x1 && p[1] >= box.y0 && p[1] <= box.y1;
}

function citiesNear(lat: number, lon: number, km: number): City[] {
  const limit = km / EARTH_KM;
  return CITIES.filter(c => Math.abs(c[1] - lat) * Math.PI / 180 <= limit && geoDistance([lon, lat], [c[2], c[1]]) <= limit);
}

function chooseLevel(t: Theme, lat: number, lon: number): Level {
  for (const level of LEVELS) {
    if (!level.need) return level;
    const projection = projectionFor(t, lat, lon, level.km);
    let count = 0;
    for (const c of citiesNear(lat, lon, level.km)) {
      if (c[3] <= level.rank && inBox(projection([c[2], c[1]]), t.stage) && ++count >= level.need) return level;
    }
  }
  return LEVELS[LEVELS.length - 1];
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const n = (v: number) => (Math.round(v * 10) / 10).toString();
const PLANE = "M0 -10 L2.1 -3 L9 3 L9 5 L2 2 L1.6 7 L4 9 L4 10 L0 9 L-4 10 L-4 9 L-1.6 7 L-2 2 L-9 5 L-9 3 L-2.1 -3Z";
const halo = (t: Theme) => `paint-order="stroke" stroke="${t.halo}" stroke-width="2.8" stroke-linejoin="round"`;

interface Box { x: number; y: number; w: number; h: number }
const overlaps = (a: Box, b: Box) => !(a.x + a.w < b.x || b.x + b.w < a.x || a.y + a.h < b.y || b.y + b.h < a.y);

function land(t: Theme, projection: GeoProjection, resolution: Resolution, centre: [number, number], reachRad: number, stroke: boolean): string {
  const path = geoPath(projection).digits(1);
  let d = "";
  for (const shape of layer(resolution)) {
    if (geoDistance(centre, shape.centre) - shape.radius > reachRad) continue;
    d += path(shape.feature) ?? "";
  }
  return d ? `<path d="${d}" fill="${t.land}" ${stroke ? `stroke="${t.border}" stroke-width=".8"` : `stroke="${t.coast}" stroke-width=".4"`} stroke-linejoin="round"/>` : "";
}

function scaleBar(t: Theme, stageKm: number): string {
  const pixelsPerKm = (t.stage.x1 - t.stage.x0) / stageKm;
  const km = [50, 100, 250, 500, 1000, 2000].find(v => v * pixelsPerKm >= 60) ?? 2000;
  const x = t.stage.x0 + 8, y = t.stage.y1 - 6, w = km * pixelsPerKm;
  return `<path d="M${n(x)} ${y - 4}V${y}H${n(x + w)}V${y - 4}" fill="none" stroke="${t.label}" stroke-width="1.2"/>` +
    `<text x="${n(x + w + 5)}" y="${y}" font-size="9.5" fill="${t.label}" ${halo(t)}>${km.toLocaleString("nl-NL")} km</text>`;
}

function inset(t: Theme, f: OwnFlight, position: { lat: number; lon: number } | null): string {
  if (!f.dep || !f.arr) return "";
  const INSET = t.inset, INK = t.route, SEA = t.sea, ACCENT = t.accent;
  const a: [number, number] = [f.dep.lon, f.dep.lat], b: [number, number] = [f.arr.lon, f.arr.lat];
  const mid = geoInterpolate(a, b)(0.5);
  const line = { type: "LineString" as const, coordinates: [a, b] };
  const pad = 12;
  const projection = geoAzimuthalEquidistant().rotate([-mid[0], -mid[1]])
    .fitExtent([[INSET.x0 + pad, INSET.y0 + pad], [INSET.x1 - pad, INSET.y1 - pad]], line)
    .clipExtent([[INSET.x0, INSET.y0], [INSET.x1, INSET.y1]]);
  const reach = Math.hypot(INSET.x1 - INSET.x0, INSET.y1 - INSET.y0) / projection.scale();
  projection.clipAngle(Math.min(179, reach * 180 / Math.PI + 3));
  const path = geoPath(projection).digits(1);
  const w = INSET.x1 - INSET.x0, h = INSET.y1 - INSET.y0;
  const dot = (p: [number, number] | null, r: number, fill: string) => p ? `<circle cx="${n(p[0])}" cy="${n(p[1])}" r="${r}" fill="${fill}" stroke="${t.halo}" stroke-width="1"/>` : "";
  return `<g><rect x="${INSET.x0}" y="${INSET.y0}" width="${w}" height="${h}" rx="6" fill="${SEA}"/>` +
    `<clipPath id="inset"><rect x="${INSET.x0}" y="${INSET.y0}" width="${w}" height="${h}" rx="6"/></clipPath><g clip-path="url(#inset)">` +
    land(t, projection, "110m", mid, reach + 0.05, false) +
    `<path d="${path(line) ?? ""}" fill="none" stroke="${INK}" stroke-width="1.3" stroke-dasharray="3 3"/>` +
    (position ? `<path d="${path({ type: "LineString", coordinates: [a, [position.lon, position.lat]] }) ?? ""}" fill="none" stroke="${INK}" stroke-width="1.8"/>` : "") +
    dot(projection(a), 2.6, INK) + dot(projection(b), 2.6, INK) +
    (position ? dot(projection([position.lon, position.lat]), 4, ACCENT) : "") +
    `</g><rect x="${INSET.x0}" y="${INSET.y0}" width="${w}" height="${h}" rx="6" fill="none" stroke="${t.insetEdge}" stroke-width="2"/>` +
    `<text x="${INSET.x0 + 7}" y="${INSET.y0 + 13}" font-size="9" font-weight="700" fill="${t.ink}" ${halo(t)}>${esc(f.dep.code)} → ${esc(f.arr.code)}</text></g>`;
}

export function renderOwnFlightMap(f: OwnFlight, theme: MapTheme = "day"): string {
  const t = THEMES[theme];
  const { focus: FOCUS, stage: STAGE, labels: LABELS, inset: INSET, ink: INK, route: ROUTE, accent: ACCENT } = t;
  const e = estimate(f);
  const position = e.position;
  // Nothing known yet: the departure airport, else the home region.
  const centre = position ?? (f.dep ? { lat: f.dep.lat, lon: f.dep.lon } : { lat: 51.92, lon: 4.48 });
  const level = chooseLevel(t, centre.lat, centre.lon);
  const projection = projectionFor(t, centre.lat, centre.lon, level.km);
  const path = geoPath(projection).digits(1);
  const pixelsPerKm = (STAGE.x1 - STAGE.x0) / level.km;
  const reachRad = reachPixels(t) / pixelsPerKm / EARTH_KM;
  const routeKm = f.dep && f.arr ? distanceKm(f.dep.lat, f.dep.lon, f.arr.lat, f.arr.lon) : 0;
  const withInset = routeKm > level.km * 1.2;
  const used: Box[] = [{ x: FOCUS[0] - 20, y: FOCUS[1] - 20, w: 40, h: 40 }];
  if (withInset) used.push({ x: INSET.x0 - 4, y: INSET.y0 - 4, w: INSET.x1 - INSET.x0 + 8, h: INSET.y1 - INSET.y0 + 8 });
  used.push({ x: STAGE.x0, y: STAGE.y1 - 18, w: 130, h: 18 }); // scale bar

  let out = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W * 2}" height="${H * 2}" font-family="Arial,Helvetica,sans-serif">` +
    `<rect width="${W}" height="${H}" fill="${t.sea}"/>` +
    land(t, projection, level.resolution, [centre.lon, centre.lat], reachRad, true);

  // Route: flown part solid, remaining part dashed.
  const here: [number, number] | null = position ? [position.lon, position.lat] : null;
  const airborne = e.status === "live" || e.status === "estimated" || e.status === "lost";
  if (f.dep && f.arr) {
    const a: [number, number] = [f.dep.lon, f.dep.lat], b: [number, number] = [f.arr.lon, f.arr.lat];
    if (here && airborne) {
      out += `<path d="${path({ type: "LineString", coordinates: [a, here] }) ?? ""}" fill="none" stroke="${ROUTE}" stroke-width="2.2" stroke-linecap="round"/>` +
        `<path d="${path({ type: "LineString", coordinates: [here, b] }) ?? ""}" fill="none" stroke="${ROUTE}" stroke-width="1.6" stroke-dasharray="2 5" stroke-linecap="round"/>`;
    } else {
      out += `<path d="${path({ type: "LineString", coordinates: [a, b] }) ?? ""}" fill="none" stroke="${ROUTE}" stroke-width="${e.status === "landed" ? 2.2 : 1.6}" ${e.status === "landed" ? "" : `stroke-dasharray="2 5"`} stroke-linecap="round"/>`;
    }
  }

  // Airports of this flight.
  let marks = "";
  for (const place of [f.dep, f.arr]) {
    if (!place) continue;
    const p = projection([place.lon, place.lat]);
    if (!inBox(p, LABELS)) continue;
    const left = p[0] > LABELS.x1 - 40;
    const box: Box = { x: left ? p[0] - 36 : p[0] + 7, y: p[1] - 7, w: 30, h: 13 };
    used.push({ x: p[0] - 6, y: p[1] - 6, w: 12, h: 12 }, box);
    marks += `<g transform="translate(${n(p[0])} ${n(p[1])})"><circle r="4.5" fill="${t.markFill}" stroke="${INK}" stroke-width="1.8"/><path d="M-2.6 0H2.6" stroke="${INK}" stroke-width="1.8" stroke-linecap="round"/>` +
      `<text x="${left ? -8 : 8}" y="4" text-anchor="${left ? "end" : "start"}" font-size="10.5" font-weight="700" fill="${INK}" ${halo(t)}>${esc(place.code)}</text></g>`;
  }

  // Place names: most important first, none on top of another.
  let labels = "", placed = 0;
  for (const c of citiesNear(centre.lat, centre.lon, level.km * 1.4)) {
    if (placed >= 14) break;
    if (c[3] > level.rank) continue;
    const p = projection([c[2], c[1]]);
    if (!inBox(p, LABELS)) continue;
    const width = c[0].length * 5.4 + 6;
    const left = p[0] + 6 + width > LABELS.x1;
    const box: Box = { x: left ? p[0] - 6 - width : p[0] + 4, y: p[1] - 7, w: width + 2, h: 13 };
    const dot: Box = { x: p[0] - 3, y: p[1] - 3, w: 6, h: 6 };
    if (box.x < LABELS.x0 || used.some(u => overlaps(u, box) || overlaps(u, dot))) continue;
    used.push(box, dot);
    placed++;
    labels += `<circle cx="${n(p[0])}" cy="${n(p[1])}" r="1.8" fill="${t.label}"/>` +
      `<text x="${n(left ? p[0] - 6 : p[0] + 6)}" y="${n(p[1] + 3.5)}" text-anchor="${left ? "end" : "start"}" font-size="10" fill="${t.label}" ${halo(t)}>${esc(c[0])}</text>`;
  }
  out += labels + marks + scaleBar(t, level.km);

  // The aircraft. A dashed ring marks an estimated position.
  if (here && e.status !== "planned" && e.status !== "waiting" && e.status !== "landed") {
    const p = projection(here) ?? FOCUS;
    out += `<g transform="translate(${n(p[0])} ${n(p[1])})"><circle r="17" ${t.ringFill} stroke="${theme === "night" ? ACCENT : INK}" stroke-width="1.6" ${e.estimated ? `stroke-dasharray="4 3"` : ""}/>` +
      (position?.track != null
        ? `<path d="${PLANE}" transform="rotate(${Math.round(position.track)}) scale(1.35)" fill="${ACCENT}" stroke="${t.halo}" stroke-width=".8" stroke-linejoin="round"/>`
        : `<circle r="5" fill="${ACCENT}" stroke="${t.halo}"/>`) + `</g>`;
  }
  if (withInset) out += inset(t, f, airborne || e.status === "ground" || e.status === "landed" ? position : null);
  out += `<text x="${W - 9}" y="${H - 5}" text-anchor="end" font-size="8" fill="${t.label}" paint-order="stroke" stroke="${t.halo}" stroke-width="1.5">Kaart: Natural Earth</text></svg>`;
  return out;
}
