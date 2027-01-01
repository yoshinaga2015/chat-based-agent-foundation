/**
 * Bot の書き込みを、持ち主が確かめる提案にする。呼び出し（ツール名と引数）をそのまま残し、承認したら同じ呼び出しを今の記録に当てる。
 * 承認は中身に結び付ける。提案したときと対象の値が変わっていたら、当てずに断る（basis）。
 */
import { plainRecordLinks, recordTitles } from "./recordLinks";
import type { Artifact } from "./artifacts";
import { domainPack, type DomainChange, type DomainRecordOp } from "./domain";
import type { Board } from "./kanban";
import type { Ledger } from "./ledger";
import type { ToolCall, TurnEvidence } from "./turn";

export type ToolEffect = "read" | "write" | "delete";

export interface BotCall {
  name: string;
  args: Record<string, unknown>;
}

/** 提案1件。1回分の書き込みをまとめ、並んだ順に当てる。 */
export interface BotProposal {
  calls: BotCall[];
  /** calls と同じ並び。持ち主に見せる形。 */
  changes: DomainChange[];
  /** calls と同じ並び。提案したときの対象の値の写し。 */
  basis: string[];
  evidence: TurnEvidence;
}

export interface BotWorld {
  ledger: Ledger;
  board: Board;
  artifacts: readonly Artifact[];
  domain: unknown;
}

const WRITE_TOOLS: ReadonlySet<string> = new Set(["write_records", "kanban_add", "kanban_update", "save_artifact", "start_job"]);
/** 裏付けとして残すページの文字数の合計。D1 の1行に収める。 */
const EVIDENCE_CHARS = 400_000;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function ops(args: Record<string, unknown>): Record<string, unknown>[] {
  return Array.isArray(args["ops"]) ? args["ops"].map(record) : [];
}

/** 呼び出しが、読むだけか、書くか、消すか。 */
export function toolEffect(call: ToolCall): ToolEffect {
  const args = record(call.args);
  const tool = domainPack().tools?.find((item) => item.name === call.name);
  if (tool) return typeof tool.effect === "function" ? tool.effect(call.args) : tool.effect ?? "write";
  if (!WRITE_TOOLS.has(call.name)) return "read";
  if (call.name === "save_artifact" && args["op"] === "list") return "read";
  if (call.name === "save_artifact" && args["op"] === "delete") return "delete";
  if (call.name === "kanban_update" && args["delete"] === true) return "delete";
  if (call.name === "write_records" && ops(args).some((op) => op["delete"] === true)) return "delete";
  return "write";
}

const OUTSIDE_TOOLS: ReadonlySet<string> = new Set(["web_search", "run_agent", "delegate_tasks", "read_file"]);

/** 外のページや、外の仕組みの返事や、人から受け取ったかもしれないファイルを読むツールか。パックのツールは、外の情報を読むものが混ざるので、すべて外とみなす。 */
export function readsOutside(name: string): boolean {
  return OUTSIDE_TOOLS.has(name) || name.startsWith("browser_") || name.startsWith("mcp_") || domainPack().tools?.some((tool) => tool.name === name) === true;
}

/**
 * 承認したときに同じ対象へ当たるよう、呼び出しを整える。カードの id は動かすたびに振り直されるので、振られた id を書いておく。
 */
export function settledCall(call: ToolCall, result: unknown, state: unknown): BotCall {
  const args = { ...record(call.args) };
  // カードの文はリンクにならないので、見せるときも当てるときも、記録のリンクを名前だけにする。
  if (call.name === "kanban_add" || call.name === "kanban_update") for (const key of ["title", "body"]) if (typeof args[key] === "string") args[key] = plainRecordLinks(args[key], recordTitles(state));
  const id = record(result)["id"];
  return { name: call.name, args: call.name === "kanban_add" && typeof id === "string" ? { ...args, id } : args };
}

/** 対象の今の値。文字列が同じなら、値は変わっていない。 */
export function targetBasis(world: BotWorld, call: BotCall): string {
  if (call.name === "kanban_add" || call.name === "kanban_update") {
    const card = world.board.cards.get(text(call.args["id"]));
    return card ? JSON.stringify([card.title, card.state, card.body, card.due, card.deletedAt]) : "";
  }
  if (call.name === "save_artifact") {
    const target = artifactOf(world, call.args);
    // 記録の書き出しは、当てるときに本文を作り直す。見せた本文と違うものを書かないよう、本文も比べる。
    const body = exportedOf(world, call.args)?.body ?? "";
    return target || body ? JSON.stringify([target?.id ?? "", target?.updatedAt ?? 0, body]) : "";
  }
  if (call.name === "write_records") {
    return JSON.stringify(ops(call.args).map((op) => recordValue(world, op)));
  }
  const tool = domainPack().tools?.find((item) => item.name === call.name);
  return tool?.describe ? JSON.stringify(tool.describe(world.domain, call.args)) : "";
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function artifactOf(world: BotWorld, args: Record<string, unknown>): Artifact | undefined {
  const id = text(args["id"]);
  if (id) return world.artifacts.find((row) => row.id === id);
  const source = text(args["record"]) ? `record:${text(args["record"])}` : "";
  return source ? world.artifacts.find((row) => row.source === source) : undefined;
}

/**
 * パックの記録は、変える前の値を含む describe の結果で比べる。read は計算で出した値や調べた日も返すので、
 * 書く項目と関係のない更新で「変わった」とみなしてしまう。
 */
function recordValue(world: BotWorld, op: Record<string, unknown>): unknown {
  const kind = text(op["kind"]);
  const id = text(op["id"]);
  if (kind === "note") return world.ledger.notes.get(id) ?? null;
  if (kind === "thread_memo") return world.ledger.memos.get(id) ?? null;
  const records = domainPack().records;
  if (!records?.kinds.includes(kind)) return null;
  return records.describe?.(world.domain, recordOp(op)) ?? records.read?.(world.domain, kind, id) ?? null;
}

function exportedOf(world: BotWorld, args: Record<string, unknown>): { title: string; body: string } | null {
  const id = text(args["record"]);
  return id ? domainPack().exportArtifact?.(world.domain, id) ?? null : null;
}

function recordOp(op: Record<string, unknown>): DomainRecordOp {
  return {
    kind: text(op["kind"]),
    id: text(op["id"]),
    fields: record(op["fields"]),
    ...(op["delete"] === true ? { delete: true } : {}),
    ...(op["create"] === true ? { create: true } : {})
  };
}

/** 呼び出しを、持ち主が読む形にする。内部の識別子は出さない。 */
export function describeCall(world: BotWorld, call: BotCall): DomainChange {
  const { args } = call;
  if (call.name === "kanban_add") {
    return { title: `カード「${text(args["title"])}」を足す`, lines: compact([line("状態", args["state"] === "未着手" ? "" : text(args["state"])), line("期限", text(args["due"])), line("本文", text(args["body"]))]) };
  }
  if (call.name === "kanban_update") {
    const card = world.board.cards.get(text(args["id"]));
    const name = card?.title ?? (text(args["title"]) || "カード");
    if (args["delete"] === true) return { title: `カード「${name}」を消す`, lines: [] };
    return {
      title: `カード「${name}」を直す`,
      lines: compact([change("題", card?.title, args["title"]), change("状態", card?.state, args["state"]), change("本文", card?.body, args["body"])])
    };
  }
  if (call.name === "save_artifact") {
    const target = artifactOf(world, args);
    const exported = exportedOf(world, args);
    const title = text(args["title"]) || exported?.title || target?.title || "記録の書き出し";
    if (args["op"] === "delete") return { title: `Artifact「${target?.title ?? title}」を消す`, lines: [line("共有リンク", "あれば開けなくなる")!] };
    return {
      title: target ? `Artifact「${target.title}」を書き直す` : `Artifact「${title}」を作る`,
      lines: compact([target ? change("題", target.title, args["title"]) : null, line("本文", exported?.body ?? text(args["body"]))])
    };
  }
  if (call.name === "write_records") {
    const rows = ops(args).map((op) => describeRecord(world, op));
    if (rows.length === 1) return rows[0]!;
    return { title: rows.map((row) => row.title).join("、"), lines: rows.flatMap((row) => row.lines.map((item) => ({ ...item, label: `${row.title}：${item.label}` }))) };
  }
  const tool = domainPack().tools?.find((item) => item.name === call.name);
  return tool?.describe?.(world.domain, args) ?? { title: tool?.title ?? "記録を書く", lines: [] };
}

function describeRecord(world: BotWorld, op: Record<string, unknown>): DomainChange {
  const kind = text(op["kind"]);
  const id = text(op["id"]);
  const fields = record(op["fields"]);
  if (kind === "note") {
    const note = world.ledger.notes.get(id);
    const name = note?.title || text(fields["title"]) || "無題";
    if (op["delete"] === true) return { title: `ノート「${name}」を消す`, lines: [] };
    return {
      title: note ? `ノート「${name}」を直す` : `ノート「${name}」を足す`,
      lines: compact([
        note ? change("題", note.title, fields["title"]) : null,
        change("数値", note?.value === null || note?.value === undefined ? undefined : String(note.value), fields["value"]),
        change("本文", note?.body, fields["body"])
      ])
    };
  }
  if (kind === "thread_memo") {
    if (op["delete"] === true) return { title: "会話のメモを消す", lines: [] };
    return { title: "会話のメモを書く", lines: compact([change("本文", world.ledger.memos.get(id)?.body, fields["memo_body"])]) };
  }
  const records = domainPack().records;
  const described = records?.describe?.(world.domain, recordOp(op));
  if (described) return described;
  const name = records?.link?.(world.domain, kind, id)?.title;
  return { title: `${name ? `「${name}」` : records?.readNames?.[kind] ?? "記録"}を${op["delete"] === true ? "消す" : "書く"}`, lines: [] };
}

function line(label: string, after: string): DomainChange["lines"][number] | null {
  return after ? { label, after } : null;
}

function change(label: string, before: string | undefined, after: unknown): DomainChange["lines"][number] | null {
  if (after === undefined || after === null || typeof after === "object") return null;
  const next = String(after);
  if (before === undefined || before === "") return line(label, next);
  return before === next ? null : { label, before, after: next || "なし" };
}

function compact(rows: (DomainChange["lines"][number] | null)[]): DomainChange["lines"] {
  return rows.filter((row) => row !== null);
}

/** 承認で書き込みを確かめ直すのに要る分だけ残す。呼び出しに URL が出てくるページと、パックの読むツールの結果。 */
export function evidenceFor(calls: readonly BotCall[], evidence: TurnEvidence): TurnEvidence {
  const body = JSON.stringify(calls);
  let left = EVIDENCE_CHARS;
  const fits = (size: number) => {
    if (size > left) return false;
    left -= size;
    return true;
  };
  return {
    ...(evidence.ownerText ? { ownerText: evidence.ownerText } : {}),
    pages: evidence.pages.filter((page) => body.includes(JSON.stringify(page.url).slice(1, -1)) && fits(page.text.length)),
    toolResults: evidence.toolResults.filter((row) => toolEffect({ name: row.name, args: {} }) === "read" && fits(JSON.stringify(row.result ?? null).length))
  };
}

/** 提案を作る。world は、書き込む前の記録。 */
export function buildProposal(world: BotWorld, calls: readonly BotCall[], evidence: TurnEvidence): BotProposal {
  // 同じ回で足したカードを、続けて直すことがある。名前を出せるよう、足したことにして読む。
  const cards = new Map(world.board.cards);
  const changes = calls.map((call) => {
    const change = describeCall({ ...world, board: { cards } }, call);
    const id = text(call.args["id"]);
    if (call.name === "kanban_add" && id && !cards.has(id)) {
      cards.set(id, { title: text(call.args["title"]), state: "未着手", due: null, body: text(call.args["body"]), refs: [], deletedAt: null });
    }
    return change;
  });
  return {
    calls: [...calls],
    changes,
    basis: calls.map((call) => targetBasis(world, call)),
    evidence: evidenceFor(calls, evidence)
  };
}

/** 提案のうち、選んだ書き込みだけにする。picked は calls の番号。 */
export function pickProposal(proposal: BotProposal, picked: readonly number[]): BotProposal {
  const keep = <T>(rows: readonly T[]) => rows.filter((_, index) => picked.includes(index));
  return { calls: keep(proposal.calls), changes: keep(proposal.changes), basis: keep(proposal.basis), evidence: proposal.evidence };
}

/** 提案したあとに対象が変わったもの。無ければ空。 */
export function staleChanges(world: BotWorld, proposal: BotProposal): string[] {
  return proposal.calls.flatMap((call, index) => (targetBasis(world, call) === proposal.basis[index] ? [] : [proposal.changes[index]?.title ?? ""]));
}
