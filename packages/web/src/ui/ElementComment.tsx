import { Button, InputArea } from "@cloudflare/kumo";
import { PaperPlaneTiltIcon } from "@phosphor-icons/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { commentMessage, commentTarget, describeElement, keepNativeMenu } from "../elementComment";

const PANEL_WIDTH = 320;
const PANEL_GAP = 8;

interface Picked {
  element: Element;
  rect: DOMRect;
  /** 右クリックした点。キーボードのメニューキーなら部品の左下。 */
  x: number;
  y: number;
}

/** 画面の部品を右クリックすると、その部品を囲み、コメントの欄を出す。送るとチャットに部品の場所とコメントが届く。 */
export function ElementCommentLayer(props: { onSend: (text: string) => void }) {
  const [picked, setPicked] = useState<Picked | null>(null);
  const [draft, setDraft] = useState("");
  const panelRef = useRef<HTMLDivElement>(null);
  const [panelHeight, setPanelHeight] = useState(0);

  useEffect(() => {
    const onContextMenu = (event: MouseEvent) => {
      const node = event.target instanceof Element ? event.target : null;
      if (!node || panelRef.current?.contains(node)) return;
      if (keepNativeMenu(node, event, globalThis.getSelection?.() ?? null)) return;
      event.preventDefault();
      const element = commentTarget(node);
      const rect = element.getBoundingClientRect();
      const fromKeyboard = event.clientX === 0 && event.clientY === 0;
      setPicked({ element, rect, x: fromKeyboard ? rect.left : event.clientX, y: fromKeyboard ? rect.bottom : event.clientY });
      setDraft("");
    };
    document.addEventListener("contextmenu", onContextMenu);
    return () => document.removeEventListener("contextmenu", onContextMenu);
  }, []);

  useEffect(() => {
    if (!picked) return;
    const close = () => setPicked(null);
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && panelRef.current?.contains(event.target)) return;
      close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    // スクロールや画面の大きさが変わったら、囲みを部品に合わせ直す。
    const follow = () => setPicked((current) => current && { ...current, rect: current.element.getBoundingClientRect() });
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", follow, true);
    window.addEventListener("resize", follow);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", follow, true);
      window.removeEventListener("resize", follow);
    };
  }, [picked !== null]);

  useLayoutEffect(() => {
    setPanelHeight(panelRef.current?.offsetHeight ?? 0);
  }, [picked]);

  if (!picked) return null;
  const left = Math.max(PANEL_GAP, Math.min(picked.x, window.innerWidth - PANEL_WIDTH - PANEL_GAP));
  const below = picked.y + PANEL_GAP;
  const top = below + panelHeight + PANEL_GAP > window.innerHeight ? Math.max(PANEL_GAP, picked.y - panelHeight - PANEL_GAP) : below;
  const submit = () => {
    if (!draft.trim()) return;
    props.onSend(commentMessage(draft, describeElement(picked.element)));
    setPicked(null);
    setDraft("");
  };

  return (
    <>
      <div
        aria-hidden
        className="pointer-events-none fixed z-50 rounded-sm bg-kumo-brand/10 ring-2 ring-kumo-brand"
        style={{ left: picked.rect.left - 2, top: picked.rect.top - 2, width: picked.rect.width + 4, height: picked.rect.height + 4 }}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-label="この部品へのコメント"
        className="fixed z-50 flex flex-col gap-2 rounded-lg bg-kumo-base p-3 shadow-lg ring ring-kumo-line"
        style={{ left, top, width: PANEL_WIDTH, maxWidth: `calc(100vw - ${PANEL_GAP * 2}px)` }}
      >
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <InputArea
            aria-label="コメント"
            autoFocus
            rows={3}
            value={draft}
            onValueChange={setDraft}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
                event.preventDefault();
                submit();
              }
            }}
          />
          <div className="flex justify-end">
            <Button type="submit" size="sm" variant="primary" disabled={!draft.trim()}>
              <PaperPlaneTiltIcon size={14} aria-hidden />
              送信
            </Button>
          </div>
        </form>
      </div>
    </>
  );
}
