/** Canvas の入口。画面（/api/canvas）と、チャットの返答（canvas_edit）が、同じ保存（canvas-store.ts）を通る。 */
import {
  CANVAS_SIDES,
  ROOM_NOTE_MAX,
  canvasItemView,
  listAssets,
  type AssetChoice,
  type AssetView,
  type AssetWorld,
  type CanvasBrief,
  type CanvasEdit,
  type CanvasInput,
  type CanvasItem,
  type CanvasOp,
  type CanvasOpen,
  type CanvasRect,
  type SessionOp
} from "agent";
import type { LineRef, Session } from "session";
import type { CanvasReply, CanvasRequest, CanvasState } from "./canvas-store";
import { STUB_USER_ID } from "./constants";
import { listFiles } from "./documents";
import { canvasCall, loadFullSession } from "./store";

export type CanvasItemView = AssetView & { missing: boolean };

export interface CanvasAnswer {
  list?: CanvasBrief[];
  canvas?: CanvasState;
  /** 項目ごとの題と抜粋。動かしただけのときは返さない（画面は前のものを使う）。 */
  views?: Record<string, CanvasItemView>;
  /** 戻さずに残した項目の数。 */
  kept?: number;
}

/** 発話と一緒に届く、開いている Canvas。 */
export interface CanvasSelection {
  id: string;
  selected: string[];
  view: CanvasRect;
}

const SELECTED_MAX = 60;

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8" } });
const strings = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter((item): item is string => typeof item === "string") : []);

export function canvasSelection(raw: unknown): CanvasSelection | null {
  const body = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const view = body["view"] && typeof body["view"] === "object" ? (body["view"] as Record<string, unknown>) : {};
  const number = (key: string) => (typeof view[key] === "number" && Number.isFinite(view[key]) ? (view[key] as number) : Number.NaN);
  const rect = { x: number("x"), y: number("y"), w: number("w"), h: number("h") };
  if (typeof body["id"] !== "string" || Object.values(rect).some(Number.isNaN)) return null;
  return { id: body["id"], selected: strings(body["selected"]).slice(0, SELECTED_MAX), view: rect };
}

const documentsOf = async (env: Env): Promise<AssetWorld["documents"]> => (env.DOCS ? await listFiles(env.DOCS, STUB_USER_ID) : []);

function worldOf(session: Session, documents: AssetWorld["documents"]): AssetWorld {
  const { desk } = session;
  return { artifacts: desk.artifacts, board: desk.board, ledger: desk.ledger, threads: session.threads, domain: desk.domain, documents };
}

async function viewsOf(env: Env, items: readonly CanvasItem[]): Promise<Record<string, CanvasItemView>> {
  // 書類の一覧は置き場を読みに行くので、書類を置いているときだけ引く。
  const [session, documents] = await Promise.all([loadFullSession(env), items.some((item) => item.kind === "document") ? documentsOf(env) : []]);
  const world = worldOf(session, documents);
  return Object.fromEntries(items.map((item) => [item.id, canvasItemView(item, world)]));
}

async function answer(env: Env, reply: CanvasReply, withViews: boolean): Promise<Response> {
  if (!reply.ok) return json(reply.reason === "record_not_found" ? 404 : reply.reason === "changed" ? 409 : reply.reason === "gone" ? 410 : 400, { reason: reply.reason, constraint: reply.constraint });
  const { canvas } = reply;
  return json(200, {
    ...(reply.list ? { list: reply.list } : {}),
    ...(canvas ? { canvas } : {}),
    ...(canvas && withViews ? { views: await viewsOf(env, canvas.items) } : {}),
    ...(reply.kept === undefined ? {} : { kept: reply.kept })
  } satisfies CanvasAnswer);
}

export async function canvasRoute(request: Request, url: URL, env: Env): Promise<Response> {
  if (request.method === "GET") {
    const id = url.searchParams.get("id") ?? "";
    if (url.pathname === "/api/canvas/assets") return json(200, { assets: await choices(env) });
    if (url.pathname === "/api/canvas/snapshot") {
      const reply = await canvasCall(env, { do: "read", id, full: true });
      const item = reply.ok ? reply.canvas?.items.find((row) => row.id === url.searchParams.get("item") && row.kind === "snapshot") : undefined;
      if (!item?.text) return json(404, { reason: "record_not_found", constraint: "この項目はもうありません" });
      return new Response(item.text, { headers: { "content-type": "application/json; charset=utf-8" } });
    }
    if (url.pathname !== "/api/canvas") return json(404, { reason: "not_found" });
    return answer(env, await canvasCall(env, id ? { do: "read", id } : { do: "list" }), true);
  }
  if (request.method !== "POST" || url.pathname !== "/api/canvas") return json(404, { reason: "not_found" });
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const asked = requestOf(body);
  if (!asked) return json(400, { reason: "invalid_value", constraint: "読めない操作です" });
  const reply = await canvasCall(env, asked);
  // 動かす、外す、付箋を書くだけなら、アセットを引き直さない。
  const still = asked.do === "rename" || (asked.do === "apply" && asked.ops.every((op) => op.op !== "put" || op.item.kind === "text" || op.item.kind === "section"));
  return answer(env, reply, !still);
}

/** 画面から届いた頼みごと。by は、いつも利用者にする。 */
function requestOf(body: Record<string, unknown> | null): CanvasRequest | null {
  const text = (key: string) => (typeof body?.[key] === "string" ? (body[key] as string) : "");
  const id = text("id");
  switch (body?.["do"]) {
    case "create": return { do: "create", title: text("title") };
    case "rename": return { do: "rename", id, title: text("title") };
    case "remove": return { do: "remove", id };
    case "undo": return { do: "undo", id, ...(text("batch") ? { batch: text("batch") } : {}) };
    case "redo": return { do: "redo", id };
    case "apply": return Array.isArray(body["ops"]) && body["ops"].every(isOp) ? { do: "apply", id, by: "owner", ops: (body["ops"] as CanvasOp[]).map((op) => (op.op === "put" ? { op: "put", item: { ...op.item, by: "owner" } } : op)) } : null;
    case "place": {
      // チャットに出た表やグラフの写しを置く。part は画面の部品の JSON、thread は元の会話。
      const side = text("side") as (typeof CANVAS_SIDES)[number];
      const edit: CanvasEdit = { op: "add", items: [{ kind: "snapshot", ref: text("thread") || "none", title: text("title") || "表", text: text("part") }], ...(CANVAS_SIDES.includes(side) ? { side } : {}) };
      return text("part") ? { do: "edit", id, edit, by: "owner" } : null;
    }
    default: return null;
  }
}

function isOp(raw: unknown): raw is CanvasOp {
  const op = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  if (op["op"] === "put") return Boolean(op["item"]) && typeof op["item"] === "object";
  if (op["op"] === "remove") return Array.isArray(op["ids"]) && op["ids"].every((id) => typeof id === "string");
  if (op["op"] === "write") return [op["id"], op["text"], op["was"]].every((value) => typeof value === "string");
  return op["op"] === "move" && typeof op["id"] === "string";
}

async function choices(env: Env): Promise<AssetChoice[]> {
  const [session, documents] = await Promise.all([loadFullSession(env), documentsOf(env)]);
  return listAssets(worldOf(session, documents));
}

const openOf = (state: CanvasState, selection?: CanvasSelection): CanvasOpen => ({ id: state.id, title: state.title, items: state.items, selected: selection?.selected ?? [], view: selection?.view ?? null, undo: { last: state.undo, chat: state.undoChat } });

/** 返答に渡す Canvas。画面で開いていればそれ、無ければ最後に使ったもの。読めなくても返答は続ける。 */
export async function canvasForTurn(env: Env, selection: CanvasSelection | undefined): Promise<{ canvas?: CanvasInput; documents?: AssetWorld["documents"] }> {
  try {
    const listed = await canvasCall(env, { do: "list" });
    const list = listed.ok ? listed.list ?? [] : [];
    const load = async (id: string): Promise<CanvasOpen | null> => {
      const reply = await canvasCall(env, { do: "read", id, full: true });
      return reply.ok && reply.canvas ? openOf(reply.canvas, selection?.id === id ? selection : undefined) : null;
    };
    const at = selection && list.some((row) => row.id === selection.id) ? selection.id : list[0]?.id;
    const [open, documents] = await Promise.all([at ? load(at) : null, list.length > 0 ? documentsOf(env) : []]);
    return { canvas: { list, open, load }, documents };
  } catch (error) {
    console.warn(`canvas for turn failed: ${error instanceof Error ? error.message : "error"}`);
    return {};
  }
}

/** チャットの変更を当てた結果。Canvas ごとに1つ。 */
export interface CanvasOutcome {
  canvas: string;
  title: string;
  changed: Set<string>;
  failed: string[];
  /** 失敗ではないが、伝えておくこと。 */
  notes: string[];
  /** もう無いか、作れなかった。 */
  gone: boolean;
}

/**
 * チャットが頼んだ Canvas の変更を当てる。1回の返答の分は、同じ batch に入る。
 * 返答を保存する前に呼び、当てられなかった分を返答に書く（withCanvasOutcome）。ここで失敗しても、返答は止めない。
 */
export async function applyCanvasOpsOf(env: Env, ops: readonly SessionOp[] | undefined): Promise<CanvasOutcome[]> {
  const outcomes = new Map<string, CanvasOutcome>();
  for (const op of ops ?? []) {
    if (op.kind !== "canvas") continue;
    const outcome = outcomes.get(op.canvas) ?? { canvas: op.canvas, title: "", changed: new Set<string>(), failed: [], notes: [], gone: false };
    outcomes.set(op.canvas, outcome);
    const requests: CanvasRequest[] = [
      ...(op.create ? [{ do: "create" as const, id: op.canvas, title: op.create }] : []),
      ...(op.rename ? [{ do: "rename" as const, id: op.canvas, title: op.rename }] : []),
      ...(op.undo ? [{ do: "undo" as const, id: op.canvas, batch: op.undo }] : []),
      ...(op.ops ? [{ do: "apply" as const, id: op.canvas, ops: op.ops, by: "agent" as const, batch: op.batch }] : []),
      ...(op.edit ? [{ do: "edit" as const, id: op.canvas, edit: op.edit, ids: op.ids ?? [], by: "agent" as const, batch: op.batch }] : [])
    ];
    for (const request of requests) {
      try {
        const reply = await canvasCall(env, request);
        if (reply.ok) {
          outcome.title = reply.canvas?.title ?? outcome.title;
          for (const id of reply.ids ?? []) outcome.changed.add(id);
          if (reply.kept && !reply.done) outcome.failed.push("戻す項目が、どれもあとから変わっていました");
          else if (reply.kept) outcome.notes.push(`あとから変わった${reply.kept}件は、そのまま残しました。`);
          continue;
        }
        outcome.failed.push(reply.constraint);
        if (request.do === "create" || (reply.reason === "record_not_found" && request.do !== "undo")) outcome.gone = true;
      } catch (error) {
        console.warn(`canvas apply failed: ${error instanceof Error ? error.message.slice(0, 200) : "error"}`);
        outcome.failed.push("保存できませんでした");
      }
    }
  }
  return [...outcomes.values()];
}

/** 当てた結果を、返答のカードと文に写す。モデルは、当てる前に「置きました」と書いている。 */
export function withCanvasOutcome(session: Session, threadId: string | null, outcomes: readonly CanvasOutcome[]): Session {
  if (outcomes.length === 0) return session;
  const failed = [...new Set(outcomes.flatMap((outcome) => outcome.failed))];
  return {
    ...session,
    threads: session.threads.map((thread) => {
      const at = thread.lines.length - 1;
      if (thread.id !== threadId || thread.lines[at]?.role !== "assistant") return thread;
      const line = thread.lines[at]!;
      const ui = (line.ui ?? []).flatMap((part) => {
        const outcome = part.kind === "canvas_card" ? outcomes.find((row) => row.canvas === part.id) : undefined;
        if (!outcome || part.kind !== "canvas_card") return [part];
        return outcome.gone ? [] : [{ ...part, title: outcome.title || part.title, changed: outcome.changed.size }];
      });
      const { ui: _ui, ...rest } = line;
      const text = failed.length > 0 ? `${line.text}\n\n${outcomes.some((outcome) => outcome.changed.size > 0) ? "Canvas の変更の一部を反映できませんでした" : "Canvas の変更は反映できませんでした"}（${failed.join("、")}）。` : line.text;
      const notes = [...new Set(outcomes.flatMap((outcome) => outcome.notes))];
      return { ...thread, lines: [...thread.lines.slice(0, at), { ...rest, text: [text, ...notes].join("\n\n"), ...(ui.length > 0 ? { ui } : {}) }] };
    })
  };
}

/** 画面のやり取りに並べる題の数。 */
const SHOWN_NAMES = 5;

/** Bot に聞くとき、選んだ項目を言葉で添える。shown は画面に残る文、told は Bot に届く資料。 */
export async function aboutItems(env: Env, raw: unknown): Promise<{ shown: string; told: string; refs: LineRef[] } | null> {
  const about = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const { canvas } = about;
  const wanted = strings(about["items"]).slice(0, SELECTED_MAX);
  if (typeof canvas !== "string" || wanted.length === 0) return null;
  const reply = await canvasCall(env, { do: "read", id: canvas, full: true });
  const items = reply.ok ? reply.canvas?.items.filter((item) => wanted.includes(item.id)) ?? [] : [];
  if (items.length === 0) return null;
  const world = worldOf(await loadFullSession(env), items.some((item) => item.kind === "document") ? await documentsOf(env) : []);
  /** 中身を添えるのは、ツールでは読めない付箋と写しだけ。数が多いほど短くし、選んだものを全部載せる。 */
  const inline = items.filter((item) => item.kind === "text" || item.kind === "snapshot").length;
  const each = Math.max(40, Math.floor((ROOM_NOTE_MAX - 200 - items.length * 90) / Math.max(1, inline)));
  const cut = (text: string, max: number) => ([...text].length > max ? `${[...text].slice(0, max).join("")}…` : text);
  const rows = items.map((item) => {
    const view = canvasItemView(item, world);
    const name = cut((view.title || view.excerpt).replace(/\s+/g, " "), 30);
    const told = item.kind === "section" ? `グループ「${name}」`
      : item.kind === "text" ? `付箋: ${cut(item.text, each)}`
        : item.kind === "snapshot" ? `「${name}」: ${cut(item.text, each)}`
          : item.kind === "document" ? `${view.detail || "ファイル"}「${name}」（read_file の id: ${item.ref}）`
            : `「${name}」（${item.kind === "record" ? item.ref : `${item.kind} の ${item.ref}`}）`;
    return { name, told, ref: { canvas, item: item.id, kind: item.kind, ref: item.ref, title: name } };
  });
  return {
    refs: rows.map((row) => row.ref),
    shown: `${rows.slice(0, SHOWN_NAMES).map((row) => `「${row.name}」`).join("")}${rows.length > SHOWN_NAMES ? `ほか${rows.length - SHOWN_NAMES}件` : ""}`,
    told: `選んだもの（${rows.length}件。種類と id のあるものは read_records、ファイルは read_file で読める）:\n${rows.map((row) => `- ${row.told}`).join("\n")}`
  };
}
