import { Camera, Download, ImagePlus, RefreshCw, Share2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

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
async function drawStory(recap: Recap, photo: HTMLImageElement | null): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;

  // Background: the photo, covering the whole story (cropped to fit), or a plain gradient.
  if (photo) {
    const scale = Math.max(W / photo.naturalWidth, H / photo.naturalHeight);
    const w = photo.naturalWidth * scale;
    const h = photo.naturalHeight * scale;
    ctx.drawImage(photo, (W - w) / 2, (H - h) / 2, w, h);
  } else {
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, "#7f1d1d");
    bg.addColorStop(1, "#18181b");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
  }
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

  // The route walked (planned) and the doors knocked.
  let y = 1040;
  if ((recap.route && recap.route.length > 1) || recap.doorsDone.length > 0) {
    // Zoomed in: the whole space between the header and the figures (the dots keep their size).
    drawMap(ctx, recap.route, recap.doorsDone, { x: 90, y: 370, w: W - 180, h: 800 });
    y = 1240;
  }

  // The big number, then the details.
  ctx.textAlign = "center";
  ctx.font = `800 260px ${FONT}`;
  ctx.fillText(recap.doors.toLocaleString("fr"), W / 2, y + 260);
  ctx.font = `600 52px ${FONT}`;
  ctx.fillText(recap.doors > 1 ? "portes frappées" : "porte frappée", W / 2, y + 340);

  const figures: [string, string][] = [
    [String(recap.promises), recap.promises > 1 ? "promesses de vote" : "promesse de vote"],
    [String(recap.conversations), recap.conversations > 1 ? "bonnes conversations" : "bonne conversation"],
  ];
  if (recap.duration) figures.push([recap.duration, "de tournée"]);
  else if (recap.distance) figures.push([recap.distance, "parcourus"]);
  const column = (W - 160) / figures.length;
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

/**
 * The way through the doors, in the order they were knocked: a smooth red line with
 * a soft glow, a small dot per door (its feedback's colour), the start in white and the last door bigger.
 * Without any door, the planned route. Fitted in `box`.
 */
function drawMap(
  ctx: CanvasRenderingContext2D,
  route: [number, number][] | null,
  doors: [number, number, ResultValue][],
  box: { x: number; y: number; w: number; h: number },
) {
  const line: [number, number][] = doors.length > 0 ? doors.map(([lat, lon]) => [lat, lon]) : (route ?? []);
  if (line.length === 0) return;
  // Flat projection around the points (enough at this scale): longitude shrunk by the latitude.
  const lat0 = line.reduce((n, [lat]) => n + lat, 0) / line.length;
  const k = Math.cos((lat0 * Math.PI) / 180);
  const projected = line.map(([lat, lon]) => [lon * k, -lat] as [number, number]);
  const minX = Math.min(...projected.map((p) => p[0]));
  const minY = Math.min(...projected.map((p) => p[1]));
  const spanX = Math.max(...projected.map((p) => p[0])) - minX || 1e-9;
  const spanY = Math.max(...projected.map((p) => p[1])) - minY || 1e-9;
  const scale = Math.min(box.w / spanX, box.h / spanY);
  const offX = box.x + (box.w - spanX * scale) / 2;
  const offY = box.y + (box.h - spanY * scale) / 2;
  const points = projected.map(([px, py]) => [offX + (px - minX) * scale, offY + (py - minY) * scale] as [number, number]);
  // Doors of the same building one after the other: one point of the line.
  const path = points.filter((p, i) => i === 0 || Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]) > 2);

  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  if (path.length > 1) {
    // Soft glow, then the line itself, light → red along the way.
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
  onClose,
}: {
  recap: StoryRecap;
  /** The tours shown: their doors (in the order knocked) and their election are asked to the server. */
  tourIds: number[];
  organization: { name: string; logo_url: string | null } | null;
  onClose: () => void;
}) {
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const [story, setStory] = useState<{ blob: Blob; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(
    () => () => {
      if (story) URL.revokeObjectURL(story.url);
    },
    [story],
  );

  const make = async (file: File | null) => {
    setBusy(true);
    setError(null);
    try {
      const blob = await drawStory(
        {
          ...recap,
          // Without the server's answer the story is still made (the doors known here, no election).
          ...(await api<{ points: [number, number, ResultValue][]; election: string | null }>("/tours/history/points/", {
            query: { ids: tourIds.join(",") },
          })
            .then((r) => ({ doorsDone: r.points.length ? r.points : recap.doorsDone, election: r.election }))
            .catch(() => ({ doorsDone: recap.doorsDone, election: null }))),
          logo: await loadLogo(organization?.logo_url ?? null),
        },
        file ? await loadImage(file) : null,
      );
      setStory({ blob, url: URL.createObjectURL(blob) });
    } catch (e) {
      setError(e instanceof Error ? e.message : "L'image n'a pas pu être créée.");
    } finally {
      setBusy(false);
    }
  };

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
    <Modal title="Partager ta tournée" divider={false} onClose={onClose}>
      {picker(camera, true)}
      {picker(gallery, false)}
      <div className="space-y-3">
        {error && <p className="text-sm text-red-600">{error}</p>}
        {busy && (
          <div className="flex aspect-[9/16] max-h-[55dvh] w-full items-center justify-center rounded-2xl bg-zinc-100">
            <Spinner className="size-6" />
          </div>
        )}
        {!busy && story && (
          <>
            <img src={story.url} alt="Story de la tournée" className="mx-auto max-h-[55dvh] rounded-2xl shadow-lg" />
            <div className="grid grid-cols-2 gap-2">
              {canShare ? (
                <Button icon={Share2} onClick={share}>
                  Partager
                </Button>
              ) : (
                <a
                  href={story.url}
                  download="tournee.jpg"
                  className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-brand-600 text-sm font-semibold text-white hover:bg-brand-700"
                >
                  <Download className="size-4" /> Enregistrer
                </a>
              )}
              <Button variant="secondary" icon={RefreshCw} onClick={() => setStory(null)}>
                Autre photo
              </Button>
            </div>
          </>
        )}
        {!busy && !story && (
          <>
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
          </>
        )}
      </div>
    </Modal>
  );
}
