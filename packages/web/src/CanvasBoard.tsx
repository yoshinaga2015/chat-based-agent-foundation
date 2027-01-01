/** Canvas の盤面。React Flow の上に、アセットの静かなカードと付箋とグループを置く。Canvas を開いたときだけ読み込む。 */
import "@xyflow/react/dist/base.css";
import { Button } from "@cloudflare/kumo";
import { CornersOutIcon, MinusIcon, PlusIcon } from "@phosphor-icons/react";
import {
  NodeResizer,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  SelectionMode,
  useReactFlow,
  type Node,
  type NodeChangeset,
  type NodeProps,
  type NodeTypes,
  type Viewport
} from "@xyflow/react";
import { CANVAS_KIND_LABEL, dropOps, type CanvasItem, type CanvasOp, type CanvasRect } from "agent";
import { AiTrail } from "ai-glow";
import { createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { itemTitle, useMedia, type ItemView, type ItemViews } from "./canvas";
import { NameField, NoteField, type CanvasWriting, type WritingSave } from "./CanvasEditors";
import { CanvasKindIcon } from "./ui/CanvasKindIcon";

type ItemNode = Node<{ item: CanvasItem; title: string; view: ItemView | undefined; touched: number | undefined }>;

export interface CanvasBoardProps {
  canvasId: string;
  items: readonly CanvasItem[];
  views: ItemViews;
  selected: readonly string[];
  touched: ReadonlyMap<string, number>;
  /** 指の画面で、押すたびに足したり外したりする。 */
  picking: boolean;
  /** この項目を真ん中に出す。 */
  center: { item: string; nonce: number } | null;
  /** 盤面の上で書いている付箋かグループ。 */
  writing: CanvasWriting | null;
  onWrite: WritingSave;
  /** 書くのをやめて、前の名前に戻す。 */
  onLeave: (writing: CanvasWriting) => void;
  onSelect: (ids: string[]) => void;
  onOps: (ops: CanvasOp[]) => void;
  onRemove: (ids: string[]) => void;
  onOpen: (id: string) => void;
  /** 見えている範囲。 */
  onView: (view: CanvasRect) => void;
  /** まだ保存していない移動を、今すぐ保存する関数を入れておく所。元に戻す前に呼ぶ。 */
  flush: { current: () => void };
}

/** 矢印キーで動かし終わったとみなすまでの間。 */
const KEY_SETTLE_MS = 500;
const Z = { section: 0, item: 1, selected: 2 };
/** 画面を離れて戻ったときに、同じ所を出す。 */
const viewports = new Map<string, Viewport>();

const ARIA = {
  "node.a11yDescription.default": "Enter で選び、矢印キーで動かせます。Delete で Canvas から外し、Esc で選ぶのをやめます。",
  "node.a11yDescription.keyboardDisabled": "Enter で選べます。",
  "node.a11yDescription.ariaLiveMessage": ({ direction }: { direction: string }) => `${{ up: "上", down: "下", left: "左", right: "右" }[direction] ?? ""}へ動かしました`
};

function toNodes(props: Pick<CanvasBoardProps, "items" | "views" | "selected" | "touched">, coarse: boolean, before: readonly ItemNode[], loose: ReadonlySet<string>): ItemNode[] {
  const old = new Map(before.map((node) => [node.id, node]));
  const byId = new Map(props.items.map((item) => [item.id, item]));
  const chosen = new Set(props.selected);
  // グループは、中の項目より先に並べる。
  const ordered = [...props.items.filter((item) => item.kind === "section"), ...props.items.filter((item) => item.kind !== "section")];
  return ordered.map((item): ItemNode => {
    const had = old.get(item.id);
    const parent = item.section ? byId.get(item.section) : undefined;
    const view = props.views[item.id];
    const touched = props.touched.get(item.id);
    const title = itemTitle(item, props.views);
    const data = had && had.data.item === item && had.data.view === view && had.data.touched === touched && had.data.title === title ? had.data : { item, view, touched, title };
    const selected = chosen.has(item.id);
    const dragging = had?.dragging === true;
    // 動かしている途中と、まだ保存していない位置と大きさは、読み直した配置で戻さない。
    const held = had && (dragging || loose.has(item.id)) ? had : null;
    // 動かしている途中でグループが外されたら、盤面の上の同じ所に残す。
    const lost = held?.parentId && !byId.has(held.parentId) ? old.get(held.parentId)?.position : undefined;
    const at = held ? { x: held.position.x + (lost?.x ?? 0), y: held.position.y + (lost?.y ?? 0) } : null;
    return {
      id: item.id,
      type: item.kind === "section" ? "section" : item.kind === "text" ? "text" : "card",
      data,
      selected,
      // 指では、選んだものだけを動かす。選ぶ前は、盤面を動かす指をさえぎらない。
      draggable: !coarse || selected,
      dragging,
      position: at ?? { x: item.x - (parent?.x ?? 0), y: item.y - (parent?.y ?? 0) },
      ...(held ? (held.parentId && !lost ? { parentId: held.parentId } : {}) : parent ? { parentId: parent.id } : {}),
      width: held?.width ?? item.w,
      height: held?.height ?? item.h,
      measured: held?.measured ?? { width: item.w, height: item.h },
      zIndex: item.kind === "section" ? Z.section : selected ? Z.selected : Z.item,
      ariaLabel: title === CANVAS_KIND_LABEL[item.kind] ? title : `${CANVAS_KIND_LABEL[item.kind]} ${title}`,
      domAttributes: { "aria-roledescription": "項目" }
    };
  });
}

/** 盤面の上の位置が、保存した位置から動いた項目。 */
function movedNodes(nodes: readonly ItemNode[], items: readonly CanvasItem[]): Map<string, { x: number; y: number }> {
  const byId = new Map(items.map((item) => [item.id, item]));
  const at = new Map(nodes.map((node) => [node.id, node.position]));
  const out = new Map<string, { x: number; y: number }>();
  for (const node of nodes) {
    const item = byId.get(node.id);
    if (!item) continue;
    const parent = node.parentId ? byId.get(node.parentId) : undefined;
    if (Math.round(node.position.x) === item.x - (parent?.x ?? 0) && Math.round(node.position.y) === item.y - (parent?.y ?? 0)) continue;
    const base = node.parentId ? at.get(node.parentId) ?? { x: 0, y: 0 } : { x: 0, y: 0 };
    out.set(node.id, { x: base.x + node.position.x, y: base.y + node.position.y });
  }
  return out;
}

interface BoardActions extends Pick<CanvasBoardProps, "writing" | "onWrite" | "onLeave"> {
  /** 大きさを変え始めた。 */
  hold: (id: string) => void;
  resize: (id: string, rect: { x: number; y: number; width: number; height: number }) => void;
  /** 大きさのつまみを出す項目。1つだけ選んだとき。 */
  sizing: string | null;
}
const Actions = createContext<BoardActions>({ hold: () => undefined, resize: () => undefined, sizing: null, writing: null, onWrite: () => undefined, onLeave: () => undefined });

function Frame(props: { id: string; min: { w: number; h: number } }) {
  const { hold, resize, sizing } = useContext(Actions);
  return (
    <NodeResizer
      isVisible={sizing === props.id}
      minWidth={props.min.w}
      minHeight={props.min.h}
      color="var(--color-kumo-brand)"
      handleStyle={{ width: 10, height: 10, borderRadius: 3 }}
      onResizeStart={() => hold(props.id)}
      onResizeEnd={(_event, rect) => resize(props.id, rect)}
    />
  );
}

const CardNode = memo(function CardNode({ id, data, selected }: NodeProps<ItemNode>) {
  const { item, view, title } = data;
  const missing = view?.missing === true;
  // 題の2行と種類の行を除いた残りに入る行数。
  const lines = Math.floor((item.h - 82) / 20);
  return (
    <div className="relative h-full w-full">
      <Frame id={id} min={{ w: 140, h: 72 }} />
      <AiTrail count={data.touched} />
      <div className={`flex h-full w-full flex-col gap-1 overflow-hidden rounded-lg bg-kumo-base p-3 ${selected ? "ring-2 ring-kumo-brand" : "ring ring-kumo-line"} ${missing ? "opacity-60" : ""}`}>
        <span className="flex min-w-0 items-center gap-1.5 text-xs leading-tight text-kumo-subtle">
          <CanvasKindIcon kind={item.kind} media={view?.media} />
          <span className="truncate">{missing ? "削除済み" : view?.detail || CANVAS_KIND_LABEL[item.kind]}</span>
        </span>
        <span className="line-clamp-2 shrink-0 text-sm leading-snug font-medium break-words text-kumo-default">{title}</span>
        {view?.excerpt && lines > 0 ? <span className="text-xs leading-5 break-words text-kumo-subtle" style={{ display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: lines, overflow: "hidden" }}>{view.excerpt}</span> : null}
      </div>
    </div>
  );
});

const NOTE_TEXT = "p-3 text-sm leading-snug break-words whitespace-pre-wrap";

const TextNode = memo(function TextNode({ id, data, selected }: NodeProps<ItemNode>) {
  const { writing, onWrite } = useContext(Actions);
  if (writing?.id === id) {
    // 書いた分だけ、下の項目の上へ伸びる。
    return (
      <div className="relative min-h-full w-full overflow-hidden rounded-md bg-kumo-base ring-2 ring-kumo-brand">
        <div className="bg-kumo-warning-tint"><NoteField writing={writing} floor={data.item.h} className={NOTE_TEXT} onSave={onWrite} /></div>
      </div>
    );
  }
  return (
    <div className="relative h-full w-full">
      <Frame id={id} min={{ w: 100, h: 56 }} />
      <AiTrail count={data.touched} />
      <div className={`h-full w-full overflow-hidden rounded-md bg-kumo-base ${selected ? "ring-2 ring-kumo-brand" : ""}`}>
        <div className={`h-full w-full bg-kumo-warning-tint text-kumo-default ${NOTE_TEXT}`}>{data.item.text}</div>
      </div>
    </div>
  );
});

const SectionNode = memo(function SectionNode({ id, data, selected }: NodeProps<ItemNode>) {
  const { writing } = useContext(Actions);
  return (
    <div className="relative h-full w-full">
      <Frame id={id} min={{ w: 200, h: 120 }} />
      <AiTrail count={data.touched} />
      <div className={`h-full w-full rounded-xl bg-kumo-tint/60 ${selected ? "ring-2 ring-kumo-brand" : "ring ring-kumo-line"}`}>
        {writing?.id === id ? (
          <div className="px-2 pt-2"><SectionName writing={writing} className="h-8 w-full max-w-80 text-base" /></div>
        ) : (
          <span className="block truncate px-4 pt-3 text-base leading-tight font-medium text-kumo-default">{data.title}</span>
        )}
      </div>
    </div>
  );
});

function SectionName(props: { writing: CanvasWriting; className: string }) {
  const { onWrite, onLeave } = useContext(Actions);
  const { writing } = props;
  return (
    <NameField
      label="グループの名前"
      initial={writing.text}
      focus={writing.focus}
      className={props.className}
      onInput={(text) => { writing.text = text; }}
      onDone={(text) => (text === null ? onLeave(writing) : onWrite(writing, true))}
    />
  );
}

const NODE_TYPES: NodeTypes = { card: CardNode, text: TextNode, section: SectionNode };

function Board(props: CanvasBoardProps) {
  const { items, views, selected, touched, onOps, onSelect, onView, canvasId } = props;
  const coarse = useMedia("(pointer: coarse)");
  /** 狭い画面では、下に出る選んだものの操作と重ねない。 */
  const narrow = useMedia("(max-width: 759.98px)");
  const still = useMedia("(prefers-reduced-motion: reduce)");
  const flow = useReactFlow<ItemNode>();
  const [nodes, setNodes] = useState<ItemNode[]>(() => toNodes(props, coarse, [], new Set()));
  const nodesNow = useRef(nodes);
  nodesNow.current = nodes;
  const itemsNow = useRef(items);
  itemsNow.current = items;
  const box = useRef<HTMLDivElement>(null);
  const timer = useRef(0);
  /** 手元で動かして、まだ保存していない項目。 */
  const loose = useRef(new Set<string>());
  /** 大きさを変えている項目。左上のつまみでは位置も変わるが、動かしたのではない。 */
  const sizingNow = useRef<string | null>(null);

  useEffect(() => {
    setNodes((before) => toNodes({ items, views, selected, touched }, coarse, before, loose.current));
  }, [items, views, selected, touched, coarse]);

  const settle = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = 0;
    if (sizingNow.current) return;
    const ops = dropOps(itemsNow.current, movedNodes(nodesNow.current, itemsNow.current));
    loose.current.clear();
    if (ops.length > 0) onOps(ops);
  }, [onOps]);
  // 矢印キーで動かした直後に画面を離れても、動かした分を保存する。
  const settleNow = useRef(settle);
  settleNow.current = settle;
  const { flush } = props;
  flush.current = () => {
    if (timer.current) settle();
  };
  useEffect(() => () => {
    if (timer.current) settleNow.current();
    flush.current = () => undefined;
  }, [flush]);

  /** Shift を押しながら囲んでいる間、前から選んでいた項目。囲んだ分に足す。 */
  const keeping = useRef<readonly string[]>([]);
  const onNodesChange = useCallback((changes: NodeChangeset<ItemNode>) => {
    const next = changes.applyTo(nodesNow.current);
    nodesNow.current = next;
    setNodes(next);
    if (changes.getByType("select").length > 0) onSelect([...new Set([...keeping.current, ...next.filter((node) => node.selected).map((node) => node.id)])]);
    // 矢印キーでは、動かし終わりの知らせが無い。止まってから保存する。
    const moved = sizingNow.current ? [] : changes.getByType("position").filter((change) => change.position);
    for (const change of moved) loose.current.add(change.id);
    if (moved.some((change) => !change.dragging)) {
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(settle, KEY_SETTLE_MS);
    }
  }, [onSelect, settle]);

  const report = useCallback((viewport: Viewport) => {
    viewports.set(canvasId, viewport);
    const rect = box.current?.getBoundingClientRect();
    if (rect) onView({ x: Math.round(-viewport.x / viewport.zoom), y: Math.round(-viewport.y / viewport.zoom), w: Math.round(rect.width / viewport.zoom), h: Math.round(rect.height / viewport.zoom) });
  }, [canvasId, onView]);

  const { center } = props;
  const centered = useRef(0);
  useEffect(() => {
    const item = center && center.nonce !== centered.current ? items.find((row) => row.id === center.item) : undefined;
    if (!center || !item) return;
    centered.current = center.nonce;
    void flow.setCenter(item.x + item.w / 2, item.y + item.h / 2, { zoom: Math.max(flow.getZoom(), 0.9), duration: still ? 0 : 300 });
  }, [center, items, flow, still]);

  // 書く所が、小さすぎるか画面の外なら、読める大きさで見える所へ出す。指の画面は、下半分がキーボードに隠れる。
  const { writing, onWrite, onLeave } = props;
  useEffect(() => {
    const item = writing?.focus ? itemsNow.current.find((row) => row.id === writing.id) : undefined;
    const size = box.current?.getBoundingClientRect();
    if (!item || !size) return;
    const { x, y, zoom } = flow.getViewport();
    const next = Math.min(Math.max(zoom, 1), (size.width - 32) / Math.min(item.w, 320));
    const room = { w: size.width, h: size.height * (coarse ? 0.5 : 1) };
    const fits = (rect: { w: number; h: number }, scale: number) => rect.w * scale <= room.w && rect.h * scale <= room.h;
    // グループが入りきらなければ、名前の所だけを見せる。
    const spot = item.kind === "section" && !fits(item, next) ? { ...item, w: Math.min(item.w, 320), h: 60 } : item;
    const [left, top] = [spot.x * zoom + x, spot.y * zoom + y];
    if (zoom >= 0.75 && left >= 0 && top >= 0 && left + spot.w * zoom <= room.w && top + spot.h * zoom <= room.h) return;
    void flow.setViewport({ zoom: next, x: room.w / 2 - (spot.x + spot.w / 2) * next, y: room.h / 2 - (spot.y + spot.h / 2) * next }, { duration: still ? 0 : 200 });
  }, [writing, flow, coarse, still]);

  const actions = useMemo<BoardActions>(() => ({
    writing,
    onWrite,
    onLeave,
    sizing: selected.length === 1 ? selected[0]! : null,
    hold: (id) => {
      settleNow.current();
      sizingNow.current = id;
      // 中の項目も、つまみに合わせて位置が変わる。
      for (const node of nodesNow.current) if (node.id === id || node.parentId === id) loose.current.add(node.id);
    },
    resize: (id, rect) => {
      sizingNow.current = null;
      loose.current.clear();
      const item = itemsNow.current.find((row) => row.id === id);
      const parent = item?.section ? itemsNow.current.find((row) => row.id === item.section) : undefined;
      onOps([{ op: "move", id, x: rect.x + (parent?.x ?? 0), y: rect.y + (parent?.y ?? 0), w: rect.width, h: rect.height }]);
    }
  }), [selected, onOps, writing, onWrite, onLeave]);

  /** 指で「選ぶ」にしている間は、押すたびに足したり外したりする。 */
  const tapping = coarse && props.picking;
  /** 開いたときに見せる所。前に見ていた所か、全体。空の盤面では決めておき、最初に置いたものへ勝手に寄せない。 */
  const [start] = useState(() => viewports.get(canvasId) ?? (items.length === 0 ? { x: 0, y: 0, zoom: 1 } : null));
  const duration = still ? 0 : 200;
  /** 全体を出すときに、拡大のボタンと、選んだものの操作の分を空ける。13 では、数だけを書くとピクセルになる。 */
  const around = { x: "24px", top: narrow ? "64px" : "24px", bottom: "72px" } as const;
  return (
    <div
      ref={box}
      className="h-full w-full"
      onPointerDownCapture={(event) => {
        const blank = event.target instanceof Element && event.target.classList.contains("react-flow__pane");
        keeping.current = blank && event.button === 0 && (event.shiftKey || event.metaKey || event.ctrlKey) ? selected : [];
      }}
      onPointerUp={() => { keeping.current = []; }}
    >
      <Actions.Provider value={actions}>
        <ReactFlow<ItemNode>
          nodes={nodes}
          nodeTypes={NODE_TYPES}
          onNodesChange={onNodesChange}
          onNodeDragStop={settle}
          onSelectionDragStop={settle}
          onNodeDoubleClick={(_event, node) => {
            if (!tapping) props.onOpen(node.id);
          }}
          onNodeClick={(_event, node) => {
            if (tapping) onSelect(selected.includes(node.id) ? selected.filter((id) => id !== node.id) : [...selected, node.id]);
          }}
          onBeforeDelete={async ({ nodes: gone }) => {
            // 開いている面の中で押したキーでは、うしろの項目を外さない。
            // グループを外すとき、React Flow は中の項目も並べて渡す。外すのは、選んだものだけ。
            const chosen = gone.filter((node) => node.selected).map((node) => node.id);
            if (chosen.length > 0 && !document.querySelector("[role=dialog]")) props.onRemove(chosen);
            return false;
          }}
          onInit={() => report(flow.getViewport())}
          onMoveEnd={(_event, viewport) => report(viewport)}
          {...(start ? { defaultViewport: start } : { fitView: true, fitViewOptions: { maxZoom: 1, padding: around } })}
          minZoom={0.1}
          maxZoom={2}
          elementsSelectable={!tapping}
          nodesConnectable={false}
          selectNodesOnDrag={!coarse}
          // マウスでは、何もない所のドラッグで囲んで選ぶ。盤面は、スクロール、スペース＋ドラッグ、中か右のボタンで動かす。指では、ドラッグで盤面を動かす。
          selectionOnDrag={!coarse}
          selectionMode={SelectionMode.Partial}
          selectionKeyCode={null}
          panOnDrag={coarse ? true : [1, 2]}
          panOnScroll
          zoomOnDoubleClick={false}
          multiSelectionKeyCode={["Shift", "Meta", "Control"]}
          deleteKeyCode={["Backspace", "Delete"]}
          elevateNodesOnSelect={false}
          zIndexMode="manual"
          ariaLabelConfig={ARIA}
          aria-label="Canvas の盤面"
          style={{ colorScheme: "inherit", "--xy-background-color": "var(--color-kumo-recessed)", "--xy-selection-background-color": "color-mix(in oklab, var(--color-kumo-brand) 10%, transparent)", "--xy-selection-border": "1px solid var(--color-kumo-brand)", "--xy-attribution-background-color": "transparent" } as React.CSSProperties}
        >
          <Panel position={narrow ? "top-right" : "bottom-left"} className="flex gap-1 rounded-lg bg-kumo-base p-1 ring ring-kumo-line">
            <Button size="sm" shape="square" variant="ghost" type="button" aria-label="縮小" title="縮小" onClick={() => void flow.zoomOut({ duration })}><MinusIcon size={14} aria-hidden /></Button>
            <Button size="sm" shape="square" variant="ghost" type="button" aria-label="拡大" title="拡大" onClick={() => void flow.zoomIn({ duration })}><PlusIcon size={14} aria-hidden /></Button>
            <Button size="sm" shape="square" variant="ghost" type="button" aria-label="全体を表示" title="全体を表示" onClick={() => void flow.fitView({ duration, maxZoom: 1, padding: around })}><CornersOutIcon size={14} aria-hidden /></Button>
          </Panel>
        </ReactFlow>
      </Actions.Provider>
    </div>
  );
}

export default function CanvasBoard(props: CanvasBoardProps) {
  return (
    <ReactFlowProvider>
      <Board key={props.canvasId} {...props} />
    </ReactFlowProvider>
  );
}
