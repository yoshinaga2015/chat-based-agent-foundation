/**
 * 数字や項目を、表かグラフで見せる（compare_rows に列と行を渡したとき）。
 * 値はモデルが渡す。読んだ結果や会話にない数は断り、作った数字を画面に出さない。
 */

export const ROWS_VIEWS = ["table", "bar", "line", "donut"] as const;
export type RowsView = (typeof ROWS_VIEWS)[number];

export const ROWS_MAX = 50;
const COLUMNS_MAX = 8;
const LABEL_CHARS = 60;
/** 数えれば分かる数（件数、順位、年齢など）は、読んだ結果に数字として出てこないので確かめない。 */
const COUNTABLE = 100;
/** 円と万円、比率と%のように、単位を変えて書いた数も同じ数とみなす。 */
const SCALES = [1, 1e4, 1e-4, 1e2, 1e-2, 1e8, 1e-8, 1e3, 1e-3];

type Cell = string | number | null;
type Column = { label: string; unit: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

const textOf = (value: unknown, max = LABEL_CHARS): string => (typeof value === "string" ? [...value.trim()].slice(0, max).join("") : "");

const SMALL_UNITS: Record<string, number> = { 百: 100, 千: 1000 };
const BIG_UNITS: Record<string, number> = { 万: 1e4, 億: 1e8, 兆: 1e12 };

/** 桁区切りの付いた数か、ただの数。「1,2,3」のような並びは、桁区切りとみなさない。 */
const NUMBER = "(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?";

/** 文の中の、ひと続きの数。「9万8千円」は total が 98000、parts が 9 と 8。 */
function numberRuns(text: string): { total: number; parts: number[] }[] {
  const out: { total: number; parts: number[] }[] = [];
  for (const run of text.normalize("NFKC").matchAll(new RegExp(`${NUMBER}(?:\\s*[百千万億兆]+(?:\\s*${NUMBER})?)*`, "g"))) {
    let total = 0;
    let section = 0;
    const parts: number[] = [];
    for (const part of run[0].matchAll(new RegExp(`(${NUMBER})\\s*([百千])?([万億兆])?`, "g"))) {
      const value = Number(part[1]!.replace(/,/g, ""));
      parts.push(value);
      section += value * (SMALL_UNITS[part[2] ?? ""] ?? 1);
      if (!part[3]) continue;
      total += section * BIG_UNITS[part[3]]!;
      section = 0;
    }
    out.push({ total: total + section, parts });
  }
  return out;
}

/** 文の中の数。「2,100万円」は 21000000 のほかに、2100 としても数える。 */
export function numbersIn(text: string): number[] {
  return numberRuns(text).flatMap((run) => (run.parts.length === 1 && run.parts[0] === run.total ? run.parts : [...run.parts, run.total]));
}

/**
 * ツールの結果の中の数。JSON の文にしてから読むと、配列の区切りの「,」を桁区切りと読み違えるので、中身をたどる。
 * 断られた結果は数えない。断りの文は、根拠のない数をそのまま引いている。
 */
export function numbersOf(value: unknown): number[] {
  if (typeof value === "number") return Number.isFinite(value) ? [Math.abs(value)] : [];
  if (typeof value === "string") return numbersIn(value);
  if (Array.isArray(value)) return value.flatMap(numbersOf);
  if (!isRecord(value) || value.ok === false) return [];
  return Object.values(value).flatMap(numbersOf);
}

/** 書いた桁までの丸めと、単位の違いを許して、根拠のある数か。 */
function grounded(value: number, known: readonly number[]): boolean {
  const size = Math.abs(value);
  if (Number.isInteger(value) && size <= COUNTABLE) return true;
  const decimals = (String(size).split(".")[1] ?? "").length;
  const slack = Math.max(size * 0.001, 0.5 * 10 ** -decimals) + 1e-9;
  return known.some((base) => SCALES.some((scale) => {
    // 「p5」の 5 のような小さい整数を大きくして、50000 の根拠にしない。
    if (scale > 1 && Number.isInteger(base) && base < COUNTABLE) return false;
    return Math.abs(base * scale - size) <= slack;
  }));
}

function columnsOf(raw: unknown): Column[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item): Column[] => {
    const label = typeof item === "string" ? textOf(item) : isRecord(item) ? textOf(item.label) : "";
    return label ? [{ label, unit: isRecord(item) ? textOf(item.unit, 16) : "" }] : [];
  });
}

const numberText = (value: number): string => value.toLocaleString("ja-JP", { maximumFractionDigits: 4 });

function refuse(constraint: string): { ok: false; reason: "invalid_value"; detail: { constraint: string } } {
  return { ok: false, reason: "invalid_value", detail: { constraint } };
}

/** 列と行が渡されたか。なければ、パックの決まった比較を出す。 */
export function hasRows(args: unknown): boolean {
  return isRecord(args) && Array.isArray(args.rows) && args.rows.length > 0;
}

/** sources は、このターンのツールの結果と会話。数の根拠に使う。 */
export function presentRowsTool(args: unknown, sources: readonly unknown[]): unknown {
  if (!isRecord(args)) return refuse("columns と rows が要る");
  const view = args.view === undefined ? "table" : args.view;
  if (!(ROWS_VIEWS as readonly unknown[]).includes(view)) return refuse(`view は ${ROWS_VIEWS.join("、")} のどれか`);
  const columns = columnsOf(args.columns);
  if (columns.length === 0) return refuse("columns に、値の列の名前を1つ以上書く");
  if (columns.length > COLUMNS_MAX) return refuse(`columns は${COLUMNS_MAX}列まで`);
  const raw = Array.isArray(args.rows) ? args.rows : [];
  if (raw.length > ROWS_MAX) return refuse(`rows は${ROWS_MAX}行まで。絞るか、まとめる`);
  const rows: { label: string; values: Cell[] }[] = [];
  for (const item of raw) {
    const label = isRecord(item) ? textOf(item.label) : "";
    if (!isRecord(item) || !label || !Array.isArray(item.values)) return refuse("rows の各行に label（行の名前）と values（columns と同じ順の値）が要る");
    if (item.values.length !== columns.length) return refuse(`「${label}」の values は${columns.length}個にする（columns と同じ順。値がなければ null）`);
    rows.push({ label, values: item.values.map((value): Cell => (typeof value === "number" && Number.isFinite(value) ? value : typeof value === "string" && value.trim() ? textOf(value, 120) : null)) });
  }
  if (rows.length === 0) return refuse("rows に、表示する行を書く");

  const known = sources.flatMap(numbersOf);
  const made = rows.flatMap((row) => row.values.flatMap((value) => {
    if (value === null) return [];
    const numbers = typeof value === "number" ? [value] : numberRuns(value).map((run) => run.total);
    return numbers.every((number) => grounded(number, known)) ? [] : [`「${row.label}」の${value}`];
  }));
  if (made.length > 0) {
    return {
      ok: false,
      reason: "ungrounded",
      detail: { constraint: `読んだ結果にも会話にもない数がある: ${made.slice(0, 5).join("、")}。読み直して確かめるか、run_code で計算した値を渡す` }
    };
  }

  if (view === "table" && rows.length < 2) return refuse("表は2行から。1件だけなら本文で書く");
  const title = textOf(args.title, 48);
  const head = title ? { title } : {};
  if (view === "table") {
    return {
      ok: true,
      view,
      ...head,
      columns: [{ id: "label", label: textOf(args.label, 20) || "名前" }, ...columns.map((column, index) => ({ id: `v${index}`, label: column.label }))],
      rows: rows.map((row, at) => ({
        id: `r${at}`,
        cells: { label: row.label, ...Object.fromEntries(row.values.map((value, index) => [`v${index}`, typeof value === "number" ? `${numberText(value)}${columns[index]!.unit}` : value])) }
      }))
    };
  }

  if (new Set(columns.map((column) => column.unit)).size > 1) return refuse("単位の違う列は、1つのグラフに並べない。列を1つに絞るか、分けて呼ぶ");
  if (view === "donut" && columns.length > 1) return refuse("donut の列は1つにする");
  const drawn = rows.filter((row) => row.values.every((value) => typeof value === "number"));
  if (drawn.length < 2) return refuse("グラフには、数の入った行が2つ以上要る");
  if (view === "donut" && drawn.some((row) => (row.values[0] as number) < 0)) return refuse("donut に負の数は出せない");
  const left = rows.filter((row) => !drawn.includes(row)).map((row) => row.label);
  return {
    ok: true,
    view,
    ...head,
    categories: drawn.map((row) => row.label),
    series: columns.map((column, index) => ({ name: column.unit ? `${column.label}（${column.unit}）` : column.label, data: drawn.map((row) => row.values[index] as number) })),
    ...(left.length > 0 ? { left_out: left } : {})
  };
}

/** 画面に出した表やグラフがないのに、出したと書いていないか。 */
export const SURFACE_NUDGE =
  "グラフや表は、まだ画面に出ていない。compare_rows の columns と rows に読んだ値を入れて今出せ（グラフなら view に bar・line・donut）。出せないなら、出せなかったことと理由を書き直せ。";

const SURFACE = "(?:グラフ|チャート|(?<![代発公図年])表)";
/** 「グラフにしました」「表をご覧ください」のように、表やグラフを出したと言い切る形だけを見る。「グラフを確認しました」は当たらない。 */
const CLAIMED_SURFACE = new RegExp(
  `${SURFACE}(?:に|として)(?:し|まとめ|表示し|整理し)(?:ました|ます)` +
  `|${SURFACE}を(?:表示し|出し|作り|作成し|用意し|描き|お見せし|お出しし)(?:ました|ます)` +
  `|${SURFACE}で(?:表示し|示し|比較し|比べ|まとめ|並べ|お見せし)(?:ました|ます)` +
  `|(?:グラフ|チャート)に[^。！!\\n]{1,60}(?:表示し|出し)(?:ました|ます)` +
  `|(?:上の|下の|こちらの)?${SURFACE}を?ご覧`
);

/** SHOWN は、表やグラフとして見えるもの。 */
const SHOWN = new Set(["chart", "dashboard", "compare_table", "ledger_figures", "fact_rows", "file", "canvas_card"]);

export function claimsMissingSurface(text: string, kinds: readonly string[]): boolean {
  if (kinds.some((kind) => SHOWN.has(kind))) return false;
  // 本文に書いた Markdown の表は、そのまま見えている。
  if (/^\s*\|.+\|\s*$/m.test(text)) return false;
  return text.split(/(?<=[。！!\n])/u).some((sentence) => CLAIMED_SURFACE.test(sentence) && !/(ません|できな|なかった|ますか|しょうか|[？?]|れば|たら|なら)/.test(sentence));
}
