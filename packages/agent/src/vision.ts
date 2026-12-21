// 添付画像と PDF のページ画像は、対話の前に観察文へ落としてから載せる。
import { readChatOutput, type ChatContentPart } from "./chat";
import type { ChatConfig } from "./config";
import type { SpeakAttachment } from "./attach";

export type VisionDescribe = {
  text: string | null;
  tokens: number;
  /** 添付ごとの観察文（添付と同じ並び）。資料を1件ずつ読むときに、ほかの添付の中身を混ぜないため。 */
  each: (string | null)[];
};

const OBSERVE_PROMPT =
  "添付画像の内容を日本語で短く述べよ。見える文字・数値・表は省略せず書く。推測は推測と明示する。" +
  "地図・航空写真・風景や室内の写真は、何の画像かと所在地の手がかりだけを書き、写っている店名や地名を列挙しない。";
/** 地図のページは店名を列挙し続け、上限なしでは 1 ページで 238 秒かけて 3046 で落ちた。思考なしの図面 1 ページは 600 前後で収まる。 */
const OBSERVE_MAX_TOKENS = 2048;

/** PDF はページごとに観察する。4 ページを 1 回に詰めると Workers AI が 3046（Request timeout）で落ちる。 */
export async function describeSpeakAttachments(
  config: ChatConfig,
  attachments: readonly SpeakAttachment[],
  onAttachment?: (index: number) => void
): Promise<VisionDescribe> {
  const parts: string[] = [];
  const each: (string | null)[] = [];
  let tokens = 0;
  for (const [index, attachment] of attachments.entries()) {
    onAttachment?.(index);
    if (attachment.media === "image/png" || attachment.media === "image/jpeg") {
      const seen = await observe(config, `data:${attachment.media};base64,${attachment.dataBase64}`);
      tokens += seen.tokens;
      const part = seen.text ? `【添付画像 ${attachment.name} の観察】\n${seen.text}` : null;
      each.push(part);
      if (part) parts.push(part);
      continue;
    }
    const pages = attachment.pages ?? [];
    if (pages.length === 0) {
      each.push(null);
      continue;
    }
    const results = await Promise.allSettled(pages.map((page) => observe(config, `data:${page.media};base64,${page.dataBase64}`, page.text)));
    const failed = results.flatMap((result, index) => (result.status === "rejected" ? [index + 1] : []));
    if (failed.length === pages.length) throw (results[0] as PromiseRejectedResult).reason;
    const total = attachment.pageCount ?? pages.length;
    const range = total > pages.length ? `全 ${total} ページのうち先頭 ${pages.length} ページ` : `全 ${total} ページ`;
    const missed = failed.length > 0 ? `。${failed.join("・")} ページ目は観察に失敗した` : "";
    const body = results.flatMap((result, index) => {
      if (result.status === "rejected") return [];
      tokens += result.value.tokens;
      // 埋め込まれた文字も残す。後の項目の取り出しが、観察の言い換えでなく元の字を照らせるように。
      const embedded = pages[index]?.text;
      const seen = [result.value.text, embedded ? `${EMBEDDED_HEADING}\n${embedded}` : null].filter(Boolean).join("\n\n");
      return seen ? [`〔${index + 1} ページ目〕\n${seen}`] : [];
    });
    const part = body.length > 0 ? `【添付PDF ${attachment.name} の観察（${range}${missed}）】\n${body.join("\n\n")}` : null;
    each.push(part);
    if (part) parts.push(part);
  }
  return { text: parts.length > 0 ? parts.join("\n\n") : null, tokens, each };
}

const EMBEDDED_HEADING = "〔このページに埋め込まれた文字（PDF の文字情報。字は正確）〕";

/**
 * 図面の小さな字は、画像だけだと形の似た字に読み違える（本庄市を本多市など）。
 * PDF に文字が埋め込まれていれば、字はそちらを正とさせる。並びと表の構造は画像で読む。
 */
export function observePrompt(embedded: string | undefined): string {
  if (!embedded) return OBSERVE_PROMPT;
  return [
    OBSERVE_PROMPT,
    "このページには、PDF に埋め込まれた文字がある。字そのものは正確だが、並び順や改行は崩れていることがある。",
    "地名・人名・番地・金額・面積などの字は、画像の見た目ではなく下の文字の字を写す。画像は、どの字がどの見出しの値かを決めるのに使う。",
    "下の文字にない字を、画像から推して補うときは推測と書く。",
    EMBEDDED_HEADING,
    embedded
  ].join("\n");
}

async function observe(config: ChatConfig, url: string, embedded?: string): Promise<{ text: string | null; tokens: number }> {
  const content: ChatContentPart[] = [
    { type: "text", text: observePrompt(embedded) },
    { type: "image_url", image_url: { url } }
  ];
  const output = readChatOutput(await config.ai.run(config.model, {
    messages: [{ role: "user", content }],
    max_completion_tokens: OBSERVE_MAX_TOKENS,
    // Gemma 4 は既定で思考し、上限に届くと本文が空のまま返る。思考なしで 1 ページ 15 秒前後
    ...(config.model.startsWith("@cf/") ? { chat_template_kwargs: { enable_thinking: false } } : {})
  }));
  return { text: output.content?.trim() || null, tokens: output.tokens };
}
