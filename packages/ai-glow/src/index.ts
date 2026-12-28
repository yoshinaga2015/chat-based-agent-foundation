/**
 * AI の動きを光で見せる部品。殻（web）とドメインのパックの両方が使うので、どちらにも属さない包みに置く。
 * - 応答中の文言と入力欄の縁: ai-glow.css だけ（.fudo-status-shimmer、[data-ai-active]）
 * - AI が変えたもの: useAiTouched と AiTrail（aiTouched.tsx）
 * - 前に見た状態: seenStore.ts（端末）。サーバーとのやり取りは殻の seenSync.ts
 */
export { AiTrail, ContextTrail, SEEN_STORE_KEY, TouchedContext, TouchedScope, ownWrite, useAiTouched, type TouchedOptions } from "./aiTouched";
export {
  SEEN_MAX_KEYS,
  SEEN_MAX_SCOPES,
  SEEN_SAVED_EVENT,
  SEEN_SYNC_EVENT,
  browserStorage,
  createSeenStore,
  hashRows,
  mergeIntoStorage,
  seenHash,
  type SeenEntry,
  type SeenRows,
  type SeenScopes,
  type SeenStorage
} from "./seenStore";
