// パックが資料を読むときの一問一答。対話のツールは持たせない。
import { readChatOutput } from "./chat";
import type { ChatConfig } from "./config";
import type { DomainComplete } from "./domain";

export function domainComplete(config: ChatConfig): DomainComplete {
  return async (prompt) => {
    const output = readChatOutput(await config.ai.run(config.model, { messages: [{ role: "user", content: prompt }] }));
    return { text: output.content?.trim() || null, tokens: output.tokens };
  };
}
