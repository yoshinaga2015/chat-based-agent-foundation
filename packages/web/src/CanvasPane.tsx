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
import { CANVAS_KIND_LABEL, SECTION_UNTITLED, freshName, outlineOf, planCanvasEdit, textItem, writeOps, type CanvasArrange, type CanvasBrief, type CanvasEdit, type CanvasItem, type CanvasOp, type CanvasRect } from "agent";
import { AiTrail, useAiTouched } from "ai-glow";
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { canvasCalls, itemTitle, useCanvasWide, useOpenCanvas, type CanvasFocus, type ItemViews, type RunResult } from "./canvas";
import { AskBotsDialog, AssetDialog, MoveDialog } from "./CanvasDialogs";
import { NameField, NoteField, type CanvasWriting, type WritingSave } from "./CanvasEditors";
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

type Ask = "assets" | "move" | "bots";

export function CanvasPane(props: {
  /** 題を出す、スマホの上の帯。広い画面では null で、題は操作と同じ行に出す。 */
  bar: HTMLElement | null;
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
  const itemsNow = useRef(items);
  itemsNow.current = items;
  const idNow = useRef(id);
  idNow.current = id;
  /** 新しい Canvas ができるのを待っている。 */
  const [making, setMaking] = useState(false);
  /** Canvas の名前を書いている。 */
  const [naming, setNaming] = useState(false);
  /** 盤面の上で書いている付箋かグループ。 */
  const [writing, setWritingNow] = useState<CanvasWriting | null>(null);
  const writingNow = useRef<CanvasWriting | null>(null);
  const setWriting = useCallback((next: CanvasWriting | null) => {
    writingNow.current = next;
    setWritingNow(next);
  }, []);
  const [note, setNote] = useState("");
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

  const middle = () => (view.current ? { at: { x: view.current.x + view.current.w / 2, y: view.current.y + view.current.h / 2 } } : {});
  /** 位置を決めていない操作。空いた所を手元で計算して当てる。 */
  const edit = useCallback((change: CanvasEdit, options: { quiet?: boolean; then?: (ids: string[]) => void } = {}): Promise<RunResult> => {
    const plan = planCanvasEdit(itemsNow.current, change, "owner");
    if (!plan.ok) {
      if (!options.quiet) setNote(plan.constraint);
      return Promise.resolve({ ok: false, message: plan.constraint });
    }
    setNote("");
    const done = run(plan.ops, options.quiet);
    options.then?.(plan.ids);
    return done;
  }, [run]);

  /**
   * 書いた文を保存する。保存できなければ、書いた文を欄に残す。
   * ほかの端末やチャットが先に書き直していたら、今の文を見せて、置き換えるかを選んでもらう。付箋が外されていたら、新しく置く。
   */
  const save = useCallback(async (now: CanvasWriting, ending: boolean, tall = 0): Promise<void> => {
    if (now.closed) return;
    if (ending) {
      now.closed = true;
      if (writingNow.current === now) setWriting(null);
    }
    const { was } = now;
    const text = now.text.trim();
    // 名前を全部消して離れたら、前の名前のままにする。
    if (text === was || (now.kind === "section" && !text)) return;
    now.was = text;
    const home = idNow.current;
    const done = await run(writeOps(itemsNow.current, now.id, text, was, tall), true);
    if (done.ok) return;
    if (!ending) {
      // ほかのアプリへ移った間の分。欄はまだ開いているので、確定するときにもう一度送る。
      if (now.was === text) now.was = was;
      return;
    }
    const lost = (message: string) => setNote(`「${[...text].slice(0, 200).join("")}」を保存できませんでした（${message}）`);
    if (idNow.current !== home) return lost(done.message);
    const fresh = done.why === "changed" && home ? await canvasCalls.read(home) : null;
    const item = fresh?.ok ? fresh.canvas?.items.find((row) => row.id === now.id) : undefined;
    if (done.why === "gone" || (fresh?.ok && !item)) {
      if (now.kind === "section") return setNote("このグループは、もう Canvas にありません");
      const again = await edit({ op: "add", items: [textItem(text)], ...middle() }, { quiet: true });
      return again.ok ? setNote("この付箋は外されていたので、新しい付箋として置き直しました") : lost(again.message);
    }
    // 待っている間に、別の項目を書き始めたか、別の Canvas へ移っていれば、そちらを動かさない。
    if (writingNow.current || idNow.current !== home) return lost(done.message);
    const latest = item ? (now.kind === "text" ? item.text : item.title) : was;
    setWriting({
      ...now, was: latest, text, focus: false, closed: false,
      problem: item
        ? { message: `ほかで書き直されています（今の文: 「${[...latest].slice(0, 120).join("")}」）`, retry: "書いた文で置き換える" }
        : { message: `${done.message}。書いた文は残してあります`, retry: "もう一度保存" }
    });
  }, [edit, run, setWriting]);
  const write = (item: Pick<CanvasItem, "id" | "kind" | "title" | "text">) => {
    if (item.kind !== "text" && item.kind !== "section") return;
    const before = writingNow.current;
    const was = item.kind === "text" ? item.text : item.title;
    setWriting({ id: item.id, kind: item.kind, was, text: was, focus: true, closed: false });
    if (before) void save(before, true);
  };
  const leave = useCallback((now: CanvasWriting) => {
    now.closed = true;
    if (writingNow.current === now) setWriting(null);
  }, [setWriting]);
  // 欄を離れずに、別の Canvas や別の画面へ移ったとき（ブラウザの「戻る」など）も、書いた文を保存する。
  const saveNow = useRef(save);
  saveNow.current = save;
  useEffect(() => () => {
    setNaming(false);
    if (writingNow.current) void saveNow.current(writingNow.current, true);
  }, [id]);
  useEffect(() => {
    if (canvas && writing && !items.some((item) => item.id === writing.id)) void save(writing, true);
  }, [canvas, writing, items, save]);

  /** 空の付箋か、名前のないグループを置いて、そのまま書けるようにする。 */
  function place(kind: "text" | "section", ids: string[] = []) {
    const title = kind === "section" ? freshName(SECTION_UNTITLED, items.filter((item) => item.kind === "section").map((item) => item.title)) : "";
    void edit(kind === "text" ? { op: "add", items: [textItem("")], ...middle() } : { op: "section", title, ids, ...middle() }, {
      then: ([made]) => {
        if (!made || !id) return;
        onFocus({ id, picks: [{ id: made, kind, title: title || CANVAS_KIND_LABEL[kind] }] });
        write({ id: made, kind, title, text: "" });
      }
    });
  }
  const remove = (ids: string[]) => {
    // 自分で外した付箋は、書きかけがあっても置き直さない。
    if (writing && ids.includes(writing.id)) leave(writing);
    void edit({ op: "remove", ids });
    select(selected.filter((item) => !ids.includes(item)));
    if (opened && ids.includes(opened)) setOpened(null);
  };

  function openItem(itemId: string) {
    const item = items.find((row) => row.id === itemId);
    if (!item) return;
    if (item.kind === "text" || item.kind === "section") return write(item);
    if (opensAtSource(item)) {
      const source = sourceOf({ ...props, item, views });
      if (source) return source.open();
    }
    setOpened(item.id);
  }

  /** 名前を聞かずに作って開く。名前は、あとから上の題を押して付ける。 */
  async function create() {
    if (making) return;
    setMaking(true);
    const result = await canvasCalls.post({ do: "create", title: "" });
    if (result.ok && result.canvas) openId(result.canvas.id);
    await reloadList();
    setMaking(false);
    if (!result.ok) setNote(result.message);
  }

  async function rename(text: string | null) {
    setNaming(false);
    const title = text?.trim();
    if (!canvas || !title || title === canvas.title) return;
    const named = (name: string) => setList((rows) => rows?.map((row) => (row.id === canvas.id ? { ...row, title: name } : row)) ?? null);
    named(title);
    const done = await open.rename(title);
    if (done.ok) return;
    named(canvas.title);
    setNote(`名前を「${title}」に変えられませんでした（${done.message}）`);
  }

  async function removeCanvas() {
    if (!id || !canvas) return;
    // 何も置いていなければ、失うものがないので聞かない。
    const blank = items.length === 0 && !canvas.undo && !canvas.redo;
    if (!blank && !window.confirm(`「${canvas.title}」を消します。置いたアセットは残ります。付箋と並びは戻せません。`)) return;
    const result = await canvasCalls.post({ do: "remove", id });
    if (!result.ok) return setListError(result.message);
    if (writingNow.current) leave(writingNow.current);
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
  const title = canvas?.title ?? list?.find((row) => row.id === id)?.title ?? "Canvas";
  const problem = writing?.problem;
  const error = problem ? "" : listError || open.error || note;
  const openedItem = items.find((item) => item.id === opened) ?? null;
  const talk = () => {
    if (wide) props.onChatOpen(true);
    setOpened(null);
    props.onTalk();
  };
  const panel = openedItem && canvas ? (
    <CanvasItemPanel key={openedItem.id} wide={wide} canvasId={canvas.id} item={openedItem} views={views} product={props.product} onClose={() => setOpened(null)} onPane={props.onPane} onThread={props.onThread} onArtifact={props.onArtifact} />
  ) : null;

  const heading = naming && canvas ? (
    <NameField label="Canvas の名前" initial={canvas.title} className="h-8 w-full max-w-96 text-sm" onDone={(text) => void rename(text)} />
  ) : (
    <>
      <h1 className="m-0 min-w-0 text-base font-medium">
        <Button size="sm" variant="ghost" type="button" className="max-w-full" disabled={!canvas} title="名前を変える" onClick={() => setNaming(true)}>
          <span className="truncate">{title}</span>
        </Button>
      </h1>
      <DropdownMenu>
        <DropdownMenu.Trigger render={<Button size="sm" shape="square" variant="ghost" type="button" aria-label="Canvas の一覧" title="Canvas の一覧"><CaretDownIcon size={12} aria-hidden /></Button>} />
        <DropdownMenu.Content className="max-h-[70dvh] overflow-y-auto">
          {(list ?? []).map((row) => (
            <DropdownMenu.Item key={row.id} selected={row.id === id} onClick={() => openId(row.id)}>{row.title}</DropdownMenu.Item>
          ))}
          <DropdownMenu.Item icon={PlusIcon} disabled={making} onClick={() => void create()}>新しい Canvas</DropdownMenu.Item>
          <DropdownMenu.Separator />
          <DropdownMenu.Item icon={PencilSimpleIcon} disabled={!canvas} onClick={() => setNaming(true)}>名前を変える</DropdownMenu.Item>
          <DropdownMenu.Item icon={TrashIcon} variant="danger" disabled={!canvas} onClick={() => void removeCanvas()}>Canvas を消す</DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu>
    </>
  );

  if (list && list.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 p-5">
        <h1 className="sr-only">Canvas</h1>
        {error ? <Banner variant="error" size="sm" title={error} /> : null}
        <Empty title="Canvas はまだありません" description="書類、Artifact、カードなどを自由に並べ、選んだものについてチャットで話せます。" />
        <Button size="sm" variant="primary" type="button" disabled={making} onClick={() => void create()}>Canvas を作る</Button>
      </div>
    );
  }

  return (
    <div className="fudo-canvas flex min-h-0 min-w-0 flex-1">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex h-12 shrink-0 items-center gap-1 border-b border-kumo-line px-3">
          {props.bar ? createPortal(heading, props.bar) : null}
          <div className="flex min-w-0 flex-1 items-center">{props.bar ? null : heading}</div>
          <DropdownMenu>
            <DropdownMenu.Trigger render={<Button size="sm" variant="secondary" type="button" disabled={!canvas}><PlusIcon size={14} aria-hidden />置く</Button>} />
            <DropdownMenu.Content>
              <DropdownMenu.Item icon={SquaresFourIcon} onClick={() => setAsk("assets")}>アセット</DropdownMenu.Item>
              <DropdownMenu.Item icon={StickerIcon} onClick={() => place("text")}>付箋</DropdownMenu.Item>
              <DropdownMenu.Item icon={FrameCornersIcon} onClick={() => place("section")}>グループ</DropdownMenu.Item>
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
        {problem ? (
          <div className="p-3">
            <Banner
              variant="error"
              size="sm"
              title={problem.message}
              action={
                // 欄を離れた扱いにしない。離れると、押す前に保存が走り、「やめる」が効かない。
                <span className="flex shrink-0 items-center gap-1" onMouseDown={(event) => event.preventDefault()}>
                  <Banner.Action type="button" onClick={() => void save(writing!, true)}>{problem.retry}</Banner.Action>
                  <Banner.Action variant="ghost" type="button" onClick={() => leave(writing!)}>やめる</Banner.Action>
                </span>
              }
            />
          </div>
        ) : null}
        <div className="relative min-h-0 flex-1">
          {!canvas && error ? (
            <div className="flex h-full"><LoadFailure onRetry={() => { void reloadList(); open.retry(); }} /></div>
          ) : !canvas || making ? (
            <div role="status" className="flex h-full items-center justify-center"><Loader /><span className="sr-only">読み込み中</span></div>
          ) : asList ? (
            <ItemList items={items} views={views} selected={selected} touched={touched} writing={writing} onWrite={save} onLeave={leave} onSelect={select} onOpen={openItem} />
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
                writing={writing}
                onWrite={save}
                onLeave={leave}
                onSelect={select}
                onOps={apply}
                onRemove={remove}
                onOpen={openItem}
                onView={seen}
                flush={flush}
              />
            </Suspense>
          )}
          {canvas && !making && items.length === 0 ? (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <Button size="sm" variant="primary" type="button" className="pointer-events-auto" onClick={() => setAsk("assets")}>アセットを置く</Button>
            </div>
          ) : null}
          {chosen.length > 0 && !writing ? (
            <SelectionBar
              chosen={chosen}
              onTalk={talk}
              onBots={() => setAsk("bots")}
              onOpen={() => openItem(chosen[0]!.id)}
              onArrange={(how) => void edit({ op: "arrange", ids: selected, how })}
              onSection={() => place("section", selected)}
              onMove={() => setAsk("move")}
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
      <AssetDialog
        open={ask === "assets"}
        placed={new Set(items.filter((item) => item.ref && item.kind !== "snapshot").map((item) => `${item.kind}:${item.ref}`))}
        onClose={() => setAsk(null)}
        onAdd={(assets) => void edit({ op: "add", items: assets.map((asset) => ({ kind: asset.kind, ref: asset.ref, title: asset.title })), ...middle() })}
      />
      <MoveDialog open={ask === "move"} items={items} views={views} moving={selected} onClose={() => setAsk(null)} onMove={(near, side) => void edit({ op: "place", ids: selected, near, ...(side ? { side } : {}) })} />
      <AskBotsDialog open={ask === "bots"} focus={focus} onClose={() => setAsk(null)} />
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
          {chosen.some((item) => item.kind === "section") ? null : <DropdownMenu.Item icon={FrameCornersIcon} onClick={props.onSection}>グループにまとめる</DropdownMenu.Item>}
          <DropdownMenu.Item onClick={props.onMove}>場所を選んで動かす</DropdownMenu.Item>
          <DropdownMenu.Item icon={TrashIcon} onClick={props.onRemove}>Canvas から外す</DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu>
    </div>
  );
}

/** 盤面と同じ内容の一覧。グループごとに、上から左から並べる。 */
function ItemList(props: { items: readonly CanvasItem[]; views: ItemViews; selected: readonly string[]; touched: ReadonlyMap<string, number>; writing: CanvasWriting | null; onWrite: WritingSave; onLeave: (writing: CanvasWriting) => void; onSelect: (ids: string[]) => void; onOpen: (id: string) => void }) {
  const { selected, views, writing } = props;
  const toggle = (id: string, on: boolean) => props.onSelect(on ? [...selected, id] : selected.filter((item) => item !== id));
  const row = (item: CanvasItem) => {
    const view = views[item.id];
    const title = itemTitle(item, views);
    return (
      <li key={item.id} className="relative flex items-center gap-3 rounded-md px-2 py-1.5">
        <AiTrail count={props.touched.get(item.id)} />
        <Checkbox aria-label={`${title}を選ぶ`} checked={selected.includes(item.id)} onCheckedChange={(on) => toggle(item.id, on)} />
        <CanvasKindIcon kind={item.kind} media={view?.media} size={16} />
        {writing?.id === item.id ? (
          item.kind === "section" ? (
            <NameField label="グループの名前" initial={writing.text} focus={writing.focus} className="h-8 w-full max-w-96 text-sm" onInput={(text) => { writing.text = text; }} onDone={(text) => (text === null ? props.onLeave(writing) : props.onWrite(writing, true))} />
          ) : (
            <div className="min-w-0 flex-1 rounded-md bg-kumo-warning-tint ring-2 ring-kumo-brand"><NoteField writing={writing} className="p-2 text-sm leading-snug" onSave={(now, ending) => props.onWrite(now, ending)} /></div>
          )
        ) : (
          <button type="button" className="flex min-w-0 flex-1 cursor-pointer flex-col rounded-md border-0 bg-transparent p-0 text-left focus-visible:ring-2 focus-visible:ring-kumo-brand" onClick={() => props.onOpen(item.id)}>
            <span className={`w-full truncate text-sm ${item.kind === "section" ? "font-medium" : ""}`}>{title}</span>
            {view?.missing || view?.detail ? <span className="w-full truncate text-xs text-kumo-subtle">{view.missing ? "削除済み" : view.detail}</span> : null}
          </button>
        )}
      </li>
    );
  };
  return (
    <div className="h-full overflow-y-auto px-3 pt-3 pb-20">
      <ul aria-label="Canvas の項目" className="m-0 mx-auto flex w-full max-w-3xl list-none flex-col gap-4 p-0">
        {outlineOf(props.items).map((group) => (
          <li key={group.section?.id ?? "loose"} className="flex flex-col">
            {group.section ? <ul className="m-0 list-none p-0">{row(group.section)}</ul> : null}
            <ul aria-label={group.section ? group.section.title : "グループの外"} className={`m-0 flex list-none flex-col p-0 ${group.section ? "pl-7" : ""}`}>{group.items.map(row)}</ul>
          </li>
        ))}
      </ul>
    </div>
  );
}
