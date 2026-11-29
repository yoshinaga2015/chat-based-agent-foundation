// ドキュメント・UI・プロンプトの自然な日本語を守るルール定義。
// 自動修正（fix）は、文法や前後の活用を絶対に壊さない置換だけに限定する。

/**
 * @typedef {"jargon" | "copy" | "ai-cliche" | "translationese"} RuleCategory
 * @typedef {"error" | "warn"} RuleSeverity
 * @typedef {"all" | "doc" | "code"} RuleScope
 * @typedef {{
 *   id: string;
 *   category: RuleCategory;
 *   severity: RuleSeverity;
 *   scope?: RuleScope;
 *   pattern: RegExp;
 *   fix?: string | ((match: string) => string);
 *   message: string;
 *   suggestion?: string;
 * }} JaLintRule
 */

/** @type {readonly JaLintRule[]} */
export const JA_LINT_RULES = [
  // =========================================================================
  // 1. jargon: 独自造語・内輪語・不自然な直訳（terminology 規範 + UI 実害）
  // =========================================================================
  {
    id: "jargon/skill-book",
    category: "jargon",
    severity: "error",
    pattern: /技能書/g,
    fix: "スキル",
    message: "独自造語「技能書」は使わず、一般的な「スキル」に統一する。"
  },
  {
    id: "jargon/calc-core",
    category: "jargon",
    severity: "error",
    pattern: /計算核/g,
    fix: "計算エンジン",
    message: "独自造語「計算核」は使わず、「計算エンジン」に統一する。"
  },
  {
    id: "jargon/vertical-slice",
    category: "jargon",
    severity: "error",
    pattern: /縦切り/g,
    fix: "バーティカルスライス",
    message: "独自造語「縦切り」は使わず、「バーティカルスライス」に統一する。"
  },
  {
    id: "jargon/suspend-flag",
    category: "jargon",
    severity: "error",
    pattern: /停止の印/g,
    fix: "アカウント停止フラグ",
    message: "独自造語「停止の印」は使わず、「アカウント停止フラグ」に統一する。"
  },
  {
    id: "jargon/connect-ticket",
    category: "jargon",
    severity: "error",
    pattern: /接続票/g,
    fix: "接続チケット",
    message: "独自造語「接続票」は使わず、「接続チケット」に統一する。"
  },
  {
    id: "jargon/waterfall-chart",
    category: "jargon",
    severity: "error",
    pattern: /滝グラフ/g,
    fix: "ウォーターフォールチャート",
    message: "独自造語「滝グラフ」は使わず、「ウォーターフォールチャート」に統一する。"
  },
  {
    id: "jargon/download-part",
    category: "jargon",
    severity: "error",
    pattern: /ダウンロード(?:用)?の部品/g,
    fix: "ダウンロードカード",
    message: "内部用語「ダウンロードの部品」がユーザー向け文言に出るのを防ぐため、「ダウンロードカード」にする。"
  },
  {
    id: "jargon/ui-part",
    category: "jargon",
    severity: "error",
    pattern: /画面(?:上)?の部品/g,
    fix: "画面上のカード",
    message: "内部用語「画面の部品」がユーザー向け文言に出るのを防ぐため、「カード」「グラフ」など自然な語にする。"
  },
  {
    id: "jargon/sensitivity-surface",
    category: "jargon",
    severity: "error",
    pattern: /感度面/g,
    fix: "感度グラフ",
    message: "内輪語「感度面」は使わず、「感度グラフ」にする。"
  },
  {
    id: "jargon/graph-surface",
    category: "jargon",
    severity: "error",
    pattern: /グラフ面/g,
    fix: "グラフ表示",
    message: "内輪語「グラフ面」は使わず、「グラフ表示」にする。"
  },
  {
    id: "jargon/surface-jargon",
    category: "jargon",
    severity: "warn",
    pattern: /ジョブ面|面が出る|面を出す|面になる|面にする/g,
    message: "UI 要素を指す内輪語「〜面」は、AI の応答文に漏れやすいため「カード」「グラフ」「画面表示」に言い換える。",
    suggestion: "「カードが表示される」「グラフとして表示する」など"
  },
  {
    id: "jargon/source-colloquial",
    category: "jargon",
    severity: "warn",
    pattern: /出どころ/g,
    fix: "出典",
    message: "「出どころ」は「出典」または「グラウンディング」に統一する。"
  },
  {
    id: "jargon/tool-dogu",
    category: "jargon",
    severity: "warn",
    pattern: /道具(?:が|を|の|に|で|は)/g,
    message: "AI エージェントの Tool を「道具」と訳さず、「ツール」に統一する。",
    suggestion: "ツール"
  },
  {
    id: "jargon/work-plan",
    category: "jargon",
    severity: "warn",
    pattern: /作業計画/g,
    message: "エージェント制御の Plan は「作業計画」ではなく「実行計画」に統一する。",
    suggestion: "実行計画"
  },
  {
    id: "jargon/user-roster",
    category: "jargon",
    severity: "warn",
    pattern: /名簿/g,
    message: "データベースのユーザー一覧を指す場合は「名簿」ではなく「ユーザーマスタ」を使う。",
    suggestion: "ユーザーマスタ"
  },
  {
    id: "jargon/ocr-copy",
    category: "jargon",
    severity: "warn",
    pattern: /書き写し/g,
    message: "ドキュメント読み取りを指す場合は「書き写し」ではなく「OCR構造化転写」や「転記」を使う。",
    suggestion: "OCR構造化転写 / 転記"
  },
  {
    id: "jargon/field-mapping",
    category: "jargon",
    severity: "warn",
    pattern: /仕訳/g,
    message: "データ変換を指す場合は「仕訳」ではなく「フィールドマッピング」を使う。",
    suggestion: "フィールドマッピング"
  },
  {
    id: "jargon/wiring",
    category: "jargon",
    severity: "warn",
    pattern: /結線/g,
    message: "ソフトウェア統合を指す場合は「結線」ではなく「機能統合」または「接続」を使う。",
    suggestion: "機能統合 / 接続"
  },
  {
    id: "jargon/parcel-index",
    category: "jargon",
    severity: "warn",
    pattern: /筆索引/g,
    message: "独自造語「筆索引」は使わず、「登記所備付地図データ（筆ポリゴン）」を使う。",
    suggestion: "登記所備付地図データ（筆ポリゴン）"
  },

  // =========================================================================
  // 2. copy: UI コピー・表記規範（補助動詞・形式名詞のひらがな化、空疎な締め）
  // =========================================================================
  {
    id: "copy/ga-nai-kanji",
    category: "copy",
    severity: "error",
    pattern: /が無(い|ければ|く|かった)/g,
    fix: (m) => `がな${m.slice(2)}`,
    message: "プロダクト文言・文書では「が無い」を避け、ひらがなで「がない」と書く。"
  },
  {
    id: "copy/shite-kudasai-kanji",
    category: "copy",
    severity: "error",
    pattern: /して下さい/g,
    fix: "してください",
    message: "補助動詞「下さい」はひらがなで「ください」と書く。"
  },
  {
    id: "copy/itadakemasu-kanji",
    category: "copy",
    severity: "error",
    pattern: /頂けます/g,
    fix: "いただけます",
    message: "補助動詞「頂けます」はひらがなで「いただけます」と書く。"
  },
  {
    id: "copy/itashimasu-kanji",
    category: "copy",
    severity: "error",
    pattern: /致します/g,
    fix: "いたします",
    message: "補助動詞「致します」はひらがなで「いたします」と書く。"
  },
  {
    id: "copy/koto-ga-dekiru-kanji",
    category: "copy",
    severity: "error",
    pattern: /事ができる|事ができます/g,
    fix: (m) => (m.endsWith("ます") ? "ことができます" : "ことができる"),
    message: "形式名詞「事」はひらがなで書く（さらに「〜できる」への簡潔化も検討）。"
  },
  {
    id: "copy/empty-closing-katsuyou",
    category: "copy",
    severity: "error",
    pattern: /(?:ご)?活用(?:して)?ください/g,
    message: "「活用してください」は AI 調の空疎な締め表現。削るか、具体的な次の操作だけを書く。",
    suggestion: "文を削除、または具体的な操作案内のみにする"
  },
  {
    id: "copy/empty-closing-zehi",
    category: "copy",
    severity: "warn",
    pattern: /ぜひ[^。\n]{1,20}(?:してみてください|お試しください)/g,
    message: "「ぜひ〜してみてください」は AI 定型の締め表現。不要なら削る。"
  },
  {
    id: "copy/empty-closing-chatbot",
    category: "copy",
    severity: "error",
    pattern: /お役に立てれば幸いです|お気軽に(?:ご質問|ご相談|お問い合わせ|お声がけ|お知らせ)ください/g,
    message: "チャットボット定型の締め表現。UI・ドキュメントでは不要なので削る。"
  },

  // =========================================================================
  // 3. ai-cliche: AI 特有の常套句・誇張・水増し表現
  // =========================================================================
  {
    id: "ai-cliche/forced-conclusion",
    category: "ai-cliche",
    severity: "error",
    pattern: /と言えるでしょう|と言えるだろう|ということになるでしょう|いかがでしたか/g,
    message: "AI 要約調の結論押し付け表現。事実や結論を端的に言い切る。",
    suggestion: "言い切りにするか、条件を具体的に書く"
  },
  {
    id: "ai-cliche/dramatic-closer",
    category: "ai-cliche",
    severity: "error",
    pattern: /に他なりません|に他ならない|と言っても過言ではありません|と言っても過言ではない|の真髄です/g,
    message: "演出的な決め文句。誇張せず事実を淡々と述べる。"
  },
  {
    id: "ai-cliche/head-on-posture",
    category: "ai-cliche",
    severity: "error",
    pattern: /正面から(?:扱う|見る|書く|立てる|回収する|向き合う)/g,
    message: "姿勢宣言だけの空語「正面から〜」。実際に扱う内容そのものを書く。"
  },
  {
    id: "ai-cliche/empty-emphasis",
    category: "ai-cliche",
    severity: "warn",
    pattern: /非常に重要|極めて重要|言うまでもなく|言うまでもありません|まさしく/g,
    message: "過剰な強調語。形容で持ち上げず、具体的な根拠や影響を書く。"
  },
  {
    id: "ai-cliche/empty-preview",
    category: "ai-cliche",
    severity: "warn",
    pattern: /深掘り(?:する|して|します|しましょう)|見ていきましょう|紹介していきます|解説していきます/g,
    message: "予告口調・空虚な動詞。宣言を削り、中身から直接書き始める。"
  },
  {
    id: "ai-cliche/number-announcement",
    category: "ai-cliche",
    severity: "warn",
    pattern: /大きく分けて[2-5２-５]つの|理由は[2-5２-５]つあります|軸は[2-5２-５]つあります|ポイントは主に以下の通り/g,
    message: "プレゼン的な数宣言の型。数を先に宣言せず内容から書く。"
  },
  {
    id: "ai-cliche/empty-adjective",
    category: "ai-cliche",
    severity: "warn",
    pattern: /核心的|鍵となる|多角的|包括的|総合的|シームレス(?:な|に)/g,
    message: "中身を説明しない空虚な形容。具体的な視点や範囲を直接書く。"
  },
  {
    id: "ai-cliche/watered-down-filler",
    category: "ai-cliche",
    severity: "warn",
    pattern: /近年、|ではないかと思います|していきたいと思います/g,
    message: "水増し導入または曖昧な逃げ表現。本題や明確な判断を直接書く。"
  },

  // =========================================================================
  // 4. translationese: 英語統語・翻訳調の直訳
  // =========================================================================
  {
    id: "translationese/suru-koto-ga-dekiru",
    category: "translationese",
    severity: "warn",
    pattern: /(?<=[\u3041-\u3096])(?:ことができる|ことができます|ことが可能です|することが可能にな)/g,
    message: "英語 can / enable の直訳調。「〜できる」「〜られる」へ簡潔に書き換える。",
    suggestion: "「〜できる」「〜できます」など可能形・現在形にする"
  },
  {
    id: "translationese/suru-koto-ni-yotte",
    category: "translationese",
    severity: "warn",
    pattern: /(?<=[\u3041-\u3096])(?:ことによって|ことにより)/g,
    message: "英語 by ~ing の直訳調。「〜して」「〜すると」「〜すれば」に簡潔化する。",
    suggestion: "「〜すると」「〜して」"
  },
  {
    id: "translationese/from-perspective",
    category: "translationese",
    severity: "warn",
    pattern: /という観点から|という点で/g,
    message: "英語 from the perspective of / in terms of の直訳調。「〜で見ると」「〜については」に簡潔化する。"
  },
  {
    id: "translationese/no-doubt",
    category: "translationese",
    severity: "warn",
    pattern: /であることは間違いない|であることは間違いありません/g,
    message: "英語 it is undoubtedly の直訳調。根拠を示して端的に言い切る。"
  },
  {
    id: "translationese/em-dash-insertion",
    category: "translationese",
    severity: "warn",
    pattern: /——[^——\n]{2,40}——|──[^──\n]{2,40}──/g,
    message: "英語 em-dash の補足挿入構文の直訳。括弧（）にするか文を分ける。"
  },
  {
    id: "translationese/cleft-nazenara",
    category: "translationese",
    severity: "warn",
    pattern: /なぜなら、/g,
    message: "英語 cleft 構文（It is ... because ...）の直訳調。理由から先に書くか「〜ため」で1文にまとめる。"
  }
];
