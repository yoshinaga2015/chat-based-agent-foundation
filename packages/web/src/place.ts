import type { Pane } from "./types";

/**
 * 今いる画面と会話を URL に写す。再読み込みで同じ所に出て、ブラウザの「戻る」で前の画面へ帰れる。
 * 会話の画面は ?thread=、ほかの画面は ?pane= で表す。Bot の画面で開いている Bot は &bot=。ほかの印（開発用の見本など）は残す。
 */
const PANES: readonly Pane[] = ["chat", "kanban", "ability", "documents", "settings", "workspace", "artifacts", "bots", "canvas"];

export type Place = { pane: Pane | null; thread: string | null; bot: string | null };

const ID = /^[A-Za-z0-9_-]{1,40}$/;

export function readPlace(search: string): Place {
  const params = new URLSearchParams(search);
  const pane = params.get("pane");
  const thread = params.get("thread");
  const bot = params.get("bot");
  return {
    pane: PANES.find((item) => item === pane) ?? (thread ? "chat" : null),
    thread: thread && ID.test(thread) ? thread : null,
    bot: pane === "bots" && bot && ID.test(bot) ? bot : null
  };
}

export function placeSearch(search: string, place: { pane: Pane; thread: string | null; bot?: string | null }): string {
  const params = new URLSearchParams(search);
  params.delete("pane");
  params.delete("thread");
  params.delete("bot");
  if (place.pane !== "chat") params.set("pane", place.pane);
  else if (place.thread) params.set("thread", place.thread);
  if (place.pane === "bots" && place.bot) params.set("bot", place.bot);
  const text = params.toString();
  return text ? `?${text}` : "";
}
