// 無人の実行で使ってよいモデルと単価。表にないモデルは無人で使えない。

export interface TokenUsage {
  input: number;
  output: number;
}

/** 100 万トークンあたりの米ドル。Workers AI の料金表（2026-11）。 */
const USD_PER_MILLION: Readonly<Record<string, TokenUsage>> = {
  "@cf/google/gemma-4-26b-a4b-it": { input: 0.1, output: 0.3 }
};

export const YEN_PER_USD = 150;

/** 無人のターンはこのモデルに固定する。スレッドで選んだモデルは使わない。 */
export const UNATTENDED_MODEL = "@cf/google/gemma-4-26b-a4b-it";

export function isPricedModel(model: string): boolean {
  return model in USD_PER_MILLION;
}

/** 円。単価の表にないモデルは null。 */
export function costYen(model: string, usage: TokenUsage): number | null {
  const price = USD_PER_MILLION[model];
  if (!price) return null;
  const usd = (usage.input * price.input + usage.output * price.output) / 1_000_000;
  return usd * YEN_PER_USD;
}

export function addUsage(left: TokenUsage, right: TokenUsage): TokenUsage {
  return { input: left.input + right.input, output: left.output + right.output };
}

export const ZERO_USAGE: TokenUsage = { input: 0, output: 0 };

/** 無人の実行の上限（円）。持ち主が設定の画面で変える。モデルからは変えられない。 */
export interface UnattendedCaps {
  perRunYen: number;
  perDayYen: number;
  perMonthYen: number;
}

/** 上限と、日本時間の今日と今月に使った額。 */
export interface UnattendedCost {
  caps: UnattendedCaps;
  dayYen: number;
  monthYen: number;
}

const DEFAULT_CAPS: UnattendedCaps = { perRunYen: 10, perDayYen: 20, perMonthYen: 300 };

/** 上限に入れられる最大の額。打ち間違いで大きな額にならないようにする。 */
export const UNATTENDED_CAP_MAX_YEN = 100_000;

/** 画面から来た上限を確かめる。1回は1日以下、1日は1か月以下。0 は無人の回を動かさない。 */
export function capsInput(raw: unknown): { ok: true; caps: UnattendedCaps } | { ok: false; constraint: string } {
  const record = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const caps = { perRunYen: record["perRunYen"], perDayYen: record["perDayYen"], perMonthYen: record["perMonthYen"] };
  for (const value of Object.values(caps)) {
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > UNATTENDED_CAP_MAX_YEN) {
      return { ok: false, constraint: `0以上${UNATTENDED_CAP_MAX_YEN}以下の整数` };
    }
  }
  const checked = caps as UnattendedCaps;
  if (checked.perRunYen > checked.perDayYen) return { ok: false, constraint: "1回の上限は1日の上限以下" };
  if (checked.perDayYen > checked.perMonthYen) return { ok: false, constraint: "1日の上限は1か月の上限以下" };
  return { ok: true, caps: checked };
}

/** saved は持ち主が画面で決めた上限。無ければ配備の設定、それも無ければ既定。 */
export function unattendedCaps(env: Readonly<Record<string, string | undefined>>, saved?: UnattendedCaps | null): UnattendedCaps {
  if (saved) return saved;
  return {
    perRunYen: capOf(env["FUDO_UNATTENDED_YEN_PER_RUN"], DEFAULT_CAPS.perRunYen),
    perDayYen: capOf(env["FUDO_UNATTENDED_YEN_PER_DAY"], DEFAULT_CAPS.perDayYen),
    perMonthYen: capOf(env["FUDO_UNATTENDED_YEN_PER_MONTH"], DEFAULT_CAPS.perMonthYen)
  };
}

/** 未設定は既定。数でない値は配備の誤りなので投げる。 */
function capOf(raw: string | undefined, unset: number): number {
  const text = raw?.trim();
  if (!text) return unset;
  const value = Number(text);
  if (!Number.isFinite(value) || value < 0) throw new Error(`invalid unattended cap: ${text}`);
  return value;
}
