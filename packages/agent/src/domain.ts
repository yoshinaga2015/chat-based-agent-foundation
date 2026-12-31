/**
 * 殻とドメインの境界。殻はドメインのパッケージを import せず、配備の合成ルートが
 * installDomainPack で1つだけ差し込む。差し込まれなければ空のパックで動く。
 */
import type { ActivityKind, ToolProgress } from "./activity";
import type { SkillPackage } from "./agentSkills";
import type { Desk } from "./desk";
import type { ConfirmedMail } from "./mail";
import type { UiPart } from "./uiParts";

export type DomainCalc = (input: unknown) => unknown;

export interface DomainRecordOp {
  kind: string;
  id: string;
  fields: Record<string, unknown>;
  /** 台帳に無い id の記録を作る。利用者が登録を名指ししたときだけ。どの kind で使えるかはパックが決める。 */
  create?: boolean;
  /** 記録を消す。パックは承認待ち（held）で返し、承認の confirmHeld で消す。 */
  delete?: boolean;
}

/** 記録を開くカードの中身。target はワークスペースの画面がそのまま受け取る、中身を知らない値。 */
export interface DomainRecordLink {
  title: string;
  detail?: string;
  /** ボタンの文言。 */
  label: string;
  target: string;
}

/** 書き込みの中身。承認カードに、内部の識別子を出さずに見せる。 */
export interface DomainChange {
  title: string;
  lines: { label: string; before?: string; after: string }[];
}

/** このターンでブラウザから読んだページ。パックが出典の抜粋を本文と突き合わせる。 */
export interface DomainReadPage {
  url: string;
  text: string;
}

export interface DomainCommitContext {
  now: number;
  pages: readonly DomainReadPage[];
  /** このターンのパックのツールの結果。 */
  toolResults?: readonly { name: string; result: unknown }[];
  /** このターンの利用者の発話。書く値（URL など）が発話にあったかを、パックが確かめるのに使う。 */
  userText?: string;
}

export type DomainCommit =
  /** held は承認カードに出す文。notice は確定した変更を、返答の末尾に添える文（変更前と変更後など）。 */
  | { ok: true; state: unknown; held?: string; notice?: string }
  | { ok: false; reason: "invalid_value" | "record_not_found" | "field_unknown" | "plan_pending"; detail: unknown };

/** 保存は2つに分かれる。dialogue は対話と同じ場所、files は資料の表。 */
export interface DomainStored {
  dialogue: unknown;
  files: unknown[];
}

/** 発話を LLM の前で決定的に処理した結果。session が利用者の行と応答の行をスレッドへ書く。 */
export interface DomainReply {
  desk: Desk;
  answer: string;
  task: string;
  activities?: ToolProgress[];
  ui?: UiPart[];
}

/** 経路が足す応答の行。 */
export interface DomainLine {
  text: string;
  activities?: ToolProgress[];
  ui?: UiPart[];
}

export interface DomainAttachment {
  bytes: Uint8Array;
  media: string;
  name: string;
  /** 殻が振る。attach と readDocument で同じ資料を指す。 */
  docId: string;
  /** 利用者がこの資料から新しい記録を作るよう頼んだ。 */
  newRecord?: boolean;
  /** 利用者がどの記録の資料として添えたか（記録の id）。 */
  target?: string;
}

/** 殻が添付から取り出した本文。画像も PDF のページ画像も観察文にして渡す。 */
export interface DomainDocument {
  docId: string;
  name: string;
  media: string;
  text: string;
  /** 利用者がこの資料から新しい記録を作るよう頼んだ。 */
  newRecord?: boolean;
  /** 利用者がどの記録の資料として添えたか（記録の id）。 */
  target?: string;
  /** 同じ発話で一緒に添えた資料の docId（この資料を含む、添えた順）。同じ記録の資料がまとめて来たかを見分ける。 */
  batch?: readonly string[];
}

/** パックがモデルに1回だけ問い合わせる口。応答の本文と消費トークンを返す。 */
export type DomainComplete = (prompt: string) => Promise<{ text: string | null; tokens: number }>;

export interface DomainDocumentRead {
  state: unknown;
  /** 対話モデルへの入力の末尾に足す行。 */
  note: string;
  /** 原本を預けてよいときだけ、置き場のキー。 */
  retainKey: string | null;
  tokens: number;
  /** 返答のあとに置く部品（作った記録を開く入口など）。 */
  ui?: UiPart[];
}

export interface DomainRouteRequest {
  method: string;
  path: string;
  headers: (name: string) => string | null;
  query: (name: string) => string | null;
  json: () => Promise<Record<string, unknown>>;
  bytes: (limit: number) => Promise<Uint8Array>;
  /**
   * 原本の置き場（資料と同じ）にバイト列を書く。key は "u/" で始める。置き場がない配備では false。
   * 書いたものは documentOriginal が key を返したときだけ、/api/domain-documents/{id} から読める。
   */
  putOriginal?: (key: string, bytes: Uint8Array, media: string) => Promise<boolean>;
}

export type DomainRouteResult =
  | {
      kind: "desk";
      desk: Desk;
      lines?: DomainLine[];
      extra?: Record<string, unknown>;
      /**
       * 応答を返したあとで続ける仕事（遅い問い合わせなど）。殻はそのときの最新の机に当て、変わったら保存する。
       * 応答はこれを待たない。結果は次の読み込みで見える。
       */
      after?: (desk: Desk) => Promise<Desk>;
    }
  | { kind: "file"; bytes: Uint8Array; contentType: string; filename: string }
  | { kind: "error"; status: number; reason: string };

export interface DomainRoute {
  method: "GET" | "POST";
  path: string;
  /**
   * 持ち主のほか、配備が許したサービストークン（FUDO_SERVICE_CLIENT_IDS）でも呼べる入口。
   * 手元の定期実行など、画面を持たない呼び手のためのもの。画面の版は確かめず、応答はパックの extra だけを返す。
   */
  service?: boolean;
  /**
   * 画面の状態（会話の一覧など）を付けずに、パックの extra だけを返す入口。
   * パックの画面が自分の部品だけを読み込むとき（画面の中で表示する記録を切り替えるなど）に、応答を小さく速くする。
   */
  bare?: boolean;
  handle: (request: DomainRouteRequest, desk: Desk, now: number) => Promise<DomainRouteResult> | DomainRouteResult;
}

/** パックが持つツール。殻は中身を見ず、定義をモデルへ渡し、ライブのターンで実行する。 */
export interface DomainTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  /** 無人の回（人がいない定期実行など）でも使えるか。書かなければ使えない。外へ届く操作には付けない。 */
  unattended?: boolean;
  /** 持ち主に見せる名前。Bot に使わせるものを選ぶ画面に出す。無ければ、Bot には選べない。 */
  title?: string;
  /**
   * 記録を読むだけか、書くか、消すか。引数で変わるなら関数にする。
   * 無ければ書くものとして扱う（Bot の書き込みを、持ち主が確かめる側に倒す）。
   */
  effect?: "read" | "write" | ((args: unknown) => "read" | "write" | "delete");
  /** 書く操作を、持ち主が読む形にする。承認カードに出す。null なら title だけを出す。 */
  describe?(state: unknown, args: unknown): DomainChange | null;
  /** 活動表示の文言。 */
  activity: { kind: ActivityKind; running: string; ok: string; fail: string };
  /** context の pages と userText は、出典の確かめに使う（このターンに読んだページと、利用者の発話）。 */
  run(state: unknown, args: unknown, context: { now: number; pages?: readonly DomainReadPage[]; userText?: string }): Promise<unknown>;
  /** 結果を画面の部品へ。 */
  ui?(args: unknown, result: unknown): UiPart[];
  /**
   * モデルに見せる形。結果に、状態へ当てるための大きな値（rememberToolResult が使う）を含めるときに、要約だけを返す。
   * 無ければ結果をそのまま見せる。
   */
  forModel?(result: unknown): unknown;
}

export interface DomainJob {
  kind: string;
  /** 手順の名前。この順に1つずつ走らせる。 */
  steps(input: unknown): readonly string[];
  /** 手順を1つ走らせる。結果は JSON にできる値。 */
  runStep(input: unknown, step: string): unknown;
}

export interface DomainJobRequest {
  id: string;
  kind: string;
  input: unknown;
  /** 最後に頼んだ走らせ先。まだ頼んでいなければ無い。 */
  run?: DomainJobRun;
}

/** 走らせ先（"actions"、"vercel"、最後の砦の "browser" など）と、頼んだ時刻。 */
export interface DomainJobRun {
  runner: string;
  at: number;
}

export type DomainJobResult =
  | { ok: true; output: Record<string, unknown> }
  | { ok: false; error: string };

export interface DomainPack {
  id: string;
  empty(): unknown;
  dump(state: unknown): DomainStored;
  /** raw は保存済みの全体。旧形式（パック導入前）の読み替えに使う。 */
  load(stored: Partial<DomainStored>, raw: unknown): unknown;
  calcNames: readonly string[];
  calcs(state: unknown): Map<string, DomainCalc>;
  /** write_records の追加 kind。read があれば read_records でも読める。 */
  records?: {
    kinds: readonly string[];
    /** delete_item と write_records の delete で消せる kind。承認待ちになる。 */
    deletable?: readonly string[];
    commit(state: unknown, ops: readonly DomainRecordOp[], planPending: boolean, context: DomainCommitContext): DomainCommit;
    /** read_records の活動表示で、kind ごとに読む対象の名前（その分野の語）。無い kind は「データ」。 */
    readNames?: Readonly<Record<string, string>>;
    /** id を省くと一覧。 */
    read?(state: unknown, kind: string, id: string | undefined): unknown;
    /**
     * 記録を開く入口。殻はターンの終わりに、確定した書き込みの記録ごとにこれを聞き、「開く」カードを出す。
     * 開く場所がない kind では null を返す。
     */
    link?(state: unknown, kind: string, id: string): DomainRecordLink | null;
    /** 開く場所がある記録の一覧（新しい順）。Canvas に置くものを選ぶときに出す。 */
    list?(state: unknown): { kind: string; id: string }[];
    /** 書き込みを、持ち主が読む形にする。変える前の値も入れる。 */
    describe?(state: unknown, op: DomainRecordOp): DomainChange | null;
  };
  compareRows?(state: unknown): unknown;
  /** run_calc の結果を画面の部品へ。 */
  mapCalcResult?(result: unknown): UiPart[];
  /** read_records で読んだパックの記録を画面の部品へ。 */
  mapRecordResult?(kind: string, result: unknown): UiPart[];
  /** 承認で確定する保留。設定の変更など、承認前には使わない変更。 */
  confirmHeld?(state: unknown): unknown;
  /** 承認待ちの保留を持っているか。承認すると卓が適用を済ませるので、画面は「続けて」を送らない。 */
  held?(state: unknown): boolean;
  rejectHeld?(state: unknown): unknown;
  /**
   * 確認してから送るメール。文面を組むツールはパックの tools に置く。
   * 殻の /api/mail/send は、送る直前に confirm で文面を組み直させ、返った宛先・件名・本文だけを送る。
   */
  mail?: {
    /** 定期実行の送信の段で使えるテンプレートの id。 */
    templates: readonly string[];
    /** payload は確認カードがパックから受け取ったまま返す値。address は利用者が選んだ宛先。 */
    confirm(state: unknown, payload: unknown, address: string): ({ ok: true } & ConfirmedMail) | { ok: false; reason: string; detail?: string };
  };
  /**
   * 2つの状態の間に変わった記録を、持ち主が読む形で返す（「○○を足した」「○○の状態: A → B」）。Bot が、記録の変化で起きるのに使う。
   * 調べた時刻や計算し直した値だけの変化は返さない。
   */
  changes?: { label: string; between(before: unknown, after: unknown): string[] };
  /** モデルへ渡す画面状態の末尾に足す行。 */
  brief?(state: unknown): readonly string[];
  /** システムプロンプトの末尾に足す行。 */
  prompt?: readonly string[];
  /** 調べものの分類で、相場の問いとみなす分野の語（例: その分野の価格の呼び名）。 */
  researchMarketWords?: readonly string[];
  /** パックの経路が読む追加のリクエストヘッダー（小文字）。CORS で許す。 */
  requestHeaders?: readonly string[];
  /** browser_fetch で読まないホストと、その理由（モデルへ返す）。ブラウザ操作（ログインしての操作）は止めない。キーはホスト名で、サブドメインにも効く。 */
  fetchBlockedHosts?: Readonly<Record<string, string>>;
  /** browser_fetch の1ターンのホスト別成功上限。キーはホスト名で、サブドメインにも効く。無いホストは MAX_FETCH_SUCCESS_PER_HOST。 */
  fetchHostCaps?: Readonly<Record<string, number>>;
  /** 道具の説明の末尾に足す文。 */
  toolNotes?: Readonly<Record<string, string>>;
  /**
   * 預けた資料の原本の置き場。殻の GET /api/domain-documents/{docId} がこれで原本を読み、画面で開けるようにする。
   * 原本を預けていない資料は null。
   */
  documentOriginal?(state: unknown, docId: string): { key: string; media: string; name: string } | null;
  /** パックが最初から持っているスキル。殻の同梱一覧とは別。 */
  skills?: Readonly<Record<string, SkillPackage>>;
  intercept?(input: { desk: Desk; utterance: string; now: number }): DomainReply | null;
  attach?(desk: Desk, attachment: DomainAttachment, now: number): Desk;
  /** 添付の本文を読み、パックの記録に写す。attach のあとに呼ぶ。 */
  readDocument?(state: unknown, document: DomainDocument, complete: DomainComplete, now: number): Promise<DomainDocumentRead>;
  /** 記録を Artifact（題と Markdown の本文）に書き出す。書き出せない id なら null。共有のページにも載るので、利用者の連絡先などは入れない。 */
  exportArtifact?(state: unknown, id: string): { title: string; body: string } | null;
  view?(desk: Desk): Record<string, unknown>;
  routes?: readonly DomainRoute[];
  /** パック独自のツール。ライブのターンだけで動く。 */
  tools?: readonly DomainTool[];
  /**
   * 時間のかかる仕事（1回の CPU が長い計算）。殻は外の走らせ先（GitHub Actions など）に頼み、時間切れなら次の走らせ先に回す。
   * どこも使えなければ、画面（ブラウザ）が走らせる。結果は settleJob で状態に当てる。手順の結果は JSON にできる値にする。
   */
  jobs?: readonly DomainJob[];
  /** 状態から、走らせたい仕事。id は入力の写しから作り、同じ入力なら同じ id にする。 */
  pendingJobs?(state: unknown): readonly DomainJobRequest[];
  /** 仕事の結果を状態に当てる。今の状態が別の id を待っていれば、何もしない（同じ state を返す）。 */
  settleJob?(state: unknown, id: string, result: DomainJobResult): unknown;
  /** 殻がどの走らせ先にいつ頼んだかを、仕事の状態に書く。pendingJobs はこれを run として返す。 */
  noteJobRun?(state: unknown, id: string, run: DomainJobRun): unknown;
  /** パックのツールの結果を、ターン後の状態に覚える。変えないときは同じ state を返す。 */
  rememberToolResult?(state: unknown, name: string, result: unknown): unknown;
  /**
   * 時計の前に、パック自身の定期実行を揃える。殻は中身を見ない。
   * 変えないときは同じ desk を返す。
   */
  prepareClock?(desk: Desk, now: number): Desk;
}

export const EMPTY_DOMAIN_PACK: DomainPack = {
  id: "none",
  empty: () => null,
  dump: () => ({ dialogue: null, files: [] }),
  load: () => null,
  calcNames: [],
  calcs: () => new Map()
};

let installed: DomainPack = EMPTY_DOMAIN_PACK;

export function installDomainPack(pack: DomainPack): void {
  installed = pack;
}

export function resetDomainPack(): void {
  installed = EMPTY_DOMAIN_PACK;
}

export function domainPack(): DomainPack {
  return installed;
}

export function domainRoute(method: string, path: string): DomainRoute | null {
  return installed.routes?.find((route) => route.method === method && route.path === path) ?? null;
}
