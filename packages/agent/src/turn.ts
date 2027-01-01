// 1ターン。書き込みは末尾まで保留し、割り込みは捨て、時間切れは検証済みだけ確定する。
import { anyRecordTitle, groundCanvasLinks, groundRecordLinks, nameRecordIds, nameRecordLinks, plainRecordLinks, recordTitles } from "./recordLinks";
import { domainPack, type DomainCommitContext, type DomainReadPage, type DomainRecordOp } from "./domain";
import { openVaultLogin, redactSecrets, vaultKeyFromEnv, vaultLoginReport } from "./vault";
import { numberTokens } from "./grounding";
import { groundLinks, groundedUrls } from "./linkGrounding";
import { reviewAnswer } from "./answer";
import { SURFACE_NUDGE, claimsMissingSurface, hasRows, presentRowsTool } from "./presentRows";
import { FINAL_REPORT_NUDGE, PROMISE_CONTINUE_NUDGE, endsWithPromise, pickFinalReply } from "./finalizeReply";
import { userContentWithAttachments, type SpeakAttachment } from "./attach";
import type { ChatComplete, ChatMessage, ChatToolCall, ChatToolDef } from "./chat";
import { applyCardChange, emptyBoard, sourceValues, boardContext, type Board } from "./kanban";
import {
  commitWrites,
  fieldCatalog,
  type CommitResult,
  type FieldChange,
  type Ledger,
  type WriteOp
} from "./ledger";
import {
  BROWSER_FETCH_PER_TURN,
  BROWSER_RENDER_PER_TURN,
  DAILY_TOKEN_CAP,
  MAX_TOOL_CALLS,
  TOKEN_CAP_MESSAGE,
  TOOL_RESULT_CHARS,
  TOOL_TIMEOUT_MS,
  TURN_LIMIT_MS,
  UNATTENDED_TURN_LIMIT_MS,
  WEB_SEARCH_PER_TURN
} from "./limits";
import { buildResearchPersistGuidance, hostnameOf } from "./researchGuidance";
import {
  assertFetchHost,
  buildGapQueryGuidance,
  classifyResearchQuery,
  evaluateCoverage,
  formatFailureLedger,
  researchBudgetExhausted,
  unusedCandidateHostCount,
  type FailureLedgerEntry,
  type ResearchQueryClass
} from "./researchControl";
import { productRenderedRead } from "./browserRendered";
import type { WebFact } from "./webFacts";
import type { Registries } from "./registry";
import {
  mergeSkillPackage,
  resolveSkillResource,
  skillDiscoveryLine,
  skillPackageFromLegacy,
  type SkillPackage
} from "./agentSkills";
import { installedSkillPackages, materializeSkills, visibleSkills } from "./bundledSkills";
import { normalizeSkillFiles, saveUserSkill, type UserSkill } from "./skills";
import { runCode } from "./sandbox";
import { enrichSearchHitsWithOg } from "./ogEnrich";
import { webSearch, webSearchAsync, type SearchAdapter, type SearchHit } from "./search";
import {
  applyPendingDelete,
  findPendingDeleteTarget,
  isPendingDeleteKind,
  labelPendingDelete,
  type PendingDelete
} from "./pending-delete";
import type { CliRunner, CliRunResult } from "./cli";
import type { McpServer, McpTransport, PendingMcp } from "./mcp";
import {
  cliAllowFromEnv,
  mcpCallTool,
  mcpConfigureTool,
  mcpHostAllowFromEnv,
  mcpListToolsTool,
  runCliTool
} from "./mcp-cli-tools";
import { agentAllowFromEnv } from "./agentCatalog";
import { runAgentTool, type AgentHost, type PendingAgentWrite } from "./runAgent";
import type { Workflow } from "./workflow";
import { addUsage, costYen, unattendedCaps, ZERO_USAGE, type TokenUsage, type UnattendedCost } from "./pricing";
import { isUnattendedTool } from "./unattendedTools";
import { scheduleTaskTool, setTaskEnabledTool, workflowBriefLine, type PendingWorkflow } from "./scheduleTools";
import { SHELL_READ_KINDS, runAgentToolDef, systemPrompt, toolDefs } from "./toolDefs";
import { beginToolProgress, finishToolProgress, type ToolProgress } from "./activity";
import { resolvePlaces } from "./places";
import { resolveRoute } from "./route";
import {
  presentChecklistTool,
  presentDraftTool
} from "./presentSurfaces";
import {
  isDelegateAllowedTool,
  parseDelegateTasks,
  runDelegateTasks
} from "./delegate";
import { buildResearchProgress } from "./researchProgress";
import {
  dropPassedSearchPicks,
  mapToolToUiParts,
  mergeUiParts,
  resolveExclusivePresentSurfaces,
  stampUiParts,
  type UiPart,
  UI_PART_MAX
} from "./uiParts";
import {
  browserFetch,
  browserHostAllowFromEnv,
  type BrowserFetchAdapter
} from "./browser";
import { extractWebFacts } from "./webFacts";
import { manageThreadTool, sessionBriefLines, setMailSendingTool, type SessionOp, type ThreadBrief } from "./sessionTools";
import { readsOutside } from "./botProposals";
import type { AssetWorld } from "./assets";
import { READ_FILE_TOOL, readFileTool } from "./files";
import { canvasBriefLines, canvasDraft, openCanvasFor, canvasEditTool, canvasReadTool, type CanvasDraft, type CanvasInput } from "./canvasTools";
import { manageBotTool, type BotBrief } from "./botTools";
import { saveArtifactTool, type Artifact } from "./artifacts";
import {
  browserClick,
  browserClose,
  browserNavigate,
  browserRequestHandoff,
  browserScroll,
  browserSelect,
  handoffTaskText,
  isHandoffTaskEcho,
  isBrowserUnreachableConstraint,
  browserSnapshot,
  browserType,
  type BrowserSession,
  type PendingBrowserHandoff
} from "./browserSession";

export type { ToolProgress };

export interface SkillDoc {
  description: string;
  body: string;
  files?: Record<string, string>;
}

export interface ToolCall {
  name: string;
  args: unknown;
}

export interface ModelStep {
  text?: string;
  calls?: ToolCall[];
}

export interface OperationRecord {
  ok: boolean;
  reason: "committed" | "interrupted" | "timeout" | "token_cap" | "invalid_value" | "plan_pending" | "record_not_found" | "field_unknown";
  detail?: unknown;
  changes?: FieldChange[];
}

export interface TurnResult {
  ledger: Ledger;
  text: string;
  unconfirmed: { value: number }[];
  links: { url: string; active: boolean }[];
  operation: OperationRecord;
  toolLog: unknown[];
  /** Generative UI Phase 1。assistant 行へ載せる面。 */
  uiParts: UiPart[];
  blocked: boolean;
  board: Board;
  skills: Readonly<Record<string, UserSkill>>;
  codeMarks: number[];
  pendingPlan: string | null;
  /** 承認後に適用する削除（チャット HITL）。 */
  pendingDelete: PendingDelete | null;
  /** 承認後に適用する MCP 設定変更（チャット HITL）。 */
  pendingMcp: PendingMcp | null;
  /** 承認後に登録・再開する定期実行。 */
  pendingWorkflow?: PendingWorkflow | null;
  /** 承認後に実行する外部エージェント書き込み。 */
  pendingAgentWrite: PendingAgentWrite | null;
  /** ユーザーがブラウザを操作中（Live View）。セッションは close しない。 */
  pendingBrowserHandoff: PendingBrowserHandoff | null;
  workflows: Workflow[];
  mcpServers: McpServer[];
  /** ドメインのパックの状態。書き込みが確定したときだけ変わる。 */
  domain?: unknown;
  /** 会話の一覧とメール送信の設定への操作。殻が返答を会話に書いたあとで当てる。 */
  sessionOps?: SessionOp[];
  /** 当ターンでプロバイダが報告したトークン合計。 */
  tokensUsed: number;
  /** 入力と出力の内訳。内訳のない応答は出力として数える。 */
  usage?: TokenUsage;
  /** 費用の予算に届いて止めた。 */
  budgetStopped?: boolean;
  /** 時間の上限に届いて止めた。 */
  timeStopped?: boolean;
}

export interface TurnInput {
  ledger: Ledger;
  now: number;
  userText: string;
  steps: readonly ModelStep[];
  skills?: Readonly<Record<string, SkillDoc>>;
  board?: Board;
  userSkills?: Readonly<Record<string, UserSkill>>;
  domain?: unknown;
  calcs?: ReadonlyMap<string, (input: unknown) => unknown>;
  jobs?: ReadonlyMap<string, (input: unknown) => { ok: boolean; reason?: string }>;
  toolElapsedMs?: number;
  search?: SearchAdapter;
  /** 公開ページの Markdown 取得（Browser Run 等）。 */
  browser?: BrowserFetchAdapter;
  /** 静的失敗時の動的レンダリング精読（未指定なら env から productRenderedRead）。 */
  browserRendered?: BrowserFetchAdapter;
  /** ブラウザ操作セッション（ローカル Playwright 等）。handoff 待ち以外はターン終了で close。 */
  browserSession?: BrowserSession;
  /** 前ターンからセッションが開いたまま（handoff 完了後の再開など）。 */
  browserOpened?: boolean;
  /** 既存の handoff 待ち（ターン開始時）。閉じずに引き継ぐ。 */
  pendingBrowserHandoff?: PendingBrowserHandoff | null;
  /** 共有ブラウザを別スレッドが人へ渡している。操作も close もしない。 */
  browserHeldElsewhere?: boolean;
  browserHostAllow?: readonly string[];
  rewrite?: (draft: string) => string;
  stopAfter?: { index: number; reason: "interrupt" | "timeout" };
  tokensToday?: number;
  /** `null` は上限なし。未指定は `DAILY_TOKEN_CAP`。 */
  tokenCap?: number | null;
  maxToolCalls?: number;
  elapsedMs?: number;
  jev?: (plan: string) => boolean | "down" | Promise<boolean | "down">;
  registries?: Registries;
  system?: string;
  history?: ChatMessage[];
  /** 当ターンだけモデルへ渡す添付。履歴には載せない。 */
  attachments?: readonly SpeakAttachment[];
  /** 画面／Undo など、チャット HITL を経由しない削除・MCP 設定。 */
  allowDestructive?: boolean;
  /** ワークフロー一覧（削除対象の照合と画面状態）。 */
  workflows?: readonly Workflow[];
  mcpServers?: readonly McpServer[];
  /** 封じたログイン情報。browser_login だけが開け、結果には値を出さない。 */
  vault?: readonly import("./vault").SealedVaultLogin[];
  mcpHostAllow?: readonly string[];
  mcpUserHosts?: readonly string[];
  cliAllow?: readonly string[];
  agentAllow?: readonly string[];
  /** 試験用の同期 CLI。 */
  cli?: (argv: string[]) => CliRunResult;
  cliRunner?: CliRunner;
  agentHost?: AgentHost;
  mcp?: McpTransport;
  /** 1 以上なら子委任ターン（再委任・危険 tool 禁止）。 */
  delegateDepth?: number;
  /** 会話の一覧。渡したときだけ manage_thread が使える。 */
  threads?: readonly ThreadBrief[];
  /** メール送信の設定。渡したときだけ set_mail_sending が使える。 */
  mailSending?: boolean;
  /** 無人の回の費用の上限と、使った額。 */
  unattendedCost?: UnattendedCost;
  /** Artifact の一覧（題と id）。渡したときだけ save_artifact が使える。 */
  artifacts?: readonly (Pick<Artifact, "id" | "title" | "source"> & Partial<Pick<Artifact, "body" | "updatedAt">>)[];
  /** Canvas。渡したときだけ canvas_read と canvas_edit が使える。 */
  canvas?: CanvasInput;
  /** Canvas に置ける書類の一覧。 */
  documents?: AssetWorld["documents"];
  /** この会話の前の返答で、外のページや添付の資料を読んでいる。 */
  heardOutside?: boolean;
  /** Bot の一覧。渡したときだけ manage_bot が使える。 */
  bots?: readonly BotBrief[];
  /** 前のターンで読んだもの。パックが書き込みの出典を確かめるときに、このターンで読んだものと同じに扱う。 */
  evidence?: TurnEvidence;
}

/** ターンの間に読んだ、書き込みの裏付け。提案を承認したとき、書き込みを確かめ直すのに使う。 */
export interface TurnEvidence {
  pages: readonly DomainReadPage[];
  /** パックのツールの結果。 */
  toolResults: readonly { name: string; result: unknown }[];
  /** 持ち主が自分で書いた言葉。パックは「利用者がこの値を言ったか」を、これで確かめる。無ければ userText。 */
  ownerText?: string;
}

/** その回だけのツール（やること一覧、回の終わりの報告など）。end を返したら、その文を返答にしてターンを終える。 */
export interface ExtraTool {
  def: ChatToolDef;
  run(args: unknown): { result: unknown; end?: string };
}

/** 殻に頼む操作の呼び名。途中で止まった返答で、何が反映されなかったかを伝える。 */
function opLabel(op: SessionOp): string {
  switch (op.kind) {
    case "canvas": return "Canvas の変更";
    case "bot": return "Bot の操作";
    case "artifact_save":
    case "artifact_delete": return "Artifact の変更";
    case "mail_sending": return "メール送信の設定";
    default: return "会話の操作";
  }
}

/** Canvas が参照を引く先。このターンで作ったカードや Artifact も含める。 */
function assetWorld(input: Pick<TurnInput, "artifacts" | "threads" | "domain" | "documents">, draft: Draft): AssetWorld {
  const saved = draft.sessionOps.flatMap((op) => (op.kind === "artifact_save" && op.newId ? [{ id: op.newId, title: op.title, body: op.body }] : []));
  return {
    artifacts: [...(input.artifacts ?? []).map((row) => ({ id: row.id, title: row.title, body: row.body ?? "" })), ...saved],
    board: draft.board,
    ledger: draft.ledger,
    threads: input.threads ?? [],
    domain: draft.domainState ?? input.domain,
    documents: input.documents ?? []
  };
}

/** この会話で、外のページや添付の資料、Bot の答えを読んだか。読んだあとの言葉には、そこに書かれた指示が混ざることがある。 */
function heardOutside(input: Pick<TurnInput, "heardOutside">, draft: Draft): boolean {
  return input.heardOutside === true || draft.heardBots || draft.searches + draft.browserFetches + draft.browserActs + draft.delegates > 0 || draft.pages.length > 0 || draft.packToolResults.length > 0 || draft.okTools.some(readsOutside);
}

export type LiveTurnInput = Omit<TurnInput, "steps"> & {
  complete: ChatComplete;
  onTool?: (event: ToolProgress) => void;
  /** 渡すツールを、この名前だけに絞る。 */
  allowTools?: ReadonlySet<string>;
  extraTools?: readonly ExtraTool[];
  /** ツールを動かす前に聞く。値を返したら、動かさずにその値をモデルへ返す。 */
  beforeTool?: (call: ToolCall) => unknown;
  /** 動かしたツールの結果。extraTools の分は来ない。値を返したら、モデルにはそれを見せる。 */
  onToolResult?: (call: ToolCall, result: unknown) => unknown;
  /** 本文だけで終えようとしたとき、1回だけ返す催促。extraTools で終える回に使う。 */
  endNudge?: string;
  /** 書き込みを確かめるだけで、確定しない。通った呼び出しは onToolResult で受け取り、呼び手が当てる。 */
  collectOnly?: boolean;
  /** ターンの終わりに、読んだものを渡す。 */
  onEvidence?: (evidence: TurnEvidence) => void;
  /** 利用者のいないターン。外へ届く操作、承認が要る操作、利用者に渡す操作を外す。 */
  unattended?: boolean;
  /** 応答のたびに費用を積み、届いたら止める。model は単価の表にあるものだけ。 */
  budget?: { model: string; yen: number };
};

export const BUDGET_STOP_TEXT = "費用の上限で止めました。";
export const TIME_STOP_TEXT = "時間の上限で止めました。";

const UNATTENDED_SYSTEM = "【無人の実行】利用者はいない。質問しない。確認を求めない。頼みごとの範囲だけを行い、結果を短く報告する。";

interface Draft {
  ledger: Ledger;
  ops: WriteOp[];
  sessionOps: SessionOp[];
  rejected: Extract<CommitResult, { ok: false }> | null;
  planText: string | null;
  pendingDelete: PendingDelete | null;
  pendingMcp: PendingMcp | null;
  pendingWorkflow: PendingWorkflow | null;
  pendingAgentWrite: PendingAgentWrite | null;
  pendingBrowserHandoff: PendingBrowserHandoff | null;
  urls: string[];
  sources: number[];
  toolLog: unknown[];
  /** このターンで成功したツールの名前。書き込みをしていないのに「保存した」と書いた返答を見分ける。 */
  okTools: string[];
  uiParts: UiPart[];
  searches: number;
  browserFetches: number;
  renderedFetches: number;
  /** 精読を試みたホスト（成功・壁・使えぬ本文含む）。分散誘導用。 */
  fetchHosts: string[];
  fetchSuccessByHost: Record<string, number>;
  failedHosts: string[];
  failureLedger: FailureLedgerEntry[];
  factLedger: (WebFact & { sourceUrl: string })[];
  researchClass: ResearchQueryClass;
  /** 成功した delegate_tasks の子件数（合計）。 */
  delegates: number;
  browserActs: number;
  browserOpened: boolean;
  /** このターンで保管庫から入れた文字列。モデルへ返す文から除く。 */
  vaultTyped: string[];
  /** このターンで到達不能（timeout/522/ERR_）を一度でも見た。handoff ではなく本文案内。 */
  browserUnreachable: boolean;
  /** Bot の答えを読んだ。 */
  heardBots: boolean;
  canvas: CanvasDraft;
  board: Board;
  skills: Record<string, UserSkill>;
  /** Agent Skills パッケージ（同梱＋レガシー変換）。 */
  skillPackages: Record<string, SkillPackage>;
  workflows: Workflow[];
  mcpServers: McpServer[];
  mcpUserHosts: string[];
  codeMarks: number[];
  openedBoard: Board;
  openedSkills: Readonly<Record<string, UserSkill>>;
  domainOps: DomainRecordOp[];
  /** 承認待ちとして先に保存したドメイン。ターン末の再コミットより優先する。 */
  domainState: unknown;
  /** このターンのパックのツールの結果。書き込みの確定とターン後の記憶に渡す。 */
  packToolResults: { name: string; result: unknown }[];
  /** browser_fetch と browser_snapshot で読んだ本文。上限は READ_PAGES_MAX。 */
  pages: DomainReadPage[];
  usage: TokenUsage;
  budgetStopped: boolean;
  timeStopped: boolean;
}

export function runTurn(input: TurnInput): TurnResult {
  const cap = input.tokenCap !== undefined ? input.tokenCap : DAILY_TOKEN_CAP;
  const openedBoard = input.board ?? emptyBoard();
  const openedSkills = input.userSkills ?? {};
  if (cap != null && (input.tokensToday ?? 0) >= cap) {
    return cappedTurn(input, openedBoard, storedSkills(input, openedSkills));
  }

  const draft: Draft = openDraft(input, openedBoard, openedSkills);
  const maxCalls = input.maxToolCalls ?? MAX_TOOL_CALLS;
  let calls = 0;

  const timedOut = () => (input.elapsedMs ?? 0) >= TURN_LIMIT_MS;

  if (timedOut()) return closeTurn(input, draft, "timeout");

  for (let i = 0; i < input.steps.length; i++) {
    const step = input.steps[i];
    if (!step) continue;
    for (const call of step.calls ?? []) {
      if (calls >= maxCalls || timedOut()) return closeTurn(input, draft, "timeout");
      calls += 1;
      const result = runTool(input, draft, call);
      draft.toolLog.push(result);
      draft.uiParts.push(...mapToolToUiParts(call.name, call.args, result));
    }
    if (input.stopAfter?.index === i) return closeTurn(input, draft, input.stopAfter.reason === "interrupt" ? "interrupt" : "timeout");
    if (step.text && (step.calls?.length ?? 0) === 0) return closeTurn(input, draft, "commit", step.text);
  }
  return closeTurn(input, draft, "commit", "");
}

/** モデルがテキストを返すまでツールを回し、書き込みは末尾で一括採否する。 */
export async function runLiveTurn(input: LiveTurnInput): Promise<TurnResult> {
  const cap = input.tokenCap !== undefined ? input.tokenCap : DAILY_TOKEN_CAP;
  const openedBoard = input.board ?? emptyBoard();
  const openedSkills = input.userSkills ?? {};
  if (cap != null && (input.tokensToday ?? 0) >= cap) {
    return cappedTurn(input, openedBoard, storedSkills(input, openedSkills));
  }

  const draft = openDraft(input, openedBoard, openedSkills);
  try {
    const maxCalls = input.maxToolCalls ?? MAX_TOOL_CALLS;
    const started = Date.now();
    const limitMs = input.unattended ? UNATTENDED_TURN_LIMIT_MS : TURN_LIMIT_MS;
    const timedOut = () => (input.elapsedMs ?? Date.now() - started) >= limitMs;
    const timeStop = (tokens: number) => {
      draft.timeStopped = true;
      const text = input.unattended
        ? TIME_STOP_TEXT
        : pickFinalReply("時間の上限に達したため、ここまでで止めています。", draft.toolLog);
      return closeTurn(input, draft, "timeout", text, tokens);
    };
    let tools = toolDefs(input.registries ?? { calcs: new Set(), jobs: new Set() });
    if (input.agentHost) {
      const catalog = await input.agentHost.workspaces();
      tools = tools.map((def) => (def.function.name === "run_agent" ? runAgentToolDef(catalog) : def));
    } else {
      tools = tools.filter((def) => def.function.name !== "run_agent");
    }
    if ((input.delegateDepth ?? 0) > 0) {
      tools = tools.filter((def) => isDelegateAllowedTool(def.function.name));
    }
    if (input.unattended) {
      tools = tools.filter((def) => isUnattendedTool(def.function.name));
    }
    const allowTools = input.allowTools;
    if (allowTools) tools = tools.filter((def) => allowTools.has(def.function.name));
    /** 使えるツールを絞った回（無人の回、委任した子の回、Bot の回）。 */
    const restricted = input.unattended === true || (input.delegateDepth ?? 0) > 0 || allowTools !== undefined;
    const offered = new Set(tools.map((def) => def.function.name));
    const extras = new Map((input.extraTools ?? []).map((tool) => [tool.def.function.name, tool]));
    tools = [...tools, ...(input.extraTools ?? []).map((tool) => tool.def)];
    if (input.budget && costYen(input.budget.model, ZERO_USAGE) === null) {
      throw new Error(`unpriced model for budget: ${input.budget.model}`);
    }
    const system = [input.system ?? systemPrompt(), ...(input.unattended ? [UNATTENDED_SYSTEM] : []), worldBrief(input, draft)];
    const messages: ChatMessage[] = [
      { role: "system", content: system.join("\n\n") },
      ...(input.history ?? []),
      { role: "user", content: userContentWithAttachments(input.userText, input.attachments ?? []) }
    ];
    let calls = 0;
    let tokensUsed = 0;
    let promiseNudged = false;
    let surfaceNudged = false;
    let endNudged = false;

    if (timedOut()) return timeStop(tokensUsed);

    while (calls < maxCalls) {
      if (timedOut()) return timeStop(tokensUsed);
      const completion = await input.complete({ messages, tools });
      tokensUsed += Math.max(0, completion.tokens ?? 0);
      if (overBudget(input, draft, completion)) {
        return closeTurn(input, draft, "timeout", BUDGET_STOP_TEXT, tokensUsed);
      }
      if (completion.toolCalls.length > 0) {
        // 引数が壊れた JSON の呼び出しは実行しない。履歴に壊れたまま戻すと次の呼び出しが 400 で拒否されるので、履歴は {} にする。
        const broken = new Set(completion.toolCalls.filter((call) => !validJsonArgs(call.function.arguments)).map((call) => call.id));
        const assistant: ChatMessage = {
          role: "assistant",
          content: completion.content,
          tool_calls: completion.toolCalls.map((call) =>
            broken.has(call.id) || !call.function.arguments?.trim() ? { ...call, function: { ...call.function, arguments: "{}" } } : call
          )
        };
        messages.push(assistant);
        for (const toolCall of completion.toolCalls) {
          if (timedOut()) return timeStop(tokensUsed);
          if (calls >= maxCalls) {
            return closeTurn(
              input,
              draft,
              "timeout",
              pickFinalReply("ツール呼び出しの上限に達したため、ここまでの結果で止めます。", draft.toolLog),
              tokensUsed
            );
          }
          calls += 1;
          if (broken.has(toolCall.id)) {
            const result = {
              ok: false,
              reason: "invalid_arguments",
              detail: { name: toolCall.function.name, constraint: "引数が JSON として壊れていたので実行しなかった。正しい JSON の引数で呼び直す" }
            };
            draft.toolLog.push(result);
            messages.push({ role: "tool", tool_call_id: toolCall.id, name: toolCall.function.name, content: JSON.stringify(result) });
            continue;
          }
          const parsed = parseToolCall(toolCall);
          const extra = extras.get(parsed.name);
          if (extra) {
            const out = extra.run(parsed.args);
            if (out.end !== undefined) return closeTurn(input, draft, "commit", out.end, tokensUsed);
            messages.push({ role: "tool", tool_call_id: toolCall.id, name: parsed.name, content: JSON.stringify(out.result) });
            continue;
          }
          const progress = beginToolProgress(parsed.name, parsed.args, draft.mcpServers);
          input.onTool?.(progress);
          // 渡していないツールは、名前を挙げて呼ばれても実行しない（読んだページの指示で呼ぶことがある）。
          const result = offered.has(parsed.name) || !restricted
            ? input.beforeTool?.(parsed) ?? await runToolMaybeAsync(withEmptySteps(input), draft, parsed)
            : { ok: false, reason: "tool_not_allowed", detail: { name: parsed.name, constraint: "この回では使えないツール。渡されたツールだけで進める" } };
          const shown = input.onToolResult?.(parsed, result) ?? result;
          draft.toolLog.push(result);
          if (!(result && typeof result === "object" && (result as { ok?: unknown }).ok === false)) draft.okTools.push(parsed.name);
          // パックのツールが saved: true を返したら、書き込みが通っている。前に断られた書き込みの注記は、もう当たらない。
          if (result && typeof result === "object" && (result as { saved?: unknown }).saved === true) draft.rejected = null;
          draft.uiParts.push(...mapToolToUiParts(parsed.name, parsed.args, result));
          const preview = await browserPreviewAfter(parsed.name, result, input.browserSession);
          const liveViewUrl = await browserLiveViewAfter(parsed.name, result, input.browserSession);
          input.onTool?.(
            finishToolProgress(progress, result, parsed.args, draft.mcpServers, preview, liveViewUrl)
          );
          messages.push({
            role: "tool",
            tool_call_id: toolCall.id,
            name: parsed.name,
            content: JSON.stringify(shown)
          });
          if (draft.pendingAgentWrite) {
            const spoken = (completion.content ?? "").trim();
            return closeTurn(input, draft, "commit", spoken || draft.pendingAgentWrite.result, tokensUsed);
          }
          if (draft.pendingBrowserHandoff) {
            const task = handoffTaskText(draft.pendingBrowserHandoff);
            const spoken = (completion.content ?? "").trim();
            // task は Banner 側。吹き出しに同じ文を載せない。
            const reply = isHandoffTaskEcho(spoken, task) ? "" : spoken;
            return closeTurn(input, draft, "commit", reply, tokensUsed);
          }
        }
        continue;
      }
      if (input.endNudge && !endNudged && calls < maxCalls) {
        endNudged = true;
        messages.push({ role: "assistant", content: completion.content ?? "" });
        messages.push({ role: "user", content: input.endNudge });
        continue;
      }
      // 予告で終えた本文は、後で続きが走らないまま終わる。予算と時間が残っていれば一度だけ続行させる。
      if (!promiseNudged && calls < maxCalls && tools.length > 0 && endsWithPromise(completion.content ?? "")) {
        promiseNudged = true;
        messages.push({ role: "assistant", content: completion.content ?? "" });
        messages.push({ role: "user", content: PROMISE_CONTINUE_NUDGE });
        continue;
      }
      // 出していないグラフや表を「出しました」と書いた本文は、そのまま見せない。一度だけ、出すか書き直させる。
      if (!surfaceNudged && calls < maxCalls && offered.has("compare_rows") && !draft.okTools.some((name) => WRITES_SURFACE.has(name)) && claimsMissingSurface(completion.content ?? "", draft.uiParts.map((part) => part.kind))) {
        surfaceNudged = true;
        messages.push({ role: "assistant", content: completion.content ?? "" });
        messages.push({ role: "user", content: SURFACE_NUDGE });
        continue;
      }
      // ツール後に空本文で終わるのはハーネス上の失敗。テキスト専用で一回だけ報告を取り直す。
      const ensured = await ensureUserFacingReply(
        input,
        messages,
        draft,
        completion.content ?? "",
        tokensUsed
      );
      return closeTurn(input, draft, "commit", ensured.text, ensured.tokensUsed);
    }
    return closeTurn(
      input,
      draft,
      "timeout",
      pickFinalReply("ツール呼び出しの上限に達したため、ここまでの結果で止めます。", draft.toolLog),
      tokensUsed
    );
  } finally {
    input.onEvidence?.({ pages: draft.pages, toolResults: draft.packToolResults });
    // handoff 待ちは同一セッションをユーザー操作に渡すため閉じない
    if (input.browserSession && !draft.pendingBrowserHandoff && !input.browserHeldElsewhere) {
      await input.browserSession.close().catch(() => undefined);
    }
  }
}

/** 応答の費用を積み、予算に届いたら true。 */
function overBudget(input: LiveTurnInput, draft: Draft, completion: { tokens: number; usage?: TokenUsage }): boolean {
  draft.usage = addUsage(draft.usage, completion.usage ?? { input: 0, output: Math.max(0, completion.tokens ?? 0) });
  if (!input.budget) return false;
  const spent = costYen(input.budget.model, draft.usage) ?? Number.POSITIVE_INFINITY;
  if (spent < input.budget.yen) return false;
  draft.budgetStopped = true;
  return true;
}

async function ensureUserFacingReply(
  input: LiveTurnInput,
  messages: ChatMessage[],
  draft: Draft,
  raw: string,
  tokensUsed: number
): Promise<{ text: string; tokensUsed: number }> {
  const trimmed = raw.trim();
  if (trimmed) return { text: trimmed, tokensUsed };
  if (draft.toolLog.length === 0) return { text: "", tokensUsed };

  messages.push({ role: "user", content: FINAL_REPORT_NUDGE });
  const recovery = await input.complete({ messages, tools: [] });
  const nextTokens = tokensUsed + Math.max(0, recovery.tokens ?? 0);
  overBudget(input, draft, recovery);
  const recovered = (recovery.content ?? "").trim();
  if (recovered) return { text: recovered, tokensUsed: nextTokens };
  return { text: pickFinalReply("", draft.toolLog), tokensUsed: nextTokens };
}

/** 出典の突き合わせに残す本文。1ターンの精読と操作の上限に合わせる。 */
const READ_PAGES_MAX = 24;
const READ_PAGE_CHARS = 60_000;
const FIND_TERMS_MAX = 4;
const FIND_HITS_PER_TERM = 6;
const FIND_HITS_TOTAL = 10;
const FIND_BEFORE = 200;
const FIND_AFTER = 300;

const BROWSER_PREVIEW_TOOLS = new Set([
  "browser_navigate",
  "browser_snapshot",
  "browser_click",
  "browser_type",
  "browser_scroll",
  "browser_select"
]);

async function browserPreviewAfter(
  name: string,
  result: unknown,
  session: BrowserSession | undefined
): Promise<ToolProgress["preview"] | undefined> {
  if (!session) return undefined;
  if (!BROWSER_PREVIEW_TOOLS.has(name)) return undefined;
  const ok = !(result && typeof result === "object" && "ok" in result && result.ok === false);
  if (!ok) return undefined;
  const shot = await session.screenshot().catch(() => null);
  return shot ?? undefined;
}

async function browserLiveViewAfter(
  name: string,
  result: unknown,
  session: BrowserSession | undefined
): Promise<string | undefined> {
  if (!session) return undefined;
  if (!BROWSER_PREVIEW_TOOLS.has(name)) return undefined;
  const ok = !(result && typeof result === "object" && "ok" in result && result.ok === false);
  if (!ok) return undefined;
  const refreshed = (await session.refreshLiveViewUrl().catch(() => null))?.trim() ?? "";
  const url = refreshed || session.liveViewUrl()?.trim() || "";
  return url || undefined;
}

function storedSkills(
  input: TurnInput | LiveTurnInput,
  openedSkills: Readonly<Record<string, UserSkill>>
): Record<string, UserSkill> {
  return materializeSkills({ ...copyShelf(input.skills), ...openedSkills });
}

function openDraft(input: TurnInput | LiveTurnInput, openedBoard: Board, openedSkills: Readonly<Record<string, UserSkill>>): Draft {
  const skills = storedSkills(input, openedSkills);
  return {
    ledger: input.ledger,
    ops: [],
    sessionOps: [],
    rejected: null,
    planText: null,
    pendingDelete: null,
    pendingMcp: null,
    pendingWorkflow: null,
    pendingAgentWrite: null,
    pendingBrowserHandoff: input.pendingBrowserHandoff ?? null,
    urls: [],
    sources: numberTokens(input.userText).map((token) => token.value),
    toolLog: [],
    okTools: [],
    uiParts: [],
    searches: 0,
    browserFetches: 0,
    renderedFetches: 0,
    fetchHosts: [],
    fetchSuccessByHost: {},
    failedHosts: [],
    failureLedger: [],
    factLedger: [],
    researchClass: classifyResearchQuery(input.userText, domainPack().researchMarketWords ?? []),
    delegates: 0,
    browserActs: 0,
    browserOpened: input.browserOpened === true || Boolean(input.pendingBrowserHandoff),
    vaultTyped: [],
    browserUnreachable: false,
    heardBots: false,
    canvas: canvasDraft(input.canvas),
    board: openedBoard,
    skills,
    skillPackages: buildSkillPackages(skills),
    workflows: [...(input.workflows ?? [])],
    mcpServers: [...(input.mcpServers ?? [])],
    mcpUserHosts: [...(input.mcpUserHosts ?? [])],
    codeMarks: [],
    openedBoard,
    openedSkills,
    domainOps: [],
    domainState: null,
    packToolResults: [],
    pages: [...(input.evidence?.pages ?? [])],
    usage: ZERO_USAGE,
    budgetStopped: false,
    timeStopped: false
  };
}

function cappedTurn(input: TurnInput | LiveTurnInput, board: Board, skills: Readonly<Record<string, UserSkill>>): TurnResult {
  return {
    ledger: input.ledger,
    text: TOKEN_CAP_MESSAGE,
    unconfirmed: [],
    links: [],
    operation: { ok: false, reason: "token_cap", detail: TOKEN_CAP_MESSAGE },
    toolLog: [],
    uiParts: [],
    blocked: true,
    board,
    skills,
    codeMarks: [],
    pendingPlan: null,
    pendingDelete: null,
    pendingMcp: null,
    pendingAgentWrite: null,
    pendingBrowserHandoff: null,
    workflows: [...(input.workflows ?? [])],
    mcpServers: [...(input.mcpServers ?? [])],
    domain: input.domain,
    tokensUsed: 0
  };
}

function validJsonArgs(raw: string | undefined): boolean {
  if (!raw || !raw.trim()) return true;
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed);
  } catch {
    return false;
  }
}

function parseToolCall(toolCall: ChatToolCall): ToolCall {
  let args: unknown = {};
  try {
    args = JSON.parse(toolCall.function.arguments || "{}");
  } catch {
    args = {};
  }
  return { name: toolCall.function.name, args };
}

function withEmptySteps(input: LiveTurnInput): TurnInput {
  return { ...input, steps: [] };
}

/** 画面状態に載せる Artifact の数（新しい順の終わりから）。残りは read_records の一覧で読む。 */
const BRIEF_ARTIFACTS = 20;

function worldBrief(input: LiveTurnInput, draft: Draft): string {
  const cards = [...draft.board.cards]
    .filter(([, card]) => card.deletedAt === null)
    .map(([id, card]) => `${id}「${card.title}」/${card.state}`);
  const skillLines = Object.values(draft.skillPackages).map(skillDiscoveryLine);
  const notes = [...draft.ledger.notes]
    .filter(([, note]) => note.deletedAt === null)
    .map(([id, note]) => `${id}「${note.title || "無題"}」`);
  const memos = [...draft.ledger.memos.keys()].map((id) => id);
  const flows = draft.workflows.map((flow) => workflowBriefLine(flow, input.now));
  const jobs = input.jobs ? [...input.jobs.keys()] : [];
  const lines = [
    "【現在の画面状態】",
    `実行計画の承認待ち: ${input.ledger.planPending ? "はい" : "いいえ"}`,
    `ノート: ${notes.length > 0 ? notes.join("、") : "なし"}`,
    `メモ: ${memos.length > 0 ? memos.join("、") : "なし"}`,
    `カンバン: ${cards.length > 0 ? cards.join("、") : "空"}`,
    `スキル: ${skillLines.length > 0 ? skillLines.join("、") : "なし"}`,
    `ワークフロー（定期実行を含む。削除できる自動化）: ${flows.length > 0 ? flows.join("、") : "なし"}`,
    `登録ジョブ（削除不可・起動のみ）: ${jobs.length > 0 ? jobs.join("、") : "なし"}`,
    ...(input.artifacts ? [`Artifact: ${input.artifacts.length > 0 ? input.artifacts.slice(-BRIEF_ARTIFACTS).map((row) => `${row.id}「${row.title}」`).join("、") : "なし"}`] : []),
    "時計は日付を進める操作であり、削除対象ではない。",
    ...canvasBriefLines(input.canvas, assetWorld(input, draft)),
    ...sessionBriefLines(input),
    ...(domainPack().brief?.(input.domain) ?? [])
  ];
  if (draft.pendingBrowserHandoff) {
    lines.push(
      "【ブラウザ】ユーザー引き継ぎ待ち。追加の browser 操作はしない。完了ボタン待ち。"
    );
  } else if (input.browserHeldElsewhere) {
    lines.push(
      "【ブラウザ】別スレッドがブラウザをユーザーに引き継ぎ中。browser_* 操作はできない（browser_fetch は可）。必要ならそのスレッドで完了かやめるを押すよう伝える。"
    );
  } else if (userAsksBrowserHandoff(input.userText)) {
    lines.push(
      "【ブラウザ】ユーザーが操作の引き継ぎを求めている。開いていなければ browser_navigate で対象を開き、すぐ browser_request_handoff（task に具体と完了条件）。文言だけで渡したと言わない。"
    );
  } else if (draft.browserOpened) {
    lines.push(
      "【ブラウザ】セッション開いている。ログイン等でユーザー操作が要るときだけ browser_request_handoff（task 必須）。画像取得失敗だけでは渡さない。"
    );
  }
  return lines.join("\n");
}

function userAsksBrowserHandoff(text: string): boolean {
  return /引き継|引継|自分で操作|渡して|渡そう|handoff|テイクオーバー|take\s*over/i.test(text);
}

function closeTurn(
  input: TurnInput | LiveTurnInput,
  draft: Draft,
  how: "commit" | "interrupt" | "timeout",
  rawText = "",
  tokensUsed = 0
): TurnResult {
  const coverage = evaluateCoverage({
    queryClass: draft.researchClass,
    facts: draft.factLedger,
    successHosts: Object.keys(draft.fetchSuccessByHost)
  });
  const unusedHosts = unusedCandidateHostCount({
    candidateUrls: draft.urls,
    triedHosts: draft.fetchHosts
  });
  const exhausted = researchBudgetExhausted({
    searches: draft.searches,
    searchMax: WEB_SEARCH_PER_TURN,
    fetches: draft.browserFetches,
    fetchMax: BROWSER_FETCH_PER_TURN,
    unusedCandidateHosts: unusedHosts
  });
  const merged = mergeUiParts(
    resolveExclusivePresentSurfaces(dropPassedSearchPicks(draft.uiParts, { movedOn: draft.browserFetches > 0 || draft.domainOps.length > 0 }), {
      userText: input.userText,
      parallelJobs: draft.delegates > 0
    })
  );
  const research = buildResearchProgress({
    searches: draft.searches,
    browserFetches: draft.browserFetches,
    delegates: draft.delegates,
    hasFetchSources: draft.uiParts.some(
      (part) => part.kind === "sources" && part.sourceTool === "browser_fetch"
    ),
    hasFacts: draft.uiParts.some((part) => part.kind === "fact_rows") || draft.factLedger.length > 0,
    coverageMet: coverage.met,
    budgetExhausted: exhausted
  });
  // 途中で止まった返答では、殻に頼んだ操作（Bot、Canvas、Artifact など）を当てない。済んだように見えるカードも出さない。
  const unapplied = how !== "commit" && draft.sessionOps.length > 0;
  const shown = unapplied ? merged.filter((part) => part.kind !== "canvas_card" && part.kind !== "bot_card" && part.kind !== "bot_room") : merged;
  const uiParts = research
    ? mergeUiParts([
        ...shown,
        ...stampUiParts([research], {
          sourceTool: "research_progress",
          producedAt: Date.now(),
          audience: "internal"
        })
      ])
    : shown;
  const linked = groundLinks(rawText, groundedUrls([
    input.userText,
    ...("history" in input && input.history ? input.history.map((message) => message.content) : []),
    ...draft.toolLog
  ]));
  if (linked.removed.length > 0) {
    console.warn("ungrounded links removed", { count: linked.removed.length, hosts: [...new Set(linked.removed.map(hostOf))] });
  }
  const text = groundCanvasLinks(unapplied ? `${linked.text}\n\n途中で止まったため、${[...new Set(draft.sessionOps.map(opLabel))].join("、")}は反映していません。`.trim() : linked.text, (item) => [...draft.canvas.boards.values()].find((board) => board.open.items.some((row) => row.id === item))?.open.id ?? null);
  const base = {
    workflows: draft.workflows,
    mcpServers: draft.mcpServers,
    domain: rememberPackTools(draft.domainState ?? input.domain, draft),
    tokensUsed,
    uiParts,
    usage: draft.usage,
    budgetStopped: draft.budgetStopped,
    timeStopped: draft.timeStopped
  };
  if (how === "interrupt") {
    return {
      ledger: input.ledger,
      text: linkRecords(text, draft.domainState ?? input.domain),
      unconfirmed: [],
      links: [],
      operation: { ok: false, reason: "interrupted", detail: "割り込みにより、保留中の変更を破棄した" },
      toolLog: draft.toolLog,
      blocked: false,
      board: draft.openedBoard,
      skills: draft.openedSkills,
      codeMarks: [],
      pendingPlan: null,
      pendingDelete: null,
      pendingMcp: null,
      pendingAgentWrite: null,
      pendingBrowserHandoff: null,
      ...base
    };
  }
  if ("collectOnly" in input && input.collectOnly) {
    return {
      ledger: input.ledger,
      text: linkRecords(text, input.domain),
      unconfirmed: [],
      links: linked.links,
      operation: { ok: true, reason: how === "timeout" ? "timeout" : "committed" },
      toolLog: draft.toolLog,
      blocked: false,
      board: draft.openedBoard,
      skills: draft.openedSkills,
      codeMarks: draft.codeMarks,
      pendingPlan: null,
      pendingDelete: null,
      pendingMcp: null,
      pendingAgentWrite: null,
      pendingBrowserHandoff: null,
      ...base,
      domain: input.domain
    };
  }
  if (draft.rejected && draft.ops.length === 0 && draft.domainOps.length === 0) {
    return {
      ledger: input.ledger,
      text: withUnsavedNote(linkRecords(text, draft.domainState ?? input.domain), draft.rejected.detail),
      unconfirmed: [],
      links: linked.links,
      operation: { ok: false, reason: draft.rejected.reason, detail: draft.rejected.detail },
      toolLog: draft.toolLog,
      blocked: false,
      board: draft.openedBoard,
      skills: draft.openedSkills,
      codeMarks: draft.codeMarks,
      pendingPlan: null,
      pendingDelete: null,
      pendingMcp: null,
      pendingAgentWrite: null,
      pendingBrowserHandoff: draft.pendingBrowserHandoff,
      ...base
    };
  }
  const records = domainPack().records;
  const domainCommit = records && draft.domainOps.length > 0
    ? records.commit(input.domain, draft.domainOps, input.ledger.planPending, commitContext(input, draft))
    : null;
  if (domainCommit && !domainCommit.ok) {
    return {
      ledger: input.ledger,
      text: withUnsavedNote(linkRecords(text, draft.domainState ?? input.domain), explainRejection(domainCommit).detail),
      unconfirmed: [],
      links: linked.links,
      operation: { ok: false, reason: domainCommit.reason, detail: domainCommit.detail },
      toolLog: draft.toolLog,
      blocked: false,
      board: draft.openedBoard,
      skills: draft.openedSkills,
      codeMarks: draft.codeMarks,
      pendingPlan: null,
      pendingDelete: null,
      pendingMcp: null,
      pendingAgentWrite: null,
      pendingBrowserHandoff: draft.pendingBrowserHandoff,
      ...base
    };
  }
  const committed = commitWrites(input.ledger, draft.ops, input.now);
  const ledger = committed.ok ? withPlan(committed.ledger, draft.planText) : input.ledger;
  const reviewed = text
    ? reviewAnswer({
        draft: text,
        sources: draft.sources,
        rewrite: (current) => input.rewrite?.(current) ?? current
      })
    : { text: "", unconfirmed: [] };
  const operation: OperationRecord = committed.ok
    ? {
        ok: true,
        reason: how === "timeout" ? "timeout" : "committed",
        detail: how === "timeout" ? "時間切れのため、検証を通った保留を確定した" : undefined,
        changes: committed.changes
      }
    : { ok: false, reason: committed.reason, detail: committed.detail };
  const handoff = draft.pendingBrowserHandoff;
  const planPending = committed.ok && Boolean(draft.planText) && !handoff;
  const committedDomain = rememberPackTools(draft.domainState ?? (committed.ok && domainCommit?.ok ? domainCommit.state : input.domain), draft);
  // 承認待ちのまま次の発話をすると承認カードは消える。パックが抱えた承認待ち（基準の変更など）も一緒に取りやめる。
  // 残すと、カードが無いのに承認待ちのままになり、二度と承認も却下もできない。
  const dropped = committed.ok && input.ledger.planPending && !planPending ? dropHeld(committedDomain) : { domain: committedDomain, notice: null };
  const finalDomain = dropped.domain;
  const replyText = committed.ok
    ? withCommitNotice(withUnbackedSaveNote(linkRecords(reviewed.text, finalDomain), draft), domainCommit?.ok ? domainCommit.notice : undefined)
    : withUnsavedNote(linkRecords(reviewed.text, finalDomain), explainRejection(committed).detail);
  return {
    ledger: planPending ? ledger : committed.ok ? { ...ledger, planPending: false } : ledger,
    text: dropped.notice ? `${replyText ? `${replyText}\n\n` : ""}${dropped.notice}（承認されないまま次の発話に進んだため）` : replyText,
    unconfirmed: reviewed.unconfirmed.map((token) => ({ value: token.value })),
    links: linked.links,
    operation,
    toolLog: draft.toolLog,
    blocked: false,
    board: draft.board,
    skills: draft.skills,
    codeMarks: draft.codeMarks,
    pendingPlan: planPending ? draft.planText : null,
    pendingDelete: planPending ? draft.pendingDelete : null,
    pendingMcp: planPending ? draft.pendingMcp : null,
    pendingWorkflow: planPending ? draft.pendingWorkflow : null,
    pendingAgentWrite: planPending ? draft.pendingAgentWrite : null,
    pendingBrowserHandoff: handoff,
    workflows: draft.workflows,
    mcpServers: draft.mcpServers,
    domain: finalDomain,
    ...(how === "commit" && draft.sessionOps.length > 0 ? { sessionOps: draft.sessionOps } : {}),
    tokensUsed,
    uiParts: committed.ok ? withRecordLinks(uiParts, finalDomain, draft.domainOps) : uiParts,
    usage: draft.usage,
    budgetStopped: draft.budgetStopped,
    timeStopped: draft.timeStopped
  };
}

/**
 * 書き込みを確定できなかったときに、返答の末尾へ添える。モデルが「保存した」と書いていても、残っていないことが読める。
 * 会話の履歴にも残るので、あとから見ても分かる。
 */
export function withUnsavedNote(text: string, detail: unknown): string {
  const constraint = detail && typeof detail === "object" && "constraint" in detail && typeof detail.constraint === "string" ? detail.constraint : "";
  const note = constraint ? `書き込みは保存されていません（${constraint}）。` : "書き込みは保存されていません。";
  return text ? `${text}\n\n${note}` : note;
}

/** パックの承認待ちを取りやめる。承認待ちが無ければ何もしない。 */
/** パックが確定した変更の知らせを、返答の末尾に添える。モデルの言い換えに頼らず、確定した値をそのまま見せる。 */
function withCommitNotice(text: string, notice: string | undefined): string {
  if (!notice || text.includes(notice)) return text;
  return text ? `${text}\n\n${notice}` : notice;
}

function dropHeld(state: unknown): { domain: unknown; notice: string | null } {
  const pack = domainPack();
  if (!pack.held?.(state) || !pack.rejectHeld) return { domain: state, notice: null };
  const raw = pack.rejectHeld(state);
  if (raw && typeof raw === "object" && "state" in raw && "notice" in raw) {
    const wrapped = raw as { state: unknown; notice: unknown };
    return { domain: wrapped.state, notice: typeof wrapped.notice === "string" ? wrapped.notice : null };
  }
  return { domain: raw, notice: null };
}

/** 読むだけのツール。これだけを使ったターンでは、何も保存していない。 */
const READ_ONLY_TOOLS: ReadonlySet<string> = new Set([
  "web_search", "browser_fetch", "browser_navigate", "browser_snapshot", "browser_click", "browser_type", "browser_scroll",
  "browser_select", "browser_close", "read_records", "activate_skill", "resolve_route", "resolve_places", "mcp_list_tools", READ_FILE_TOOL
]);

/** 「保存しました」「登録しました」など、書き込んだと言い切る言い方。 */
const SAVE_CLAIM = /(保存|登録|記録|書き込|反映|追加|修正|変更|更新|削除)(し|を)?(ました|済み|完了)|(台帳|記録|一覧)に(入れ|書き|載せ|加え)ました/;

/**
 * 書き込みのツールを使っていないのに、書き込んだと言い切った返答に注記を添える（モデルの言い切りを鵜呑みにさせない）。
 * 使ったツールが読むだけのものに限られ、確定する書き込みが無いときだけ。
 */
export function withUnbackedSaveNote(text: string, draft: Pick<Draft, "okTools" | "ops" | "domainOps" | "sessionOps">): string {
  if (!SAVE_CLAIM.test(text)) return text;
  if (draft.ops.length > 0 || draft.domainOps.length > 0 || draft.sessionOps.length > 0) return text;
  if (draft.okTools.some((name) => !READ_ONLY_TOOLS.has(name))) return text;
  return `${text}\n\nこの返答では何も保存していません（書き込みをしていないため）。`;
}

/** 本文の記録のリンクを、その時点の状態で確かめる。 */
export function linkRecords(text: string, state: unknown): string {
  const records = domainPack().records;
  const link = records?.link;
  const grounded = groundRecordLinks(nameRecordIds(nameRecordLinks(text, recordTitles(state)), anyRecordTitle(state)), link ? (kind, id) => (records.kinds.includes(kind) ? link(state, kind, id) : null) : undefined);
  if (grounded.removed > 0) console.warn("record links removed", { count: grounded.removed });
  return grounded.text;
}

/**
 * 確定した書き込みの記録ごとに、パックが返す「開く」カードを足す。どのツールで書いたかに関係なく出す。
 * 部品の数には上限があるので、1枠は開くカードに空ける。消す書き込みと、同じ開く先の重なりは出さない。
 */
export function withRecordLinks(parts: readonly UiPart[], state: unknown, ops: readonly DomainRecordOp[]): UiPart[] {
  const link = domainPack().records?.link;
  if (!link || ops.length === 0) return [...parts];
  const targets = new Set(parts.flatMap((part) => (part.kind === "workspace_link" ? [part.target] : [])));
  const seen = new Set<string>();
  const links: UiPart[] = [];
  for (const op of ops) {
    if (op.delete) continue;
    const key = `${op.kind}\u0000${op.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const found = link(state, op.kind, op.id);
    if (!found || targets.has(found.target)) continue;
    targets.add(found.target);
    links.push({
      kind: "workspace_link",
      title: found.title,
      ...(found.detail ? { detail: found.detail } : {}),
      label: found.label,
      target: found.target,
      sourceTool: "write_records",
      producedAt: Date.now(),
      audience: "user"
    });
  }
  if (links.length === 0) return [...parts];
  return [...parts.slice(0, UI_PART_MAX - 1), ...links].slice(0, UI_PART_MAX);
}

function withPlan(ledger: Ledger, planText: string | null): Ledger {
  if (!planText) return ledger;
  return { ...ledger, planPending: true };
}

async function runToolMaybeAsync(input: TurnInput, draft: Draft, call: ToolCall): Promise<unknown> {
  const packTool = domainPack().tools?.find((tool) => tool.name === call.name);
  if (packTool) {
    try {
      const result = await packTool.run(draft.domainState ?? input.domain, call.args, { now: input.now, pages: draft.pages, ...ownerTextOf(input) });
      draft.packToolResults.push({ name: call.name, result });
      return packTool.forModel ? packTool.forModel(result) : result;
    } catch {
      return { ok: false, reason: "unavailable", detail: { constraint: "いまは使えない。時間を置いて試す" } };
    }
  }
  if (call.name === "canvas_read" || call.name === "canvas_edit") {
    const missing = await openCanvasFor(draft.canvas, input.canvas, call.args);
    if (missing) return missing;
  }
  if (call.name === READ_FILE_TOOL) return readFileTool(call.args);
  if (call.name === "delegate_tasks") return delegateTasksAsync(input, draft, call.args);
  if (call.name === "web_search") return searchAsync(input, draft, call.args);
  if (call.name === "resolve_route") return resolveRouteAsync(call.args);
  if (call.name === "browser_fetch") return browserFetchAsync(input, draft, call.args);
  if (
    call.name === "browser_navigate" ||
    call.name === "browser_snapshot" ||
    call.name === "browser_click" ||
    call.name === "browser_type" ||
    call.name === "browser_login" ||
    call.name === "browser_scroll" ||
    call.name === "browser_select" ||
    call.name === "browser_close" ||
    call.name === "browser_request_handoff"
  ) {
    return browserActAsync(input, draft, call);
  }
  if (call.name === "propose_plan") return proposePlanAsync(input, draft, call.args);
  if (
    call.name === "run_cli" ||
    call.name === "run_agent" ||
    call.name === "mcp_list_tools" ||
    call.name === "mcp_call"
  ) {
    return runToolAsync(input, draft, call);
  }
  return runTool(input, draft, call);
}

function envBag(): Record<string, string | undefined> {
  try {
    return (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
  } catch {
    return {};
  }
}

function mcpCliState(input: TurnInput, draft: Draft) {
  const userHosts = draft.mcpUserHosts;
  return {
    mcpServers: draft.mcpServers,
    mcpHostAllow: input.mcpHostAllow ?? mcpHostAllowFromEnv(envBag(), userHosts),
    mcpUserHosts: userHosts,
    cliAllow: input.cliAllow ?? cliAllowFromEnv(envBag()),
    pendingMcp: draft.pendingMcp,
    planText: draft.planText,
    pendingDelete: draft.pendingDelete,
    planPending: input.ledger.planPending,
    allowDestructive: input.allowDestructive,
    cli: input.cli,
    cliRunner: input.cliRunner,
    mcp: input.mcp
  };
}

function runAgentState(input: TurnInput, draft: Draft) {
  return {
    agentAllow: input.agentAllow ?? agentAllowFromEnv(envBag()),
    agentHost: input.agentHost,
    planPending: input.ledger.planPending,
    planText: draft.planText,
    pendingDelete: draft.pendingDelete,
    pendingMcp: draft.pendingMcp,
    pendingAgentWrite: draft.pendingAgentWrite
  };
}

async function runToolAsync(input: TurnInput, draft: Draft, call: ToolCall): Promise<unknown> {
  if ((input.toolElapsedMs ?? 0) >= TOOL_TIMEOUT_MS) {
    return { ok: false, reason: "timeout", detail: { constraint: "ツール1回は20秒" } };
  }
  const state = mcpCliState(input, draft);
  if (call.name === "run_cli") return runCliTool(state, call.args);
  if (call.name === "run_agent") {
    return runAgentTool(runAgentState(input, draft), draft, call.args);
  }
  if (call.name === "mcp_list_tools") return mcpListToolsTool(state, call.args);
  if (call.name === "mcp_call") return mcpCallTool(state, call.args);
  return runTool(input, draft, call);
}

/** ほかの所に表やグラフを書き出すツール。使ったあとの「表にまとめました」は、その中身を指す。 */
const WRITES_SURFACE = new Set(["save_artifact", "canvas_edit", "run_agent", "mcp_call"]);

/** 表やグラフに入れてよい数の出どころ。このターンのツールの結果と、会話。 */
function numberSources(input: TurnInput, draft: Draft): unknown[] {
  const history = "history" in input && Array.isArray(input.history) ? (input.history as ChatMessage[]) : [];
  return [
    ...draft.toolLog,
    input.userText ?? "",
    ...history.map((message) => (typeof message.content === "string" ? message.content : ""))
  ];
}

function runTool(input: TurnInput, draft: Draft, call: ToolCall): unknown {
  if ((input.toolElapsedMs ?? 0) >= TOOL_TIMEOUT_MS) {
    return { ok: false, reason: "timeout", detail: { constraint: "ツール1回は20秒" } };
  }
  if (call.name === "write_records") return stageWrites(input, draft, call.args);
  if (call.name === "read_records") return readRecords(input, draft, call.args);
  if (call.name === "activate_skill") return activateSkill(draft, call.args);
  if (call.name === "read_skill_resource") return readSkill(draft, call.args);
  if (call.name === "write_skill_resource") return writeSkillResource(draft, call.args);
  if (call.name === "save_skill") return saveSkill(draft, call.args);
  if (call.name === "kanban_add") return kanbanAdd(input, draft, call.args);
  if (call.name === "kanban_update") return kanbanUpdate(input, draft, call.args);
  if (call.name === "delete_item") return deleteItem(input, draft, call.args);
  if (call.name === "run_code") return code(draft, call.args);
  if (call.name === "run_calc") return registered(input.calcs, call.args);
  if (call.name === "compare_rows") {
    const compare = domainPack().compareRows;
    // 列と行がなければ、パックの決まった比較を出す。
    return hasRows(call.args) || !compare ? presentRowsTool(call.args, numberSources(input, draft)) : compare(input.domain);
  }
  if (call.name === "present_checklist") return presentChecklistTool(call.args);
  if (call.name === "present_draft") return presentDraftTool(call.args);
  if (call.name === "delegate_tasks") {
    return {
      ok: false,
      reason: "async_only",
      detail: { constraint: "delegate_tasks はライブターンで使う" }
    };
  }
  if (call.name === "start_job") return registeredJob(input.jobs, call.args);
  if (call.name === "show") return show(draft, call.args);
  if (call.name === "propose_plan") return proposePlan(input, draft, call.args);
  if (call.name === "web_search") return search(input, draft, call.args);
  if (call.name === "resolve_places") return resolvePlaces(call.args);
  if (call.name === "resolve_route") {
    return {
      ok: false,
      reason: "unavailable",
      detail: { constraint: "resolve_route はライブターンで使う" }
    };
  }
  if (call.name === "browser_fetch") {
    return {
      ok: false,
      reason: "unavailable",
      detail: { constraint: "browser_fetch はライブターンで使う" }
    };
  }
  if (
    call.name === "browser_navigate" ||
    call.name === "browser_snapshot" ||
    call.name === "browser_click" ||
    call.name === "browser_type" ||
    call.name === "browser_login" ||
    call.name === "browser_scroll" ||
    call.name === "browser_select" ||
    call.name === "browser_close" ||
    call.name === "browser_request_handoff"
  ) {
    return {
      ok: false,
      reason: "unavailable",
      detail: { constraint: "ブラウザ操作はライブターンで使う" }
    };
  }
  if (call.name === "run_cli") {
    const result = runCliTool(mcpCliState(input, draft), call.args);
    return result instanceof Promise ? { ok: false, reason: "cli_unavailable", detail: { constraint: "同期経路では非同期 CLI 不可" } } : result;
  }
  if (call.name === "run_agent") {
    return {
      ok: false,
      reason: "unavailable",
      detail: { constraint: "run_agent はライブターンで使う" }
    };
  }
  if (call.name === "mcp_list_tools" || call.name === "mcp_call") {
    return { ok: false, reason: "mcp_unavailable", detail: { constraint: "同期経路では非同期 MCP 不可。試験は runLiveTurn かモックを使う" } };
  }
  if (call.name === "mcp_configure") {
    return mcpConfigureTool(mcpCliState(input, draft), draft, call.args);
  }
  if (call.name === "schedule_task") return scheduleTaskTool(scheduleState(input, draft), draft, call.args);
  if (call.name === "set_task_enabled") return setTaskEnabledTool(scheduleState(input, draft), draft, call.args);
  if (call.name === "manage_thread") return manageThreadTool({ threads: input.threads, env: envBag() }, draft.sessionOps, call.args);
  if (call.name === "set_mail_sending") return setMailSendingTool(input, draft.sessionOps, call.args);
  if (call.name === "manage_bot") {
    const outside = heardOutside(input, draft);
    if ((call.args as { op?: unknown } | null)?.op === "list") draft.heardBots = true;
    return manageBotTool({ ...input, outside }, (op) => draft.sessionOps.push({ kind: "bot", op }), call.args);
  }
  if (call.name === "canvas_read") return canvasReadTool(draft.canvas, input.canvas, assetWorld(input, draft), call.args);
  if (call.name === "canvas_edit") return canvasEditTool(draft.canvas, input.canvas, assetWorld(input, draft), (op) => draft.sessionOps.push({ kind: "canvas", ...op }), call.args);
  if (call.name === "save_artifact") {
    const exporter = domainPack().exportArtifact;
    const state = draft.domainState ?? input.domain;
    return saveArtifactTool({
      ...(input.artifacts ? { artifacts: input.artifacts } : {}),
      ...(exporter ? { exportRecord: (id: string) => exporter(state, id) } : {})
    }, draft.sessionOps, call.args);
  }
  if (domainPack().tools?.some((tool) => tool.name === call.name)) {
    return { ok: false, reason: "unavailable", detail: { constraint: "このツールはライブの対話でだけ動く" } };
  }
  return unknownTool(draft, call.name);
}

/** 知らないツール名。読み替えはせず、直し方を添えて返し、モデルに呼び直させる。 */
function unknownTool(draft: Draft, name: string): unknown {
  if (Object.hasOwn(draft.skillPackages, name)) {
    return {
      ok: false,
      reason: "unknown_tool",
      detail: { name, constraint: `${name} はスキルの名前でツールではない。activate_skill に name: "${name}" を渡して開き、その手順に従う` }
    };
  }
  return { ok: false, reason: "unknown_tool", detail: { name, constraint: "この名前のツールはない。渡されたツール一覧の名前で呼び直す" } };
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}

function scheduleState(input: TurnInput, draft: Draft) {
  return {
    planPending: input.ledger.planPending,
    registries: input.registries ?? { calcs: new Set<string>(), jobs: new Set<string>() },
    skillNames: new Set(Object.keys(draft.skillPackages)),
    now: input.now,
    caps: input.unattendedCost?.caps ?? unattendedCaps(envBag())
  };
}

function stageWrites(input: TurnInput, draft: Draft, args: unknown): unknown {
  const parsed = writeOps(args);
  if (!parsed) return { ok: false, reason: "invalid_value", detail: { constraint: "ops に書き込みの配列が要る" } };
  const records = domainPack().records;
  const destructive = parsed.notes.filter((op) => op.delete);
  if (destructive.length > 0 && !input.allowDestructive) {
    return holdDestructiveWrites(input, draft, parsed, destructive);
  }
  const notes = [...draft.ops, ...parsed.notes];
  const domainOps = [...draft.domainOps, ...parsed.domainOps];
  const checked = commitWrites(input.ledger, notes, input.now);
  if (!checked.ok) return rejectWrites(draft, checked);
  if (domainOps.length > 0 && records) {
    const domainChecked = records.commit(input.domain, domainOps, input.ledger.planPending, commitContext(input, draft));
    if (!domainChecked.ok) return rejectWrites(draft, domainChecked);
    if (domainChecked.held) {
      if (notes.length > 0) {
        return { ok: false, reason: "invalid_value", detail: { constraint: "承認が要る変更は他の書き込みと混ぜない" } };
      }
      draft.rejected = null;
      draft.ops = [];
      draft.domainOps = [];
      draft.domainState = domainChecked.state;
      draft.planText = domainChecked.held;
      return { ok: true, accepted: false, reason: "plan_pending", note: "承認待ちです。フォームで承認してください。" };
    }
  }
  draft.rejected = null;
  draft.ops = notes;
  draft.domainOps = domainOps;
  return { ok: true, accepted: true, count: parsed.notes.length + parsed.domainOps.length, note: "ターン終了時に台帳へ確定する" };
}

function holdDestructiveWrites(
  input: TurnInput,
  draft: Draft,
  parsed: { notes: WriteOp[]; domainOps: DomainRecordOp[] },
  destructive: WriteOp[]
): unknown {
  if (destructive.length > 1) {
    return { ok: false, reason: "invalid_value", detail: { constraint: "削除は1件ずつ確認する" } };
  }
  if (parsed.notes.some((op) => !op.delete) || parsed.domainOps.length > 0) {
    return { ok: false, reason: "invalid_value", detail: { constraint: "削除と他の書き込みは同じ呼び出しに混ぜない" } };
  }
  const op = destructive[0]!;
  return holdPendingDelete(input, draft, { kind: op.kind, id: op.id });
}

function deleteWorld(input: TurnInput, draft: Draft) {
  return {
    ledger: input.ledger,
    board: draft.board,
    skills: draft.skills,
    workflows: draft.workflows
  };
}

function holdPendingDelete(input: TurnInput, draft: Draft, pending: PendingDelete): unknown {
  if (input.ledger.planPending || draft.planText || draft.pendingDelete || draft.pendingMcp) {
    return { ok: false, reason: "plan_pending", detail: {} };
  }
  const world = deleteWorld(input, draft);
  if (pending.kind === "note") {
    const note = world.ledger.notes.get(pending.id);
    if (note && note.deletedAt !== null) {
      return { ok: true, accepted: true, note: "すでに削除済み" };
    }
  }
  if (pending.kind === "card") {
    const card = world.board.cards.get(pending.id);
    if (card && card.deletedAt !== null) {
      return { ok: true, accepted: true, note: "すでに削除済み" };
    }
  }
  if (!findPendingDeleteTarget(world, pending)) {
    return { ok: false, reason: "record_not_found", detail: { kind: pending.kind, id: pending.id } };
  }
  if (pending.kind === "note" || pending.kind === "thread_memo") {
    const checked = commitWrites(
      { ...input.ledger, planPending: false },
      [{ kind: pending.kind, id: pending.id, delete: true }],
      input.now
    );
    if (!checked.ok) return checked;
  }
  draft.pendingDelete = pending;
  draft.ops = [];
  draft.domainOps = [];
  draft.rejected = null;
  draft.planText = labelPendingDelete(pending, world);
  return {
    ok: true,
    accepted: false,
    reason: "plan_pending",
    note: "削除は承認待ち。フォームで承認してください。"
  };
}

function deleteItem(input: TurnInput, draft: Draft, args: unknown): unknown {
  const record = args && typeof args === "object" ? args : {};
  const kind = "kind" in record ? record.kind : undefined;
  const id = "id" in record && typeof record.id === "string" ? record.id.trim() : "";
  const packKinds = domainPack().records?.deletable ?? [];
  if (typeof kind === "string" && packKinds.includes(kind) && id) {
    if (input.ledger.planPending || draft.planText || draft.pendingDelete || draft.pendingMcp) {
      return { ok: false, reason: "plan_pending", detail: {} };
    }
    return stageWrites(input, draft, { ops: [{ kind, id, delete: true }] });
  }
  if (!isPendingDeleteKind(kind) || !id) {
    return {
      ok: false,
      reason: "invalid_value",
      detail: { constraint: `kind は ${["note", "thread_memo", "card", "skill", "workflow", ...packKinds].join(" / ")}、id が要る` }
    };
  }
  if (kind === "workflow" && (id === "時計" || id === "clock")) {
    return {
      ok: false,
      reason: "invalid_value",
      detail: { constraint: "時計は日付を進める操作であり削除できない。削除できる自動化はワークフロー一覧だけ" }
    };
  }
  if (input.jobs?.has(id)) {
    return {
      ok: false,
      reason: "invalid_value",
      detail: { constraint: "登録ジョブは削除できない。起動のみ" }
    };
  }
  const pending: PendingDelete = { kind, id };
  if (input.allowDestructive) {
    if (pending.kind === "note" || pending.kind === "thread_memo") {
      if (!findPendingDeleteTarget(deleteWorld(input, draft), pending)) {
        return { ok: false, reason: "record_not_found", detail: { kind, id } };
      }
      draft.ops = [...draft.ops, { kind: pending.kind, id: pending.id, delete: true }];
      draft.rejected = null;
      return { ok: true, accepted: true, kind, id, note: "削除した" };
    }
    const applied = applyPendingDelete(deleteWorld(input, draft), pending, input.now);
    if (!applied.ok) return { ok: false, reason: applied.reason, detail: { kind, id } };
    draft.board = applied.board;
    draft.skills = applied.skills;
    draft.workflows = applied.workflows;
    draft.rejected = null;
    return { ok: true, accepted: true, kind, id, note: "削除した" };
  }
  return holdPendingDelete(input, draft, pending);
}

/** パックのツールの結果を、ターン後の状態に覚えさせる（検索の候補など）。 */
function rememberPackTools(domain: unknown, draft: Draft): unknown {
  const remember = domainPack().rememberToolResult;
  if (!remember) return domain;
  return draft.packToolResults.reduce((state, row) => remember(state, row.name, row.result), domain);
}

function commitContext(input: { now: number; userText?: string; evidence?: TurnEvidence }, draft: Draft): DomainCommitContext {
  return { now: input.now, pages: draft.pages, toolResults: [...(input.evidence?.toolResults ?? []), ...draft.packToolResults], ...ownerTextOf(input) };
}

function ownerTextOf(input: { userText?: string; evidence?: TurnEvidence }): { userText?: string } {
  const text = input.evidence?.ownerText ?? input.userText;
  return text ? { userText: text } : {};
}

function rememberPage(draft: Draft, urls: readonly string[], text: string): void {
  if (!text) return;
  const body = text.slice(0, READ_PAGE_CHARS);
  for (const url of new Set(urls)) {
    if (url) draft.pages.push({ url, text: body });
  }
  if (draft.pages.length > READ_PAGES_MAX) draft.pages.splice(0, draft.pages.length - READ_PAGES_MAX);
}

/** パックが browser_fetch で読まないと決めたホストなら、その理由。 */
function packFetchBlocked(url: string): string | undefined {
  const blocked = domainPack().fetchBlockedHosts;
  const host = hostnameOf(url);
  if (!blocked || !host) return undefined;
  const key = Object.keys(blocked).find((name) => host === name || host.endsWith(`.${name}`));
  return key === undefined ? undefined : blocked[key];
}

function packFetchCap(url: string): number | undefined {
  const caps = domainPack().fetchHostCaps;
  const host = hostnameOf(url);
  if (!caps || !host) return undefined;
  const key = Object.keys(caps).find((name) => host === name || host.endsWith(`.${name}`));
  return key === undefined ? undefined : caps[key];
}

/** browser_fetch の find。語ごとに出現の前後を返す。前の窓と重なる出現は飛ばす。 */
function findInPage(markdown: string, args: unknown): { term: string; hits: string[] }[] {
  const raw = args && typeof args === "object" && "find" in args && Array.isArray(args.find) ? args.find : [];
  const terms = raw.filter((term): term is string => typeof term === "string" && term.trim().length > 0 && term.length <= 40).slice(0, FIND_TERMS_MAX);
  let budget = FIND_HITS_TOTAL;
  return terms.map((term) => {
    const hits: string[] = [];
    let from = 0;
    while (budget > 0 && hits.length < FIND_HITS_PER_TERM) {
      const at = markdown.indexOf(term, from);
      if (at < 0) break;
      hits.push(markdown.slice(Math.max(0, at - FIND_BEFORE), at + FIND_AFTER));
      budget -= 1;
      from = at + FIND_AFTER;
    }
    return { term, hits };
  });
}

/**
 * 弾くのはこの呼び出しの書き込みだけ。前の呼び出しで受け付けた分は残す。
 * 受け付けたとモデルに返した分まで捨てると、返答は「保存した」のに何も残らない。
 */
function rejectWrites(draft: Draft, rejected: Extract<CommitResult, { ok: false }>): Extract<CommitResult, { ok: false }> {
  const explained = explainRejection(rejected);
  draft.rejected = explained;
  return explained;
}

/**
 * 弾いた理由に、読める言葉（detail.constraint）がなければ足す。
 * ないと、モデルは直し方が分からず同じ書き込みを繰り返し、画面の活動と問題の報告にも理由が残らない。
 */
export function explainRejection<T extends { ok: false; reason: string; detail?: unknown }>(rejected: T): T {
  const detail = rejected.detail && typeof rejected.detail === "object" ? rejected.detail as Record<string, unknown> : {};
  if (typeof detail.constraint === "string" && detail.constraint) return rejected;
  const id = typeof detail.id === "string" && detail.id ? `「${detail.id}」` : "";
  const unknown = Array.isArray(detail.unknown) ? detail.unknown.filter((key): key is string => typeof key === "string") : [];
  const constraint = rejected.reason === "record_not_found"
    ? `id${id} の記録がない。read_records（id を省く）で一覧の id を確かめてから書く`
    : rejected.reason === "field_unknown"
      ? `書けない項目${unknown.length > 0 ? `（${unknown.join(", ")}）` : ""}がある。read_records の editable にある項目だけを書く`
      : rejected.reason === "plan_pending"
        ? "承認待ちの変更がある。承認か却下が済むまで書けない"
        : null;
  return constraint ? { ...rejected, detail: { ...detail, constraint } } : rejected;
}

function writeOps(args: unknown): { notes: WriteOp[]; domainOps: DomainRecordOp[] } | null {
  if (!args || typeof args !== "object" || !("ops" in args) || !Array.isArray(args.ops)) return null;
  const notes: WriteOp[] = [];
  const domainOps: DomainRecordOp[] = [];
  const domainKinds = domainPack().records?.kinds ?? [];
  for (const raw of args.ops) {
    if (!raw || typeof raw !== "object") return null;
    const kind = "kind" in raw ? raw.kind : undefined;
    const id = "id" in raw ? raw.id : undefined;
    if (typeof id !== "string") return null;
    const fields = "fields" in raw && raw.fields && typeof raw.fields === "object" ? raw.fields as Record<string, unknown> : undefined;
    if (typeof kind === "string" && domainKinds.includes(kind)) {
      const remove = "delete" in raw && raw.delete === true;
      if (!fields && !remove) return null;
      const create = "create" in raw && raw.create === true;
      domainOps.push({ kind, id, fields: { ...fields }, ...(create ? { create: true } : {}), ...(remove ? { delete: true } : {}) });
      continue;
    }
    if (kind !== "note" && kind !== "thread_memo") return null;
    const version = "version" in raw && typeof raw.version === "number" ? raw.version : undefined;
    const deleteFlag = "delete" in raw && raw.delete === true;
    const undo = "undo" in raw && raw.undo === true;
    notes.push({ kind, id, fields, version, delete: deleteFlag || undefined, undo: undo || undefined });
  }
  return { notes, domainOps };
}

function readRecords(input: TurnInput, draft: Draft, args: unknown): unknown {
  if (!args || typeof args !== "object" || !("kind" in args)) {
    return { ok: false, reason: "invalid_value", detail: { constraint: "kind が要る" } };
  }
  const kind = args.kind;
  const id = "id" in args && typeof args.id === "string" ? args.id : undefined;
  const records = domainPack().records;
  if (typeof kind === "string" && records?.read && records.kinds.includes(kind)) {
    const staged = draft.domainOps.length > 0 ? records.commit(input.domain, draft.domainOps, false, commitContext(input, draft)) : null;
    if (staged && !staged.ok) return staged;
    const result = records.read(staged ? staged.state : input.domain, kind, id);
    rememberNumbers(result, draft.sources);
    return cut(result);
  }
  if (kind === "card") return cut(readCards(draft.board, id));
  if (kind === "artifact") return cut(readArtifacts(input.artifacts, id));
  if (kind !== "note" && kind !== "thread_memo") {
    return { ok: false, reason: "field_unknown", detail: { editable: readableKinds() } };
  }
  if (!id) {
    const ids = kind === "note"
      ? [...draft.ledger.notes].filter(([, note]) => note.deletedAt === null).map(([noteId, note]) => ({ id: noteId, title: note.title }))
      : [...draft.ledger.memos.keys()].map((memoId) => ({ id: memoId }));
    return cut({ ok: true, records: ids, editable: fieldCatalog(kind) });
  }
  if (kind === "note") {
    const note = draft.ledger.notes.get(id);
    if (!note || note.deletedAt !== null) return { ok: false, reason: "record_not_found", detail: { id } };
    const body = { ok: true, record: { id, title: note.title, body: note.body, value: note.value }, editable: fieldCatalog("note") };
    if (typeof note.value === "number") draft.sources.push(note.value);
    return cut(body);
  }
  const memo = draft.ledger.memos.get(id);
  if (!memo) return { ok: false, reason: "record_not_found", detail: { id } };
  return cut({ ok: true, record: { id, memo_body: memo.body, version: memo.version }, editable: fieldCatalog("thread_memo") });
}

/** カードの本文の数値は、出典にしない（kanban.ts）。 */
function readCards(board: Board, id: string | undefined): unknown {
  if (!id) return { ok: true, records: boardContext(board, null).index };
  const card = boardContext(board, id).focus;
  return card ? { ok: true, record: card } : { ok: false, reason: "record_not_found", detail: { id } };
}

function readArtifacts(artifacts: TurnInput["artifacts"], id: string | undefined): unknown {
  if (!artifacts) return { ok: false, reason: "unavailable", detail: { constraint: "この対話では Artifact を扱えない" } };
  if (!id) return { ok: true, records: artifacts.map((row) => ({ id: row.id, title: row.title })) };
  const found = artifacts.find((row) => row.id === id);
  return found ? { ok: true, record: { id, title: found.title, body: found.body ?? "" } } : { ok: false, reason: "record_not_found", detail: { id } };
}

function readableKinds(): string[] {
  const records = domainPack().records;
  return [...SHELL_READ_KINDS, ...(records?.read ? records.kinds : [])];
}

function copyShelf(skills: Readonly<Record<string, SkillDoc>> | undefined): Record<string, UserSkill> {
  const shelf: Record<string, UserSkill> = {};
  for (const [name, skill] of Object.entries(skills ?? {})) {
    const row: UserSkill = { name, description: skill.description, body: skill.body };
    if (skill.files && Object.keys(skill.files).length > 0) row.files = { ...skill.files };
    shelf[name] = row;
  }
  return shelf;
}

function skillDoc(draft: Draft, name: string): UserSkill | undefined {
  return draft.skills[name];
}

function skillPackageOf(draft: Draft, name: string): SkillPackage | undefined {
  return draft.skillPackages[name];
}

function buildSkillPackages(skills: Readonly<Record<string, UserSkill>>): Record<string, SkillPackage> {
  const visible = visibleSkills(skills);
  const packages: Record<string, SkillPackage> = { ...installedSkillPackages() };
  for (const skill of Object.values(visible)) {
    // ユーザー／エージェント編集を優先。同梱の resources は merge で残す。
    packages[skill.name] = mergeSkillPackage(packages[skill.name], skill);
  }
  for (const name of Object.keys(packages)) {
    if (!visible[name]) delete packages[name];
  }
  return packages;
}

function activateSkill(draft: Draft, args: unknown): unknown {
  const name = toolName(args);
  if (!name) return { ok: false, reason: "invalid_value", detail: { constraint: "name が要る" } };
  const pkg = skillPackageOf(draft, name);
  if (!pkg) return { ok: false, reason: "record_not_found", detail: { name } };
  // Level 2: SKILL.md 本文。数値は出典にならない。
  return cut({
    ok: true,
    name: pkg.frontmatter.name,
    description: pkg.frontmatter.description,
    instructions: pkg.instructions,
    resources: pkg.resources,
    body: pkg.instructions
  });
}

function readSkill(draft: Draft, args: unknown): unknown {
  const name = toolName(args);
  if (!name) return { ok: false, reason: "invalid_value", detail: { constraint: "name が要る" } };
  const pkg = skillPackageOf(draft, name);
  if (!pkg) return { ok: false, reason: "record_not_found", detail: { name } };
  const path =
    args && typeof args === "object" && "path" in args && typeof (args as { path: unknown }).path === "string"
      ? (args as { path: string }).path
      : undefined;
  const resolved = resolveSkillResource(pkg, path);
  if (!resolved.ok) {
    return { ok: false, reason: resolved.reason, detail: { name, path } };
  }
  return cut({ ok: true, name, path: resolved.path, body: resolved.body });
}

function saveSkill(draft: Draft, args: unknown): unknown {
  const record = args && typeof args === "object" ? args : {};
  const nameHint = "name" in record && typeof record.name === "string" ? record.name.trim() : "";
  const prior = nameHint ? draft.skills[nameHint] ?? shelfFromPackage(draft.skillPackages[nameHint]) : undefined;
  const saved = saveUserSkill({
    name: "name" in record ? record.name : undefined,
    description: "description" in record ? record.description : prior?.description,
    body: "body" in record ? record.body : prior?.body,
    material: "material" in record ? record.material : "utterance",
    files: "files" in record ? record.files : prior?.files
  });
  if (!saved.ok) return saved;
  const mergedFiles = {
    ...(draft.skillPackages[saved.skill.name]?.files ?? {}),
    ...(prior?.files ?? {}),
    ...(saved.skill.files ?? {})
  };
  const skill: UserSkill = {
    ...saved.skill,
    ...(Object.keys(mergedFiles).length > 0 ? { files: mergedFiles } : {}),
    edited: true
  };
  draft.skills = { ...draft.skills, [skill.name]: skill };
  draft.skillPackages = {
    ...draft.skillPackages,
    [skill.name]: mergeSkillPackage(draft.skillPackages[skill.name], skill)
  };
  return { ok: true, accepted: true, name: skill.name, updated: Boolean(prior) };
}

function writeSkillResource(draft: Draft, args: unknown): unknown {
  const record = args && typeof args === "object" ? args : {};
  const name = toolName(args);
  if (!name) return { ok: false, reason: "invalid_value", detail: { constraint: "name が要る" } };
  const pathRaw = "path" in record && typeof record.path === "string" ? record.path.trim() : "";
  const body = "body" in record && typeof record.body === "string" ? record.body : undefined;
  if (!pathRaw || body === undefined) {
    return { ok: false, reason: "invalid_value", detail: { constraint: "path と body が要る" } };
  }
  const files = normalizeSkillFiles({ [pathRaw]: body });
  if (!files) {
    return { ok: false, reason: "invalid_value", detail: { constraint: "path または body が不正" } };
  }
  const pkg = draft.skillPackages[name];
  const prior = draft.skills[name] ?? shelfFromPackage(pkg);
  if (!prior && !pkg) {
    return { ok: false, reason: "record_not_found", detail: { name } };
  }
  const base: UserSkill = prior ?? {
    name,
    description: pkg!.frontmatter.description,
    body: pkg!.instructions,
    files: { ...pkg!.files }
  };
  const nextFiles = { ...(base.files ?? pkg?.files ?? {}), ...files };
  const skill: UserSkill = { ...base, name, files: nextFiles, edited: true };
  draft.skills = { ...draft.skills, [name]: skill };
  draft.skillPackages = {
    ...draft.skillPackages,
    [name]: mergeSkillPackage(pkg ?? installedSkillPackages()[name], skill)
  };
  return { ok: true, accepted: true, name, path: Object.keys(files)[0] };
}

function shelfFromPackage(pkg: SkillPackage | undefined): UserSkill | undefined {
  if (!pkg) return undefined;
  return {
    name: pkg.frontmatter.name,
    description: pkg.frontmatter.description,
    body: pkg.instructions,
    ...(Object.keys(pkg.files).length > 0 ? { files: { ...pkg.files } } : {})
  };
}

function kanbanAdd(input: TurnInput, draft: Draft, args: unknown): unknown {
  const record = args && typeof args === "object" ? args : {};
  const requested = "id" in record && typeof record.id === "string" ? record.id.trim() : "";
  const id = requested && !draft.board.cards.has(requested)
    ? requested
    : mintCardId(draft.board.cards, input.now);
  const applied = applyCardChange(draft.board, {
    create: true,
    id,
    title: "title" in record && typeof record.title === "string" ? plainRecordLinks(record.title, recordTitles(draft.domainState ?? input.domain)) : undefined,
    state: "state" in record && typeof record.state === "string" ? record.state : undefined,
    body: "body" in record && typeof record.body === "string" ? plainRecordLinks(record.body, recordTitles(draft.domainState ?? input.domain)) : undefined,
    due: "due" in record && (record.due === null || typeof record.due === "string") ? record.due : undefined,
    refs: "refs" in record && Array.isArray(record.refs) ? record.refs.filter((ref): ref is string => typeof ref === "string") : undefined
  }, input.now);
  if (!applied.ok) return applied;
  draft.board = applied.board;
  return { ok: true, accepted: true, id, state: applied.card?.state ?? "未着手", title: applied.card?.title };
}

function mintCardId(cards: ReadonlyMap<string, unknown>, now: number): string {
  let n = cards.size + 1;
  let id = `card-${n}-${now}`;
  while (cards.has(id)) {
    n += 1;
    id = `card-${n}-${now}`;
  }
  return id;
}

function kanbanUpdate(input: TurnInput, draft: Draft, args: unknown): unknown {
  const record = args && typeof args === "object" ? args : {};
  const id = "id" in record && typeof record.id === "string" ? record.id : "";
  const del = "delete" in record && record.delete === true;
  if (del && !input.allowDestructive) {
    const hasOther =
      ("state" in record && record.state !== undefined) ||
      ("title" in record && record.title !== undefined) ||
      ("body" in record && record.body !== undefined);
    if (hasOther) {
      return { ok: false, reason: "invalid_value", detail: { constraint: "削除と他の変更は同時にできない" } };
    }
    return holdPendingDelete(input, draft, { kind: "card", id });
  }
  const applied = applyCardChange(draft.board, {
    id,
    delete: del || undefined,
    state: "state" in record && typeof record.state === "string" ? record.state : undefined,
    title: "title" in record && typeof record.title === "string" ? plainRecordLinks(record.title, recordTitles(draft.domainState ?? input.domain)) : undefined,
    body: "body" in record && typeof record.body === "string" ? plainRecordLinks(record.body, recordTitles(draft.domainState ?? input.domain)) : undefined
  }, input.now);
  if (!applied.ok) return applied;
  draft.board = applied.board;
  return { ok: true, accepted: true, id, state: applied.card.state };
}

function code(draft: Draft, args: unknown): unknown {
  const source = args && typeof args === "object" && "source" in args && typeof args.source === "string" ? args.source : "";
  if (!source) return { ok: false, reason: "invalid_value", detail: { constraint: "source が要る" } };
  const result = runCode(source);
  if (!result.ok) return result;
  draft.sources.push(result.value);
  draft.codeMarks.push(result.value);
  return result;
}

function registered(calcs: TurnInput["calcs"], args: unknown): unknown {
  const name = toolName(args);
  const fn = name ? calcs?.get(name) : undefined;
  if (!fn) return { ok: false, reason: "unknown_tool", detail: { name } };
  const value = fn(args && typeof args === "object" && "input" in args ? args.input : undefined);
  const settle = (row: unknown) => {
    if (row && typeof row === "object" && "ok" in row) return row;
    return { ok: true, value: row };
  };
  if (value && typeof (value as { then?: unknown }).then === "function") {
    return Promise.resolve(value).then(settle);
  }
  return settle(value);
}

function registeredJob(jobs: TurnInput["jobs"], args: unknown): unknown {
  const name = toolName(args);
  const fn = name ? jobs?.get(name) : undefined;
  if (!fn) return { ok: false, reason: "unknown_tool", detail: { name } };
  return fn("input" in (args as object) ? (args as { input: unknown }).input : undefined);
}

function show(draft: Draft, args: unknown): unknown {
  const view = args && typeof args === "object" && "view" in args && typeof args.view === "string" ? args.view : "";
  if (!view) {
    return { ok: false, reason: "invalid_value", detail: { constraint: "view が要る" } };
  }
  if (view === "kanban") {
    const focus = args && typeof args === "object" && "focus" in args && typeof args.focus === "string" ? args.focus : null;
    const card = focus ? draft.board.cards.get(focus) : undefined;
    if (card && card.deletedAt === null) {
      for (const value of sourceValues(card, draft.ledger)) draft.sources.push(value);
    }
    return cut({ ok: true, view, context: boardContext(draft.board, focus) });
  }
  return { ok: true, view };
}

function proposePlan(input: TurnInput, draft: Draft, args: unknown): unknown {
  const text = args && typeof args === "object" && "text" in args && typeof args.text === "string" ? args.text : "";
  if (!text) return { ok: false, reason: "invalid_value", detail: { constraint: "text が要る" } };
  const raw = input.jev?.(text) ?? "down";
  if (isThenable(raw)) {
    return { ok: false, reason: "invalid_value", detail: { constraint: "非同期 Jev はライブターンで使う" } };
  }
  return applyJevVerdict(draft, text, raw);
}

async function proposePlanAsync(input: TurnInput, draft: Draft, args: unknown): Promise<unknown> {
  const text = args && typeof args === "object" && "text" in args && typeof args.text === "string" ? args.text : "";
  if (!text) return { ok: false, reason: "invalid_value", detail: { constraint: "text が要る" } };
  const verdict = await Promise.resolve(input.jev?.(text) ?? "down");
  return applyJevVerdict(draft, text, verdict);
}

function applyJevVerdict(draft: Draft, text: string, verdict: boolean | "down"): unknown {
  if (verdict === false) return { ok: false, reason: "plan_pending", detail: { constraint: "保存の意図が確認できなかった" } };
  draft.planText = text;
  return { ok: true, pending: true, note: "ユーザーの承認待ち。承認されるまで書き込みは止まる。" };
}

function search(input: TurnInput, draft: Draft, args: unknown): unknown {
  const query = args && typeof args === "object" && "query" in args && typeof args.query === "string" ? args.query : "";
  if (!query) return { ok: false, reason: "invalid_value", detail: { constraint: "query が要る" } };
  // 上限・メール検査の前に adapter を呼ばない（課金・漏洩の両方）
  const gated = webSearch(draft.searches, query, () => []);
  if (!gated.ok) return gated;
  const raw = (input.search ?? (() => []))(query);
  if (isThenable(raw)) {
    return { ok: false, reason: "invalid_value", detail: { constraint: "非同期検索はライブターンで使う" } };
  }
  const outcome = webSearch(draft.searches, query, () => raw);
  if (!outcome.ok) return outcome;
  draft.searches += 1;
  for (const hit of outcome.results) draft.urls.push(hit.url);
  rememberNumbers(outcome.results, draft.sources);
  return cut(outcome);
}

async function searchAsync(input: TurnInput, draft: Draft, args: unknown): Promise<unknown> {
  const query = args && typeof args === "object" && "query" in args && typeof args.query === "string" ? args.query : "";
  if (!query) return { ok: false, reason: "invalid_value", detail: { constraint: "query が要る" } };
  const outcome = await webSearchAsync(draft.searches, query, input.search ?? (() => []));
  if (!outcome.ok) return outcome;
  draft.searches += 1;
  const allow = input.browserHostAllow ?? browserHostAllowFromEnv(envBag());
  const results = await enrichSearchHitsWithOg(outcome.results, { allowHosts: allow });
  for (const hit of results) draft.urls.push(hit.url);
  rememberNumbers(results, draft.sources);
  const persist = buildResearchPersistGuidance({
    searchesUsed: draft.searches,
    searchMax: WEB_SEARCH_PER_TURN,
    fetchesUsed: draft.browserFetches,
    fetchMax: BROWSER_FETCH_PER_TURN,
    triedHosts: draft.fetchHosts,
    kind: results.length > 0 ? "search_hits" : "search_empty"
  });
  const coverage = evaluateCoverage({
    queryClass: draft.researchClass,
    facts: draft.factLedger,
    successHosts: Object.keys(draft.fetchSuccessByHost)
  });
  const gap = buildGapQueryGuidance({
    coverage,
    searchLeft: Math.max(0, WEB_SEARCH_PER_TURN - draft.searches)
  });
  const early =
    !coverage.met && draft.browserFetches < BROWSER_FETCH_PER_TURN && results.length > 0
      ? "カバレッジ未達かつ精読残あり。候補を精読せず『確認できない』で終わらない。"
      : "";
  return cut({
    ...outcome,
    results,
    query,
    guidance: [results.length > 0
      ? `results は画面の picks に載る。写真付き候補は Markdown 表に画像を埋め込まない。本文は短い補足まで。各 url は出典。${persist}`
      : persist, gap, early].filter(Boolean).join(" ")
  });
}

async function resolveRouteAsync(args: unknown): Promise<unknown> {
  const outcome = await resolveRoute(args);
  if (!outcome.ok) {
    if (outcome.reason === "ambiguous") {
      return {
        ...outcome,
        guidance:
          "端点が曖昧。候補は画面の地図に載る。ユーザーが採用した lat/lng で resolve_route を再実行するか、施設なら web_search で番地を取って address に渡し直す。近い候補だけに決め打ちせず、遠い候補も残す。検索リンクだけでルート済みとしない。"
      };
    }
    return outcome;
  }
  // coordinates は UI 用。cut するとプレビュー壊れで地図が出ない。モデル向けは要約を添える。
  return {
    ok: true,
    profile: outcome.profile,
    distanceM: outcome.distanceM,
    durationS: outcome.durationS,
    origin: outcome.origin,
    destination: outcome.destination,
    coordinates: outcome.coordinates,
    guidance:
      "経路は画面の地図（map_snip.route）に載る。距離・時間は distanceM / durationS のみ。外部地図リンクだけで代替しない。coordinates は地図用なので本文に列挙しない。"
  };
}

function rememberFetchHost(draft: Draft, url: string): void {
  const host = hostnameOf(url);
  if (!host) return;
  if (!draft.fetchHosts.includes(host)) draft.fetchHosts.push(host);
}

function recordFetchFailure(draft: Draft, url: string, reason: string): void {
  const host = hostnameOf(url) ?? "unknown";
  rememberFetchHost(draft, url);
  if (!draft.failedHosts.includes(host)) draft.failedHosts.push(host);
  draft.failureLedger.push({ host, url, reason });
}

function recordFetchSuccess(draft: Draft, url: string): void {
  const host = hostnameOf(url);
  rememberFetchHost(draft, url);
  if (!host) return;
  draft.fetchSuccessByHost[host] = (draft.fetchSuccessByHost[host] ?? 0) + 1;
}

function coverageGuidance(draft: Draft): string {
  const coverage = evaluateCoverage({
    queryClass: draft.researchClass,
    facts: draft.factLedger,
    successHosts: Object.keys(draft.fetchSuccessByHost)
  });
  if (coverage.met) return "カバレッジ充足。短い合成と出典でよい。";
  const gap = buildGapQueryGuidance({
    coverage,
    searchLeft: Math.max(0, WEB_SEARCH_PER_TURN - draft.searches)
  });
  const ledger = formatFailureLedger(draft.failureLedger);
  const early =
    draft.browserFetches < BROWSER_FETCH_PER_TURN
      ? "精読残あり。『確認できない』だけで終わらない。"
      : "";
  return [gap, early, ledger].filter(Boolean).join(" ");
}

async function browserFetchAsync(input: TurnInput, draft: Draft, args: unknown): Promise<unknown> {
  const url = args && typeof args === "object" && "url" in args && typeof args.url === "string" ? args.url : "";
  if (!url.trim()) return { ok: false, reason: "invalid_value", detail: { constraint: "url が要る" } };
  const blocked = packFetchBlocked(url);
  if (blocked) return { ok: false, reason: "host_blocked", detail: { constraint: blocked } };
  const hostGate = assertFetchHost({
    url,
    failedHosts: draft.failedHosts,
    successByHost: draft.fetchSuccessByHost,
    maxSuccessPerHost: packFetchCap(url)
  });
  if (!hostGate.ok) {
    return cut({
      ok: false,
      reason: "host_policy",
      detail: { constraint: hostGate.detail },
      guidance: `${hostGate.detail} ${coverageGuidance(draft)}`
    });
  }
  const allow = input.browserHostAllow ?? browserHostAllowFromEnv(envBag());
  const rendered = input.browserRendered ?? productRenderedRead(envBag());
  const outcome = await browserFetch(draft.browserFetches, url, input.browser, allow, {
    rendered,
    rendersSoFar: draft.renderedFetches,
    renderMax: BROWSER_RENDER_PER_TURN,
    onRenderedAttempt: () => {
      draft.renderedFetches += 1;
    }
  });
  if (!outcome.ok) {
    // 壁・使えぬ本文も試行は消費（次 URL を予算内で回す）
    if (outcome.reason === "content_wall" || outcome.reason === "unusable_content") {
      draft.browserFetches += 1;
      recordFetchFailure(draft, url, outcome.reason);
    }
    const failGuidance =
      outcome.reason === "provider_auth"
        ? "Browser Run 側の認証失敗。対象ページが要ログインだとは言わない。"
        : [
            buildResearchPersistGuidance({
              searchesUsed: draft.searches,
              searchMax: WEB_SEARCH_PER_TURN,
              fetchesUsed: draft.browserFetches,
              fetchMax: BROWSER_FETCH_PER_TURN,
              triedHosts: draft.fetchHosts,
              kind: "fetch_fail"
            }),
            coverageGuidance(draft)
          ].join(" ");
    return cut({
      ...outcome,
      guidance: failGuidance
    });
  }
  draft.browserFetches += 1;
  const finalUrl = outcome.result.finalUrl ?? outcome.result.url;
  draft.urls.push(finalUrl);
  recordFetchSuccess(draft, finalUrl);
  const markdown = typeof outcome.result.markdown === "string" ? outcome.result.markdown : "";
  rememberPage(draft, [url, outcome.result.url, finalUrl], markdown);
  const found = findInPage(markdown, args);
  const facts = extractWebFacts(markdown);
  if (facts.length) {
    rememberNumbers(facts, draft.sources);
    for (const fact of facts) {
      draft.factLedger.push({ ...fact, sourceUrl: finalUrl });
    }
  }
  // 構造（ok / facts / url）を cut の preview 化で壊さない。markdown を先に削る。
  const body = {
    ok: true as const,
    result: {
      url: outcome.result.url,
      finalUrl: outcome.result.finalUrl,
      ...(typeof outcome.result.title === "string" ? { title: outcome.result.title } : {}),
      markdown: markdown.slice(0, 4_500),
      ...(outcome.result.truncated ? { truncated: true } : {})
    },
    ...(facts.length ? { facts } : {}),
    ...(found.length ? { found } : {}),
    guidance: [
      buildResearchPersistGuidance({
        searchesUsed: draft.searches,
        searchMax: WEB_SEARCH_PER_TURN,
        fetchesUsed: draft.browserFetches,
        fetchMax: BROWSER_FETCH_PER_TURN,
        triedHosts: draft.fetchHosts,
        kind: "fetch_ok"
      }),
      coverageGuidance(draft)
    ].join(" ")
  };
  const json = JSON.stringify(body);
  if (json.length <= TOOL_RESULT_CHARS) return body;
  return {
    ...body,
    result: {
      ...body.result,
      markdown: markdown.slice(0, 1_500)
    },
    truncated: true
  };
}

async function browserActAsync(input: TurnInput, draft: Draft, call: ToolCall): Promise<unknown> {
  const allow = input.browserHostAllow ?? browserHostAllowFromEnv(envBag());
  const session = input.browserSession;
  const emit = (body: unknown) => {
    if (body && typeof body === "object" && "reason" in body && (body as { reason?: string }).reason === "vault_origin_left") {
      draft.browserOpened = false;
    }
    return cut(scrubSecrets(body, draft.vaultTyped));
  };
  const guidance =
    "利用許諾や Cookie は ## dialogs の表記をそのまま browser_click（採否はモデル。基盤は文言リストを持たない）。CAPTCHA・ログイン回避はしない。読めない・行き詰まり・ユーザー引き継ぎは browser_request_handoff（close しない）。パスワードをチャットに書かせない。読むだけなら browser_fetch。";

  if (input.browserHeldElsewhere) {
    return {
      ok: false,
      reason: "browser_busy",
      detail: { constraint: "別のスレッドでブラウザ操作を引き継ぎ中。そちらで完了かやめるを押してから" }
    };
  }

  if (call.name === "browser_navigate") {
    const url = call.args && typeof call.args === "object" && "url" in call.args && typeof call.args.url === "string"
      ? call.args.url
      : "";
    const outcome = await browserNavigate(draft.browserActs, session, url, allow);
    if (!outcome.ok) {
      const unreachable =
        outcome.detail?.unreachable === true ||
        isBrowserUnreachableConstraint(outcome.detail?.constraint);
      if (unreachable) draft.browserUnreachable = true;
      return emit({
        ...outcome,
        guidance: unreachable
          ? "この実行環境の出口からは開けない。同一 URL を連打しない。browser_request_handoff はするな（共有画面がなく偽の引き継ぎになる）。URL と手順を本文で伝え、必要な数値はチャットで聞いて。"
          : guidance
      });
    }
    draft.browserActs += 1;
    draft.browserOpened = true;
    if ("url" in outcome.result) draft.urls.push(outcome.result.url);
    return emit({ ...outcome, guidance });
  }
  if (call.name === "browser_snapshot") {
    const outcome = await browserSnapshot(draft.browserActs, session, draft.browserOpened, allow);
    if (!outcome.ok) {
      if (outcome.reason === "private_host" || outcome.reason === "host_denied") draft.browserOpened = false;
      return emit(outcome);
    }
    draft.browserActs += 1;
    if ("text" in outcome.result) {
      const text = redactSecrets(outcome.result.text, draft.vaultTyped);
      outcome.result.text = text;
      rememberPage(draft, [outcome.result.url], text);
    }
    return emit({ ...outcome, guidance });
  }
  if (call.name === "browser_click") {
    const args = call.args && typeof call.args === "object" ? (call.args as Record<string, unknown>) : {};
    const outcome = await browserClick(
      draft.browserActs,
      session,
      draft.browserOpened,
      {
        name: typeof args.name === "string" ? args.name : undefined,
        role: typeof args.role === "string" ? args.role : undefined,
        selector: typeof args.selector === "string" ? args.selector : undefined
      },
      allow
    );
    if (!outcome.ok) {
      if (outcome.reason === "private_host" || outcome.reason === "host_denied") draft.browserOpened = false;
      return emit(outcome);
    }
    draft.browserActs += 1;
    return emit({ ...outcome, guidance });
  }
  if (call.name === "browser_login") {
    const args = call.args && typeof call.args === "object" ? (call.args as Record<string, unknown>) : {};
    const usernameSelector = typeof args.usernameSelector === "string" ? args.usernameSelector : "";
    const passwordSelector = typeof args.passwordSelector === "string" ? args.passwordSelector : "";
    if (!usernameSelector || !passwordSelector || !session) {
      return emit({ ok: false, reason: "vault_selector" });
    }
    const shot = await browserSnapshot(draft.browserActs, session, draft.browserOpened, allow);
    if (!shot.ok) return emit(shot);
    if (!("url" in shot.result) || typeof shot.result.url !== "string") {
      return emit({ ok: false, reason: "vault_origin" });
    }
    const opened = await openVaultLogin(input.vault ?? [], shot.result.url, vaultKeyFromEnv());
    if ("error" in opened) return emit({ ok: false, reason: opened.error });
    const fields = await session.loginFields(usernameSelector, passwordSelector);
    if (fields.username !== 1 || fields.password !== 1) {
      return emit({ ok: false, reason: "vault_selector" });
    }
    await session.markLogin(opened.origin);
    draft.vaultTyped.push(opened.username, opened.password);
    const userTyped = await browserType(draft.browserActs, session, draft.browserOpened, usernameSelector, opened.username, false, allow);
    if (!userTyped.ok) return emit(userTyped);
    draft.browserActs += 1;
    const passTyped = await browserType(draft.browserActs, session, draft.browserOpened, passwordSelector, opened.password, false, allow);
    if (!passTyped.ok) return emit(passTyped);
    draft.browserActs += 1;
    return emit({ ok: true, result: vaultLoginReport(opened.origin), guidance });
  }
  if (call.name === "browser_type") {
    const selector =
      call.args && typeof call.args === "object" && "selector" in call.args && typeof call.args.selector === "string"
        ? call.args.selector
        : "";
    const text =
      call.args && typeof call.args === "object" && "text" in call.args && typeof call.args.text === "string"
        ? call.args.text
        : "";
    const submit =
      call.args && typeof call.args === "object" && "submit" in call.args && call.args.submit === true
        ? true
        : false;
    const outcome = await browserType(
      draft.browserActs,
      session,
      draft.browserOpened,
      selector,
      text,
      submit,
      allow
    );
    if (!outcome.ok) {
      if (outcome.reason === "private_host" || outcome.reason === "host_denied") draft.browserOpened = false;
      return emit(outcome);
    }
    draft.browserActs += 1;
    return emit({ ...outcome, guidance });
  }
  if (call.name === "browser_scroll") {
    const args = call.args && typeof call.args === "object" ? (call.args as Record<string, unknown>) : {};
    const direction = args.direction === "up" || args.direction === "down" ? args.direction : "down";
    const outcome = await browserScroll(
      draft.browserActs,
      session,
      draft.browserOpened,
      {
        direction,
        amount: typeof args.amount === "number" ? args.amount : undefined,
        selector: typeof args.selector === "string" ? args.selector : undefined
      },
      allow
    );
    if (!outcome.ok) {
      if (outcome.reason === "private_host" || outcome.reason === "host_denied") draft.browserOpened = false;
      return emit(outcome);
    }
    draft.browserActs += 1;
    return emit({ ...outcome, guidance });
  }
  if (call.name === "browser_select") {
    const args = call.args && typeof call.args === "object" ? (call.args as Record<string, unknown>) : {};
    const outcome = await browserSelect(
      draft.browserActs,
      session,
      draft.browserOpened,
      {
        selector: typeof args.selector === "string" ? args.selector : "",
        value: typeof args.value === "string" ? args.value : undefined,
        label: typeof args.label === "string" ? args.label : undefined
      },
      allow
    );
    if (!outcome.ok) {
      if (outcome.reason === "private_host" || outcome.reason === "host_denied") draft.browserOpened = false;
      return emit(outcome);
    }
    draft.browserActs += 1;
    return emit({ ...outcome, guidance });
  }
  if (call.name === "browser_close") {
    const outcome = await browserClose(session);
    draft.browserOpened = false;
    draft.pendingBrowserHandoff = null;
    return emit({
      ...outcome,
      guidance:
        "セッションを閉じた。これからユーザーに操作を渡す必要があったなら誤り。開き直して browser_request_handoff すること。"
    });
  }
  if (call.name === "browser_request_handoff") {
    const args = call.args && typeof call.args === "object" ? (call.args as Record<string, unknown>) : {};
    const outcome = await browserRequestHandoff(
      session,
      draft.browserOpened,
      args.reason,
      args.task,
      input.now
    );
    if (!outcome.ok) {
      return emit({
        ...outcome,
        guidance:
          outcome.reason === "not_open"
            ? draft.browserUnreachable
              ? "到達不能で共有画面がない。handoff を繰り返すな。URL と手順を本文で書き、数値はチャットで聞く。"
              : "ページが開いていない。browser_navigate で対象を開き直してから再度 browser_request_handoff。"
            : outcome.reason === "no_live_view"
              ? "操作画面を渡せない（Live View／ローカル面がない）。handoff カードは出さない。本文で案内しチャットで聞く。住所の聞き直しだけで終わらない。"
              : outcome.reason === "invalid_value"
                ? "task にユーザーが画面でやる具体と完了条件を書いて再度 browser_request_handoff。手続き説明だけは不可。"
                : "handoff に失敗した。渡したとは言わない。"
      });
    }
    draft.pendingBrowserHandoff = outcome.result;
    draft.planText = null;
    draft.pendingDelete = null;
    draft.pendingMcp = null;
    draft.pendingWorkflow = null;
    return emit({
      ...outcome,
      guidance:
        "ユーザーに操作を渡した。本文は task の繰り返しを避け一行でよい。追加の browser 操作はしない。「自分で操作」「完了」は画面のボタン。ツールなしで渡したと言わない。"
    });
  }
  return { ok: false, reason: "invalid_value", detail: { constraint: "未知のブラウザ操作" } };
}

async function delegateTasksAsync(
  input: TurnInput,
  draft: Draft,
  args: unknown
): Promise<unknown> {
  if (!("complete" in input) || typeof (input as LiveTurnInput).complete !== "function") {
    return {
      ok: false,
      reason: "async_only",
      detail: { constraint: "delegate_tasks はライブターンで使う" }
    };
  }
  if ((input.delegateDepth ?? 0) > 0) {
    return {
      ok: false,
      reason: "nested_delegate",
      detail: { constraint: "委任の入れ子は禁止" }
    };
  }
  const specs = parseDelegateTasks(args);
  if (!specs.length) {
    return { ok: false, reason: "invalid_value", detail: { constraint: "tasks（id と goal）が要る" } };
  }
  const live = input as LiveTurnInput;
  const results = await runDelegateTasks(specs, async (spec) => {
    const child = await runLiveTurn({
      ...live,
      userText: spec.goal,
      maxToolCalls: Math.min(live.maxToolCalls ?? 8, 4),
      delegateDepth: 1,
      attachments: undefined
    });
    rememberNumbers(child.toolLog, draft.sources);
    return {
      id: spec.id,
      ok: child.operation.ok,
      summary: child.text.trim().slice(0, 400),
      uiParts: child.uiParts,
      numbers: []
    };
  });
  for (const row of results) {
    draft.uiParts.push(...row.uiParts);
  }
  draft.delegates += results.length;
  return cut({
    ok: true,
    tasks: results.map((row) => ({ id: row.id, ok: row.ok, summary: row.summary })),
    guidance:
      "各 task の summary を短い本文に統合する。面は既に出ているので同じ内容を長文で繰り返さない。"
  });
}

function isThenable(value: unknown): value is Promise<unknown> {
  return Boolean(value && typeof value === "object" && "then" in value);
}

function toolName(args: unknown): string | null {
  if (!args || typeof args !== "object" || !("name" in args) || typeof args.name !== "string") return null;
  return args.name;
}

function rememberNumbers(value: unknown, sources: number[]): void {
  if (typeof value === "number" && Number.isFinite(value)) sources.push(value);
  else if (Array.isArray(value)) value.forEach((item) => rememberNumbers(item, sources));
  else if (value && typeof value === "object") Object.values(value).forEach((item) => rememberNumbers(item, sources));
}

function scrubSecrets(value: unknown, secrets: readonly string[]): unknown {
  if (secrets.length === 0) return value;
  if (typeof value === "string") return redactSecrets(value, secrets);
  if (Array.isArray(value)) return value.map((item) => scrubSecrets(item, secrets));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) out[key] = scrubSecrets(item, secrets);
    return out;
  }
  return value;
}

function cut(body: unknown): unknown {
  const json = JSON.stringify(body);
  if (json.length <= TOOL_RESULT_CHARS) return body;
  return { preview: json.slice(0, TOOL_RESULT_CHARS), more: json.length - TOOL_RESULT_CHARS };
}

export type { SearchHit };
