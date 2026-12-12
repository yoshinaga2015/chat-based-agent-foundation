/**
 * handoff 中の確定文字挿入。
 * Live View から fudo にフォーカスを移すと remote の activeElement が外れるため、
 * 編集可能フォーカス → 検索っぽい欄 → 先頭の可視 input の順で入れる。
 */
export async function insertTextIntoPage(
  page: {
    frames(): readonly {
      evaluate<T>(fn: (arg: string) => T, arg: string): Promise<T>;
    }[];
    keyboard: { insertText(text: string): Promise<void> };
  },
  text: string
): Promise<void> {
  for (const frame of page.frames()) {
    const ok = await frame.evaluate(insertInDocument, text).catch(() => false);
    if (ok) return;
  }
  await page.keyboard.insertText(text);
}

/**
 * ページの中で使う DOM の型。殻は Workers 向けに DOM の型を読まないため、使う分だけを書く。
 */
interface PageElement {
  nodeType: number;
  tagName: string;
  id: string;
  isContentEditable: boolean;
  getAttribute(name: string): string | null;
  focus(): void;
  getBoundingClientRect(): { width: number; height: number };
  dispatchEvent(event: unknown): boolean;
}

interface PageField extends PageElement {
  type?: string;
  name?: string;
  placeholder?: string;
  value: string;
  disabled: boolean;
  readOnly: boolean;
  selectionStart: number | null;
  selectionEnd: number | null;
  setSelectionRange(start: number, end: number): void;
}

interface PageGlobals {
  document: {
    activeElement: PageElement | null;
    querySelectorAll(selectors: string): Iterable<PageElement>;
    execCommand(command: string, showUi: boolean, value: string): boolean;
  };
  HTMLInputElement: { prototype: object };
  HTMLTextAreaElement: { prototype: object };
  InputEvent: new (type: string, init: object) => unknown;
  Event: new (type: string, init: object) => unknown;
}

/** page.evaluate に渡すため、クロージャ無しの純関数。 */
function insertInDocument(chunk: string): boolean {
  const page = globalThis as unknown as PageGlobals;
  const document = page.document;
  function isEditable(el: PageElement | null): el is PageElement {
    if (!el || el.nodeType !== 1) return false;
    const node = el;
    if (node.isContentEditable) return true;
    if (node.getAttribute("role") === "textbox") return true;
    const tag = node.tagName;
    if (tag === "TEXTAREA") {
      const area = node as PageField;
      return !area.disabled && !area.readOnly;
    }
    if (tag === "INPUT") {
      const input = node as PageField;
      const type = (input.type || "text").toLowerCase();
      if (input.disabled || input.readOnly) return false;
      return ![
        "button",
        "submit",
        "checkbox",
        "radio",
        "file",
        "hidden",
        "image",
        "reset",
        "range",
        "color"
      ].includes(type);
    }
    return false;
  }

  function setNative(el: PageField, value: string): void {
    const proto = el.tagName === "TEXTAREA" ? page.HTMLTextAreaElement.prototype : page.HTMLInputElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, "value");
    if (desc?.set) desc.set.call(el, value);
    else el.value = value;
  }

  function write(el: PageElement, data: string): boolean {
    el.focus();
    if (el.isContentEditable || el.getAttribute("role") === "textbox") {
      return document.execCommand("insertText", false, data);
    }
    const input = el as PageField;
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? input.value.length;
    const next = input.value.slice(0, start) + data + input.value.slice(end);
    setNative(input, next);
    input.dispatchEvent(
      new page.InputEvent("input", { bubbles: true, cancelable: true, inputType: "insertText", data })
    );
    input.dispatchEvent(new page.Event("change", { bubbles: true }));
    try {
      input.setSelectionRange(start + data.length, start + data.length);
    } catch {
      // number 等
    }
    return true;
  }

  const active = document.activeElement;
  if (isEditable(active)) return write(active, chunk);

  const nodes = [...document.querySelectorAll("input, textarea, [contenteditable='true']")];
  const visible = nodes.filter((node) => {
    if (!isEditable(node)) return false;
    const rect = node.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  });
  const scored = visible.map((node) => {
    const el = node as PageField;
    const hint = `${el.name || ""} ${el.id} ${el.placeholder || ""} ${el.getAttribute("aria-label") || ""}`;
    const searchLike = /search|検索|keyword|住所|address|\bq\b|query|地名/i.test(hint) ? 2 : 0;
    const empty = "value" in el && String(el.value || "").length === 0 ? 1 : 0;
    return { el, score: searchLike + empty };
  });
  scored.sort((a, b) => b.score - a.score);
  const pick = scored[0]?.el;
  if (!pick) return false;
  return write(pick, chunk);
}
