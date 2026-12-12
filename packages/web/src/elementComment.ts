/** 画面の部品を右クリックしてコメントを書き、チャットへ送る。ここは部品の説明とチャットへ送る文の組み立て。 */

/** パックが画面の囲みに付ける目印。記録の名前と ID を書いておくと、コメントに場所として添える。 */
export const CHAT_CONTEXT_ATTR = "data-chat-context";

export interface ElementDescription {
  /** 外側から内側への場所（パックの目印、表示中のタブ、近い見出し）。 */
  place: string[];
  /** 部品の種類（見出し、ボタン、表のセルなど）。 */
  kind: string;
  /** 部品に書いてある文字。長いものは切る。 */
  text: string;
}

const TEXT_MAX = 160;

const ROLE_LABELS: Record<string, string> = {
  heading: "見出し",
  button: "ボタン",
  link: "リンク",
  img: "図",
  cell: "表のセル",
  columnheader: "表の列見出し",
  rowheader: "表の行見出し",
  row: "表の行",
  table: "表",
  tab: "タブ",
  listitem: "一覧の項目",
  list: "一覧",
  menuitem: "メニューの項目",
  checkbox: "チェックボックス",
  radio: "選択肢",
  textbox: "入力欄",
  combobox: "選択欄",
  status: "状態の表示",
  progressbar: "進み具合",
  meter: "目盛り",
  dialog: "ダイアログ",
  region: "区画",
  article: "区画",
  form: "フォーム",
  navigation: "メニュー"
};

const IMPLICIT_ROLES: Record<string, string> = {
  h1: "heading",
  h2: "heading",
  h3: "heading",
  h4: "heading",
  h5: "heading",
  h6: "heading",
  button: "button",
  a: "link",
  img: "img",
  svg: "img",
  td: "cell",
  th: "columnheader",
  tr: "row",
  table: "table",
  li: "listitem",
  ul: "list",
  ol: "list",
  input: "textbox",
  textarea: "textbox",
  select: "combobox",
  section: "region",
  article: "article",
  form: "form",
  nav: "navigation",
  meter: "meter",
  progress: "progressbar"
};

export function clip(text: string, max = TEXT_MAX): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const chars = [...flat];
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : flat;
}

/** 右クリックされた点から、コメントの的にする部品を選ぶ。図の中の線や文字は、図全体にする。 */
export function commentTarget(node: Element): Element {
  const svg = node.closest("svg");
  if (svg) return svg.parentElement?.closest("[role=\"img\"]") ?? svg;
  return node;
}

export function describeElement(element: Element): ElementDescription {
  const role = element.getAttribute("role") ?? IMPLICIT_ROLES[element.tagName.toLowerCase()] ?? "";
  const named = element.getAttribute("aria-label") ?? "";
  const text = clip(named || (element as HTMLElement).innerText || element.textContent || "");
  const kind = ROLE_LABELS[role] ?? (text ? "文字" : "部品");
  return { place: placeOf(element), kind, text };
}

function placeOf(element: Element): string[] {
  const found: { node: Element; label: string }[] = [];
  for (let node: Element | null = element; node; node = node.parentElement) {
    const mark = node.getAttribute(CHAT_CONTEXT_ATTR);
    if (mark) found.push({ node, label: clip(mark, 80) });
  }
  const marks = found.map((item) => item.label);
  // 表示中のタブ。部品より前にあるものだけ（今見ている面の名前になる）。目印に含まれる名前は重ねない。
  for (const tab of element.ownerDocument.querySelectorAll("[role=\"tab\"][aria-selected=\"true\"]")) {
    if (tab.contains(element) || !(tab.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
    const label = clip(tab.textContent ?? "", 40);
    if (label && !marks.some((mark) => mark.includes(label))) found.push({ node: tab, label });
  }
  // 画面の上から順に並べる。
  found.sort((left, right) => left.node === right.node ? 0 : left.node.compareDocumentPosition(right.node) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
  const place = found.map((item) => item.label);
  const heading = nearestHeading(element);
  if (heading && !place.some((item) => item.includes(heading))) place.push(heading);
  return place;
}

/** 部品を含む囲みのうち、内側から見て最初に見出しを持つものの、部品より前の最後の見出し。 */
function nearestHeading(element: Element): string | null {
  for (let node: Element | null = element.parentElement; node; node = node.parentElement) {
    const before = [...node.querySelectorAll("h1, h2, h3, h4, [role=\"heading\"]")].filter((heading) =>
      heading !== element && !heading.contains(element) && !element.contains(heading) &&
      Boolean(heading.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING));
    const last = before.at(-1);
    if (last) return clip(last.textContent ?? "", 40) || null;
  }
  return null;
}

/** チャットへ送る文。コメントのあとに、指した場所と部品を添える。 */
export function commentMessage(comment: string, target: ElementDescription): string {
  const lines = [comment.trim(), "", "（画面で指した場所）"];
  if (target.place.length > 0) lines.push(`- 場所: ${target.place.join(" › ")}`);
  lines.push(target.text ? `- 部品: ${target.kind}「${target.text}」` : `- 部品: ${target.kind}`);
  return lines.join("\n");
}

/** 右クリックで、ブラウザのメニューのままにする場所。入力欄、選んだ文字の上、Shift を押したとき。 */
export function keepNativeMenu(target: Element, event: { shiftKey: boolean }, selection: Selection | null): boolean {
  if (event.shiftKey) return true;
  if (target.closest("input, textarea, select, [contenteditable=\"true\"], [contenteditable=\"\"]")) return true;
  if (selection && !selection.isCollapsed && selection.rangeCount > 0 && selection.getRangeAt(0).intersectsNode(target)) return true;
  return false;
}
