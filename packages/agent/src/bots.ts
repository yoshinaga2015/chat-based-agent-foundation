/**
 * Bot。持ち主が決めた目的に沿って、自分で起きて一手ずつ進めるエージェントの設定。
 * 設定（目的、使ってよいもの、自律の段階）を変えられるのは持ち主だけ。Bot が書けるのは、やること一覧と作業メモ（botState.ts）。
 */
import { BOT_COLORS, BOT_COLOR_LABEL, BOT_SHAPE_COUNT, DEFAULT_BOT_FACE, mergeBotFace, readBotFace, type BotFace } from "./botFace";
import { saveSchedule, type Schedule } from "./clock";
import { domainPack } from "./domain";
import { scheduleLabel } from "./scheduleTools";

export const BOT_STATUSES = ["draft", "active", "paused", "done"] as const;
/** draft は試運転だけができる。done は目的を終えて止まった。 */
export type BotStatus = (typeof BOT_STATUSES)[number];

export const BOT_STATUS_LABEL: Readonly<Record<BotStatus, string>> = {
  draft: "下書き",
  active: "有効",
  paused: "停止中",
  done: "完了"
};

export const BOT_AUTONOMIES = ["observe", "propose", "act"] as const;
/** observe は読むだけ。propose は書き込みを持ち主が確かめてから反映する。act は自分で書き込む（消す操作だけは確かめる）。 */
export type BotAutonomy = (typeof BOT_AUTONOMIES)[number];

export const BOT_AUTONOMY_LABEL: Readonly<Record<BotAutonomy, string>> = {
  observe: "読むだけ",
  propose: "提案まで",
  act: "範囲内で実行"
};

export const BOT_WATCHES = ["cards", "artifacts", "notes", "records"] as const;
export type BotWatch = (typeof BOT_WATCHES)[number];

/** 変わったら起きられるもの。パックの記録は、パックが変化を言葉にできるときだけ選べる。 */
export function botWatches(): { id: BotWatch; label: string }[] {
  const records = domainPack().changes?.label;
  return [{ id: "cards", label: "カンバンのカード" }, { id: "artifacts", label: "Artifact" }, { id: "notes", label: "ノート" }, ...(records ? [{ id: "records" as const, label: records }] : [])];
}

export interface BotConfig {
  name: string;
  /** 見分けるための顔。動き方には関わらない。 */
  face: BotFace;
  /** 何のために動くか。 */
  purpose: string;
  /** これを満たしたら終える。見張りのように続く目的では空にする。 */
  doneWhen: string;
  /** これを見つけたら持ち主に知らせる。 */
  notifyWhen: string;
  /** しないこと。 */
  never: string[];
  autonomy: BotAutonomy;
  /** 使ってよいもの（BotCapability の id）。ここに無いツールは渡さない。読むだけの記録は、いつでも読める。 */
  capabilities: string[];
  /** 決まった時刻に起きる予定。無ければ、自分で決めた次回と、持ち主の操作でだけ起きる。 */
  schedule: Schedule | null;
  /** 次に起きる時刻を、Bot が自分で決めてよいか。 */
  selfWake: boolean;
  /** これが変わったら起きる。自分が変えたときは起きない。 */
  wakeOn: BotWatch[];
  /** 見張るページ。起きるたびに、モデルを使わずに前と比べる。 */
  pages: string[];
  /** 提案、質問、知らせを、持ち主にメールで送るか。 */
  mail: boolean;
  /** この Bot の1か月の費用の上限（円）。全体の上限は別にかかる。 */
  monthYen: number;
}

export interface Bot {
  id: string;
  /** 設定を変えるたびに1つ進む。 */
  version: number;
  status: BotStatus;
  config: BotConfig;
  createdAt: number;
  updatedAt: number;
}

export const BOT_MAX = 20;
export const BOT_NAME_MAX = 40;
export const BOT_PURPOSE_MAX = 1000;
export const BOT_CONDITION_MAX = 400;
export const BOT_NEVER_MAX = 10;
export const BOT_NEVER_CHARS = 200;
export const BOT_PAGE_MAX = 5;
export const BOT_DEFAULT_MONTH_YEN = 100;
const BOT_MONTH_YEN_MAX = 100_000;

export interface BotCapability {
  id: string;
  /** 持ち主に見せる名前。 */
  label: string;
  tools: readonly string[];
  /** 記録や成果物を書くか。 */
  writes: boolean;
}

/** どの Bot にも渡す、読むだけのツール。 */
const ALWAYS_TOOLS: readonly string[] = ["read_records", "activate_skill", "read_skill_resource", "run_calc", "compare_rows"];

const SHELL_CAPABILITIES: readonly BotCapability[] = [
  { id: "web", label: "Web を調べる", tools: ["web_search", "browser_fetch", "resolve_places", "resolve_route"], writes: false },
  {
    id: "browser",
    label: "サイトを操作して読む",
    tools: ["browser_navigate", "browser_snapshot", "browser_click", "browser_type", "browser_login", "browser_scroll", "browser_select", "browser_close"],
    writes: false
  },
  { id: "cards", label: "カンバン", tools: ["kanban_add", "kanban_update"], writes: true },
  { id: "records", label: "ノートと記録", tools: ["write_records"], writes: true },
  { id: "artifacts", label: "Artifact", tools: ["save_artifact"], writes: true }
];

/** 選べるもの。パックのツールは、無人で使えて、持ち主に見せる名前（title）があるものだけ。 */
export function botCapabilities(): BotCapability[] {
  const pack = (domainPack().tools ?? []).flatMap((tool) =>
    tool.unattended === true && tool.title ? [{ id: `pack:${tool.name}`, label: tool.title, tools: [tool.name], writes: tool.effect !== "read" }] : []
  );
  return [...SHELL_CAPABILITIES, ...pack];
}

/** 新しい Bot の初めの設定。調べて、書き込みは提案まで。 */
export function defaultCapabilities(): string[] {
  return ["web", "cards", "records", "artifacts"];
}

/** サイトに働きかけるツール。持ち主がまだ有効にしていない試運転では渡さない。 */
const SITE_ACTIONS: ReadonlySet<string> = new Set(["browser_click", "browser_type", "browser_login", "browser_select"]);

/** その Bot に渡すツールの名前。 */
export function botToolNames(config: Pick<BotConfig, "autonomy" | "capabilities">, trial = false): ReadonlySet<string> {
  const chosen = botCapabilities().filter((item) => config.capabilities.includes(item.id) && (config.autonomy !== "observe" || !item.writes));
  return new Set([...ALWAYS_TOOLS, ...chosen.flatMap((item) => item.tools)].filter((name) => !trial || !SITE_ACTIONS.has(name)));
}

export type BotConfigResult = { ok: true; config: BotConfig } | { ok: false; field: string; constraint: string };

/**
 * 画面やチャットから来た設定を確かめる。base があれば、書かれていない項目は今の値を残す。
 * 値の読み替えはせず、直せる言葉で断る。
 */
export function botConfigInput(raw: unknown, now: number, base?: BotConfig): BotConfigResult {
  const input = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const has = (key: string) => input[key] !== undefined;
  const refuse = (field: string, constraint: string): BotConfigResult => ({ ok: false, field, constraint });
  const line = (key: string, current: string) => (typeof input[key] === "string" ? (input[key] as string).trim() : has(key) && input[key] !== null ? null : has(key) ? "" : current);

  const name = line("name", base?.name ?? "");
  if (!name || [...name].length > BOT_NAME_MAX) return refuse("name", `名前は1文字以上${BOT_NAME_MAX}文字まで`);
  const face = mergeBotFace(input["face"], base?.face ?? DEFAULT_BOT_FACE);
  if (!face) return refuse("face", `顔は shape が1〜${BOT_SHAPE_COUNT}、color が ${BOT_COLORS.join(" | ")}`);
  const purpose = line("purpose", base?.purpose ?? "");
  if (!purpose || [...purpose].length > BOT_PURPOSE_MAX) return refuse("purpose", `目的は1文字以上${BOT_PURPOSE_MAX}文字まで`);
  const doneWhen = line("doneWhen", base?.doneWhen ?? "");
  if (doneWhen === null || [...doneWhen].length > BOT_CONDITION_MAX) return refuse("doneWhen", `完了の条件は${BOT_CONDITION_MAX}文字まで`);
  const notifyWhen = line("notifyWhen", base?.notifyWhen ?? "");
  if (notifyWhen === null || [...notifyWhen].length > BOT_CONDITION_MAX) return refuse("notifyWhen", `知らせる条件は${BOT_CONDITION_MAX}文字まで`);

  let never = base?.never ?? [];
  if (has("never")) {
    if (!Array.isArray(input["never"]) || input["never"].some((item) => typeof item !== "string")) return refuse("never", "しないことは文の並び");
    never = (input["never"] as string[]).map((item) => item.trim()).filter(Boolean);
    if (never.length > BOT_NEVER_MAX || never.some((item) => [...item].length > BOT_NEVER_CHARS)) {
      return refuse("never", `しないことは${BOT_NEVER_MAX}件まで、1件${BOT_NEVER_CHARS}文字まで`);
    }
  }

  const autonomy = has("autonomy") ? input["autonomy"] : base?.autonomy ?? "propose";
  if (!(BOT_AUTONOMIES as readonly unknown[]).includes(autonomy)) return refuse("autonomy", `自律の段階は ${BOT_AUTONOMIES.join(" | ")}`);

  const known = new Set(botCapabilities().map((item) => item.id));
  let capabilities = (base?.capabilities ?? defaultCapabilities()).filter((id) => known.has(id));
  if (has("capabilities")) {
    const list = input["capabilities"];
    if (!Array.isArray(list) || list.some((id) => typeof id !== "string" || !known.has(id))) return refuse("capabilities", `使えるものは ${[...known].join(" | ")} から選ぶ`);
    capabilities = [...new Set(list as string[])];
  }

  let schedule = base?.schedule ?? null;
  if (has("schedule")) {
    if (input["schedule"] === null) schedule = null;
    else {
      const saved = saveSchedule(input["schedule"], now);
      if (!saved.ok) return refuse("schedule", saved.detail.constraint);
      schedule = saved.schedule;
    }
  }
  const selfWake = has("selfWake") ? input["selfWake"] : base?.selfWake ?? true;
  if (typeof selfWake !== "boolean") return refuse("selfWake", "true か false");
  const watchable = new Set<string>(botWatches().map((item) => item.id));
  let wakeOn = base?.wakeOn ?? [];
  if (has("wakeOn")) {
    const list = input["wakeOn"];
    if (!Array.isArray(list) || list.some((id) => typeof id !== "string" || !watchable.has(id))) return refuse("wakeOn", `変わったら動くものは ${[...watchable].join(" | ")} から選ぶ`);
    wakeOn = [...new Set(list as BotWatch[])];
  }
  let pages = base?.pages ?? [];
  if (has("pages")) {
    if (!Array.isArray(input["pages"]) || input["pages"].some((url) => typeof url !== "string")) return refuse("pages", "見張るページは URL の並び");
    pages = [...new Set((input["pages"] as string[]).map((url) => url.trim()).filter(Boolean))];
    if (pages.length > BOT_PAGE_MAX || pages.some((url) => !isPageUrl(url))) return refuse("pages", `見張るページは https の URL を${BOT_PAGE_MAX}件まで`);
  }
  const mail = has("mail") ? input["mail"] : base?.mail ?? true;
  if (typeof mail !== "boolean") return refuse("mail", "true か false");
  const monthYen = has("monthYen") ? input["monthYen"] : base?.monthYen ?? BOT_DEFAULT_MONTH_YEN;
  if (typeof monthYen !== "number" || !Number.isInteger(monthYen) || monthYen < 0 || monthYen > BOT_MONTH_YEN_MAX) {
    return refuse("monthYen", `1か月の上限は0以上${BOT_MONTH_YEN_MAX}以下の整数`);
  }
  return { ok: true, config: { name, face, purpose, doneWhen, notifyWhen, never, autonomy: autonomy as BotAutonomy, capabilities, schedule, selfWake, wakeOn, pages, mail, monthYen } };
}

function isPageUrl(url: string): boolean {
  try {
    return new URL(url).protocol === "https:" && url.length <= 500;
  } catch {
    return false;
  }
}

/** 保存から読んだ設定。形が崩れていれば null。id は、顔がまだ無い Bot の顔を決めるのに使う。 */
export function readBotConfig(raw: unknown, id: string, now = 0): BotConfig | null {
  const input = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  if (!input) return null;
  const known = new Set(botCapabilities().map((item) => item.id));
  // パックのツールが無くなっていても、Bot ごと読めなくならないようにする。
  const capabilities = Array.isArray(input["capabilities"]) ? input["capabilities"].filter((id) => typeof id === "string" && known.has(id)) : [];
  const watchable = new Set<string>(botWatches().map((item) => item.id));
  const wakeOn = Array.isArray(input["wakeOn"]) ? input["wakeOn"].filter((id) => typeof id === "string" && watchable.has(id)) : [];
  const checked = botConfigInput({ ...input, face: readBotFace(input["face"], id), capabilities, wakeOn }, now);
  return checked.ok ? checked.config : null;
}

/** 目的が変わったか。変わったら、前の目的で作ったやること一覧と作業メモは使わない。 */
export function purposeChanged(before: BotConfig, after: BotConfig): boolean {
  return before.purpose !== after.purpose || before.doneWhen !== after.doneWhen;
}

/** いつ動くかを1行で。 */
export function botWakeText(config: BotConfig): string {
  const watching = botWatches().filter((item) => config.wakeOn.includes(item.id)).map((item) => item.label);
  const parts = [config.schedule ? scheduleLabel(config.schedule) : "", config.selfWake ? "Bot が決めた時刻" : "", watching.length > 0 ? `${watching.join("・")}が変わったとき` : ""].filter(Boolean);
  return parts.length > 0 ? parts.join("、") : "動かしたときだけ";
}

/** 設定の変わった所。承認カードに出す。 */
export function botConfigChanges(before: BotConfig, after: BotConfig): { label: string; before: string; after: string }[] {
  const capability = (config: BotConfig) => botCapabilities().filter((item) => config.capabilities.includes(item.id)).map((item) => item.label).join("、") || "なし";
  const rows: { label: string; before: string; after: string }[] = [
    { label: "名前", before: before.name, after: after.name },
    { label: "顔の色", before: BOT_COLOR_LABEL[before.face.color], after: BOT_COLOR_LABEL[after.face.color] },
    { label: "顔の形", before: `${before.face.shape}番`, after: `${after.face.shape}番` },
    { label: "目的", before: before.purpose, after: after.purpose },
    { label: "完了の条件", before: before.doneWhen, after: after.doneWhen },
    { label: "知らせる条件", before: before.notifyWhen, after: after.notifyWhen },
    { label: "しないこと", before: before.never.join("、"), after: after.never.join("、") },
    { label: "自律の段階", before: BOT_AUTONOMY_LABEL[before.autonomy], after: BOT_AUTONOMY_LABEL[after.autonomy] },
    { label: "使えるもの", before: capability(before), after: capability(after) },
    { label: "動くとき", before: botWakeText(before), after: botWakeText(after) },
    { label: "見張るページ", before: before.pages.join("\n"), after: after.pages.join("\n") },
    { label: "メールで知らせる", before: before.mail ? "はい" : "いいえ", after: after.mail ? "はい" : "いいえ" },
    { label: "1か月の上限", before: `${before.monthYen}円`, after: `${after.monthYen}円` }
  ];
  return rows.filter((row) => row.before !== row.after).map((row) => ({ ...row, before: row.before || "なし", after: row.after || "なし" }));
}
