import type { UiPart } from "./uiParts";

/**
 * 画面に出した表・グラフ・文案を、次の発話のための文にする。
 * 会話の履歴は本文だけなので、これがないと「それをグラフにして」に答えられない。
 */
export function shownText(parts: readonly UiPart[] | undefined, max = 2000): string {
  const out = (parts ?? []).flatMap((part): string[] => {
    if (part.kind === "compare_table") {
      const head = part.columns.map((column) => column.label).join(" | ");
      const rows = part.rows.map((row) => part.columns.map((column) => String(row.cells[column.id] ?? "—")).join(" | "));
      return [`表${part.title ? `「${part.title}」` : ""}\n${[head, ...rows].join("\n")}`];
    }
    if (part.kind === "chart") {
      const names = part.categories ?? [];
      // 推移の長い系列は、初めと終わりだけで足りる。
      return part.series.map((row) => {
        const points = row.data.map((value, index) => `${names[index] ?? index + 1}: ${value}`);
        return `グラフ${part.title ? `「${part.title}」` : ""} ${row.name}\n${(points.length > 24 ? [...points.slice(0, 12), "…", ...points.slice(-12)] : points).join(" | ")}`;
      });
    }
    if (part.kind === "draft_preview") return [`文案${part.title ? `「${part.title}」` : ""}\n${part.body}`];
    if (part.kind === "bot_room") {
      const names = part.people.map((person) => person.name).join("、");
      if (!part.done) return [`Bot（${names}）に聞いた。答えはまだ届いていない`];
      const { asks, summary } = part.done;
      const nameOf = (id: string) => part.people.find((person) => person.id === id)?.name ?? "消した Bot";
      return [[...asks.filter((ask) => ask.by === null).map((ask) => `Bot「${nameOf(ask.bot)}」の答え: ${ask.answer?.text ?? "なし"}`), ...(summary ? [`まとめ: ${summary}`] : [])].join("\n")];
    }
    if (part.kind === "checklist") return [`チェックリスト: ${part.items.map((item) => item.label).join("、")}`];
    return [];
  });
  const text = out.join("\n\n");
  return [...text].length > max ? `${[...text].slice(0, max).join("")}…` : text;
}
