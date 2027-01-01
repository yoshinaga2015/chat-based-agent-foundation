/** Canvas の通信と、開いている Canvas の状態。変更は手元に先に当て、サーバーには順に送る。 */
import {
  CANVAS_KIND_LABEL,
  applyCanvasOps,
  sameItem,
  type AssetChoice,
  type AssetView,
  type CanvasBrief,
  type CanvasItem,
  type CanvasOp,
  type CanvasRect
} from "agent";
import { ownWrite } from "ai-glow";
import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "./api";

export type ItemView = AssetView & { missing: boolean };
export type ItemViews = Readonly<Record<string, ItemView>>;

export interface CanvasBoardState {
  id: string;
  title: string;
  updatedAt: number;
  items: CanvasItem[];
  undo: { id: string; by: "owner" | "agent" } | null;
  redo: { id: string; by: "owner" | "agent" } | null;
}

interface CanvasAnswer {
  list?: CanvasBrief[];
  canvas?: CanvasBoardState;
  views?: Record<string, ItemView>;
  kept?: number;
}

export type CanvasResult = ({ ok: true } & CanvasAnswer) | { ok: false; status: number; message: string };

/** 発話に添える項目。 */
export interface CanvasPick {
  id: string;
  kind: CanvasItem["kind"];
  title: string;
}

/** 開いている Canvas と、選んでいる項目。 */
export interface CanvasFocus {
  id: string;
  picks: CanvasPick[];
}

/** 発話と一緒に送る形。 */
export interface CanvasSpeak {
  id: string;
  selected: string[];
  view: CanvasRect;
}

/** Canvas を開くよう App に頼む。item があれば、その項目へ移る。 */
export const OPEN_CANVAS_EVENT = "fudo-open-canvas";

/** 盤面の外で Canvas を変えた。開いていれば読み直す。 */
export const CANVAS_CHANGED_EVENT = "fudo-canvas-changed";

export function openCanvas(id: string, item?: string): void {
  window.dispatchEvent(new CustomEvent(OPEN_CANVAS_EVENT, { detail: { id, ...(item ? { item } : {}) } }));
}

/** この幅から、Canvas の横にチャットを並べる。 */
const WIDE_QUERY = "(min-width: 1080px)";
export const canvasWide = (): boolean => window.matchMedia(WIDE_QUERY).matches;

export function useCanvasWide(): boolean {
  return useMedia(WIDE_QUERY);
}

export function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const change = () => setOn(media.matches);
    change();
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, [query]);
  return on;
}

async function ask(path: string, body?: Record<string, unknown>): Promise<CanvasResult> {
  try {
    const response = await apiFetch(path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : undefined);
    const payload = (await response.json().catch(() => ({}))) as CanvasAnswer & { constraint?: string };
    return response.ok ? { ok: true, ...payload } : { ok: false, status: response.status, message: payload.constraint ?? "できませんでした。もう一度試してください" };
  } catch {
    return { ok: false, status: 0, message: "通信できませんでした。もう一度試してください" };
  }
}

export const canvasCalls = {
  list: () => ask("/api/canvas"),
  read: (id: string) => ask(`/api/canvas?id=${encodeURIComponent(id)}`),
  post(body: Record<string, unknown>) {
    // 自分の操作で変わったものは光らせない。
    ownWrite.at = Date.now();
    return ask("/api/canvas", body);
  },
  async assets(): Promise<AssetChoice[] | null> {
    const response = await apiFetch("/api/canvas/assets").catch(() => null);
    return response?.ok ? ((await response.json()) as { assets: AssetChoice[] }).assets : null;
  },
  /** 表やグラフの写しの中身。 */
  async snapshot(id: string, item: string): Promise<unknown> {
    const response = await apiFetch(`/api/canvas/snapshot?id=${encodeURIComponent(id)}&item=${encodeURIComponent(item)}`).catch(() => null);
    return response?.ok ? await response.json().catch(() => null) : null;
  }
};

/** 変わっていない項目は前と同じものを使い、描き直しを減らす。 */
export function keepSame(before: readonly CanvasItem[], next: readonly CanvasItem[]): CanvasItem[] {
  const old = new Map(before.map((item) => [item.id, item]));
  return next.map((item) => {
    const had = old.get(item.id);
    return had && sameItem(had, item) ? had : item;
  });
}

function keepViews(before: ItemViews, next: ItemViews): ItemViews {
  return Object.fromEntries(Object.entries(next).map(([id, view]) => [id, before[id] && JSON.stringify(before[id]) === JSON.stringify(view) ? before[id] : view]));
}

/** why は、文がほかで変わっていた（changed）か、項目が外されていた（gone）とき。 */
export type RunResult = { ok: true } | { ok: false; why?: "changed" | "gone"; message: string };

const refusal = (status: number, message: string): RunResult => ({ ok: false, message, ...(status === 409 ? { why: "changed" as const } : status === 410 ? { why: "gone" as const } : {}) });

export interface OpenCanvas {
  canvas: CanvasBoardState | null;
  views: ItemViews;
  /** もう無い Canvas を開いた。 */
  gone: boolean;
  error: string;
  dismissError: () => void;
  /** 読めなかった Canvas を読み直す。 */
  retry: () => void;
  /** 手元に当ててから送る。quiet なら、失敗は呼んだ側が見せる。 */
  run: (ops: CanvasOp[], quiet?: boolean) => Promise<RunResult>;
  undo: () => Promise<void>;
  redo: () => Promise<void>;
  rename: (title: string) => Promise<RunResult>;
}

/** 1枚の Canvas への、送っている途中の数と、送った回数と、読み直しが要るか。 */
interface Flight {
  pending: number;
  sent: number;
  stale: boolean;
}

/** stamp が変わったら読み直す（チャットの返答が終わったときなど）。 */
export function useOpenCanvas(id: string | null, stamp: number): OpenCanvas {
  const [state, setStateNow] = useState<{ canvas: CanvasBoardState; views: ItemViews } | null>(null);
  const [gone, setGone] = useState(false);
  const [error, setError] = useState("");
  const now = useRef(state);
  const idNow = useRef(id);
  idNow.current = id;
  /** 最後にサーバーから受け取った状態。送れなかったときに、ここへ戻す。 */
  const saved = useRef<CanvasBoardState | null>(null);
  const flights = useRef(new Map<string, Flight>());
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  /** 続けての操作が、描き直しを待たずに今の配置を読めるよう、控えも一緒に変える。 */
  const setState = useCallback((next: { canvas: CanvasBoardState; views: ItemViews } | null) => {
    now.current = next;
    setStateNow(next);
  }, []);

  const flightOf = useCallback((canvas: string): Flight => {
    const flight = flights.current.get(canvas) ?? { pending: 0, sent: 0, stale: false };
    flights.current.set(canvas, flight);
    return flight;
  }, []);

  const take = useCallback((canvas: CanvasBoardState, views?: ItemViews) => {
    const before = now.current?.canvas.id === canvas.id ? now.current : null;
    saved.current = canvas;
    setState({ canvas: { ...canvas, items: keepSame(before?.canvas.items ?? [], canvas.items) }, views: views ? keepViews(before?.views ?? {}, views) : before?.views ?? {} });
  }, [setState]);

  /** 送っている途中に届いた古い状態で、手元の新しい配置を消さない。そのときは、送り終えてから読み直す。 */
  const reload = useCallback(async (canvas: string): Promise<void> => {
    const flight = flightOf(canvas);
    if (flight.pending > 0) {
      flight.stale = true;
      return;
    }
    const at = flight.sent;
    const result = await canvasCalls.read(canvas);
    if (idNow.current !== canvas) return;
    if (flight.sent !== at) {
      if (flight.pending > 0) flight.stale = true;
      else await reload(canvas);
      return;
    }
    if (result.ok && result.canvas) {
      setGone(false);
      take(result.canvas, result.views);
    } else if (!result.ok && result.status === 404) setGone(true);
    else if (!result.ok) setError(result.message);
  }, [flightOf, take]);

  useEffect(() => {
    setGone(false);
    setError("");
    if (now.current && now.current.canvas.id !== id) setState(null);
    if (id) void reload(id);
  }, [id, stamp, reload, setState]);
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible" && idNow.current) void reload(idNow.current);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [reload]);

  const send = useCallback(async (canvas: string, body: Record<string, unknown>, quiet = false): Promise<CanvasResult> => {
    const flight = flightOf(canvas);
    flight.pending += 1;
    flight.sent += 1;
    const request = queue.current.then(() => canvasCalls.post({ ...body, id: canvas }));
    queue.current = request.catch(() => undefined);
    const result = await request;
    flight.pending -= 1;
    const here = now.current?.canvas.id === canvas ? now.current : null;
    if (!result.ok && !quiet) setError(result.message);
    // 後の送りが失敗したときに、ここまで届いた分は残す。
    if (result.ok && result.canvas && here) saved.current = result.canvas;
    if (flight.pending > 0) {
      // 後から送った変更が残っていれば、手元の配置のほうが新しい。題と抜粋だけ受け取る。
      if (!result.ok) flight.stale = true;
      else if (here && result.views) setState({ ...here, views: { ...here.views, ...result.views } });
      return result;
    }
    if (result.ok && here && result.canvas) take(result.canvas, result.views);
    // 送れなかった変更は、手元からも消す。残すと、送れたように見える。
    if (!result.ok && here && saved.current?.id === canvas) setState({ ...here, canvas: saved.current });
    if (flight.stale || !result.ok) {
      flight.stale = false;
      if (idNow.current === canvas) void reload(canvas);
    }
    return result;
  }, [flightOf, reload, setState, take]);

  const run = useCallback(async (ops: CanvasOp[], quiet = false): Promise<RunResult> => {
    const before = now.current;
    if (!before || ops.length === 0) return { ok: true };
    const out = applyCanvasOps(before.canvas.items, ops);
    if (!out.ok) {
      if (!quiet) setError(out.constraint);
      return refusal(out.reason === "changed" ? 409 : out.reason === "gone" ? 410 : 400, out.constraint);
    }
    if (out.changes.length === 0) return { ok: true };
    // 送る前に手元が変わるので、ここで印を付ける。あとにすると、自分で動かしたものが AI の変更として光る。
    ownWrite.at = Date.now();
    setState({ ...before, canvas: { ...before.canvas, items: out.items } });
    const result = await send(before.canvas.id, { do: "apply", ops }, quiet);
    return result.ok ? { ok: true } : refusal(result.status, result.message);
  }, [send, setState]);

  const step = async (body: Record<string, unknown>) => {
    if (!id) return;
    const result = await send(id, body);
    if (result.ok && result.kept) setError(`あとから変わった${result.kept}件は、そのまま残しました`);
  };

  return {
    canvas: state && state.canvas.id === id ? state.canvas : null,
    views: state?.views ?? {},
    gone,
    error,
    dismissError: () => setError(""),
    retry: () => {
      setError("");
      if (id) void reload(id);
    },
    run,
    undo: () => step({ do: "undo" }),
    redo: () => step({ do: "redo" }),
    rename: async (title) => {
      const before = now.current;
      // 返事を待つ間に、前の名前へ戻って見えないよう、手元を先に変える。
      if (before && before.canvas.id === id) setState({ ...before, canvas: { ...before.canvas, title } });
      const result = id ? await send(id, { do: "rename", title }, true) : null;
      return !result || result.ok ? { ok: true } : refusal(result.status, result.message);
    }
  };
}

/** 項目の見出し。付箋は文の初め（まだ書いていなければ「付箋」）、消えたアセットは置いたときの題。 */
export function itemTitle(item: CanvasItem, views: ItemViews): string {
  if (item.kind === "text") return [...item.text.trim().split("\n")[0]!].slice(0, 40).join("") || CANVAS_KIND_LABEL.text;
  if (item.kind === "section" || item.kind === "snapshot") return item.title;
  return views[item.id]?.title || item.title;
}
