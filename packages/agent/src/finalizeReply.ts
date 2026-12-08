/**
 * ツール実行後のユーザー向け最終文。
 * 活動ストリップ（「〜した」）は進捗 UI。本文は別レイヤで必ず出す。
 */

/** 空本文のとき、テキスト専用の一回リカバリに渡す指示（ツール禁止）。 */
export const FINAL_REPORT_NUDGE =
  "ツール実行は終わった。ユーザー向けに、できたこと・止まっていること・次の一手を短い自然な日本語で書け。ツール名・内部 reason・回数の羅列はしない。空の返答は禁止。";

/**
 * モデルが空のまま終わったときの事実ベースのフォールバック。
 * 成功を捏造しない。ツール名は出さない。
 */
export function synthesizeAfterTools(toolLog: readonly unknown[]): string {
  let ok = 0;
  let fail = 0;
  for (const row of toolLog) {
    if (!row || typeof row !== "object" || !("ok" in row)) continue;
    if ((row as { ok: unknown }).ok === false) fail += 1;
    else if ((row as { ok: unknown }).ok === true) ok += 1;
  }
  if (fail > 0 && ok === 0) {
    return "途中で操作が続きませんでした。画面の状態を確認するか、必要なら操作を引き継いで進められます。";
  }
  if (fail > 0) {
    return "一部まで進みましたが、続きで止まっています。必要なら画面を渡して続きを頼めます。";
  }
  if (ok > 0) {
    return "操作は一通り終わりました。続きがあれば指示してください。";
  }
  return "作業の結果を文章にまとめられませんでした。もう一度指示をください。";
}

export function pickFinalReply(raw: string, toolLog: readonly unknown[]): string {
  const text = raw.trim();
  if (text) return text;
  if (toolLog.length === 0) return "";
  return synthesizeAfterTools(toolLog);
}

/**
 * 本文だけの返答はターンの終わりで、あとから続きは走らない。
 * 「これから調べます」「少々お待ちください」で終えた返答は、その場でツールを呼ぶよう一度だけ促す。
 */
export const PROMISE_CONTINUE_NUDGE =
  "本文だけを返すとこのターンは終わり、次の発話まで何も実行されない。さきほど予告した作業を、今ツールを呼んで行え。予告を繰り返さない。ツールの上限や時間で行えない分は、済んだことと残りを書き、『続けて』と送れば続きを行うと書いて終えよ。";

const PROMISE_MARKERS = /お待ち(ください|下さい)|少々|しばらく|これから|今から|引き続き|てまいります|て参ります|てきます|(作業|調査|確認|検索|特定)を(行って|進めて)(おり|い)ます|(して|調べて|探して)おります/;
const PROMISE_VERB_END = /(調べ|探し|確認し|取得し|整理し|まとめ|進め|作成し|検索し|洗い出し|リストアップし|特定し|お調べし|お探しし)(ます|いたします|致します)$/;

/** 返答の終わりが、まだ行っていない作業の予告かどうか。問いかけで終わる返答は予告にしない。 */
export function endsWithPromise(text: string): boolean {
  const body = text.replace(/[\s）)」』*_]+$/u, "");
  if (!body || /[？?]$/.test(body)) return false;
  const sentences = body.split(/(?<=[。！!\n])/u).map((part) => part.replace(/[。！!\s（(※]+$/u, "").trim()).filter(Boolean);
  const tail = sentences.slice(-2);
  return tail.some((sentence) => PROMISE_MARKERS.test(sentence)) || PROMISE_VERB_END.test(tail.at(-1) ?? "");
}
