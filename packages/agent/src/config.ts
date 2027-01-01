// 対話モデルの識別子と AI バインディング。スキルやツール実装には書かない。

/** Worker の env.AI を gateway "default" 付きで包んだもの。api がリクエストごとに入れる。 */
export interface AiBinding {
  run(model: string, input: Record<string, unknown>): Promise<unknown>;
  websearch(request: { query: string; provider?: string; limit?: number }): Promise<Response>;
}

export interface ChatConfig {
  model: string;
  ai: AiBinding;
  /** すぐ返す短い答え。数は出力の上限。 */
  brief?: number;
  /** false なら、答える前に考えさせない。Gemma は見えない所で長く考える（手元の実測で「やあ」に 8.6秒、考えなければ 0.5秒）。調べる仕事では使わない。数を間違え、頼んでいない書き込みを提案した。 */
  think?: false;
}

/** AGENT_CHAT_MODEL 未設定時の既定。無料枠の候補で唯一、画像も同じモデルで読める。 */
export const DEFAULT_CHAT_MODEL = "@cf/google/gemma-4-26b-a4b-it";

export interface ChatModelChoice {
  id: string;
  label: string;
  /** モデル自身が画像を読めるか。添付は書き起こし用のモデル（visionModelFor）が読むので、画面では使わない。 */
  images: boolean;
  /** free_allocation: Workers AI の無料枠で動く。gateway: クレジットか AI Gateway に保存した自分のキーが要る。 */
  billing: "free_allocation" | "gateway";
}

/** 画面で選べるモデル。評価卓（session の eval:models）で道具の使い方を確かめたものだけ載せる。 */
export const CHAT_MODEL_CHOICES: readonly ChatModelChoice[] = [
  { id: "@cf/google/gemma-4-26b-a4b-it", label: "Gemma 4 26B", images: true, billing: "free_allocation" },
  // 道具の使い方は評価卓で通過。Vision は /ai/v1 経由で image パラメータを拒むため false。
  { id: "openai/gpt-6-luna", label: "GPT-6 Luna", images: false, billing: "gateway" }
];

let installed: AiBinding | null = null;

export function installAi(ai: AiBinding | null): void {
  installed = ai;
}

export function installedAi(): AiBinding | null {
  return installed;
}

/** 預けた原本（置き場のキー）のバイト列を読む口。置き場がない配備では null。api がリクエストごとに入れる。 */
export type OriginalReader = (key: string) => Promise<Uint8Array | null>;

let originals: OriginalReader | null = null;

export function installOriginals(reader: OriginalReader | null): void {
  originals = reader;
}

export function installedOriginals(): OriginalReader | null {
  return originals;
}

/** 配備の既定。AGENT_CHAT_MODEL は持ち主が配備で決めるので、一覧の外でも使う。 */
export function deploymentChatModel(env: Readonly<Record<string, string | undefined>>): string {
  return env["AGENT_CHAT_MODEL"]?.trim() || DEFAULT_CHAT_MODEL;
}

/** 画面から保存してよいモデルか。一覧か配備の既定に限る。 */
export function isSelectableChatModel(env: Readonly<Record<string, string | undefined>>, model: string): boolean {
  return model === deploymentChatModel(env) || CHAT_MODEL_CHOICES.some((choice) => choice.id === model);
}

/** スレッドで選んだモデルがあればそれを、なければ配備の既定を使う。 */
export function chatModelFor(env: Readonly<Record<string, string | undefined>>, threadModel?: string | null): string {
  const chosen = threadModel?.trim();
  return chosen && isSelectableChatModel(env, chosen) ? chosen : deploymentChatModel(env);
}

/**
 * 添付の画像を文字に起こすモデル。対話で選んだモデルとは別に決める。
 * 小さな字の書類では、Gemma 4 26B は地名の字を形の似た字に読み違える（本庄市を本多市など）。
 * 同じ図面 24 枚で比べ、所在地は Claude の Haiku・Sonnet・Opus 5.5 とも全部正しく写せた。項目全体では Sonnet 5.5 が
 * 小さな字でも 99%（Haiku は 97%）。読み違いの余地を減らすため Sonnet 5.5 にする（1 ページ約 2 円、クレジット払い）。
 * AGENT_VISION_MODEL で替えられる（安くするなら anthropic/claude-haiku-5.5、約 0.15 円）。読めなかったときは VISION_FALLBACK_MODEL で読み直す。
 */
export const DEFAULT_VISION_MODEL = "anthropic/claude-sonnet-5.5";
/** 起こすモデルが使えないとき（クレジット切れ、障害）の読み直し先。無料枠で画像を読める。 */
export const VISION_FALLBACK_MODEL = DEFAULT_CHAT_MODEL;

export function visionModelFor(env: Readonly<Record<string, string | undefined>>): string {
  return env["AGENT_VISION_MODEL"]?.trim() || DEFAULT_VISION_MODEL;
}

export function loadChatConfig(
  env: Readonly<Record<string, string | undefined>>,
  threadModel?: string | null
): ChatConfig | null {
  if (!installed) return null;
  return { model: chatModelFor(env, threadModel), ai: installed };
}
