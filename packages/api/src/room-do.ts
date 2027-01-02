import { DurableObject } from "cloudflare:workers";
import {
  applyOnce,
  closeTurn,
  dropBot,
  dueTalks,
  emptyRoom,
  expireTurns,
  isWaiting,
  markLooked,
  markSent,
  markTold,
  meetPeople,
  needsNote,
  nestAsks,
  openTurn,
  roomLast,
  roomNoteMessages,
  roomTurnView,
  roomWakeAt,
  stopTurns,
  takeAnswer,
  trimRoom,
  turnReplies,
  untoldTurns,
  type BotTalk,
  type RoomAnswer,
  type RoomCancel,
  type RoomSay,
  type RoomState,
  type RoomTurn
} from "agent";
import type { QuickJob, QuickReport, RoomNoteJob, RoomNoteReport } from "./bot-runner";
import { deleteRoomRow, readBotOverview, saveRoomRow, type BotRow } from "./bot-store";
import { settleMention } from "session";
import { STUB_USER_ID } from "./constants";
import { commitSession, loadFullSession } from "./store";

/** 届けられなかったときに、もう一度試すまでの間。 */
const RETRY_MS = 10 * 1000;

/** key は送り物の名前。届いたか分からずに送り直しても、二度当てない。 */
export type RoomPost = { key: string } & RoomPosted;
export type RoomPosted =
  | { op: "say"; members: string[]; say: RoomSay }
  | { op: "answer"; ask: string; answer: RoomAnswer; yen: number }
  | { op: "nest"; ask: string; to: string[]; texts: Record<string, string>; outside: boolean; yen: number };

/**
 * 会話1つの置き場。だれに何を頼み、だれが答えたかを持ち、Bot へ届け、そろったらまとめて終える。
 * 決まりは agent の botRoom.ts にある。ここは、保存と、届けることと、時刻の予約だけをする。
 * Bot の答えは待たない。答えは、その Bot の回が終わったときに、BotDO から届く。
 */
export class RoomDO extends DurableObject {
  private ready: Promise<void>;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ready = ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS room (id INTEGER PRIMARY KEY CHECK (id = 1), room_id TEXT NOT NULL, payload TEXT NOT NULL)");
    });
  }

  private load(): { id: string; state: RoomState } | null {
    const row = this.ctx.storage.sql.exec<{ room_id: string; payload: string }>("SELECT room_id, payload FROM room WHERE id = 1").toArray()[0];
    return row ? { id: row.room_id, state: { ...emptyRoom([]), ...(JSON.parse(row.payload) as RoomState) } } : null;
  }

  private save(id: string, state: RoomState): void {
    this.ctx.storage.sql.exec("INSERT INTO room (id, room_id, payload) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET payload = excluded.payload", id, JSON.stringify(state));
  }

  /** 今の状態に当てて保存する。待っている間に届いた答えを消さないよう、いつも読み直してから当てる。 */
  private change(apply: (state: RoomState) => RoomState): void {
    const loaded = this.load();
    if (loaded) this.save(loaded.id, apply(loaded.state));
  }

  private async tellBot(bot: string, path: string, body: Record<string, unknown>): Promise<boolean> {
    const { BOT } = this.env as Env;
    try {
      return (await BOT.get(BOT.idFromName(bot)).fetch(`https://bot${path}`, { method: "POST", body: JSON.stringify({ botId: bot, ...body }) })).ok;
    } catch (error) {
      console.warn("[fudo] room delivery failed", error instanceof Error ? error.message.slice(0, 200) : "unknown");
      return false;
    }
  }

  private async cancel(cancels: readonly RoomCancel[]): Promise<void> {
    await Promise.all(cancels.map((item) => this.tellBot(item.bot, "/untalk", { ask: item.ask })));
  }

  private async arm(now: number, retry = false): Promise<void> {
    const loaded = this.load();
    const at = loaded ? roomWakeAt(loaded.state, now) : null;
    if (at === null) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(retry && at <= now ? now + RETRY_MS : at);
  }

  private async publish(now: number): Promise<void> {
    const loaded = this.load();
    if (!loaded) return;
    const { id, state } = loaded;
    const members = state.members.map((member) => state.people.find((person) => person.id === member)).filter((person) => person !== undefined);
    await saveRoomRow((this.env as Env).DB, STUB_USER_ID, { id, members, open: state.turns.some((turn) => turn.state !== "closed"), last: roomLast(state) }, now);
  }

  async fetch(request: Request): Promise<Response> {
    await this.ready;
    const url = new URL(request.url);
    const now = Date.now();
    if (request.method === "GET") return Response.json({ state: this.load()?.state ?? null });
    const roomId = url.searchParams.get("room") ?? "";
    if (request.method !== "POST" || !roomId) return new Response("not found", { status: 404 });

    if (url.pathname === "/post") {
      const post = (await request.json()) as RoomPost;
      // 先に D1 を読む。読めなければ何も当てずに断り、送り手が送り直す。
      const { bots } = await readBotOverview((this.env as Env).DB, STUB_USER_ID);
      const held = this.load()?.state ?? (post.op === "say" ? emptyRoom(post.members) : null);
      // チャットの会話の部屋では、聞くたびに顔ぶれが増える。
      const known = held && post.op === "say" ? { ...held, members: [...new Set([...held.members, ...post.members])] } : held;
      if (known) {
        const next = applyOnce(known, post.key, (state) =>
          post.op === "say" ? openTurn(state, post.say, now) : post.op === "nest" ? nestAsks(state, post.ask, post) : takeAnswer(state, post.ask, post.answer, post.yen)
        );
        this.save(roomId, trimRoom(this.settlePeople(next, bots, now)));
      }
      await this.arm(now);
    } else if (url.pathname === "/stop" || url.pathname === "/drop") {
      const loaded = this.load();
      if (loaded) {
        const out = url.pathname === "/stop" ? stopTurns(loaded.state, now, url.searchParams.get("turn") || undefined) : dropBot(loaded.state, url.searchParams.get("bot") ?? "", now);
        this.save(loaded.id, out.state);
        await this.arm(now);
        await this.cancel(out.cancel);
      }
    } else if (url.pathname === "/destroy") {
      const loaded = this.load();
      this.ctx.storage.sql.exec("DELETE FROM room");
      await this.ctx.storage.deleteAlarm();
      if (loaded) {
        const out = stopTurns(loaded.state, now);
        await this.cancel(out.cancel);
        await Promise.all(out.state.turns.filter((turn) => turn.state === "closing").map((turn) => this.tellAsker(out.state, turn, false)));
      }
      await deleteRoomRow((this.env as Env).DB, STUB_USER_ID, roomId);
      return Response.json({ ok: true });
    } else return new Response("not found", { status: 404 });
    await this.publish(now);
    return Response.json({ ok: true });
  }

  /** 名前と顔を今のものにし、動いていない Bot への依頼は、届けずに答えなしにする。 */
  private settlePeople(state: RoomState, bots: readonly BotRow[], now: number): RoomState {
    let next = meetPeople(state, bots.map(({ bot }) => ({ id: bot.id, name: bot.config.name, face: bot.config.face })).filter((person) => state.members.includes(person.id) || state.turns.some((turn) => turn.asks.some((ask) => ask.bot === person.id) || (turn.from.kind === "bot" && turn.from.id === person.id))));
    const awake = new Set(bots.filter(({ bot }) => bot.status === "active").map(({ bot }) => bot.id));
    for (const ask of next.turns.filter((turn) => turn.state === "open").flatMap((turn) => turn.asks)) {
      if (ask.state === "queued" && !awake.has(ask.bot)) next = takeAnswer(next, ask.id, { kind: "absent", text: "止まっているため、答えられません。", at: now, sources: [], outside: false }, 0);
    }
    return next;
  }

  /** Bot から始めた話の返事を、その Bot に返す。 */
  private tellAsker(state: RoomState, turn: RoomTurn, awake: boolean): Promise<boolean> {
    if (turn.from.kind !== "bot") return Promise.resolve(true);
    return this.tellBot(turn.from.id, "/event", { kind: "peer", key: turn.id, about: turn.text, round: turn.round + 1, awake, ...turnReplies(state, turn) });
  }

  async alarm(): Promise<void> {
    await this.ready;
    const loaded = this.load();
    if (!loaded) return;
    const now = Date.now();
    const expired = expireTurns(loaded.state, now);
    if (expired.state !== loaded.state) this.save(loaded.id, expired.state);
    await this.cancel(expired.cancel);

    // 届ける直前に、Bot が動いているかを見る。頼んだ Bot が止まっていれば、その話ごとやめる。
    if (dueTalks(expired.state, loaded.id).length > 0) {
      const { bots } = await readBotOverview((this.env as Env).DB, STUB_USER_ID);
      const awake = new Set(bots.filter(({ bot }) => bot.status === "active").map(({ bot }) => bot.id));
      const cancels: RoomCancel[] = [];
      this.change((state) => {
        let next = this.settlePeople(state, bots, now);
        for (const { from } of next.turns.filter((turn) => turn.state === "open")) {
          if (from.kind !== "bot" || awake.has(from.id)) continue;
          const out = dropBot(next, from.id, now);
          next = out.state;
          cancels.push(...out.cancel);
        }
        return next;
      });
      await this.cancel(cancels);
    }
    const due = dueTalks(this.load()?.state ?? emptyRoom([]), loaded.id);
    const sent = await Promise.all(due.map(async ({ bot, talk }) => {
      if (talk.fresh && (await this.answerNow(loaded.id, bot, talk))) return { ask: talk.ask, ok: true };
      // 待っている間に止められていれば、届けない。
      if (!isWaiting(this.load()?.state ?? null, talk.ask)) return { ask: talk.ask, ok: true };
      return { ask: talk.ask, ok: await this.tellBot(bot, "/talk", { talk }) };
    }));
    // 届けている間に止められたか、部屋が消えていたら、届いた依頼を取り消す。
    const standing = this.load()?.state ?? null;
    await this.cancel(due.filter(({ talk }) => !isWaiting(standing, talk.ask)).map(({ bot, talk }) => ({ bot, ask: talk.ask })));
    this.change((state) => sent.filter((item) => item.ok).reduce((next, item) => markSent(next, item.ask), state));

    let failed = sent.some((item) => !item.ok);
    for (const turn of this.load()?.state.turns.filter((item) => item.state === "closing") ?? []) {
      if (!(await this.finish(loaded.id, turn))) failed = true;
    }
    for (const turn of untoldTurns(this.load()?.state ?? emptyRoom([]))) {
      if (!(await this.tellThread(turn))) failed = true;
    }
    const after = Date.now();
    await this.arm(after, failed);
    await this.publish(after);
  }

  /** 自分の記録を読むだけで答えられるなら、Bot の作業を待たずに答える。答えられなければ false。 */
  private async answerNow(roomId: string, bot: string, talk: BotTalk): Promise<boolean> {
    let quick: QuickReport = { answer: null, outside: false, yen: 0 };
    try {
      const response = await this.ctx.exports.BotRunner!({ props: {} }).fetch("https://bot-runner/quick", { method: "POST", body: JSON.stringify({ bot, talk, at: Date.now() } satisfies QuickJob) });
      if (response.ok) quick = (await response.json()) as QuickReport;
    } catch (error) {
      console.warn("[fudo] quick answer failed", roomId, error instanceof Error ? error.message.slice(0, 200) : "unknown");
    }
    const { answer, outside, yen } = quick;
    this.change((state) => (answer === null ? markLooked(state, talk.ask) : takeAnswer(state, talk.ask, { ...answer, at: Date.now(), sources: [], outside }, yen)));
    // 判断に使った分も、その Bot の費用と記録に入れる。
    if (yen > 0) await this.tellBot(bot, "/said", { talk, text: answer?.text ?? "", yen });
    return answer !== null;
  }

  /** 終わった話の答えを、聞いたチャットの会話へ書く。会話や発言が消えていれば、書かずに済ませる。 */
  private async tellThread(turn: RoomTurn): Promise<boolean> {
    const people = this.load()?.state.people ?? [];
    try {
      const session = await loadFullSession(this.env as Env);
      const next = settleMention(session, turn.thread!, roomTurnView(turn), people);
      if (next !== session) await commitSession(this.env as Env, next, session);
    } catch (error) {
      console.warn("[fudo] bot answers not saved", error instanceof Error ? error.message.slice(0, 200) : "unknown");
      return false;
    }
    this.change((state) => markTold(state, turn.id));
    return true;
  }

  /** 答えがそろった話を終える。Bot から始めた話はその Bot に返し、持ち主の話は、要るときだけ進行役がまとめる。 */
  private async finish(roomId: string, turn: RoomTurn): Promise<boolean> {
    const state = this.load()?.state;
    if (!state) return true;
    if (turn.from.kind === "bot") {
      const from = turn.from.id;
      const { bots } = await readBotOverview((this.env as Env).DB, STUB_USER_ID);
      const row = bots.find(({ bot }) => bot.id === from);
      // 持ち主が止めた話では、返事のために起こさない。
      const told = !row || (await this.tellAsker(state, turn, row.bot.status === "active" && turn.end !== "stopped"));
      if (told) this.change((next) => closeTurn(next, turn.id, { summary: null, yen: 0 }));
      return told;
    }
    let note: RoomNoteReport = { summary: null, yen: 0 };
    if (needsNote(turn)) {
      try {
        const response = await this.ctx.exports.BotRunner!({ props: {} }).fetch("https://bot-runner/note", { method: "POST", body: JSON.stringify({ messages: roomNoteMessages(state, turn), at: Date.now() } satisfies RoomNoteJob) });
        if (response.ok) note = (await response.json()) as RoomNoteReport;
      } catch (error) {
        console.error("[fudo] room note failed", roomId, error instanceof Error ? error.message.slice(0, 200) : "unknown");
      }
      // まとめられなくても、それぞれの答えは読める。
    }
    this.change((next) => closeTurn(next, turn.id, note));
    return true;
  }
}

/** key を省くと、送り直しのない1回きりの送り物になる。 */
export async function postRoom(env: Env, roomId: string, post: RoomPosted & { key?: string }): Promise<void> {
  const response = await env.ROOM.get(env.ROOM.idFromName(roomId)).fetch(`https://room/post?room=${encodeURIComponent(roomId)}`, { method: "POST", body: JSON.stringify({ ...post, key: post.key ?? crypto.randomUUID() }) });
  if (!response.ok) throw new Error(`room_${response.status}`);
}

export async function tellRoom(env: Env, roomId: string, path: "/stop" | "/destroy" | "/drop", more: { bot?: string; turn?: string } = {}): Promise<void> {
  await env.ROOM.get(env.ROOM.idFromName(roomId)).fetch(`https://room${path}?room=${encodeURIComponent(roomId)}&bot=${encodeURIComponent(more.bot ?? "")}&turn=${encodeURIComponent(more.turn ?? "")}`, { method: "POST" });
}

export async function readRoom(env: Env, roomId: string): Promise<RoomState | null> {
  const response = await env.ROOM.get(env.ROOM.idFromName(roomId)).fetch("https://room/state");
  return ((await response.json()) as { state: RoomState | null }).state;
}
