/** Canvas の画面。アセットを自由に置き、選んだものについてチャットや Bot と話す。盤面と同じ内容を、一覧でも扱える。 */
import { LoadFailure } from "./ui/ErrorBoundary";
import { Banner, Button, Checkbox, DropdownMenu, Empty, Loader } from "@cloudflare/kumo";
import {
  ArrowClockwiseIcon,
  ArrowCounterClockwiseIcon,
  CaretDownIcon,
  ChatIcon,
  DotsThreeIcon,
  FrameCornersIcon,
  GridFourIcon,
  ListBulletsIcon,
  PencilSimpleIcon,
  PlusIcon,
  SelectionAllIcon,
  SquaresFourIcon,
  StickerIcon,
  TrashIcon,
  XIcon
} from "@phosphor-icons/react";
import { CANVAS_KIND_LABEL, outlineOf, planCanvasEdit, textItem, type CanvasArrange, type CanvasBrief, type CanvasEdit, type CanvasItem, type CanvasOp, type CanvasRect } from "agent";
import { AiTrail, useAiTouched } from "ai-glow";
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { canvasCalls, itemTitle, useCanvasWide, useOpenCanvas, type CanvasFocus, type ItemViews } from "./canvas";
import { AskBotsDialog, AssetDialog, MoveDialog, NameDialog, TextDialog, type SaveResult } from "./CanvasDialogs";
import { CanvasItemPanel, opensAtSource, sourceOf } from "./CanvasItemPanel";
import type { Pane, ProductView } from "./types";
import { BotIcon } from "./ui/BotFace";
import { CanvasKindIcon } from "./ui/CanvasKindIcon";

const CanvasBoard = lazy(() => import("./CanvasBoard"));

const LAST_KEY = "fudo-canvas-last";
const remembered = (): string | null => {
  try {
    return localStorage.getItem(LAST_KEY);
  } catch {
    return null;
  }
};

const ARRANGES: { how: CanvasArrange; label: string }[] = [
  { how: "grid", label: "格子に並べる" },
  { how: "row", label: "横に並べる" },
  { how: "column", label: "縦に並べる" }
];

type Ask = { kind: "create" } | { kind: "rename" } | { kind: "assets" } | { kind: "text"; id: string | null; was: string } | { kind: "section"; id: string | null; was: string; ids: string[] } | { kind: "move" } | { kind: "bots" };

export function CanvasPane(props: {
  /** 外から開く Canvas と項目。 */
  request: { id: string; item?: string; nonce: number } | null;
  /** 開いた。画面を離れて戻ったときに、同じ頼みで開き直さない。 */
  onRequestDone: () => void;
  /** 変わったら読み直す。チャットの返答が終わったときに変わる。 */
  stamp: number;
  focus: CanvasFocus | null;
  onFocus: (focus: CanvasFocus | null) => void;
  onView: (id: string, view: CanvasRect) => void;
  product: ProductView;
  /** 横に並べるチャット。狭い画面では出さない。 */
  chat: ReactNode;
  chatOpen: boolean;
  onChatOpen: (open: boolean) => void;
  /** 選んだものについて話す。 */
  onTalk: () => void;
  onPane: (pane: Pane) => void;
  onThread: (id: string) => void;
  onArtifact: (id: string) => void;
}) {
  const { onFocus, focus } = props;
  const wide = useCanvasWide();
  const [list, setList] = useState<CanvasBrief[] | null>(null);
  const [id, setId] = useState<string | null>(props.request?.id ?? null);
  const [listError, setListError] = useState("");
  const [asList, setAsList] = useState(false);
  const [picking, setPicking] = useState(false);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  const [center, setCenter] = useState<{ item: string; nonce: number } | null>(props.request?.item ? { item: props.request.item, nonce: props.request.nonce } : null);
  const view = useRef<CanvasRect | null>(null);
  const open = useOpenCanvas(id, props.stamp);
  const { canvas, views, run } = open;
  const items = canvas?.items ?? NONE;
  const selected = useMemo(() => (focus && focus.id === id ? focus.picks.map((pick) => pick.id).filter((pick) => items.some((item) => item.id === pick)) : []), [focus, id, items]);
  const chosen = items.filter((item) => selected.includes(item.id));
  const touched = useAiTouched(`canvas:${id ?? ""}`, Object.fromEntries(items.map((item) => [item.id, JSON.stringify([item.x, item.y, item.w, item.h, item.section, item.title, item.text])])), { hidden: canvas === null });

  const openId = useCallback((next: string) => {
    setId(next);
    setOpened(null);
    setPicking(false);
    view.current = null;
    try {
      localStorage.setItem(LAST_KEY, next);
    } catch {
      // 覚えられなくても、開ける。
    }
  }, []);

  const reloadList = useCallback(async () => {
    const result = await canvasCalls.list();
    if (!result.ok) return setListError(result.message);
    setListError("");
    const found = result.list ?? [];
    setList(found);
    setId((now) => {
      if (now && found.some((row) => row.id === now)) return now;
      const last = remembered();
      return found.find((row) => row.id === last)?.id ?? found[0]?.id ?? null;
    });
  }, []);
  useEffect(() => void reloadList(), [reloadList, props.stamp, open.gone]);
  useEffect(() => {
    if (!props.request) return;
    openId(props.request.id);
    setCenter(props.request.item ? { item: props.request.item, nonce: props.request.nonce } : null);
    props.onRequestDone();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.request?.nonce]);

  // 選んだものは App が持つ。スマホでチャットへ移っても、発話に添えたままにする。
  const select = useCallback((ids: string[]) => {
    if (!id) return;
    const picks = items.filter((item) => ids.includes(item.id)).map((item) => ({ id: item.id, kind: item.kind, title: itemTitle(item, views) || CANVAS_KIND_LABEL[item.kind] }));
    onFocus({ id, picks });
  }, [id, items, views, onFocus]);
  const { onView } = props;
  const seen = useCallback((rect: CanvasRect) => {
    view.current = rect;
    if (id) onView(id, rect);
  }, [id, onView]);
  // 書き直した題と、外れた項目を、選んだものにも写す。
  useEffect(() => {
    if (!id || !canvas) return;
    if (focus?.id !== id) return onFocus({ id, picks: [] });
    const picks = focus.picks.flatMap((pick) => {
      const item = items.find((row) => row.id === pick.id);
      return item ? [{ ...pick, title: itemTitle(item, views) || CANVAS_KIND_LABEL[item.kind] }] : [];
    });
    if (JSON.stringify(picks) !== JSON.stringify(focus.picks)) onFocus({ id, picks });
  }, [id, canvas, items, views, focus, onFocus]);

  const apply = useCallback((ops: CanvasOp[]) => void run(ops), [run]);

  /** 位置を決めていない操作。空いた所を手元で計算して当てる。 */
  async function edit(change: CanvasEdit, options: { quiet?: boolean; then?: (ids: string[]) => void } = {}): Promise<SaveResult> {
    const plan = planCanvasEdit(items, change, "owner");
    if (!plan.ok) {
      if (!options.quiet) setNote(plan.constraint);
      return { ok: false, message: plan.constraint };
    }
    setNote("");
    const done = run(plan.ops, options.quiet);
    options.then?.(plan.ids);
    return done;
  }
  /**
   * 付箋の文と、区画の名前を書き直す。ほかで変わっていたら、今の文を見せて、もう一度押したら置き換える。
   * 付箋が外されていたら、もう一度押したら新しく置く。
   */
  async function rewrite(now: Extract<Ask, { kind: "text" | "section" }>, text: string): Promise<SaveResult> {
    const target = now.id!;
    const done = await run([{ op: "write", id: target, text, was: now.was }], true);
    if (done.ok || !done.why) return done;
    const fresh = done.why === "changed" ? await canvasCalls.read(id!) : null;
    const item = fresh?.ok ? fresh.canvas?.items.find((row) => row.id === target) : undefined;
    // 待っている間に閉じて、別のものを開いていれば、そちらには触れない。
    const turn = (next: Ask) => setAsk((current) => (current === now ? next : current));
    if (item) {
      const was = now.kind === "text" ? item.text : item.title;
      turn({ ...now, was });
      return { ok: false, message: `ほかで書き直されています（今の文: 「${[...was].slice(0, 120).join("")}」）`, retry: "もう一度押すと、この文で置き換えます" };
    }
    if (fresh && !fresh.ok) return { ok: false, message: fresh.message };
    if (now.kind === "section") return { ok: false, message: "この区画は、もう Canvas にありません" };
    turn({ kind: "text", id: null, was: "" });
    return { ok: false, message: "この付箋は、もう外されています", retry: "もう一度押すと、新しい付箋として置きます" };
  }
  const [note, setNote] = useState("");
  const middle = () => (view.current ? { at: { x: view.current.x + view.current.w / 2, y: view.current.y + view.current.h / 2 } } : {});
  const remove = (ids: string[]) => {
    void edit({ op: "remove", ids });
    select(selected.filter((item) => !ids.includes(item)));
    if (opened && ids.includes(opened)) setOpened(null);
  };

  function openItem(itemId: string) {
    const item = items.find((row) => row.id === itemId);
    if (!item) return;
    if (item.kind === "text") return setAsk({ kind: "text", id: item.id, was: item.text });
    if (item.kind === "section") return setAsk({ kind: "section", id: item.id, was: item.title, ids: [] });
    if (opensAtSource(item)) {
      const source = sourceOf({ ...props, item, views });
      if (source) return source.open();
    }
    setOpened(item.id);
  }

  async function create(title: string): Promise<SaveResult> {
    const result = await canvasCalls.post({ do: "create", title });
    if (!result.ok) return result;
    if (result.canvas) openId(result.canvas.id);
    await reloadList();
    return { ok: true };
  }

  async function removeCanvas() {
    if (!id || !window.confirm("この Canvas を消します。置いたアセットは残ります。付箋と並びは戻せません。")) return;
    const result = await canvasCalls.post({ do: "remove", id });
    if (!result.ok) return setListError(result.message);
    onFocus(null);
    setId(null);
    await reloadList();
  }

  const flush = useRef(() => undefined as void);
  const undo = () => {
    flush.current();
    void open.undo();
  };
  const redo = () => {
    flush.current();
    void open.redo();
  };
  const keys = useRef({ undo, redo, clear: (): boolean => false });
  keys.current = {
    undo,
    redo,
    clear: () => {
      if (selected.length === 0) return false;
      select([]);
      return true;
    }
  };
  useEffect(() => {
    // 盤面を押したあとは、どの部品にも焦点がない。画面全体で受ける。入力欄、開いている面、メニューのキーには触れない。
    const onKey = (event: KeyboardEvent) => {
      if ((event.target as Element | null)?.closest?.("input, textarea, [contenteditable], [role=dialog], [role=menu], [role=listbox]")) return;
      // 選ぶのをやめる Esc で、走っている返答まで止めない（App の Esc は、ここで止めたものを見ない）。
      if (event.key === "Escape" && keys.current.clear()) return event.preventDefault();
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.key.toLowerCase() !== "z") return;
      event.preventDefault();
      if (event.shiftKey) keys.current.redo();
      else keys.current.undo();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  const undoLabel = canvas?.undo?.by === "agent" ? "チャットの変更を元に戻す" : "元に戻す";
  const error = listError || open.error || note;
  const openedItem = items.find((item) => item.id === opened) ?? null;
  const talk = () => {
    if (wide) props.onChatOpen(true);
    setOpened(null);
    props.onTalk();
  };
  const panel = openedItem && canvas ? (
    <CanvasItemPanel key={openedItem.id} wide={wide} canvasId={canvas.id} item={openedItem} views={views} product={props.product} onClose={() => setOpened(null)} onPane={props.onPane} onThread={props.onThread} onArtifact={props.onArtifact} />
  ) : null;

  if (list && list.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 p-5">
        <h1 className="sr-only">Canvas</h1>
        {error ? <Banner variant="error" size="sm" title={error} /> : null}
        <Empty title="Canvas はまだありません" description="書類、Artifact、カードなどを自由に並べ、選んだものについてチャットで話せます。" />
        <Button size="sm" variant="primary" type="button" onClick={() => setAsk({ kind: "create" })}>Canvas を作る</Button>
        <NameDialog open={ask?.kind === "create"} title="Canvas を作る" initial="" action="作る" onClose={() => setAsk(null)} onSave={create} onMissed={setNote} />
      </div>
    );
  }

  return (
    <div className="fudo-canvas flex min-h-0 min-w-0 flex-1">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex h-12 shrink-0 items-center gap-1 border-b border-kumo-line px-3">
          <h1 className="m-0 min-w-0 flex-1 text-base font-medium">
            <DropdownMenu>
              <DropdownMenu.Trigger
                render={
                  <Button size="sm" variant="ghost" type="button" className="max-w-full">
                    <span className="truncate">{canvas?.title ?? list?.find((row) => row.id === id)?.title ?? "Canvas"}</span>
                    <CaretDownIcon size={12} className="shrink-0" aria-hidden />
                  </Button>
                }
              />
              <DropdownMenu.Content className="max-h-[70dvh] overflow-y-auto">
                {(list ?? []).map((row) => (
                  <DropdownMenu.Item key={row.id} selected={row.id === id} onClick={() => openId(row.id)}>{row.title}</DropdownMenu.Item>
                ))}
                <DropdownMenu.Separator />
                <DropdownMenu.Item icon={PlusIcon} onClick={() => setAsk({ kind: "create" })}>新しい Canvas</DropdownMenu.Item>
                <DropdownMenu.Item icon={PencilSimpleIcon} disabled={!canvas} onClick={() => setAsk({ kind: "rename" })}>名前を変える</DropdownMenu.Item>
                <DropdownMenu.Item icon={TrashIcon} variant="danger" disabled={!canvas} onClick={() => void removeCanvas()}>Canvas を消す</DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu>
          </h1>
          <DropdownMenu>
            <DropdownMenu.Trigger render={<Button size="sm" variant="secondary" type="button" disabled={!canvas}><PlusIcon size={14} aria-hidden />置く</Button>} />
            <DropdownMenu.Content>
              <DropdownMenu.Item icon={SquaresFourIcon} onClick={() => setAsk({ kind: "assets" })}>アセット</DropdownMenu.Item>
              <DropdownMenu.Item icon={StickerIcon} onClick={() => setAsk({ kind: "text", id: null, was: "" })}>付箋</DropdownMenu.Item>
              <DropdownMenu.Item icon={FrameCornersIcon} onClick={() => setAsk({ kind: "section", id: null, was: "", ids: [] })}>区画</DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu>
          <Button size="sm" shape="square" variant="ghost" type="button" aria-label={undoLabel} title={undoLabel} disabled={!canvas?.undo} onClick={undo}><ArrowCounterClockwiseIcon size={16} aria-hidden /></Button>
          <Button size="sm" shape="square" variant="ghost" type="button" aria-label="やり直す" title="やり直す" disabled={!canvas?.redo} onClick={redo}><ArrowClockwiseIcon size={16} aria-hidden /></Button>
          {asList ? null : <Button size="sm" shape="square" variant={picking ? "secondary" : "ghost"} type="button" aria-label="いくつも選ぶ" title="いくつも選ぶ" aria-pressed={picking} onClick={() => setPicking(!picking)}><SelectionAllIcon size={16} aria-hidden /></Button>}
          <Button size="sm" shape="square" variant={asList ? "secondary" : "ghost"} type="button" aria-label="一覧で見る" title="一覧で見る" aria-pressed={asList} onClick={() => setAsList(!asList)}><ListBulletsIcon size={16} aria-hidden /></Button>
          {wide ? <Button size="sm" shape="square" variant={props.chatOpen ? "secondary" : "ghost"} type="button" aria-label="チャットを並べる" title="チャットを並べる" aria-pressed={props.chatOpen} onClick={() => props.onChatOpen(!props.chatOpen)}><ChatIcon size={16} aria-hidden /></Button> : null}
        </div>
        {error && canvas ? (
          <div className="p-3">
            <Banner variant="error" size="sm" title={error} action={<Banner.Action type="button" onClick={() => { setListError(""); setNote(""); open.dismissError(); }}>閉じる</Banner.Action>} />
          </div>
        ) : null}
        <div className="relative min-h-0 flex-1">
          {!canvas && error ? (
            <div className="flex h-full"><LoadFailure onRetry={() => { void reloadList(); open.retry(); }} /></div>
          ) : !canvas ? (
            <div role="status" className="flex h-full items-center justify-center"><Loader /><span className="sr-only">読み込み中</span></div>
          ) : asList ? (
            <ItemList items={items} views={views} selected={selected} touched={touched} onSelect={select} onOpen={openItem} />
          ) : (
            <Suspense fallback={<div role="status" className="flex h-full items-center justify-center"><Loader /><span className="sr-only">読み込み中</span></div>}>
              <CanvasBoard
                canvasId={canvas.id}
                items={items}
                views={views}
                selected={selected}
                touched={touched}
                picking={picking}
                center={center}
                onSelect={select}
                onOps={apply}
                onRemove={remove}
                onOpen={openItem}
                onView={seen}
                flush={flush}
              />
            </Suspense>
          )}
          {canvas && items.length === 0 ? (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <Button size="sm" variant="primary" type="button" className="pointer-events-auto" onClick={() => setAsk({ kind: "assets" })}>アセットを置く</Button>
            </div>
          ) : null}
          {chosen.length > 0 ? (
            <SelectionBar
              chosen={chosen}
              onTalk={talk}
              onBots={() => setAsk({ kind: "bots" })}
              onOpen={() => openItem(chosen[0]!.id)}
              onArrange={(how) => void edit({ op: "arrange", ids: selected, how })}
              onSection={() => setAsk({ kind: "section", id: null, was: "", ids: selected })}
              onMove={() => setAsk({ kind: "move" })}
              onRemove={() => remove(selected)}
              onClear={() => select([])}
            />
          ) : null}
        </div>
      </div>
      {wide && (props.chatOpen || panel) ? (
        <aside aria-label={panel ? "中身" : "チャット"} className="flex min-h-0 w-[24rem] shrink-0 flex-col border-l border-kumo-line">
          {openedItem?.kind === "document" ? null : panel}
          {/* 中身を開いている間も、チャットは作り直さない。 */}
          <div className={panel && openedItem?.kind !== "document" ? "hidden" : "flex min-h-0 flex-1 flex-col"}>{props.chatOpen ? props.chat : null}</div>
        </aside>
      ) : null}
      {!wide || openedItem?.kind === "document" ? panel : null}
      <NameDialog open={ask?.kind === "create"} title="Canvas を作る" initial="" action="作る" onClose={() => setAsk(null)} onSave={create} onMissed={setNote} />
      <NameDialog open={ask?.kind === "rename"} title="名前を変える" initial={canvas?.title ?? ""} action="保存" onClose={() => setAsk(null)} onSave={async (name) => {
        const done = await open.rename(name);
        if (done.ok) await reloadList();
        return done;
      }} onMissed={setNote} />
      <NameDialog
        open={ask?.kind === "section"}
        title={ask?.kind === "section" && ask.id ? "区画の名前" : "区画を作る"}
        initial={ask?.kind === "section" ? ask.was : ""}
        action={ask?.kind === "section" && ask.id ? "保存" : "作る"}
        onMissed={setNote}
        onClose={() => setAsk(null)}
        onSave={async (title) => {
          if (ask?.kind !== "section") return { ok: true };
          if (ask.id) return rewrite(ask, title);
          // 名前を書いている間に外された項目は、除いて囲む。
          return edit({ op: "section", title, ids: ask.ids.filter((item) => items.some((row) => row.id === item)), ...middle() }, { quiet: true, then: () => select([]) });
        }}
      />
      <TextDialog
        open={ask?.kind === "text"}
        initial={ask?.kind === "text" ? ask.was : ""}
        onMissed={setNote}
        onClose={() => setAsk(null)}
        onSave={async (text) => {
          if (ask?.kind !== "text") return { ok: true };
          return ask.id ? rewrite(ask, text) : edit({ op: "add", items: [textItem(text)], ...middle() }, { quiet: true });
        }}
      />
      <AssetDialog
        open={ask?.kind === "assets"}
        placed={new Set(items.filter((item) => item.ref && item.kind !== "snapshot").map((item) => `${item.kind}:${item.ref}`))}
        onClose={() => setAsk(null)}
        onAdd={(assets) => void edit({ op: "add", items: assets.map((asset) => ({ kind: asset.kind, ref: asset.ref, title: asset.title })), ...middle() })}
      />
      <MoveDialog open={ask?.kind === "move"} items={items} views={views} moving={selected} onClose={() => setAsk(null)} onMove={(near, side) => void edit({ op: "place", ids: selected, near, ...(side ? { side } : {}) })} />
      <AskBotsDialog open={ask?.kind === "bots"} focus={focus} onClose={() => setAsk(null)} />
    </div>
  );
}

const NONE: CanvasItem[] = [];

/** 選んだものへの操作。 */
function SelectionBar(props: {
  chosen: readonly CanvasItem[];
  onTalk: () => void;
  onBots: () => void;
  onOpen: () => void;
  onArrange: (how: CanvasArrange) => void;
  onSection: () => void;
  onMove: () => void;
  onRemove: () => void;
  onClear: () => void;
}) {
  const { chosen } = props;
  const only = chosen.length === 1 ? chosen[0]! : null;
  const canArrange = chosen.length > 1 || only?.kind === "section";
  const openLabel = only?.kind === "text" ? "書き直す" : only?.kind === "section" ? "名前を変える" : "開く";
  return (
    <div role="toolbar" aria-label="選んだ項目の操作" className="absolute bottom-[calc(0.75rem+env(safe-area-inset-bottom))] left-1/2 z-10 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-1 rounded-xl bg-kumo-base p-1.5 shadow-lg ring ring-kumo-line">
      <Button size="sm" shape="square" variant="ghost" type="button" aria-label="選ぶのをやめる" title="選ぶのをやめる" onClick={props.onClear}><XIcon size={14} aria-hidden /></Button>
      <span className="shrink-0 pr-1 text-sm whitespace-nowrap tabular-nums" aria-live="polite">{chosen.length}件</span>
      <Button size="sm" variant="primary" type="button" className="shrink-0" onClick={props.onTalk}><ChatIcon size={14} aria-hidden />話す</Button>
      <Button size="sm" shape="square" variant="ghost" type="button" aria-label="Bot に聞く" title="Bot に聞く" onClick={props.onBots}><BotIcon size={16} /></Button>
      {only ? <Button size="sm" variant="ghost" type="button" className="shrink-0" onClick={props.onOpen}>{openLabel}</Button> : null}
      <DropdownMenu>
        <DropdownMenu.Trigger render={<Button size="sm" shape="square" variant="ghost" type="button" aria-label="ほかの操作" title="ほかの操作"><DotsThreeIcon size={16} aria-hidden /></Button>} />
        <DropdownMenu.Content>
          {canArrange ? ARRANGES.map((row) => <DropdownMenu.Item key={row.how} icon={row.how === "grid" ? GridFourIcon : undefined} onClick={() => props.onArrange(row.how)}>{row.label}</DropdownMenu.Item>) : null}
          {chosen.some((item) => item.kind === "section") ? null : <DropdownMenu.Item icon={FrameCornersIcon} onClick={props.onSection}>区画にまとめる</DropdownMenu.Item>}
          <DropdownMenu.Item onClick={props.onMove}>場所を選んで動かす</DropdownMenu.Item>
          <DropdownMenu.Item icon={TrashIcon} onClick={props.onRemove}>Canvas から外す</DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu>
    </div>
  );
}

/** 盤面と同じ内容の一覧。区画ごとに、上から左から並べる。 */
function ItemList(props: { items: readonly CanvasItem[]; views: ItemViews; selected: readonly string[]; touched: ReadonlyMap<string, number>; onSelect: (ids: string[]) => void; onOpen: (id: string) => void }) {
  const { selected, views } = props;
  const toggle = (id: string, on: boolean) => props.onSelect(on ? [...selected, id] : selected.filter((item) => item !== id));
  const row = (item: CanvasItem) => {
    const view = views[item.id];
    const title = itemTitle(item, views);
    return (
      <li key={item.id} className="relative flex items-center gap-3 rounded-md px-2 py-1.5">
        <AiTrail count={props.touched.get(item.id)} />
        <Checkbox aria-label={`${title}を選ぶ`} checked={selected.includes(item.id)} onCheckedChange={(on) => toggle(item.id, on)} />
        <CanvasKindIcon kind={item.kind} media={view?.media} size={16} />
        <button type="button" className="flex min-w-0 flex-1 cursor-pointer flex-col rounded-md border-0 bg-transparent p-0 text-left focus-visible:ring-2 focus-visible:ring-kumo-brand" onClick={() => props.onOpen(item.id)}>
          <span className={`w-full truncate text-sm ${item.kind === "section" ? "font-medium" : ""}`}>{title}</span>
          {view?.missing || view?.detail ? <span className="w-full truncate text-xs text-kumo-subtle">{view.missing ? "削除済み" : view.detail}</span> : null}
        </button>
      </li>
    );
  };
  return (
    <div className="h-full overflow-y-auto px-3 pt-3 pb-20">
      <ul aria-label="Canvas の項目" className="m-0 mx-auto flex w-full max-w-3xl list-none flex-col gap-4 p-0">
        {outlineOf(props.items).map((group) => (
          <li key={group.section?.id ?? "loose"} className="flex flex-col">
            {group.section ? <ul className="m-0 list-none p-0">{row(group.section)}</ul> : null}
            <ul aria-label={group.section ? group.section.title : "区画の外"} className={`m-0 flex list-none flex-col p-0 ${group.section ? "pl-7" : ""}`}>{group.items.map(row)}</ul>
          </li>
        ))}
      </ul>
    </div>
  );
}
