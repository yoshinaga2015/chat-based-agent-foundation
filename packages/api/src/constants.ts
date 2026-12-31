export const STUB_USER_ID = "local";

/** 開発 SPA（Vite）。本番 Origin は FUDO_ALLOWED_ORIGINS で追加。 */
export const DEFAULT_ALLOWED_ORIGINS = [
  "http://127.0.0.1:4174",
  "http://localhost:4174",
  "http://127.0.0.1:5173",
  "http://localhost:5173"
] as const;

/** @deprecated 互換用。実行時は allowedOriginsFromEnv を使う。 */
export const ALLOWED_ORIGINS = DEFAULT_ALLOWED_ORIGINS;

/** 時間のかかる仕事の結果を返す入口。外の走らせ先は Access のサービストークンで呼ぶ。 */
export const PACK_JOB_RESULT_PATH = "/api/pack-job/result";

/** 会話の保存の版。読んだときの版を添えて保存し、その間にほかが保存していたら読み直して併合する。 */
export const REVISION_HEADER = "x-fudo-revision";
export const IF_REVISION_HEADER = "if-fudo-revision";
/** 保存の返事に添える、記録の変化で起きる Bot の一覧（JSON）。居なければ付かない。 */
export const BOT_WATCH_HEADER = "x-fudo-bot-watch";

/** 返答が走っている間、状態を書き直す間隔。長い資料の読み取りなど、何も書かない時間が続いても生きていると分かるように。 */
export const SPEAK_HEARTBEAT_MS = 60_000;
/** 返答がこれだけ何も書かなければ、途中で止まったとみなす（SessionDO）。 */
export const SPEAK_RUN_STALE_MS = 10 * 60_000;
/** 順番待ちの返答の依頼を SessionDO に置くときの1行の文字数（SQLite の1行は 2MB まで）。 */
export const SPEAK_REQUEST_CHUNK = 1_000_000;
