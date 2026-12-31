/**
 * 触れたときの説明を、1か所で補う。
 * - 幅に入りきらず「…」で切れた文字には、全文を出す。
 * - data-name-tip を付けた枠の中の、文字のないボタンには、読み上げ用の名前を出す。Kumo の入力の中のボタンには title を渡せないため。
 */

const DEPTH = 6;
/** Kumo が英語で決めていて、渡し直せない名前。 */
const KUMO_NAMES: Record<string, string> = { "Reveal value": "表示する", "Hide value": "隠す" };

function clipped(element: HTMLElement): boolean {
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) return false;
  const style = getComputedStyle(element);
  if (style.textOverflow === "ellipsis" && style.overflowX !== "visible" && element.scrollWidth > element.clientWidth) return true;
  return style.webkitLineClamp !== "none" && style.webkitLineClamp !== "" && element.scrollHeight > element.clientHeight + 1;
}

function hoverText(element: HTMLElement): string {
  if (clipped(element)) return element.innerText.trim();
  const name = element.tagName === "BUTTON" ? element.getAttribute("aria-label") : null;
  if (!name || element.innerText.trim() || !element.closest("[data-name-tip]")) return "";
  return KUMO_NAMES[name] ?? name;
}

/** 付け直しと取り外しは、自分で付けた title だけにする。部品が書いた title には触らない。 */
export function installHoverTitles(root: Document): () => void {
  const mine = new WeakSet<Element>();
  const onPointerOver = (event: PointerEvent) => {
    if (event.pointerType !== "mouse" || !(event.target instanceof Element)) return;
    let element: Element | null = event.target;
    for (let depth = 0; element && depth < DEPTH; depth += 1, element = element.parentElement) {
      if (!(element instanceof HTMLElement)) continue;
      if (mine.delete(element)) element.removeAttribute("title");
      if (element.title) return;
      const text = hoverText(element);
      if (!text) continue;
      element.title = text;
      mine.add(element);
      return;
    }
  };
  root.addEventListener("pointerover", onPointerOver, { passive: true });
  return () => root.removeEventListener("pointerover", onPointerOver);
}
