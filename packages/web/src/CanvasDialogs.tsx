/** Canvas の小さな面。置くアセットを選ぶ、名前や付箋を書く、ドラッグせずに動かす、Bot に聞く。 */
import { Banner, Button, Checkbox, Dialog, Input, InputArea, Loader, Radio, Select, Text } from "@cloudflare/kumo";
import { CANVAS_KIND_LABEL, CANVAS_TEXT_MAX, CANVAS_TITLE_MAX, type AssetChoice, type AssetKind, type CanvasItem, type CanvasSide } from "agent";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { getBots, type BotsView } from "./bots";
import { canvasCalls, itemTitle, type CanvasFocus, type ItemViews } from "./canvas";
import { RoomComposer } from "./RoomPane";
import { OPEN_BOT_EVENT } from "./ui/BotCardPart";
import { CanvasKindIcon } from "./ui/CanvasKindIcon";

export function CanvasDialog(props: { open: boolean; onClose: () => void; title: string; size?: "sm" | "base" | "lg"; children: ReactNode }) {
  return (
    <Dialog.Root open={props.open} onOpenChange={(open) => { if (!open) props.onClose(); }}>
      <Dialog size={props.size ?? "base"} className="flex max-h-[85dvh] flex-col gap-4 p-5">
        <Dialog.Title className="m-0 text-base font-medium text-kumo-default">{props.title}</Dialog.Title>
        {props.children}
      </Dialog>
    </Dialog.Root>
  );
}

function Actions(props: { children: ReactNode }) {
  return (
    <div className="flex justify-end gap-2">
      <Dialog.Close render={<Button size="sm" variant="secondary" type="button">やめる</Button>} />
      {props.children}
    </div>
  );
}

/** 保存の結果。message は起きたこと、retry は、開いている面でもう一度押すとどうなるか。 */
export type SaveResult = { ok: true } | { ok: false; message: string; retry?: string };

/** 書いた文を保存する。保存できるまで閉じず、書いた文を失わない。 */
function useSaving(open: boolean, initial: string, onSave: (text: string) => Promise<SaveResult>, onClose: () => void, onMissed: (message: string) => void) {
  const [text, setText] = useState(initial);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  /** 開くたびに変わる番号。前に開いたときの保存の結果を、今の書きかけに当てない。 */
  const opening = useRef(0);
  useEffect(() => {
    opening.current += 1;
    if (!open) return;
    setText(initial);
    setError("");
    setBusy(false);
    // 開いている間に元の文が変わっても、書きかけを消さない。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  async function save() {
    if (!text.trim() || busy) return;
    setBusy(true);
    setError("");
    const at = opening.current;
    const result = await onSave(text.trim());
    if (opening.current !== at) {
      // 結果を待たずに閉じていた。書いた文を拾えるよう、盤面に出す。
      if (!result.ok) onMissed(`「${[...text.trim()].slice(0, 200).join("")}」を保存できませんでした（${result.message}）`);
      return;
    }
    setBusy(false);
    if (result.ok) onClose();
    else setError([result.message, result.retry].filter(Boolean).join("。"));
  }
  return { text, setText, error, busy, save };
}

/** Canvas と区画の名前。 */
export function NameDialog(props: { open: boolean; title: string; initial: string; action: string; onClose: () => void; onSave: (name: string) => Promise<SaveResult>; onMissed: (message: string) => void }) {
  const { text, setText, error, busy, save } = useSaving(props.open, props.initial, props.onSave, props.onClose, props.onMissed);
  return (
    <CanvasDialog open={props.open} onClose={props.onClose} title={props.title} size="sm">
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <Input aria-label="名前" className="w-full" value={text} onValueChange={setText} maxLength={CANVAS_TITLE_MAX} />
        {error ? <Banner variant="error" size="sm" title={error} /> : null}
        <Actions><Button size="sm" variant="primary" type="submit" disabled={!text.trim() || busy}>{props.action}</Button></Actions>
      </form>
    </CanvasDialog>
  );
}

/** 付箋。拡大縮小する盤面の外で書く（変換中の文字がずれない）。 */
export function TextDialog(props: { open: boolean; initial: string; onClose: () => void; onSave: (text: string) => Promise<SaveResult>; onMissed: (message: string) => void }) {
  const { text, setText, error, busy, save } = useSaving(props.open, props.initial, props.onSave, props.onClose, props.onMissed);
  return (
    <CanvasDialog open={props.open} onClose={props.onClose} title="付箋">
      <InputArea aria-label="付箋の文" value={text} onValueChange={setText} rows={6} maxLength={CANVAS_TEXT_MAX} />
      {error ? <Banner variant="error" size="sm" title={error} /> : null}
      <Actions><Button size="sm" variant="primary" type="button" disabled={!text.trim() || busy} onClick={() => void save()}>{props.initial ? "保存" : "置く"}</Button></Actions>
    </CanvasDialog>
  );
}

/** 置くアセットを選ぶ。 */
export function AssetDialog(props: { open: boolean; placed: ReadonlySet<string>; onClose: () => void; onAdd: (assets: AssetChoice[]) => void }) {
  const [assets, setAssets] = useState<AssetChoice[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<AssetKind | "all">("all");
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (!props.open) return;
    setAssets(null);
    setFailed(false);
    setQuery("");
    setKind("all");
    setChosen(new Set());
    void canvasCalls.assets().then((found) => (found ? setAssets(found) : setFailed(true)));
  }, [props.open]);
  const keyOf = (asset: AssetChoice) => `${asset.kind}:${asset.ref}`;
  const kinds = [...new Set((assets ?? []).map((asset) => asset.kind))];
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = (assets ?? []).filter((asset) => (kind === "all" || asset.kind === kind) && words.every((word) => `${asset.title} ${asset.detail}`.toLowerCase().includes(word)));
  const items = [{ value: "all", label: "すべて" }, ...kinds.map((value) => ({ value, label: CANVAS_KIND_LABEL[value] }))];
  return (
    <CanvasDialog open={props.open} onClose={props.onClose} title="アセットを置く" size="lg">
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1"><Input aria-label="探す" placeholder="探す" className="w-full" value={query} onValueChange={setQuery} /></div>
        <Select aria-label="種類" className="w-36" items={items} value={kind} onValueChange={(value) => setKind((value ?? "all") as AssetKind | "all")}>
          {items.map((item) => <Select.Option key={item.value} value={item.value}>{item.label}</Select.Option>)}
        </Select>
      </div>
      {failed ? <Banner variant="error" size="sm" title="一覧を読み込めませんでした。開き直してください" /> : null}
      <div className="min-h-48 flex-1 overflow-y-auto p-0.5">
        {!assets && !failed ? <div role="status"><Loader /><span className="sr-only">読み込み中</span></div> : null}
        {assets && shown.length === 0 ? <Text variant="secondary" size="sm" as="p">見つかりません</Text> : null}
        <ul className="m-0 flex list-none flex-col p-0">
          {shown.map((asset) => {
            const key = keyOf(asset);
            const placed = props.placed.has(key);
            return (
              <li key={key}>
                <label className={`flex items-center gap-3 rounded-md px-2 py-1.5 ${placed ? "opacity-50" : "cursor-pointer hover:bg-kumo-tint"}`}>
                  <Checkbox
                    aria-label={asset.title}
                    checked={placed || chosen.has(key)}
                    disabled={placed}
                    onCheckedChange={(on) => setChosen((before) => {
                      const next = new Set(before);
                      if (on) next.add(key);
                      else next.delete(key);
                      return next;
                    })}
                  />
                  <CanvasKindIcon kind={asset.kind} size={16} />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-sm">{asset.title}</span>
                    {asset.detail || placed ? <span className="truncate text-xs text-kumo-subtle">{placed ? "配置済み" : asset.detail}</span> : null}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      </div>
      <Actions>
        <Button
          size="sm"
          variant="primary"
          type="button"
          disabled={chosen.size === 0}
          onClick={() => {
            props.onAdd((assets ?? []).filter((asset) => chosen.has(keyOf(asset))));
            props.onClose();
          }}
        >
          {chosen.size > 0 ? `${chosen.size}件を置く` : "置く"}
        </Button>
      </Actions>
    </CanvasDialog>
  );
}

const SIDES: { value: CanvasSide; label: string }[] = [
  { value: "below", label: "下" },
  { value: "right", label: "右" },
  { value: "above", label: "上" },
  { value: "left", label: "左" }
];

/** ドラッグせずに動かす。相手のそばか、区画の中へ。 */
export function MoveDialog(props: { open: boolean; items: readonly CanvasItem[]; views: ItemViews; moving: readonly string[]; onClose: () => void; onMove: (near: string, side?: CanvasSide) => void }) {
  const targets = props.items.filter((item) => !props.moving.includes(item.id)).map((item) => ({ value: item.id, label: `${item.kind === "section" ? "区画 " : ""}${itemTitle(item, props.views)}`, section: item.kind === "section" }));
  const sorted = [...targets.filter((item) => item.section), ...targets.filter((item) => !item.section)];
  const [near, setNear] = useState<string | null>(null);
  const [side, setSide] = useState<CanvasSide>("below");
  useEffect(() => {
    if (props.open) setNear(null);
  }, [props.open]);
  const target = targets.find((item) => item.value === near);
  return (
    <CanvasDialog open={props.open} onClose={props.onClose} title="動かす" size="sm">
      <Select label="そばに置く相手か、入れる区画" className="w-full min-w-0" items={sorted} value={near} onValueChange={(value) => setNear(value)}>
        {sorted.map((item) => <Select.Option key={item.value} value={item.value}>{item.label}</Select.Option>)}
      </Select>
      {target?.section === false ? (
        <Radio.Group legend="どちら側" orientation="horizontal" value={side} onValueChange={(value) => setSide(value as CanvasSide)}>
          {SIDES.map((item) => <Radio.Item key={item.value} value={item.value} label={item.label} />)}
        </Radio.Group>
      ) : null}
      <Actions>
        <Button
          size="sm"
          variant="primary"
          type="button"
          disabled={!target}
          onClick={() => {
            if (!target) return;
            props.onMove(target.value, target.section ? undefined : side);
            props.onClose();
          }}
        >
          動かす
        </Button>
      </Actions>
    </CanvasDialog>
  );
}

/** 選んだ項目について、何体かの Bot に一度に聞く。 */
export function AskBotsDialog(props: { open: boolean; focus: CanvasFocus | null; onClose: () => void }) {
  const [view, setView] = useState<BotsView | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!props.open) return;
    setError("");
    void getBots().then(setView).catch(() => setError("Bot を読み込めませんでした。開き直してください"));
  }, [props.open]);
  const active = view?.bots.filter((bot) => bot.status === "active") ?? [];
  return (
    <CanvasDialog open={props.open} onClose={props.onClose} title="Bot に聞く">
      <Text size="sm" variant="secondary" as="p">{props.focus?.picks.map((pick) => pick.title).join("、") ?? ""}</Text>
      {error ? <Banner variant="error" size="sm" title={error} /> : null}
      {!view && !error ? <div role="status"><Loader /><span className="sr-only">読み込み中</span></div> : null}
      {view && active.length === 0 ? <Text size="sm" as="p">有効な Bot がありません。Bot の画面で有効にすると、ここから聞けます。</Text> : null}
      {view && active.length > 0 && props.focus ? (
        <RoomComposer
          roomId={null}
          people={active.map((bot) => ({ id: bot.id, name: bot.config.name, face: bot.config.face }))}
          activeIds={active.map((bot) => bot.id)}
          initial={active.length === 1 ? [active[0]!.id] : []}
          about={{ canvas: props.focus.id, items: props.focus.picks.map((pick) => pick.id) }}
          act={async (request, after) => {
            setError("");
            const result = await request;
            if (result.ok) after?.(result.view);
            else setError(result.message);
            return result.ok;
          }}
          onOpened={(room) => {
            props.onClose();
            window.dispatchEvent(new CustomEvent(OPEN_BOT_EVENT, { detail: { room } }));
          }}
        />
      ) : null}
    </CanvasDialog>
  );
}
