/** Bot から持ち主へのメール。判断が要ることと、頼まれた知らせだけをすぐ送り、ふだんの結果は1日1回にまとめる。宛先は持ち主だけ。 */
import { BOT_OUTCOME_LABEL, gmailCredentials, gmailSend, jstDate, type BotProposal } from "agent";
import type { BotDetail, BotRunRecord } from "./bot-do";
import { readBotOverview, readLastDigest, setLastDigest } from "./bot-store";
import { STUB_USER_ID } from "./constants";

type Send = (subject: string, text: string) => Promise<void>;

/** 送る設定がない配備では null。 */
export function ownerMailer(env: Env): Send | null {
  const credentials = gmailCredentials({
    FUDO_GMAIL_CLIENT_ID: env.FUDO_GMAIL_CLIENT_ID,
    FUDO_GMAIL_CLIENT_SECRET: env.FUDO_GMAIL_CLIENT_SECRET,
    FUDO_GMAIL_REFRESH_TOKEN: env.FUDO_GMAIL_REFRESH_TOKEN
  });
  const owner = env.FUDO_OWNER_EMAIL?.trim();
  if (!credentials || !owner) return null;
  return async (subject, text) => {
    await gmailSend(credentials, { from: owner, to: owner, subject, text });
  };
}

export interface OwnerNews {
  name: string;
  mail: boolean;
  summary: string;
  proposal: Pick<BotProposal, "changes"> | null;
  question: string | null;
  notice: string | null;
  finished: boolean;
  /** ほかの Bot に頼む許可を待っている。 */
  permit?: { names: string[]; text: string } | null;
  /** 操作する許可を待っているサイト。 */
  sites?: readonly string[];
}

/** すぐ知らせることがあれば、その文面。無ければ null。 */
export function newsMail(news: OwnerNews, origin: string | null): { subject: string; text: string } | null {
  const { proposal, question, notice, finished, permit, sites = [] } = news;
  const head = question ? "判断が必要です" : notice ? "お知らせ" : proposal ? `承認待ちが${proposal.changes.length}件あります` : permit ? "ほかの Bot に頼む許可を待っています" : sites.length > 0 ? "サイトを操作する許可を待っています" : finished ? "完了しました" : null;
  if (!head) return null;
  return {
    subject: `【fudo】${news.name}：${head}`,
    text: [
      news.summary,
      ...(question ? ["", "質問", question] : []),
      ...(proposal ? ["", "承認待ち", ...proposal.changes.map((change) => `・${change.title}`)] : []),
      ...(permit ? ["", `${permit.names.join("、")} に頼むこと`, permit.text] : []),
      ...(sites.length > 0 ? ["", "操作するサイト", ...sites.map((host) => `・${host}`)] : []),
      ...(origin ? ["", `${origin}/?pane=bots`] : [])
    ].join("\n")
  };
}

function appOrigin(env: Env): string | null {
  return (env.FUDO_ALLOWED_ORIGINS ?? "").split(",").map((item) => item.trim()).find((item) => item.startsWith("https://")) ?? null;
}

export async function mailOwner(env: Env, news: OwnerNews): Promise<"sent" | "failed" | null> {
  const mail = news.mail ? newsMail(news, appOrigin(env)) : null;
  const send = mail ? ownerMailer(env) : null;
  if (!mail || !send) return null;
  try {
    await send(mail.subject, mail.text);
    return "sent";
  } catch (error) {
    console.error("[fudo] bot mail failed", error instanceof Error ? error.message.slice(0, 200) : "unknown");
    return "failed";
  }
}

const DIGEST_HOUR_JST = 8;
const HOUR_MS = 60 * 60 * 1000;

/** 前のまとめから今までの回のうち、進んだものと止まったもの。変化のなかった回と、すぐ知らせた回は書かない。 */
export function digestText(bots: readonly { name: string; runs: readonly BotRunRecord[] }[], since: number): string | null {
  const blocks = bots.flatMap(({ name, runs }) => {
    const told = runs.filter((run) => run.at >= since && run.trigger !== "trial" && run.trigger !== "talk" && run.status !== "running" && run.status !== "stopped" && run.outcome !== "no_change" && run.mail !== "sent");
    if (told.length === 0) return [];
    return [[`■ ${name}`, ...[...told].reverse().map((run) => `・${run.outcome ? BOT_OUTCOME_LABEL[run.outcome] : "中断"}: ${run.summary}`)].join("\n")];
  });
  return blocks.length > 0 ? blocks.join("\n\n") : null;
}

/** 1日1回のまとめ。5分ごとの時計から呼び、日本時間の朝8時を過ぎた最初の1回だけ送る。 */
export async function sendDigest(env: Env, now: number): Promise<void> {
  const today = jstDate(now);
  if (new Date(now + 9 * HOUR_MS).getUTCHours() < DIGEST_HOUR_JST) return;
  const send = ownerMailer(env);
  if (!send) return;
  const last = await readLastDigest(env.DB, STUB_USER_ID);
  if (last !== null && jstDate(last) === today) return;
  // 先に印を付ける。送れなかったまとめを、5分ごとに送り直さない。
  await setLastDigest(env.DB, STUB_USER_ID, now);
  const { bots } = await readBotOverview(env.DB, STUB_USER_ID);
  const since = last ?? now - 24 * HOUR_MS;
  const ran = bots.filter(({ bot, summary }) => bot.config.mail && summary.last !== null && summary.last.at >= since);
  const details = await Promise.all(ran.map(async ({ bot }) => {
    const detail = (await env.BOT.get(env.BOT.idFromName(bot.id)).fetch("https://bot/detail").then((response) => response.json())) as BotDetail;
    return { name: bot.config.name, runs: detail.runs };
  }));
  const text = digestText(details, since);
  if (text) await send("【fudo】Bot のまとめ", text);
}
