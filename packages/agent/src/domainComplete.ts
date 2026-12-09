// パックが資料を読むときの一問一答。対話のツールは持たせない。
import { readChatOutput } from "./chat";
import type { ChatConfig } from "./config";
import type { DomainComplete } from "./domain";

/**
 * 出力の上限。資料の見出しと値の組を全部書かせると、1枚の資料で数千トークンになる。
 * 上限に届くと JSON が途中で切れて読めないので、余裕を持たせる。
 */
const DOMAIN_COMPLETE_MAX_TOKENS = 8192;

export function domainComplete(config: ChatConfig): DomainComplete {
  return async (prompt) => {
    const output = readChatOutput(await config.ai.run(config.model, {
      messages: [{ role: "user", content: prompt }],
      max_completion_tokens: DOMAIN_COMPLETE_MAX_TOKENS,
      // Gemma 4 は既定で思考に出力を使い、上限に届くと本文が空で返る。読み取りは思考なしで足りる
      ...(config.model.startsWith("@cf/") ? { chat_template_kwargs: { enable_thinking: false } } : {})
    }));
    return { text: output.content?.trim() || null, tokens: output.tokens };
  };
}
