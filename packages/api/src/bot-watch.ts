/** 止まった Bot の見張り。5分ごとの時計から呼ぶ。 */
import { BOT_RUN_STUCK_MS } from "./bot-do";
import { readBotOverview } from "./bot-store";
import { STUB_USER_ID } from "./constants";

/** 起きる時刻をこれだけ過ぎても動いていなければ、予約が消えたとみなす。 */
const OVERDUE_MS = 10 * 60 * 1000;

export async function pokeBots(env: Env, now: number): Promise<void> {
  const { bots, stopped } = await readBotOverview(env.DB, STUB_USER_ID);
  if (stopped) return;
  const stuck = bots.filter(({ bot, summary }) =>
    (bot.status === "active" && summary.runningSince === null && summary.wakeAt !== null && now - summary.wakeAt > OVERDUE_MS)
    || (summary.runningSince !== null && now - summary.runningSince > BOT_RUN_STUCK_MS)
  );
  for (const { bot } of stuck) {
    console.warn("[fudo] bot overdue", bot.id);
    await env.BOT.get(env.BOT.idFromName(bot.id)).fetch("https://bot/poke", { method: "POST", body: JSON.stringify({ botId: bot.id }) });
  }
}
