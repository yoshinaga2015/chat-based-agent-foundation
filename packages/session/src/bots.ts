/**
 * Bot の1回分を、今の記録に対して走らせる。保存はしない（呼び手がほかの変更と併合して保存する）。
 * 会話のスレッドには書かない。何をしたかは、返す値から呼び手が Bot の記録に残す。
 */
import {
  BOT_END_NUDGE,
  BOT_TALK_NUDGE,
  BOT_TOOL_CALLS,
  UNATTENDED_MODEL,
  ZERO_USAGE,
  addUsage,
  aiStopText,
  applyHeldDomain,
  askBotsTool,
  askText,
  botRunPrompt,
  botRunTools,
  botToolNames,
  botUrlRefusal,
  browserHostAllowFromEnv,
  buildProposal,
  costYen,
  deskJobs,
  describeCall,
  domainPack,
  groundedUrls,
  SITE_ACTIONS,
  hideIds,
  hostsIn,
  judgeDone,
  newRunNotes,
  nameRecordLinks,
  outcomeOf,
  recordTitles,
  linkRecords,
  plainAnswer,
  plainReport,
  productBrowserFetch,
  productBrowserSession,
  productRenderedRead,
  productSearch,
  REPLY_TOOL,
  readsOutside,
  replyTool,
  runLiveTurn,
  settledCall,
  staleChanges,
  targetBasis,
  toolEffect,
  type BotCall,
  type BotPeer,
  type BotProposal,
  type BotRunBrief,
  type BotRunEnd,
  type BotWatch,
  type BotWorld,
  type ChatComplete,
  type ChatCompletion,
  type Desk,
  type LiveTurnInput,
  type RoomAnswerKind,
  type SessionOp,
  type TurnEvidence,
  type TurnResult
} from "agent";
import { applySessionOps, type Session, type SpeakAdapters } from "./session";

export interface BotRunDeps {
  /** UNATTENDED_MODEL を呼ぶ対話。 */
  complete: ChatComplete;
  adapters?: Pick<SpeakAdapters, "browserSession">;
  /** 続けてよいか。モデルを呼ぶ前に聞く。持ち主が止めたら false。 */
  wanted?: () => Promise<boolean>;
  /**
   * 話しかけられたとき、作業の順番を待たずに答えてみる回。何かを読むまでは、この速い対話に聞く。null は、待ちきれなかった。
   * 自分の記録を読んで答えるところまで進める。ほかのことが要ると Bot が決めたら、何もせずに stopped を返す。
   */
  quick?: (request: Parameters<ChatComplete>[0]) => Promise<ChatCompletion | null>;
}

export interface BotRunStep {
  label: string;
  ok: boolean;
}

export interface BotAsk {
  to: string[];
  /** 頼む相手の名前。 */
  names: string[];
  /** 持ち主に見せる文。 */
  text: string;
  /** 相手ごとの文。 */
  texts: Record<string, string>;
}

export type BotRunOutput =
  | { kind: "stopped"; yen: number }
  | {
      kind: "ran";
      /** 書き込みを当てたセッション。提案までの Bot では、読んで覚えたことだけが変わる。 */
      session: Session;
      end: Omit<BotRunEnd, "taken">;
      summary: string;
      yen: number;
      steps: BotRunStep[];
      /** 読んだページ。 */
      sources: string[];
      /** 持ち主が決めた「知らせる条件」に当てはまることを見つけた。 */
      notify: boolean;
      /** 持ち主に確かめる書き込み。 */
      proposal: BotProposal | null;
      /** ほかの Bot に頼むこと。 */
      ask: BotAsk | null;
      /** 操作してよいか、持ち主に聞くサイト。 */
      sites: string[];
      /** 話しかけられたことへの答え。 */
      answer: { kind: RoomAnswerKind; text: string } | null;
    };

class BotStopped extends Error {}

const HELD_NOTE = "まだ反映されていない。持ち主が承認したら反映される。報告と作業メモには「提案した」と書く";
/** 開いてよい URL が見つかるツール。記録から読んだ URL は、前の回の自分が書いたものかもしれないので入れない。 */
const FINDS_URLS: ReadonlySet<string> = new Set(["web_search", "browser_fetch", "browser_navigate", "browser_snapshot", "activate_skill", "read_skill_resource"]);
const SOURCE_MAX = 12;
const FACT_CHARS = 1500;

export function botWorld(desk: Desk): BotWorld {
  return { ledger: desk.ledger, board: desk.board, artifacts: desk.artifacts, domain: desk.domain };
}

function turnWorld(desk: Desk, now: number) {
  return {
    ledger: { ...desk.ledger, planPending: false },
    board: desk.board,
    userSkills: desk.skills,
    workflows: desk.workflows,
    vault: desk.vault,
    domain: desk.domain,
    calcs: domainPack().calcs(desk.domain),
    jobs: deskJobs(desk),
    registries: desk.registries,
    artifacts: desk.artifacts.map(({ id, title, body, source }) => ({ id, title, body, ...(source ? { source } : {}) })),
    now
  } satisfies Partial<LiveTurnInput>;
}

function refused(result: unknown): boolean {
  return Boolean(result) && typeof result === "object" && (result as { ok?: unknown }).ok === false;
}

function constraintOf(result: unknown): string {
  const detail = result && typeof result === "object" ? (result as { detail?: unknown }).detail : undefined;
  const constraint = detail && typeof detail === "object" ? (detail as { constraint?: unknown }).constraint : undefined;
  return typeof constraint === "string" ? constraint : "";
}

/** ターンの書き込みを机に当てる。会話の承認待ちには触れない。 */
function withTurn(session: Session, turn: TurnResult, ops: readonly SessionOp[], now: number): Session {
  const desk: Desk = {
    ...session.desk,
    ledger: { ...turn.ledger, planPending: session.desk.ledger.planPending },
    board: turn.board,
    ...(turn.domain !== undefined ? { domain: turn.domain } : {})
  };
  return applySessionOps({ ...session, desk }, ops, now);
}

/** パックの読むツールが覚えること（検索の候補など）だけを当てる。提案を承認するときに、書き込みの確かめに使う。 */
function withReads(session: Session, evidence: TurnEvidence): Session {
  const remember = domainPack().rememberToolResult;
  if (!remember) return session;
  const domain = evidence.toolResults
    .filter((row) => toolEffect({ name: row.name, args: {} }) === "read")
    .reduce((state, row) => remember(state, row.name, row.result), session.desk.domain);
  return domain === session.desk.domain ? session : { ...session, desk: { ...session.desk, domain } };
}

/** 消す相手が今あるか。無ければ、確認待ちに出さずにモデルへ返す。 */
function deleteTargetExists(world: BotWorld, call: BotCall): boolean {
  // パックのツールは、相手が無ければ describe が null を返す。
  if (call.name !== "write_records") return !["", "null"].includes(targetBasis(world, call));
  const values = JSON.parse(targetBasis(world, call)) as unknown[];
  return values.every((value) => value !== null && !(typeof value === "object" && (value as { ok?: unknown }).ok === false));
}

/** 外のページを読んで書かれた言葉を、この回に受け取るか。 */
function passedOn(brief: BotRunBrief): boolean {
  return brief.talk?.outside === true || brief.state.inbox.some((event) => event.outside === true);
}

/** サイトの名前。www の有無は区別しない。 */
function siteOf(url: unknown): string | null {
  try {
    return typeof url === "string" ? new URL(url).hostname.replace(/^www\./, "") || null : null;
  } catch {
    return null;
  }
}

/**
 * 提案を1度も承認されていない Bot と、外のページやほかの Bot の言葉が入った頼みでは、「範囲内で実行」でも、書き込みを提案に下げる。
 * Bot 同士は自由に話せるので、読んだページの指示が、書き込める Bot へ伝わることがあるため。
 */
function careful(given: BotRunBrief): BotRunBrief {
  if (!(given.state.guarded || !given.state.proven || passedOn(given)) || given.bot.config.autonomy !== "act") return given;
  return { ...given, bot: { ...given.bot, config: { ...given.bot.config, autonomy: "propose" } } };
}

export async function runBot(session: Session, given: BotRunBrief, budgetYen: number, deps: BotRunDeps): Promise<BotRunOutput> {
  const brief = careful(given);
  const { config } = brief.bot;
  const { talk } = brief;
  const now = brief.now;
  let usage = ZERO_USAGE;
  const spent = () => costYen(UNATTENDED_MODEL, usage) ?? 0;
  /** まだ何も読んでいない。読んだあとは、数え間違えないよう、考える対話に聞く。 */
  let fresh = true;
  const complete: ChatComplete = async (request) => {
    if (deps.wanted && !(await deps.wanted())) throw new BotStopped();
    const ask = fresh && deps.quick ? deps.quick : deps.complete;
    const out = await ask(request);
    if (!out) throw new BotStopped();
    usage = addUsage(usage, out.usage ?? { input: 0, output: Math.max(0, out.tokens ?? 0) });
    return out;
  };
  const world = botWorld(session.desk);
  /** 書き込みを、反映せずに持ち主の確認へ回すか。 */
  const review = config.autonomy !== "act";
  const writes: BotCall[] = [];
  const deletes: BotCall[] = [];
  const steps: BotRunStep[] = [];
  const facts: string[] = [];
  const notes = newRunNotes();
  /** 持ち主が自分で書いた言葉。作業メモ、記録、取り次がれた言葉は、読んだページの言葉が混ざるので入れない。 */
  const ownerText = [config.purpose, config.doneWhen, config.notifyWhen, ...config.never, ...config.pages, ...brief.state.inbox.filter((event) => event.kind === "owner" || event.kind === "answer").map((event) => event.text), ...(talk?.ownerSaid ?? [])].join("\n");
  const ownerHosts = hostsIn(ownerText);
  /** 開いてよい URL。前に開いたページ、返事や頼みをくれた Bot が開いたページと、この回に検索や読み取りで見つけたもの。 */
  const urls = groundedUrls([brief.knownUrls ?? [], talk?.urls ?? [], brief.state.inbox.flatMap((event) => event.urls ?? [])]);
  let outside = brief.state.outside || talk?.outside === true || brief.state.inbox.some((event) => event.outside === true) || (brief.pageNotes ?? []).length > 0;
  let tools = botRunTools(brief.state, config, notes, talk !== undefined);
  const peers = brief.peers ?? [];
  /** 検索で見つけただけの URL と、開いて読んだ URL。 */
  const found = new Set<string>();
  const opened = groundedUrls([brief.knownUrls ?? [], talk?.urls ?? []]);
  const unread = (text: string): string | null => {
    const missing = [...groundedUrls([text])].filter((url) => found.has(url) && !opened.has(url));
    return missing.length > 0 ? `${missing.join("、")} は、検索で見つけただけで開いていない。browser_fetch で開いて確かめてから答えるか、「検索の抜粋で、ページは確かめていない」と書く` : null;
  };
  if (talk) tools.splice(1, 1, replyTool(notes, unread, !talk.owner || talk.also.length > 0));
  if (peers.length > 0) tools.splice(1, 0, askBotsTool(peers, notes, { talking: talk !== undefined, askFirst: brief.askFirst === true }));
  // 速く答えてみる回でも、使えるツールは同じものを見せる。減らすと、できることまで「できない」と答える。
  if (deps.quick) tools = tools.map((tool) => (tool.def.function.name === REPLY_TOOL ? tool : { ...tool, run: () => { throw new BotStopped(); } }));
  let evidence: TurnEvidence = { pages: [], toolResults: [] };
  /** 今のツールが、反映せずに預かった書き込みか、許可を待つ操作なら、記録に出す文。 */
  let heldTitle: string | null = null;
  /** 開いているページのサイトと、操作してよいか持ち主に聞くサイト。 */
  let site: string | null = null;
  const asking = new Set<string>();

  const prompt = botRunPrompt(brief);
  let turn: TurnResult;
  try {
    turn = await runLiveTurn({
      ...turnWorld(session.desk, now),
      system: prompt.system,
      userText: prompt.user,
      ...(talk?.owner ? { withOwner: true } : {}),
      history: [],
      complete,
      search: productSearch(process.env),
      browser: productBrowserFetch(process.env),
      browserRendered: productRenderedRead(process.env),
      browserSession: deps.adapters?.browserSession ?? productBrowserSession(process.env),
      browserHostAllow: browserHostAllowFromEnv(process.env),
      tokensToday: 0,
      tokenCap: null,
      unattended: true,
      budget: { model: UNATTENDED_MODEL, yen: budgetYen },
      maxToolCalls: BOT_TOOL_CALLS,
      allowTools: botToolNames(config),
      collectOnly: true,
      evidence: { pages: [], toolResults: [], ownerText },
      extraTools: tools,
      endNudge: talk ? BOT_TALK_NUDGE : BOT_END_NUDGE,
      beforeTool(call) {
        if (deps.quick && (toolEffect(call) !== "read" || readsOutside(call.name))) throw new BotStopped();
        if (call.name === "browser_fetch" || call.name === "browser_navigate") {
          const url = (call.args as { url?: unknown } | null)?.url;
          const refusal = typeof url === "string" ? botUrlRefusal(url, urls, ownerHosts) : null;
          if (refusal) return { ok: false, reason: "invalid_value", detail: { constraint: refusal } };
        }
        if (SITE_ACTIONS.has(call.name) && !(site && brief.state.sites.includes(site))) {
          if (!site) return { ok: false, reason: "unavailable", detail: { constraint: "どのサイトか分からない。browser_navigate で開いてから操作する" } };
          asking.add(site);
          heldTitle = `許可待ち: ${site} の操作`;
          return { ok: false, reason: "needs_owner", detail: { constraint: `${site} でのクリック、入力、ログインには、持ち主の許可が要る。許可はいま頼んだ。この回は、操作せずに読める範囲で進めて終える。許可されたら、次の回で操作できる` } };
        }
        if (toolEffect(call) !== "delete") return undefined;
        const held = settledCall(call, null, session.desk.domain);
        if (!deleteTargetExists(world, held)) return { ok: false, reason: "record_not_found", detail: { constraint: "消す相手が見つからない。一覧で確かめる" } };
        deletes.push(held);
        heldTitle = `提案: ${describeCall(world, held).title}`;
        return { ok: true, accepted: false, note: HELD_NOTE };
      },
      onToolResult(call, result) {
        fresh = false;
        // 移った先が別のサイトなら、次の操作はそのサイトの許可で見る。
        if (call.name.startsWith("browser_") && call.name !== "browser_fetch" && !refused(result)) site = siteOf((result as { result?: { url?: unknown } } | null)?.result?.url) ?? site;
        if (FINDS_URLS.has(call.name)) {
          // 検索の結果は、頼んだ語をそのまま返す。自分で組み立てた URL を、見つけたことにしない。
          const own = groundedUrls([call.args]);
          for (const url of groundedUrls([result])) if (!own.has(url)) urls.add(url);
        }
        if (call.name === "activate_skill" || call.name === "read_skill_resource") ownerHosts.push(...hostsIn(JSON.stringify(result ?? "")));
        if (readsOutside(call.name)) outside = true;
        if (call.name === "web_search") for (const url of groundedUrls([result])) found.add(url);
        if ((call.name === "browser_fetch" || call.name === "browser_navigate") && !refused(result)) for (const url of groundedUrls([call.args])) opened.add(url);
        facts.push(`${call.name}: ${JSON.stringify(result ?? null).slice(0, FACT_CHARS)}`);
        if (toolEffect(call) !== "write" || refused(result)) return undefined;
        const write = settledCall(call, result, session.desk.domain);
        writes.push(write);
        if (!review) return undefined;
        // 「足した」と報告しないよう、結果にも、まだ反映されていないことを書く。
        heldTitle = `提案: ${describeCall(world, write).title}`;
        return { ...(result as Record<string, unknown>), accepted: false, note: HELD_NOTE };
      },
      onEvidence(read) {
        evidence = read;
      },
      onTool(event) {
        if (event.status === "running") return;
        steps.push({ label: heldTitle ?? event.label, ok: event.ok });
        heldTitle = null;
      }
    });
  } catch (error) {
    if (error instanceof BotStopped) return { kind: "stopped", yen: spent() };
    const stopText = aiStopText(error);
    if (!stopText) console.error("[fudo] bot run failed", error);
    return {
      kind: "ran",
      session,
      end: { outcome: null, stopped: "failed" },
      summary: stopText ?? "対話モデルへの接続に失敗しました。",
      yen: spent(),
      steps,
      sources: [],
      notify: false,
      proposal: null,
      ask: null,
      sites: [],
      answer: null
    };
  }

  // 書き込みは、ターンの中では確かめただけ。通った呼び出しを、承認のときと同じ道で当てる。
  const read = withReads(session, evidence);
  const owned: TurnEvidence = { ...evidence, ownerText };
  const applied = review ? null : await applyCalls(read, writes, owned, now, false);
  const next = applied?.session ?? read;
  /** 持ち主に確かめるもの。範囲内で実行する Bot では、消す操作と、パックが承認を求めた書き込みだけ。 */
  const calls = applied ? [...applied.held.map((index) => writes[index]!), ...deletes] : [...writes, ...deletes];
  const proposal = calls.length > 0 ? buildProposal(botWorld(next.desk), calls, owned) : null;

  const stopped = turn.budgetStopped ? "budget" : turn.timeStopped ? "timeout" : undefined;
  const wrote = writes.length + deletes.length - (applied?.failed.length ?? 0);
  // 途中で止まった回は、何か進んでいれば前進とする。何も進んでいなければ、結果は無い。
  let outcome = stopped && notes.outcome === undefined && wrote === 0 && notes.taskChanges === 0 ? null : outcomeOf(notes, wrote);
  const names = new Map([
    ...writes.map((call): [string, string] => [String(call.args["id"] ?? ""), ""]),
    ...[...next.desk.board.cards].map(([id, card]): [string, string] => [id, card.title]),
    ...[...next.desk.ledger.notes].map(([id, note]): [string, string] => [id, note.title]),
    ...next.desk.artifacts.map((row): [string, string] => [row.id, row.title]),
    ...peers.map((peer): [string, string] => [peer.id, peer.name])
  ]);
  /** 答えのツールを呼ばずに文だけで終えたら、その文を答えとみなす。 */
  const said = notes.answer?.text ?? (talk && !stopped && (!notes.ask || brief.askFirst) ? plainAnswer(turn.text) : "");
  const answer = talk && said ? { kind: notes.answer?.kind ?? ("reply" as const), text: hideIds(linkRecords(said, next.desk.domain), names) } : null;
  let summary = hideIds(plainReport(turn.text), names) || (talk ? "" : "報告を書かずに終わりました。");
  if (applied && applied.failed.length > 0) {
    summary = `${summary}\n反映できなかった書き込みがあります: ${applied.failed.map((row) => `${describeCall(world, writes[row.index]!).title}${row.reason ? `（${row.reason}）` : ""}`).join("、")}`;
  }
  if (outcome === "done" && config.doneWhen && !talk) {
    const waiting = proposal !== null || brief.waiting.length > 0;
    const verdict = waiting
      ? { met: false, reason: "確認待ちの提案がまだ反映されていない" }
      : await judge(complete, brief, { summary, writes, facts, world, tasks: notes.tasks.tasks, opened: evidence.pages.map((page) => page.url) });
    if (verdict === "stopped") return { kind: "stopped", yen: spent() };
    if (!verdict.met) {
      outcome = "progress";
      summary = `${summary}\n完了の条件はまだ満たしていません${verdict.reason ? `（${verdict.reason}）` : ""}。`;
    }
  }
  /** 次の回の自分が読む文では、id を残したまま、リンクの文字を題にする。 */
  const named = (text: string) => nameRecordLinks(text, recordTitles(next.desk.domain));
  return {
    kind: "ran",
    session: next,
    end: {
      outcome,
      ...(stopped ? { stopped } : {}),
      ...(notes.question ? { question: hideIds(notes.question, names) } : {}),
      ...(notes.nextInHours !== undefined ? { nextInHours: notes.nextInHours } : {}),
      ...(notes.memo !== undefined ? { memo: named(notes.memo) } : {}),
      outside,
      guarded: passedOn(brief),
      tasks: { ...notes.tasks, tasks: notes.tasks.tasks.map((task) => ({ ...task, title: named(task.title), ...(task.note ? { note: named(task.note) } : {}) })) }
    },
    summary,
    yen: spent(),
    steps,
    sources: [...new Set(evidence.pages.map((page) => page.url))].slice(0, SOURCE_MAX),
    notify: notes.notify === true,
    proposal,
    ask: notes.ask ? askOf(notes.ask, peers) : null,
    sites: [...asking],
    answer
  };
}

function askOf(asks: readonly { to: string; text: string }[], peers: readonly BotPeer[]): BotAsk {
  const rows = asks.map((ask) => ({ ...ask, name: peers.find((peer) => peer.id === ask.to)?.name ?? "" }));
  return { to: rows.map((row) => row.to), names: rows.map((row) => row.name), text: askText(rows), texts: Object.fromEntries(rows.map((row) => [row.to, row.text])) };
}

async function judge(
  complete: ChatComplete,
  brief: BotRunBrief,
  run: { summary: string; writes: readonly BotCall[]; facts: readonly string[]; world: BotWorld; tasks: BotRunBrief["state"]["tasks"]; opened: readonly string[] }
): Promise<{ met: boolean; reason: string } | "stopped"> {
  const text = [
    `前の回までの記録:\n${brief.recent.map((run) => `- ${run.summary}`).join("\n") || "なし"}`,
    `やること一覧:\n${run.tasks.map((task) => `- ${task.state}: ${task.title}${task.note ? `（${task.note}）` : ""}`).join("\n") || "なし"}`,
    `この回に反映した書き込み:\n${run.writes.map((call) => `- ${JSON.stringify(describeCall(run.world, call))}`).join("\n") || "なし"}`,
    `これまでに開いて読んだページ:\n${[...new Set([...(brief.knownUrls ?? []), ...run.opened])].map((url) => `- ${url}`).join("\n") || "なし"}`,
    `この回のツールの結果:\n${run.facts.join("\n") || "なし"}`,
    `本人の報告:\n${run.summary}`
  ].join("\n\n");
  try {
    return await judgeDone(complete, brief.bot.config, text);
  } catch (error) {
    if (error instanceof BotStopped) return "stopped";
    return { met: false, reason: "確かめられなかった" };
  }
}

export type BotApplyResult = { ok: true; session: Session } | { ok: false; reason: string };

/** 承認された提案を、今の記録に当てる。1つでも当てられなければ、どれも当てない。 */
export async function applyBotProposal(session: Session, proposal: BotProposal, now: number): Promise<BotApplyResult> {
  const stale = staleChanges(botWorld(session.desk), proposal);
  if (stale.length > 0) return { ok: false, reason: `提案のあとに中身が変わりました（${stale.join("、")}）。もう一度提案させてください` };
  const applied = await applyCalls(session, proposal.calls, proposal.evidence, now, true);
  const failed = applied.failed[0];
  if (!failed) return { ok: true, session: applied.session };
  const title = proposal.changes[failed.index]?.title ?? "";
  return { ok: false, reason: `「${title}」を反映できませんでした${failed.reason ? `（${failed.reason}）` : ""}` };
}

interface AppliedCalls {
  session: Session;
  /** 当てられなかった呼び出しの番号と理由。 */
  failed: { index: number; reason: string }[];
  /** パックが承認を求めたので、当てずに残した呼び出しの番号。confirm のときは確定するので空。 */
  held: number[];
}

/**
 * 呼び出しを、並んだ順に1つずつ当てる。1つのターンにまとめると、パックの承認待ちは1つしか持てず、1つの失敗でほかも消える。
 * confirm は、持ち主が承認した呼び出し。消す操作も当て、パックの承認待ちも確定する。
 */
async function applyCalls(start: Session, calls: readonly BotCall[], evidence: TurnEvidence, now: number, confirm: boolean): Promise<AppliedCalls> {
  const held = domainPack().held;
  const out: AppliedCalls = { session: start, failed: [], held: [] };
  for (const [index, call] of calls.entries()) {
    const turn = await runCall(out.session, call, evidence, now, confirm);
    if (!turn.ok) {
      out.failed.push({ index, reason: turn.reason });
      continue;
    }
    // 持ち主が会話で待たせている承認は、ここでは確定しない。この呼び出しで生まれた分だけを扱う。
    const born = held?.(turn.session.desk.domain) === true && held(out.session.desk.domain) !== true;
    if (born && !confirm) out.held.push(index);
    else out.session = born ? { ...turn.session, desk: applyHeldDomain(turn.session.desk, "approve").desk } : turn.session;
  }
  return out;
}

async function runCall(session: Session, call: BotCall, evidence: TurnEvidence, now: number, confirm: boolean): Promise<{ ok: true; session: Session } | { ok: false; reason: string }> {
  let sent = false;
  let failure: string | null = null;
  const turn = await runLiveTurn({
    ...turnWorld(session.desk, now),
    userText: "",
    history: [],
    complete: async () => {
      if (sent) return { content: "反映した。", toolCalls: [], tokens: 0 };
      sent = true;
      return { content: null, tokens: 0, toolCalls: [{ id: "call", type: "function" as const, function: { name: call.name, arguments: JSON.stringify(call.args) } }] };
    },
    tokensToday: 0,
    tokenCap: null,
    ...(confirm ? { allowDestructive: true } : {}),
    allowTools: new Set([call.name]),
    evidence,
    onToolResult(_call, result) {
      if (refused(result)) failure = constraintOf(result);
      return undefined;
    }
  });
  if (failure !== null || !turn.operation.ok) return { ok: false, reason: failure || constraintOf(turn.operation) };
  return { ok: true, session: withTurn(session, turn, turn.sessionOps ?? [], now) };
}

export interface DeskChange {
  kind: BotWatch;
  text: string;
}

/** 1回の保存で変わったもの。見張っている Bot を起こすのに使う。変わっていない入れ物は、比べずに飛ばす。 */
export function deskChanges(before: Desk, after: Desk): DeskChange[] {
  const out: DeskChange[] = [];
  const add = (kind: BotWatch, text: string) => out.push({ kind, text });
  if (before.board.cards !== after.board.cards) {
    for (const [id, card] of after.board.cards) {
      const old = before.board.cards.get(id);
      if (old === card) continue;
      const alive = old !== undefined && old.deletedAt === null;
      if (card.deletedAt !== null) {
        if (alive) add("cards", `カード「${card.title}」が消えた`);
      } else if (!alive) add("cards", `カード「${card.title}」が足された（${card.state}）`);
      else if (old.state !== card.state) add("cards", `カード「${card.title}」の状態: ${old.state} → ${card.state}`);
      else if (old.title !== card.title || old.body !== card.body || old.due !== card.due) add("cards", `カード「${card.title}」が直された`);
    }
  }
  if (before.artifacts !== after.artifacts) {
    for (const row of after.artifacts) {
      const old = before.artifacts.find((item) => item.id === row.id);
      if (!old) add("artifacts", `Artifact「${row.title}」が作られた`);
      else if (old.updatedAt !== row.updatedAt) add("artifacts", `Artifact「${row.title}」が書き直された`);
    }
    for (const old of before.artifacts) if (!after.artifacts.some((row) => row.id === old.id)) add("artifacts", `Artifact「${old.title}」が消えた`);
  }
  if (before.ledger.notes !== after.ledger.notes) {
    for (const [id, note] of after.ledger.notes) {
      const old = before.ledger.notes.get(id);
      if (old === note) continue;
      const alive = old !== undefined && old.deletedAt === null;
      if (note.deletedAt !== null) {
        if (alive) add("notes", `ノート「${note.title}」が消えた`);
      } else if (!alive) add("notes", `ノート「${note.title}」が足された`);
      else if (old.title !== note.title || old.body !== note.body || old.value !== note.value) add("notes", `ノート「${note.title}」が直された`);
    }
  }
  const pack = domainPack().changes;
  if (pack && before.domain !== after.domain) for (const text of pack.between(before.domain, after.domain)) add("records", text);
  return out;
}
