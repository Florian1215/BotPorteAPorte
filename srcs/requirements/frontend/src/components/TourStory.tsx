import { Camera, Download, ImagePlus, Share2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";

import { api } from "../api/client";
import type { ResultValue, Tour, TourHistoryItem } from "../api/types";
import { RESULT_BY_VALUE, RESULTS } from "../lib/constants";
import { Modal } from "./Modal";
import { Button, Spinner } from "./ui";

/** Instagram story size (9:16). */
const W = 1080;
const H = 1920;
const FONT = `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
const BRAND = "#d1271c";

/** What the story shows: one tour, or an outing of several (their totals). */
export type StoryRecap = {
  doors: number;
  promises: number;
  conversations: number;
  distance: string | null;
  duration: string | null;
  /** "11.12.2026". */
  date: string;
  tours: number;
  route: [number, number][] | null;
  /** The doors knocked, as dots: [lat, lon, result]. */
  doorsDone: [number, number, ResultValue][];
};

type Recap = StoryRecap & { election: string | null; logo: HTMLImageElement | null };

/** What the person picks next to the preview. `mapOpacity`: 0 → 1. */
export type StoryOptions = { stats: boolean; route: boolean; map: boolean; mapOpacity: number; cutout: boolean };

/** Map at 40 % (60 % see-through); the people of the photo in front of the map and the line when found. */
const DEFAULT_OPTIONS: StoryOptions = { stats: true, route: true, map: true, mapOpacity: 0.4, cutout: true };

/** Where the doors are drawn (the map around them fills the whole story). */
const MAP_BOX = { x: 90, y: 370, w: W - 180, h: 800 };
/** Closest zoom (Web Mercator, in pixels of the whole world): a single door is not shown at the scale of a room. */
const MAX_SCALE = 256 * 2 ** 17;

const km = (meters: number | null) => (meters ? `${(meters / 1000).toLocaleString("fr", { maximumFractionDigits: 1 })} km` : null);
const minutesLabel = (minutes: number | null) =>
  minutes === null ? null : minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`;
const dayLabel = (date: Date) =>
  date.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" }).replaceAll("/", ".");
const minutesBetween = (start: string, end: string | null) =>
  end ? Math.max(1, Math.round((new Date(end).getTime() - new Date(start).getTime()) / 60000)) : 0;

/** A tour just finished. */
export function recapOfTour(tour: Tour): StoryRecap {
  const s = tour.summary;
  const start = tour.started_at ?? tour.created_at;
  return {
    doors: RESULTS.reduce((n, r) => n + (s[r.value] ?? 0), 0),
    promises: s.commitment_to_vote ?? 0,
    conversations: s.good_conversation ?? 0,
    distance: km(tour.route_distance_m),
    duration: tour.ended_at ? minutesLabel(minutesBetween(start, tour.ended_at)) : null,
    date: dayLabel(new Date(start)),
    tours: 1,
    route: tour.route && tour.route.length > 1 ? tour.route : null,
    // In the order they were knocked (linked by a line on the story).
    doorsDone: tour.stops
      .filter((st) => st.result)
      .sort((a, b) => (a.visited_at ?? "").localeCompare(b.visited_at ?? "") || a.position - b.position)
      .map((st) => [st.address.lat, st.address.lon, st.result!] as [number, number, ResultValue]),
  };
}

/** An outing of the history (tours of the same day, less than 2 h apart): their totals, the time spent in tours. */
export function recapOfOuting(tours: TourHistoryItem[]): StoryRecap {
  const sum = (value: (t: TourHistoryItem) => number) => tours.reduce((n, t) => n + value(t), 0);
  const minutes = sum((t) => minutesBetween(t.started_at, t.ended_at));
  const distances = tours.map((t) => t.distance_m).filter((d): d is number => d != null);
  const first = tours.reduce((a, b) => (a.started_at < b.started_at ? a : b));
  return {
    doors: sum((t) => t.doors),
    promises: sum((t) => t.results.commitment_to_vote ?? 0),
    conversations: sum((t) => t.results.good_conversation ?? 0),
    distance: distances.length ? km(distances.reduce((a, b) => a + b, 0)) : null,
    duration: minutes > 0 ? minutesLabel(minutes) : null,
    date: dayLabel(new Date(first.started_at)),
    tours: tours.length,
    route: null,
    doorsDone: [], // from the server (GET /tours/history/points/)
  };
}

/** The story: the photo (or a dark red background) and, over it, the recap of the tour, like a run's recap. */
async function drawStory(
  recap: Recap,
  photo: HTMLImageElement | null,
  options: StoryOptions,
  tileUrl: string | null,
  people: HTMLCanvasElement | null,
): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;

  // Background: the photo, covering the whole story (cropped to fit), or a plain gradient.
  const cover = (image: CanvasImageSource, width: number, height: number) => {
    const scale = Math.max(W / width, H / height);
    ctx.drawImage(image, (W - width * scale) / 2, (H - height * scale) / 2, width * scale, height * scale);
  };
  if (photo) cover(photo, photo.naturalWidth, photo.naturalHeight);
  else {
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, "#7f1d1d");
    bg.addColorStop(1, "#18181b");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
  }
  // The streets around the doors, see-through over the background.
  const line = pathPoints(recap);
  const view = line.length > 0 ? fitView(line, MAP_BOX) : null;
  if (view && options.map && tileUrl) await drawTiles(ctx, view, tileUrl, options.mapOpacity);
  // The way through the doors knocked (zoomed in: the whole space between the header and the figures).
  if (view && options.route) drawPath(ctx, view, line, recap.doorsDone);
  // The people of the photo, cut out, in front of the map and the line (the text stays on top).
  if (photo && people && options.cutout) cover(people, people.width, people.height);

  // Darker at the top and the bottom, so the white text reads on any photo.
  const top = ctx.createLinearGradient(0, 0, 0, 420);
  top.addColorStop(0, "rgba(0,0,0,0.55)");
  top.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = top;
  ctx.fillRect(0, 0, W, 420);
  const bottom = ctx.createLinearGradient(0, H * 0.42, 0, H);
  bottom.addColorStop(0, "rgba(0,0,0,0)");
  bottom.addColorStop(0.45, "rgba(0,0,0,0.55)");
  bottom.addColorStop(1, "rgba(0,0,0,0.85)");
  ctx.fillStyle = bottom;
  ctx.fillRect(0, H * 0.42, W, H * 0.58);

  ctx.fillStyle = "white";
  ctx.textBaseline = "alphabetic";

  // Top: what it is (big), the election, the date.
  ctx.textAlign = "left";
  ctx.font = `800 92px ${FONT}`;
  ctx.fillText("Porte-à-porte", 80, 185);
  ctx.font = `500 38px ${FONT}`;
  ctx.globalAlpha = 0.85;
  const details = [recap.election, recap.date, recap.tours > 1 ? `${recap.tours} tournées` : null].filter(Boolean).join(" · ");
  wrapLeft(ctx, details, 80, 245, W - 80 - 80 - (recap.logo ? 170 : 0), 46);
  ctx.globalAlpha = 1;

  // The GA's logo, top right: the image itself filling a rounded square (no frame around it).
  if (recap.logo) {
    const size = 150;
    const x = W - 80 - size;
    const y0 = 95;
    const k = Math.max(size / recap.logo.naturalWidth, size / recap.logo.naturalHeight);
    const w = recap.logo.naturalWidth * k;
    const h = recap.logo.naturalHeight * k;
    ctx.save();
    roundRect(ctx, x, y0, size, size, 34);
    ctx.clip();
    ctx.drawImage(recap.logo, x + (size - w) / 2, y0 + (size - h) / 2, w, h);
    ctx.restore();
  }

  // Below the map; lower without the figures under it.
  const y = (view ? 1240 : 1040) + (options.stats ? 0 : 190);

  // The big number, then the details.
  ctx.textAlign = "center";
  ctx.font = `800 260px ${FONT}`;
  ctx.fillText(recap.doors.toLocaleString("fr"), W / 2, y + 260);
  ctx.font = `600 52px ${FONT}`;
  ctx.fillText(recap.doors > 1 ? "portes frappées" : "porte frappée", W / 2, y + 340);

  const figures: [string, string][] = !options.stats
    ? []
    : [
        [String(recap.promises), recap.promises > 1 ? "promesses de vote" : "promesse de vote"],
        [String(recap.conversations), recap.conversations > 1 ? "bonnes conversations" : "bonne conversation"],
      ];
  if (!options.stats) {
    /* only the doors */
  } else if (recap.duration) figures.push([recap.duration, "de tournée"]);
  else if (recap.distance) figures.push([recap.distance, "parcourus"]);
  const column = (W - 160) / Math.max(1, figures.length);
  figures.forEach(([value, label], i) => {
    const x = 80 + column * i + column / 2;
    ctx.font = `800 84px ${FONT}`;
    ctx.fillStyle = i === 0 ? "#fecaca" : "white";
    ctx.fillText(value, x, y + 500);
    ctx.fillStyle = "white";
    ctx.globalAlpha = 0.85;
    ctx.font = `500 32px ${FONT}`;
    wrap(ctx, label, x, y + 550, column - 30, 38);
    ctx.globalAlpha = 1;
  });

  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("image"))), "image/jpeg", 0.9));
}

/** The line of the story: the doors in the order knocked, or the planned route when no door is known. */
function pathPoints(recap: Recap): [number, number][] {
  return recap.doorsDone.length > 0 ? recap.doorsDone.map(([lat, lon]) => [lat, lon]) : (recap.route ?? []);
}

/** Web Mercator, in fractions of the world (0 → 1): the projection of the map tiles. */
const mercator = (lat: number, lon: number): [number, number] => {
  const sin = Math.sin((lat * Math.PI) / 180);
  return [(lon + 180) / 360, 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)];
};

type View = { scale: number; minX: number; minY: number; offX: number; offY: number };

/** The points fitted in `box` (zoomed as much as they allow, up to MAX_SCALE). */
function fitView(points: [number, number][], box: { x: number; y: number; w: number; h: number }): View {
  const projected = points.map(([lat, lon]) => mercator(lat, lon));
  const minX = Math.min(...projected.map((p) => p[0]));
  const minY = Math.min(...projected.map((p) => p[1]));
  const spanX = Math.max(...projected.map((p) => p[0])) - minX;
  const spanY = Math.max(...projected.map((p) => p[1])) - minY;
  const scale = Math.min(box.w / (spanX || 1e-12), box.h / (spanY || 1e-12), MAX_SCALE);
  return { scale, minX, minY, offX: box.x + (box.w - spanX * scale) / 2, offY: box.y + (box.h - spanY * scale) / 2 };
}

const toCanvas = (view: View, [lat, lon]: [number, number]): [number, number] => {
  const [mx, my] = mercator(lat, lon);
  return [view.offX + (mx - view.minX) * view.scale, view.offY + (my - view.minY) * view.scale];
};

/** Tiles already downloaded (the story is redrawn at each change of the options). */
const tileCache = new Map<string, Promise<HTMLImageElement | null>>();

function loadTile(url: string): Promise<HTMLImageElement | null> {
  let tile = tileCache.get(url);
  if (!tile) {
    tile = new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = "anonymous"; // the canvas must stay exportable
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null); // a missing tile: a hole, the story is still made
      img.src = url;
    });
    tileCache.set(url, tile);
  }
  return tile;
}

/** The map tiles covering the whole story, at `opacity`. */
async function drawTiles(ctx: CanvasRenderingContext2D, view: View, template: string, opacity: number) {
  const z = Math.max(0, Math.min(19, Math.round(Math.log2(view.scale / 256))));
  const n = 2 ** z;
  const size = view.scale / n; // a tile, in pixels of the story
  const fromCanvas = (cx: number, cy: number) => [view.minX + (cx - view.offX) / view.scale, view.minY + (cy - view.offY) / view.scale];
  const [left, top] = fromCanvas(0, 0);
  const [right, bottom] = fromCanvas(W, H);
  const jobs: Promise<void>[] = [];
  const draws: (() => void)[] = [];
  for (let tx = Math.max(0, Math.floor(left * n)); tx <= Math.min(n - 1, Math.floor(right * n)); tx++)
    for (let ty = Math.max(0, Math.floor(top * n)); ty <= Math.min(n - 1, Math.floor(bottom * n)); ty++) {
      const url = template
        .replace("{z}", String(z))
        .replace("{x}", String(tx))
        .replace("{y}", String(ty))
        .replace("{r}", "@2x")
        .replace("{s}", "a");
      const x = view.offX + (tx / n - view.minX) * view.scale;
      const y = view.offY + (ty / n - view.minY) * view.scale;
      jobs.push(
        loadTile(url).then((img) => {
          if (img) draws.push(() => ctx.drawImage(img, x, y, size + 0.5, size + 0.5)); // +0.5: no seams
        }),
      );
    }
  await Promise.all(jobs);
  ctx.save();
  ctx.globalAlpha = opacity;
  draws.forEach((draw) => draw());
  ctx.restore();
}

/**
 * The way through the doors, in the order they were knocked: a smooth red line with a soft glow, a small dot per
 * door (its feedback's colour), the start in white and the last door bigger. Without any door, the planned route.
 */
function drawPath(ctx: CanvasRenderingContext2D, view: View, line: [number, number][], doors: [number, number, ResultValue][]) {
  const points = line.map((p) => toCanvas(view, p));
  // Doors of the same building one after the other: one point of the line.
  const path = points.filter((p, i) => i === 0 || Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]) > 2);
  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  if (path.length > 1) {
    // Soft glow, then the line itself.
    ctx.shadowColor = "rgba(209,39,28,0.9)";
    ctx.shadowBlur = 28;
    ctx.strokeStyle = "rgba(255,255,255,0.18)";
    ctx.lineWidth = 22;
    smoothPath(ctx, path);
    ctx.stroke();
    ctx.shadowColor = "rgba(0,0,0,0.35)";
    ctx.shadowBlur = 10;
    ctx.strokeStyle = BRAND; // the whole line in red
    ctx.lineWidth = 9;
    smoothPath(ctx, path);
    ctx.stroke();
  }
  // The doors: small dots, smaller when there are many.
  ctx.shadowColor = "rgba(0,0,0,0.4)";
  ctx.shadowBlur = 8;
  const radius = doors.length > 300 ? 5 : doors.length > 80 ? 7 : 10;
  doors.forEach(([, , result], i) => {
    const [x, y] = points[i];
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fillStyle = RESULT_BY_VALUE[result]?.color ?? "white";
    ctx.fill();
    ctx.lineWidth = radius > 6 ? 3.5 : 2;
    ctx.strokeStyle = "white";
    ctx.stroke();
  });
  // Start (white) and the last door (red, bigger), ringed.
  if (path.length > 1) {
    const marker = ([x, y]: [number, number], fill: string, size: number) => {
      ctx.beginPath();
      ctx.arc(x, y, size, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.lineWidth = 6;
      ctx.strokeStyle = fill === "white" ? BRAND : "white";
      ctx.stroke();
    };
    marker(path[0], "white", 14);
    marker(path[path.length - 1], BRAND, 18);
  }
  ctx.restore();
}

/** A smooth curve through the points (Catmull-Rom as Bézier curves). */
function smoothPath(ctx: CanvasRenderingContext2D, p: [number, number][]) {
  ctx.beginPath();
  ctx.moveTo(p[0][0], p[0][1]);
  for (let i = 0; i < p.length - 1; i++) {
    const p0 = p[Math.max(0, i - 1)];
    const p1 = p[i];
    const p2 = p[i + 1];
    const p3 = p[Math.min(p.length - 1, i + 2)];
    const t = 0.5 / 3; // tension: gentle curves, no loops
    ctx.bezierCurveTo(
      p1[0] + (p2[0] - p0[0]) * t,
      p1[1] + (p2[1] - p0[1]) * t,
      p2[0] - (p3[0] - p1[0]) * t,
      p2[1] - (p3[1] - p1[1]) * t,
      p2[0],
      p2[1],
    );
  }
}

/** Left-aligned text on up to two lines. */
function wrapLeft(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, width: number, lineHeight: number) {
  const words = text.split(" ");
  let line = "";
  let row = 0;
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > width && line && row === 0) {
      ctx.fillText(line, x, y);
      line = word;
      row = 1;
    } else line = next;
  }
  ctx.fillText(line, x, y + row * lineHeight);
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** The GA's logo (null if none or unreadable: the story is made without it). */
function loadLogo(url: string | null): Promise<HTMLImageElement | null> {
  if (!url) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous"; // drawn on the canvas, which must stay exportable
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/** Centered text on up to two lines. */
function wrap(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, width: number, lineHeight: number) {
  const words = text.split(" ");
  let line = "";
  let row = 0;
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > width && line) {
      ctx.fillText(line, x, y + row * lineHeight);
      line = word;
      row += 1;
    } else line = next;
  }
  ctx.fillText(line, x, y + row * lineHeight);
}

const MEDIAPIPE_WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.4.0/wasm";
/** Google's people segmentation (hair, face, body, clothes vs background): ~16 MB, downloaded once then cached. */
const PEOPLE_MODEL =
  "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite";

/**
 * The people of the photo, cut out: the photo (at most 1600 px) with the background made transparent; null when
 * nobody is found. Runs in the browser (the photo is never sent).
 */
async function cutOutPeople(photo: HTMLImageElement): Promise<HTMLCanvasElement | null> {
  const { FilesetResolver, ImageSegmenter } = await import("@mediapipe/tasks-vision");
  const fileset = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM);
  const create = (delegate: "GPU" | "CPU") =>
    ImageSegmenter.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: PEOPLE_MODEL, delegate },
      runningMode: "IMAGE",
      outputConfidenceMasks: true,
      outputCategoryMask: false,
    });
  const segmenter = await create("GPU").catch(() => create("CPU"));

  const k = Math.min(1, 1600 / Math.max(photo.naturalWidth, photo.naturalHeight));
  const out = document.createElement("canvas");
  out.width = Math.round(photo.naturalWidth * k);
  out.height = Math.round(photo.naturalHeight * k);
  const ctx = out.getContext("2d")!;
  ctx.drawImage(photo, 0, 0, out.width, out.height);

  const result = segmenter.segment(out);
  const background = result.confidenceMasks?.[0];
  if (!background) {
    result.close();
    segmenter.close();
    return null;
  }
  const values = background.getAsFloat32Array();
  const mask = document.createElement("canvas");
  mask.width = background.width;
  mask.height = background.height;
  const pixels = new ImageData(mask.width, mask.height);
  let person = 0;
  values.forEach((bg, i) => {
    // Sharper edges: a person from 65 % sure, nothing under 35 %.
    const alpha = Math.min(1, Math.max(0, (1 - bg - 0.35) / 0.3));
    person += alpha;
    pixels.data[i * 4 + 3] = Math.round(alpha * 255);
  });
  result.close();
  segmenter.close();
  if (person < values.length * 0.01) return null; // nobody (under 1 % of the photo)
  mask.getContext("2d")!.putImageData(pixels, 0, 0);

  // Keep the photo where the mask is (scaled up smoothly, edges softened a little).
  ctx.globalCompositeOperation = "destination-in";
  ctx.filter = "blur(1.5px)";
  ctx.drawImage(mask, 0, 0, out.width, out.height);
  return out;
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve(img); // EXIF orientation is applied by the browser
    img.onerror = () => reject(new Error("Image illisible."));
    img.src = url;
  });
}

/**
 * Share a finished tour as an Instagram story (like a run's recap): take a photo or pick one, the recap is drawn over
 * it; then share it (the phone's share sheet: Instagram, WhatsApp…) or save the image.
 */
export default function TourStory({
  recap,
  tourIds,
  organization,
  hint = false,
  onClose,
}: {
  recap: StoryRecap;
  /** The tours shown: their doors (in the order knocked) and their election are asked to the server. */
  tourIds: number[];
  organization: { name: string; logo_url: string | null } | null;
  /** Just after a tour: tell that the history shares several tours of the same outing in one story. */
  hint?: boolean;
  onClose: () => void;
}) {
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const [story, setStory] = useState<{ blob: Blob; url: string } | null>(null);
  // Everything downloaded once (doors, election, logo, photo, tiles' address): the story is redrawn from it at each option.
  const [inputs, setInputs] = useState<{ recap: Recap; photo: HTMLImageElement | null; tileUrl: string | null } | null>(null);
  const [options, setOptions] = useState<StoryOptions>(DEFAULT_OPTIONS);
  // The people cut out of the photo (in the background, after the first preview).
  const [people, setPeople] = useState<{ photo: HTMLImageElement; canvas: HTMLCanvasElement | null } | "working" | "failed" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(
    () => () => {
      if (story) URL.revokeObjectURL(story.url);
    },
    [story],
  );

  const make = async (file: File | null) => {
    // Without a photo the map is the background itself: fully opaque (no opacity to set).
    setOptions((o) => ({ ...o, mapOpacity: file ? DEFAULT_OPTIONS.mapOpacity : 1 }));
    setBusy(true);
    setError(null);
    try {
      const [server, logo, photo, tileUrl] = await Promise.all([
        // Without the server's answer the story is still made (the doors known here, no election).
        api<{ points: [number, number, ResultValue][]; election: string | null }>("/tours/history/points/", {
          query: { ids: tourIds.join(",") },
        })
          .then((r) => ({ doorsDone: r.points.length ? r.points : recap.doorsDone, election: r.election }))
          .catch(() => ({ doorsDone: recap.doorsDone, election: null })),
        loadLogo(organization?.logo_url ?? null),
        file ? loadImage(file) : Promise.resolve(null),
        api<{ map: { tile_url: string } }>("/config/")
          .then((c) => c.map.tile_url)
          .catch(() => "https://tile.openstreetmap.org/{z}/{x}/{y}.png"),
      ]);
      setInputs({ recap: { ...recap, ...server, logo }, photo, tileUrl });
      setPeople(photo ? "working" : null);
      if (photo)
        cutOutPeople(photo)
          .then((canvas) => setPeople((current) => (current === "working" ? { photo, canvas } : current)))
          .catch((e) => {
            console.warn("Cut-out failed", e);
            setPeople((current) => (current === "working" ? "failed" : current));
          });
    } catch (e) {
      setError(e instanceof Error ? e.message : "L'image n'a pas pu être créée.");
      setBusy(false);
    }
  };

  // Drawn again at each change of the options (a short pause while the slider moves).
  useEffect(() => {
    if (!inputs) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      const cutout = people && typeof people === "object" && people.photo === inputs.photo ? people.canvas : null;
      drawStory(inputs.recap, inputs.photo, options, inputs.tileUrl, cutout)
        .then((blob) => {
          if (!cancelled) setStory({ blob, url: URL.createObjectURL(blob) });
        })
        .catch((e) => !cancelled && setError(e instanceof Error ? e.message : "L'image n'a pas pu être créée."))
        .finally(() => !cancelled && setBusy(false));
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [inputs, options, people]);

  const file = () => new File([story!.blob], "tournee.jpg", { type: "image/jpeg" });
  const canShare = typeof navigator !== "undefined" && !!navigator.canShare && story !== null && navigator.canShare({ files: [file()] });

  const share = async () => {
    try {
      await navigator.share({ files: [file()] });
    } catch {
      /* closed by the person */
    }
  };

  const picker = (input: React.RefObject<HTMLInputElement | null>, capture: boolean) => (
    <input
      ref={input}
      type="file"
      accept="image/*"
      {...(capture ? { capture: "environment" as const } : {})}
      className="hidden"
      onChange={(e) => {
        const picked = e.target.files?.[0];
        e.target.value = "";
        if (picked) void make(picked);
      }}
    />
  );

  return (
    <Modal
      title="Partager ta tournée"
      divider={false}
      fit
      onBack={
        story || busy
          ? () => {
              setInputs(null);
              setPeople(null);
              setStory(null);
              setBusy(false);
            }
          : undefined
      }
      onClose={onClose}
    >
      {picker(camera, true)}
      {picker(gallery, false)}
      <div className="space-y-3">
        {error && <p className="text-sm text-red-600">{error}</p>}
        {busy && (
          <div className="mx-auto flex aspect-[9/16] h-[60dvh] items-center justify-center rounded-2xl bg-zinc-100">
            <Spinner className="size-6" />
          </div>
        )}
        {!busy && story && (
          <div className="flex flex-col gap-4 sm:flex-row">
            <StorySettings
              options={options}
              onChange={setOptions}
              people={
                inputs?.photo
                  ? people === "working"
                    ? "Détourage en cours…"
                    : people === "failed"
                      ? "Détourage impossible sur cet appareil."
                      : people && !people.canvas
                        ? "Aucune personne trouvée sur la photo."
                        : ""
                  : null
              }
            />
            <div className="space-y-3">
              <img src={story.url} alt="Story de la tournée" className="mx-auto h-[60dvh] w-auto max-w-full rounded-2xl shadow-lg" />
              <div className="flex justify-center">
                {canShare ? (
                  <Button icon={Share2} onClick={share} className="px-8">
                    Partager
                  </Button>
                ) : (
                  <a
                    href={story.url}
                    download="tournee.jpg"
                    className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-brand-600 px-8 text-sm font-semibold text-white hover:bg-brand-700"
                  >
                    <Download className="size-4" /> Enregistrer
                  </a>
                )}
              </div>
            </div>
          </div>
        )}
        {!busy && !story && (
          // As wide as the two buttons (the pop-up fits its content).
          <div className="space-y-3 sm:w-80">
            {hint && (
              <p className="-mt-2 mb-5 text-[11px] leading-relaxed text-zinc-400">
                Tu enchaînes plusieurs tournées ?<br />
                Dans{" "}
                <Link to="/history" onClick={onClose} className="font-semibold text-zinc-600 underline underline-offset-2">
                  Historique
                </Link>
                , tu peux partager toutes celles d'une même sortie en une seule story.
              </p>
            )}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => camera.current?.click()}
                className="flex flex-col items-center gap-2 rounded-2xl bg-zinc-100 py-5 text-sm font-semibold text-zinc-800 hover:bg-zinc-200/70"
              >
                <Camera className="size-6 text-brand-600" /> Prendre une photo
              </button>
              <button
                type="button"
                onClick={() => gallery.current?.click()}
                className="flex flex-col items-center gap-2 rounded-2xl bg-zinc-100 py-5 text-sm font-semibold text-zinc-800 hover:bg-zinc-200/70"
              >
                <ImagePlus className="size-6 text-brand-600" /> Importer une photo
              </button>
            </div>
            <button
              type="button"
              onClick={() => make(null)}
              className="w-full py-1 text-center text-xs font-semibold text-zinc-500 hover:text-zinc-800"
            >
              Sans photo
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}

/** The options next to the preview: what the story shows. `people`: null without a photo, else the cut-out's state. */
function StorySettings({
  options,
  onChange,
  people,
}: {
  options: StoryOptions;
  onChange: (options: StoryOptions) => void;
  people: string | null;
}) {
  const toggle = (key: "stats" | "route" | "map" | "cutout", label: string, note?: string) => (
    <div className="py-2.5">
      <label className="flex cursor-pointer items-center justify-between gap-3 text-sm font-medium text-zinc-800">
        {label}
        <Switch checked={options[key]} onChange={(checked) => onChange({ ...options, [key]: checked })} />
      </label>
      {note && <p className="mt-1 text-xs text-zinc-500">{note}</p>}
    </div>
  );
  return (
    <div className="shrink-0 divide-y divide-zinc-100 px-3 sm:w-48">
      {toggle("stats", "Statistiques")}
      {toggle("route", "Tracé")}
      <div>
        {toggle("map", "Carte")}
        {options.map && people !== null && (
          <label className="block pb-2.5 text-xs text-zinc-500">
            <span className="flex justify-between">
              Opacité <span className="tabular-nums">{Math.round(options.mapOpacity * 100)} %</span>
            </span>
            <input
              type="range"
              min={5}
              max={100}
              step={5}
              value={Math.round(options.mapOpacity * 100)}
              onChange={(e) => onChange({ ...options, mapOpacity: Number(e.target.value) / 100 })}
              className="mt-1 w-full accent-brand-600"
            />
          </label>
        )}
      </div>
      {people !== null && toggle("cutout", "Personnes devant", people || undefined)}
    </div>
  );
}

function Switch({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`relative h-5 w-8 shrink-0 rounded-full transition-colors ${checked ? "bg-brand-600" : "bg-zinc-300"}`}
    >
      <span
        className={`absolute top-0.5 left-0.5 size-4 rounded-full bg-white shadow transition-transform ${checked ? "translate-x-3" : ""}`}
      />
    </button>
  );
}
