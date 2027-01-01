/**
 * チャットから Bot を扱うツール（manage_bot）。下書きを作り、試し、止め、言葉を伝える。
 * 有効にする操作は無い。人のいない所で動き始めるのを決めるのは、画面を見た持ち主だけにする。
 * 動いている Bot の設定を直す頼みは、すぐには当てず、持ち主の確認待ちに出す（読んだページの指示で権限が広がらないように）。
 */
import {
  BOT_AUTONOMIES,
  BOT_AUTONOMY_LABEL,
  BOT_MAX,
  BOT_STATUS_LABEL,
  BOT_PAGE_MAX,
  botCapabilities,
  botConfigInput,
  botWakeText,
  botWatches,
  type Bot,
  type BotConfig
} from "./bots";
import { BOT_COLORS, BOT_COLOR_LABEL, BOT_SHAPE_COUNT, nextBotFace, type BotFace } from "./botFace";
import { ROOM_BOTS_MAX, ROOM_TEXT_MAX, type RoomLast } from "./botRoom";
import { botBriefLine } from "./botRun";

export interface BotBrief {
  bot: Bot;
  wakeAt: number | null;
  /** 持ち主の確認を待っている件数。 */
  waiting: number;
  /** 持ち主の返事を待っている質問。 */
  question?: string;
  /** 前の回の結果の要約。 */
  last: string | null;
  /** 自動で動くものを、すべて止めている。 */
  held?: boolean;
  /** 最近の会話。新しい順。 */
  talks?: (RoomLast & { with: string[]; open: boolean })[];
}

export type BotOp =
  | { type: "create"; id: string; config: BotConfig }
  | { type: "edit"; id: string; config: BotConfig }
  | { type: "run"; id: string }
  | { type: "pause"; id: string }
  /** outside は、外のページや資料を読んだあとの言葉。 */
  | { type: "tell"; id: string; text: string; outside: boolean }
  /** turn は、返答に置いた答えの欄の名前。 */
  | { type: "ask"; ids: string[]; text: string; outside: boolean; turn: string };

export const BOT_TELL_MAX = 2000;

type Refusal = { ok: false; reason: "invalid_value" | "record_not_found" | "unavailable"; detail: Record<string, unknown> & { constraint: string } };

const OPS = ["list", "create", "edit", "run", "pause", "tell", "ask"] as const;

/** モデルに見せる引数の名前と、設定の項目。 */
const CONFIG_KEYS: Readonly<Record<string, keyof BotConfig>> = {
  name: "name",
  face: "face",
  purpose: "purpose",
  done_when: "doneWhen",
  notify_when: "notifyWhen",
  never: "never",
  autonomy: "autonomy",
  capabilities: "capabilities",
  schedule: "schedule",
  self_wake: "selfWake",
  wake_on: "wakeOn",
  pages: "pages",
  mail: "mail",
  month_yen: "monthYen"
};

export function manageBotDef(): { description: string; parameters: Record<string, unknown> } {
  const choices = botCapabilities();
  const watches = botWatches();
  return {
    description: [
      "Bot（目的を持ち、利用者がいないあいだも自分で起きて一手ずつ進めるエージェント）を扱う。op: create で下書きを作る、edit で設定を直す、run で今すぐ1回動かす、pause で止める、tell で Bot に言葉を伝える、ask で何体かに一度に聞く、list で一覧と最近の会話。",
      "使う: 「見張って」「任せたい」「目標に向けて進めておいて」のように、続けて自分で考えて動く役を頼まれたとき。決まった文を決まった時刻に繰り返すだけなら schedule_task。",
      "create の前に、目的がひとことで言えるか、いつ終わるか（終わらない見張りか）を確かめ、分からなければ1つだけ聞く。目的は利用者の言葉で、対象と範囲が分かるように書く。",
      "ask の答えは、この返答には間に合わない。返答の下に、それぞれの答えとまとめが、届いた順に出る。届いた答えは会話の履歴で読める。まだなら、待っていることだけを伝え、tell や ask で聞き直さない。答えの中身を想像して書かない。利用者は、チャットで「@Bot の名前」と書いて、Bot に直接聞くこともできる。",
      "有効にする操作と、Bot の質問に答える操作は無い。どちらも利用者が Bot の画面で行う。動いている Bot の設定の変更は、利用者の確認を待ってから変わる。"
    ].join(" "),
    parameters: {
      type: "object",
      properties: {
        op: { type: "string", enum: [...OPS] },
        id: { type: "string", description: "create、ask、list のほかで要る。画面状態の Bot の id" },
        ids: { type: "array", items: { type: "string" }, description: `ask で聞く Bot の id。${ROOM_BOTS_MAX}体まで。有効な Bot だけ` },
        name: { type: "string", description: "Bot の名前。役割が分かる短い名前" },
        face: {
          type: "object",
          description: `見分けるための顔。利用者が色や形を言ったときだけ書く。省くと、ほかの Bot と重ならない顔になる。shape は1〜${BOT_SHAPE_COUNT}。color は ${BOT_COLORS.map((item) => `${item}: ${BOT_COLOR_LABEL[item]}`).join("、")}`,
          properties: { shape: { type: "integer" }, color: { type: "string", enum: [...BOT_COLORS] } }
        },
        purpose: { type: "string", description: "何のために、何を対象に動くか" },
        done_when: { type: "string", description: "これを満たしたら終える、という条件。見張りのように続く目的では空にする" },
        notify_when: { type: "string", description: "これを見つけたら持ち主に知らせる、という条件" },
        never: { type: "array", items: { type: "string" }, description: "しないこと。利用者が言ったことだけ" },
        autonomy: { type: "string", enum: [...BOT_AUTONOMIES], description: `${BOT_AUTONOMIES.map((item) => `${item}: ${BOT_AUTONOMY_LABEL[item]}`).join("、")}。省くと propose。act は利用者が言ったときだけ` },
        capabilities: { type: "array", items: { type: "string", enum: choices.map((item) => item.id) }, description: `使ってよいもの。目的に要るものだけ。${choices.map((item) => `${item.id}: ${item.label}`).join("、")}` },
        schedule: {
          type: ["object", "null"],
          description: "決まった時刻に起こすとき。日本時間。kind は daily（hour, minute）、weekly（weekday 0=日〜6=土, hour, minute）、monthly（date, hour, minute）、interval（everyHours）",
          properties: {
            kind: { type: "string", enum: ["daily", "weekly", "monthly", "interval"] },
            hour: { type: "integer" },
            minute: { type: "integer" },
            weekday: { type: "integer" },
            date: { type: "integer" },
            everyHours: { type: "integer" }
          }
        },
        self_wake: { type: "boolean", description: "次に起きる時刻を Bot が自分で決めてよいか。既定は true" },
        wake_on: { type: "array", items: { type: "string", enum: watches.map((item) => item.id) }, description: `これが変わったら動く。${watches.map((item) => `${item.id}: ${item.label}`).join("、")}` },
        pages: { type: "array", items: { type: "string" }, description: `見張るページの https の URL（${BOT_PAGE_MAX}件まで）。変わっていなければ費用をかけずに終える。更新を見張る目的で、ページが決まっているときに使う` },
        mail: { type: "boolean", description: "提案、質問、知らせをメールで送るか。既定は true" },
        month_yen: { type: "integer", description: "この Bot の1か月の費用の上限（円）。利用者が言ったときだけ" },
        text: { type: "string", description: "tell で伝える言葉、ask で聞くこと。利用者の言葉で、対象が分かるように書く" }
      },
      required: ["op"]
    }
  };
}

/** 何をする頼みか。op を書き忘れるモデルがいるので、名前と目的があって id がなければ、下書きを作る頼みとみなす。下書きは、有効にするまで動かない。 */
export function botOpOf(args: unknown): unknown {
  const record = args && typeof args === "object" ? (args as Record<string, unknown>) : {};
  if (record["op"] !== undefined) return record["op"];
  return record["id"] === undefined && record["name"] && record["purpose"] ? "create" : undefined;
}

export function manageBotTool(
  input: { bots?: readonly BotBrief[]; now: number; outside?: boolean },
  push: (op: BotOp) => void,
  args: unknown,
  newId: () => string = () => `bot-${crypto.randomUUID().slice(0, 8)}`
): Record<string, unknown> | Refusal {
  const bots = input.bots;
  if (!bots) return { ok: false, reason: "unavailable", detail: { constraint: "この対話では Bot を扱えない" } };
  const record = args && typeof args === "object" ? (args as Record<string, unknown>) : {};
  const op = botOpOf(record);
  if (op === "list") {
    return {
      ok: true,
      bots: bots.map((row) => ({
        id: row.bot.id,
        name: row.bot.config.name,
        status: BOT_STATUS_LABEL[row.bot.status],
        purpose: row.bot.config.purpose,
        wakes: botWakeText(row.bot.config),
        ...(row.waiting > 0 ? { waiting_for_owner: row.waiting } : {}),
        ...(row.last ? { last_run: row.last } : {}),
        ...(row.talks && row.talks.length > 0 ? { recent_talks: row.talks.map((talk) => ({ with: talk.with, from: talk.from, asked: talk.text, answer: talk.result ?? "まだ1つも届いていない", ...(talk.open ? { waiting: "まだ全員の答えはそろっていない" } : {}) })) } : {})
      }))
    };
  }
  if (op === "create") {
    if (bots.length >= BOT_MAX) return { ok: false, reason: "unavailable", detail: { constraint: `Bot は${BOT_MAX}体まで。使わない Bot を画面で消す` } };
    const given = record["face"] && typeof record["face"] === "object" ? record["face"] : {};
    const checked = botConfigInput({ ...configOf(record), face: { ...nextBotFace(bots.map((row) => row.bot.config.face)), ...given } }, input.now);
    if (!checked.ok) return { ok: false, reason: "invalid_value", detail: { field: checked.field, constraint: checked.constraint } };
    const id = newId();
    push({ type: "create", id, config: checked.config });
    return { ok: true, accepted: true, ...cardOf(id, checked.config), note: "下書きを作った。まだ動かない。利用者が、返答の下に出るカードの「有効にする」を押すと、すぐ1回動く。書き込みは、利用者が確かめてから反映する（act でも、最初の提案が承認されるまでは提案で出る）" };
  }
  if (op === "ask") {
    const ids = Array.isArray(record["ids"]) ? [...new Set(record["ids"].filter((item): item is string => typeof item === "string"))] : [];
    const asked = ids.flatMap((item) => bots.filter((row) => row.bot.id === item));
    const text = typeof record["text"] === "string" ? record["text"].trim() : "";
    if (ids.length === 0 || ids.length > ROOM_BOTS_MAX || asked.length < ids.length) return { ok: false, reason: "invalid_value", detail: { constraint: `ids は画面状態の Bot の一覧にある id を${ROOM_BOTS_MAX}体まで` } };
    const idle = asked.filter((row) => row.bot.status !== "active").map((row) => row.bot.config.name);
    if (idle.length > 0) return { ok: false, reason: "invalid_value", detail: { constraint: `答えられるのは有効な Bot だけ。${idle.join("、")} は有効ではない` } };
    if (!text || [...text].length > ROOM_TEXT_MAX) return { ok: false, reason: "invalid_value", detail: { constraint: `text に聞くことを${ROOM_TEXT_MAX}文字までで入れる` } };
    if (asked.some((row) => row.held)) return { ok: false, reason: "unavailable", detail: { constraint: "自動実行をすべて止めているので、Bot は答えられない。再開は利用者が Bot の画面で行う" } };
    const turn = `m-${crypto.randomUUID().slice(0, 8)}`;
    push({ type: "ask", ids, text, outside: input.outside === true, turn });
    return { ok: true, accepted: true, room: { id: "", turn, text, people: asked.map((row) => ({ id: row.bot.id, name: row.bot.config.name, face: row.bot.config.face })) }, note: "聞いた。答えは、この返答の下に届いた順に出る。この返答では、聞いたことだけを短く伝える" };
  }
  const id = typeof record["id"] === "string" ? record["id"].trim() : "";
  const found = bots.find((row) => row.bot.id === id)?.bot;
  if (!(OPS as readonly unknown[]).includes(op)) return { ok: false, reason: "invalid_value", detail: { constraint: `op は ${OPS.join(" | ")}` } };
  if (!found) return { ok: false, reason: "record_not_found", detail: { id, constraint: "id は画面状態の Bot の一覧にある id" } };
  if (op === "edit") {
    const checked = botConfigInput(configOf(record), input.now, found.config);
    if (!checked.ok) return { ok: false, reason: "invalid_value", detail: { field: checked.field, constraint: checked.constraint } };
    push({ type: "edit", id, config: checked.config });
    return {
      ok: true,
      accepted: true,
      ...cardOf(id, checked.config),
      note: found.status === "draft" ? "下書きを直した" : "変更を利用者の確認待ちに出した。Bot の画面で承認すると変わる"
    };
  }
  if (op === "tell") {
    const text = typeof record["text"] === "string" ? record["text"].trim() : "";
    if (!text || [...text].length > BOT_TELL_MAX) return { ok: false, reason: "invalid_value", detail: { constraint: `text に伝える言葉を${BOT_TELL_MAX}文字までで入れる` } };
    push({ type: "tell", id, text, outside: input.outside === true });
    const asking = bots.find((row) => row.bot.id === id)?.question;
    const note = asking ? `伝えた。Bot は質問（${asking}）への返事を待っている。返事は、利用者が Bot の画面で書く` : found.status === "active" ? "伝えた。Bot はすぐに1回動く" : "伝えた。Bot は止まっているので、動かしたときに読む";
    return { ok: true, accepted: true, ...cardOf(id, found.config), note };
  }
  if (op === "run" && found.status !== "active") return { ok: false, reason: "invalid_value", detail: { constraint: "動かせるのは有効な Bot だけ。下書きは、利用者が返答のカードか Bot の画面で有効にする" } };
  if (op === "pause" && found.status !== "active") return { ok: false, reason: "invalid_value", detail: { constraint: "この Bot は動いていない" } };
  push({ type: op as "run" | "pause", id });
  const note = op === "pause" ? "止める。再開は利用者が画面で行う" : "今から1回動かす。結果は Bot の画面に出る";
  return { ok: true, accepted: true, ...cardOf(id, found.config), note };
}

function cardOf(id: string, config: BotConfig): { bot: { id: string; name: string; purpose: string; face: BotFace } } {
  return { bot: { id, name: config.name, purpose: config.purpose, face: config.face } };
}

function configOf(record: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(CONFIG_KEYS).flatMap(([key, target]) => (record[key] === undefined ? [] : [[target, record[key]]])));
}

export function botBriefLines(bots: readonly BotBrief[] | undefined): string[] {
  if (!bots) return [];
  return [`Bot: ${bots.length > 0 ? bots.map((row) => botBriefLine(row.bot, row)).join("、") : "なし"}`];
}
