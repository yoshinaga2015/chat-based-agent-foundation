import { REPORT_NOTE_MAX, createReport, issueRepo, newReportId, readReport, reportDetail } from "./report";
import {
  capabilityGapsFromEnv,
  capsInput,
  deskAllowSend,
  deskSetUnattendedCaps,
  domainPack,
  domainRoute,
  gmailCredentials,
  parseSpeakAttachments,
  type SpeakAttachment,
  productBrowserSession,
  resolveDailyTokenCap,
  SHARE_DAYS,
  artifactInput,
  type Desk,
  type DomainRoute,
  threadRoomId
} from "agent";
import {
  saveArtifact,
  deleteArtifact,
  addCard,
  draftSkill,
  browserHandoffThreadId,
  completeBrowserHandoff,
  typeBrowserHandoff,
  draftSpeak,
  enableFlow,
  interruptTurn,
  deleteThread,
  editCard,
  moveCard,
  searchThreads,
  proposePlan,
  completeMcpOAuth,
  createThread,
  deleteItem,
  mergeCommit,
  mergeSpeakCommit,
  applySessionOps,
  newSpeakRunId,
  speakRunLabel,
  probeMcpServer,
  dismissNotice,
  removeMcpServer,
  renameThread,
  setThreadModel,
  selectThread,
  resolvePlan,
  runDomainRoute,
  saveFlow,
  saveMcpServer,
  startJob,
  startMcpOAuth,
  UTTERANCE_CHARS,
  viewOf,
  writeMemo,
  writeNote,
  saveVaultLogin,
  removeVaultLogin,
  type Session
} from "session";
import { resolveServerBuildId, staleBuildHttpResponse } from "./build-id";
import { STUB_USER_ID } from "./constants";
import { SHARE_PATH, createShare, listShares, revokeArtifactShares, revokeShare, shareOrigin, type ShareRow } from "./share";
import { applyAi, applyProcessEnv } from "./env";
import { corsHeadersFor, rejectBadOrigin } from "./security";
import { speakLogSseResponse, sseFrame, tokenBatches } from "./speak-sse";
import {
  runningSpeakRuns,
  cancelSpeakRuns,
  speakRunWanted,
  appendSpeakEvent,
  beginTurn,
  commitSession,
  currentGeneration,
  enqueueSpeakRun,
  finishSpeakRun,
  loadFullSession,
  saveSeen,
  seenOf,
  readSpeakRun,
  startSpeakRun
} from "./store";
import { addTokens, loadTokensToday } from "./usage";
import { sendConfirmedMail } from "./mail-send";
import { readBotBriefs, readBotMarks, readRoomRow } from "./bot-store";
import { applyBotOps, botsRoute, mentionBots } from "./bots-route";
import { tellRoom } from "./room-do";
import { applyCanvasOpsOf, canvasForTurn, canvasRoute, canvasSelection, withCanvasOutcome, type CanvasSelection } from "./canvas-route";
import { tickClock } from "./clock";
import { productBrowserSessionFromWorker } from "./browser-act-do";
import { sandboxCliRunner } from "./user-sandbox";
import { agentHostFor } from "./agent-host";
import { documentsRoute } from "./documents-route";
import { domainDocumentStore } from "./documents";
import { jobResultOf, seatBotRooms, settlePackJob } from "session";
import { advanceJobs } from "./jobRunners";
import { SPEAK_HEARTBEAT_MS, PACK_JOB_RESULT_PATH } from "./constants";

import { parseSeenHeader } from "./seen";

const SEEN_UPLOAD_HEADER = "x-fudo-seen";
const SEEN_WANT_HEADER = "x-fudo-seen-want";

export { sseFrame };

export async function handleApi(
  request: Request,
  env: Env,
  gapMs = 40,
  ctx?: ExecutionContext
): Promise<Response> {
  applyProcessEnv(env);
  applyAi(env);
  const blocked = rejectBadOrigin(request, env);
  if (blocked) return blocked;

  const url = new URL(request.url);
  // サービス用の入口と、時間のかかる仕事の結果の入口は、画面を持たない呼び手も使うので、画面の版は確かめない。
  const serviceCall = domainRoute(request.method, url.pathname)?.service === true || url.pathname === PACK_JOB_RESULT_PATH;
  const stale = serviceCall ? null : staleBuildHttpResponse(request, resolveServerBuildId(env.FUDO_BUILD_ID));
  if (stale) return stale;

  try {
    // 画面が要求に相乗りさせた「前に見た状態」を置く。返事は待たせない。
    const seenUpload = parseSeenHeader(request.headers.get(SEEN_UPLOAD_HEADER));
    if (seenUpload) {
      const saving = saveSeen(env, seenUpload).catch(() => undefined);
      if (ctx) ctx.waitUntil(saving);
      else await saving;
    }
    if (request.method === "POST" && url.pathname === "/api/seen") {
      // タブを離れるときに、まだ送っていない分だけを送る入口。中身は上の見出しで受け取り済み。
      return new Response(null, { status: 204 });
    }
    if (request.method === "GET" && url.pathname === "/api/session") {
      // 3つの読み込みは互いに待つ必要がないので並べる（順に待つと、それぞれの往復が積み重なる）。
      const timing = serverTiming();
      const wantSeen = request.headers.get(SEEN_WANT_HEADER) === "1";
      const [session, tokensToday, activeSpeaks] = await Promise.all([
        timing.step("load", () => loadFullSession(env, { seen: wantSeen })),
        timing.step("usage", () => loadTokensToday(env.DB, STUB_USER_ID)),
        timing.step("runs", () => runningSpeakRuns(env))
      ]);
      const seen = wantSeen ? (seenOf(session) as object | undefined) : undefined;
      const body = JSON.stringify({ ...((await productView(env, session, tokensToday, activeSpeaks)) as object), ...(seen ? { seen } : {}) });
      return new Response(body, { status: 200, headers: { "content-type": "application/json; charset=utf-8", "server-timing": timing.header() } });
    }
    if (request.method === "GET" && url.pathname === "/api/speak/stream") {
      const runId = url.searchParams.get("runId") ?? "";
      if (!runId) return json(400, { reason: "run_required" });
      return speakLogSseResponse(
        runId,
        (id, after) => readSpeakRun(env, id, after),
        corsHeadersFor(request, env),
        Math.max(20, gapMs)
      );
    }
    if (url.pathname === "/api/documents" || url.pathname.startsWith("/api/documents/")) {
      return documentsRoute(request, url, env, STUB_USER_ID);
    }
    if (request.method === "GET" && url.pathname.startsWith("/api/domain-documents/")) {
      return domainDocumentResponse(env, decodeURIComponent(url.pathname.slice("/api/domain-documents/".length)));
    }
    if (url.pathname === "/api/bots/mention" && request.method === "POST") {
      const asked = await mentionBots(env, await readJson(request), Date.now());
      return "session" in asked ? json(200, await productView(env, asked.session)) : json(asked.status, { reason: asked.reason, constraint: asked.constraint });
    }
    if (url.pathname === "/api/bots" || url.pathname.startsWith("/api/bots/")) return botsRoute(request, url, env);
    if (url.pathname === "/api/canvas" || url.pathname.startsWith("/api/canvas/")) return canvasRoute(request, url, env);
    const route = domainRoute(request.method, url.pathname);
    if (route) return apiDomainRoute(route, request, url, env, ctx);
    if (request.method === "GET" && url.pathname === "/api/mcp/oauth/callback") {
      const session = await loadFullSession(env);
      const finished = await completeMcpOAuth(session, {
        code: url.searchParams.get("code") ?? undefined,
        state: url.searchParams.get("state") ?? undefined,
        error: url.searchParams.get("error") ?? undefined,
        error_description: url.searchParams.get("error_description") ?? undefined
      });
      await commitSession(env, finished.session, session);
      const target = new URL("/?pane=ability", finished.redirectOrigin);
      return Response.redirect(target.toString(), 302);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeadersFor(request, env) });
    }
    if (request.method === "GET" && url.pathname === "/api/threads") {
      return json(200, { threads: searchThreads(await loadFullSession(env), url.searchParams.get("q")?.slice(0, 200) ?? "") });
    }
    if (request.method === "GET" && url.pathname === "/api/artifact/shares") {
      const shares = await listShares(env.DB, STUB_USER_ID, url.searchParams.get("id") ?? "", Date.now());
      return json(200, { shares: shares.map((row) => shareView(row, env, request)) });
    }
    if (request.method === "GET" && url.pathname === "/api/report") {
      const report = await readReport(env.DB, STUB_USER_ID, url.searchParams.get("id") ?? "");
      return report ? json(200, { report }) : json(404, { reason: "record_not_found" });
    }
    if (request.method !== "POST") return new Response(null, { status: 404 });
    if (url.pathname === "/api/artifact") {
      const body = await readJson(request);
      const record = text(body, "record");
      if (record) {
        // 記録の書き出しはパックが作る（題と本文）。同じ記録からは同じ Artifact を書き直す。
        const session = await loadFullSession(env);
        const exported = domainPack().exportArtifact?.(session.desk.domain, record) ?? null;
        if (!exported) return json(400, { reason: "record_not_found" });
        return mutate(env, (s) => saveArtifact(s, { ...exported, source: `record:${record}` }, Date.now()));
      }
      const checked = artifactInput(body);
      if (!checked.ok) return json(400, { reason: checked.reason, constraint: checked.detail.constraint });
      return mutate(env, (s) => saveArtifact(s, checked.value, Date.now()));
    }
    if (url.pathname === "/api/artifact/delete") {
      const id = text(await readJson(request), "id");
      await revokeArtifactShares(env.DB, STUB_USER_ID, id);
      return mutate(env, (s) => deleteArtifact(s, id));
    }
    if (url.pathname === "/api/artifact/share") {
      // 外へ公開するので、画面から人が押したときだけ作る（チャットのツールには無い）。
      const body = await readJson(request);
      const days = Number(body.days);
      if (!(SHARE_DAYS as readonly number[]).includes(days)) return json(400, { reason: "invalid_value", constraint: `days は ${SHARE_DAYS.join(" | ")}` });
      const session = await loadFullSession(env);
      const artifact = session.desk.artifacts.find((row) => row.id === text(body, "id"));
      if (!artifact) return json(404, { reason: "record_not_found" });
      const now = Date.now();
      const mode = body.mode === "latest" ? "latest" : "fixed";
      const created = await createShare(env.DB, STUB_USER_ID, artifact, days, now, mode);
      const shares = await listShares(env.DB, STUB_USER_ID, artifact.id, now);
      return json(200, { share: shareView(created, env, request), shares: shares.map((row) => shareView(row, env, request)) });
    }
    if (url.pathname === "/api/report") {
      // 問題の報告。全文は製品に残し、Issue の下書き（要約と報告 ID）を返す。起票は利用者が GitHub で中身を確かめて送る。
      const body = await readJson(request);
      const note = text(body, "note").trim();
      const index = Number(body.index);
      if (!note) return json(400, { reason: "invalid_value", constraint: "何が起きたかを書く" });
      if ([...note].length > REPORT_NOTE_MAX) return json(400, { reason: "invalid_value", constraint: `${REPORT_NOTE_MAX} 字まで` });
      const session = await loadFullSession(env);
      const detail = Number.isInteger(index)
        ? reportDetail(session, text(body, "threadId"), index, note, Date.now(), env.FUDO_BUILD_ID?.trim() || null, newReportId())
        : null;
      if (!detail) return json(404, { reason: "record_not_found" });
      return json(200, { draft: await createReport(env.DB, STUB_USER_ID, detail, issueRepo(env.FUDO_ISSUE_REPO)) });
    }
    if (url.pathname === "/api/artifact/unshare") {
      const body = await readJson(request);
      const now = Date.now();
      await revokeShare(env.DB, STUB_USER_ID, text(body, "token"));
      const shares = await listShares(env.DB, STUB_USER_ID, text(body, "id"), now);
      return json(200, { shares: shares.map((row) => shareView(row, env, request)) });
    }

    if (url.pathname === "/api/thread") {
      const body = await readJson(request);
      const id = text(body, "id");
      const title = text(body, "title");
      const model = text(body, "model");
      if (model) {
        const current = await loadFullSession(env);
        const next = setThreadModel(current, id, model);
        if (!next) return json(400, { reason: "model_unknown" });
        const saved = await commitSession(env, next, current);
        return json(200, await productView(env, saved));
      }
      if (title) return mutate(env, (s) => renameThread(s, id, title));
      if (id) return mutate(env, (s) => selectThread(s, id));
      const busy = new Set((await runningSpeakRuns(env)).flatMap((run) => (run.threadId ? [run.threadId] : [])));
      return mutate(env, (s) => createThread(s, Date.now(), busy));
    }
    if (url.pathname === "/api/thread/delete") {
      const id = text(await readJson(request), "id");
      // 返答の走っている会話を消すと、終わった返答の行き場がなくなる。
      if ((await runningSpeakRuns(env)).some((run) => run.threadId === id)) return json(409, { reason: "speak_active" });
      // 会話で Bot に聞いたやり取りも、一緒に消す。
      if (await readRoomRow(env.DB, STUB_USER_ID, threadRoomId(id))) await tellRoom(env, threadRoomId(id), "/destroy");
      return mutate(env, (s) => deleteThread(s, id));
    }
    if (url.pathname === "/api/card") {
      const body = await readJson(request);
      // id があれば書き直し、なければ足す。
      if (text(body, "id")) return mutate(env, (s) => editCard(s, text(body, "id"), { title: text(body, "title"), body: text(body, "body") }, Date.now()));
      const state = text(body, "state");
      return mutate(env, (s) => addCard(s, text(body, "title"), Date.now(), state || undefined));
    }
    if (url.pathname === "/api/move") {
      const body = await readJson(request);
      return mutate(env, (s) => moveCard(s, text(body, "id"), text(body, "state"), Date.now()));
    }
    if (url.pathname === "/api/skill") {
      const body = await readJson(request);
      return mutate(env, (s) => draftSkill(s, {
        name: text(body, "name"),
        description: text(body, "description"),
        body: text(body, "body"),
        material: text(body, "material") === "memo" ? "memo" : "utterance"
      }, Date.now()));
    }
    if (url.pathname === "/api/workflow") {
      const body = await readJson(request);
      const calc = text(body, "calc");
      const job = text(body, "job");
      return mutate(env, (s) => saveFlow(s, {
        name: text(body, "name"),
        id: text(body, "name"),
        schedule: scheduleOf(body),
        steps: job
          ? [{ type: "start_job", id: "job", name: job }]
          : calc
            ? [{ type: "run_calc", id: "calc", name: calc }]
            : [{ type: "thread_post", id: "post", text: text(body, "post") || "起きた" }]
      }, Date.now()));
    }
    if (url.pathname === "/api/enable") {
      const body = await readJson(request);
      return mutate(env, (s) => enableFlow(s, text(body, "id"), body["enabled"] === true));
    }
    if (url.pathname === "/api/delete") {
      const body = await readJson(request);
      return mutate(env, (s) => deleteItem(s, text(body, "kind"), text(body, "id"), Date.now()));
    }
    if (url.pathname === "/api/notice") {
      const body = await readJson(request);
      const scopeRaw = text(body, "scope");
      const scope =
        scopeRaw === "notice" || scopeRaw === "ability" || scopeRaw === "all"
          ? scopeRaw
          : "all";
      const id = text(body, "id") || undefined;
      return mutate(env, (s) => dismissNotice(s, scope, id));
    }
    if (url.pathname === "/api/mcp") {
      const body = await readJson(request);
      const op = text(body, "op") || "upsert";
      if (op === "remove") {
        return mutate(env, (s) => removeMcpServer(s, text(body, "id")));
      }
      if (op === "probe") {
        return mutate(env, (s) => probeMcpServer(s, text(body, "id")));
      }
      if (op === "oauth_start") {
        const origin = request.headers.get("Origin") || "http://127.0.0.1:4174";
        const redirectUri = `${origin}/api/mcp/oauth/callback`;
        const session = await loadFullSession(env);
        const started = await startMcpOAuth(
          session,
          {
            catalogId: text(body, "catalogId") || undefined,
            name: text(body, "name") || undefined,
            url: text(body, "url") || undefined
          },
          redirectUri,
          origin
        );
        await commitSession(env, started.session, session);
        if ("authorizeUrl" in started) {
          return json(200, { authorizeUrl: started.authorizeUrl });
        }
        // registration_unsupported は Bearer フォールバック用。400 にしない。
        if (started.error === "registration_unsupported") {
          return json(200, { reason: started.error, ...(await productView(env, started.session) as object) });
        }
        return json(400, { reason: started.error, ...(await productView(env, started.session) as object) });
      }
      const authRaw = text(body, "auth");
      const auth = authRaw === "bearer" || authRaw === "oauth" || authRaw === "none" ? authRaw : undefined;
      return mutate(env, (s) => saveMcpServer(s, {
        id: text(body, "id") || undefined,
        name: text(body, "name") || undefined,
        url: text(body, "url") || undefined,
        auth,
        secret: text(body, "secret") || undefined,
        catalogId: text(body, "catalogId") || undefined,
        confirmUnknownHost: body["confirmUnknownHost"] === true
      }));
    }
    if (url.pathname === "/api/clock") {
      const body = await readJson(request);
      const tick = await tickClock(env, morningUtc(text(body, "date"), intOf(body, "hour", 9), intOf(body, "minute", 0)));
      if (tick.kind === "busy") return json(409, { reason: "speak_active" });
      return json(200, await productView(env, tick.session));
    }
    if (url.pathname === "/api/plan") {
      const body = await readJson(request);
      const decision = text(body, "decision");
      if (decision === "approve" || decision === "reject") {
        return mutate(env, (s) =>
          resolvePlan(s, decision, Date.now(), {
            threadId: text(body, "threadId") || undefined,
            agentHost: agentHostFor(env, STUB_USER_ID)
          })
        );
      }
      return mutate(env, async (s) => proposePlan(s, text(body, "text"), Date.now()));
    }
    if (url.pathname === PACK_JOB_RESULT_PATH) {
      // 外の走らせ先（Actions、Vercel）と画面が、時間のかかる仕事の結果を返す。
      const parsed = jobResultOf(await readJson(request));
      if (!parsed) return json(400, { reason: "invalid_value" });
      const session = await loadFullSession(env);
      const next = settlePackJob(session, parsed.id, parsed.result);
      if (next !== session) await commitSession(env, next, session);
      return json(200, { ok: true, applied: next !== session });
    }
    if (url.pathname === "/api/mail-enabled") {
      const body = await readJson(request);
      if (typeof body["enabled"] !== "boolean") return json(400, { reason: "invalid_value" });
      const enabled = body["enabled"];
      return mutate(env, (session) => ({ ...session, desk: deskAllowSend(session.desk, enabled) }));
    }
    if (url.pathname === "/api/unattended-caps") {
      const checked = capsInput(await readJson(request));
      if (!checked.ok) return json(400, { reason: "invalid_value", detail: checked.constraint });
      return mutate(env, (session) => ({ ...session, desk: deskSetUnattendedCaps(session.desk, checked.caps) }));
    }
    if (url.pathname === "/api/mail/send") {
      const body = await readJson(request);
      const session = await loadFullSession(env);
      const delivered = await sendConfirmedMail({
        desk: session.desk,
        raw: body,
        now: Date.now(),
        from: env.FUDO_OWNER_EMAIL?.trim() ?? "",
        credentials: gmailCredentials({
          FUDO_GMAIL_CLIENT_ID: env.FUDO_GMAIL_CLIENT_ID,
          FUDO_GMAIL_CLIENT_SECRET: env.FUDO_GMAIL_CLIENT_SECRET,
          FUDO_GMAIL_REFRESH_TOKEN: env.FUDO_GMAIL_REFRESH_TOKEN
        })
      });
      if (!delivered.ok) return json(delivered.status, { reason: delivered.reason, detail: delivered.detail });
      const next = await commitSession(env, { ...session, desk: delivered.desk }, session);
      return json(200, await productView(env, next));
    }
    if (url.pathname === "/api/vault") {
      const body = await readJson(request);
      const session = await loadFullSession(env);
      if (text(body, "op") === "delete") {
        const saved = removeVaultLogin(session, text(body, "origin"));
        if ("error" in saved) return json(400, { reason: saved.error });
        return json(200, await productView(env, await commitSession(env, saved, session)));
      }
      const saved = await saveVaultLogin(session, {
        origin: text(body, "origin"),
        username: text(body, "username"),
        password: text(body, "password")
      });
      if ("error" in saved) return json(400, { reason: saved.error });
      return json(200, await productView(env, await commitSession(env, saved, session)));
    }
    if (url.pathname === "/api/note") {
      const body = await readJson(request);
      const valueRaw = body["value"];
      return mutate(env, (s) => writeNote(s, {
        id: text(body, "id"),
        title: text(body, "title"),
        body: text(body, "body"),
        value: typeof valueRaw === "number" && Number.isFinite(valueRaw) ? valueRaw : valueRaw === null ? null : undefined
      }, Date.now()));
    }
    if (url.pathname === "/api/memo") {
      const body = await readJson(request);
      return mutate(env, (s) => writeMemo(s, { id: text(body, "id"), body: text(body, "body") }, Date.now()));
    }
    if (url.pathname === "/api/job") {
      const body = await readJson(request);
      return mutate(env, (s) => startJob(s, text(body, "name") || "demo.ping", Date.now()));
    }
    if (url.pathname === "/api/interrupt") {
      const body = await readJson(request);
      const runIds = Array.isArray(body["runIds"]) ? body["runIds"].filter((id): id is string => typeof id === "string") : [];
      // 返答を指定したら、その返答だけを止める。ほかの指示の返答は走らせ続ける。
      if (runIds.length > 0) {
        await cancelSpeakRuns(env, runIds);
        return json(200, await productView(env, await loadFullSession(env)));
      }
      await beginTurn(env);
      return mutate(env, (s) => interruptTurn(s, Date.now()));
    }
    if (url.pathname === "/api/speak") {
      return speak(request, env, gapMs, ctx);
    }
    if (url.pathname === "/api/browser-handoff") {
      return browserHandoff(request, env, gapMs, ctx);
    }
    if (url.pathname === "/api/migrate") {
      const body = await readJson(request);
      const { tryImportBlob } = await import("./store");
      await tryImportBlob(env, body as unknown as import("session").SessionBlob);
      const session = await loadFullSession(env);
      return json(200, await productView(env, session));
    }
    return new Response(null, { status: 404 });
  } catch (error) {
    console.error("api_error", error instanceof Error ? error.name : "unknown");
    return new Response(null, { status: 500 });
  }
}

async function apiDomainRoute(route: DomainRoute, request: Request, url: URL, env: Env, ctx?: ExecutionContext): Promise<Response> {
  // 段ごとの時間を Server-Timing で返す（ブラウザの開発者ツールで見られる）。
  const timing = serverTiming();
  const session = await timing.step("load", () => loadFullSession(env));
  const outcome = await timing.step("handle", () => runDomainRoute(
    route,
    {
      method: request.method,
      path: url.pathname,
      headers: (name) => request.headers.get(name),
      query: (name) => url.searchParams.get(name),
      json: () => readJson(request),
      bytes: async () => new Uint8Array(await request.arrayBuffer()),
      putOriginal: async (key, bytes, media) => {
        if (!env.DOCS || !key.startsWith("u/") || key.includes("..")) return false;
        await env.DOCS.put(key, bytes, { httpMetadata: { contentType: media } });
        return true;
      }
    },
    session,
    Date.now()
  ));
  if (outcome.kind === "file") {
    return new Response(outcome.bytes, {
      headers: {
        "content-type": outcome.contentType,
        "content-disposition": `attachment; filename="${outcome.filename}"`,
        "x-content-type-options": "nosniff"
      }
    });
  }
  if (outcome.kind === "error") return json(outcome.status, { reason: outcome.reason });
  // 待っている時間のかかる仕事を、走らせ先に頼むか次へ回す。何も変わらなければ保存しない（見るだけの読み込みを速くする）。
  const advanced = await advanceJobs(env, outcome.session);
  if (advanced !== session) outcome.session = await timing.step("commit", () => commitSession(env, advanced, session));
  if (outcome.after) {
    const work = runAfter(env, outcome.after);
    if (ctx) ctx.waitUntil(work);
    else await work;
  }
  // サービス用の入口と、パックの部品だけを読み込む入口には、画面の状態を返さない。パックが返した値だけにする。
  if (route.service) return json(200, outcome.extra ?? {});
  const view = route.bare ? {} : await timing.step("view", () => productView(env, outcome.session));
  const body = JSON.stringify({ ...(view as object), ...(outcome.extra ?? {}) });
  return new Response(body, { status: 200, headers: { "content-type": "application/json; charset=utf-8", "server-timing": timing.header() } });
}

/** 経路が応答のあとに残した仕事を、そのときの最新のセッションに当てて保存する。失敗しても応答には響かせない。 */
async function runAfter(env: Env, after: (desk: Desk) => Promise<Desk>): Promise<void> {
  try {
    const latest = await loadFullSession(env);
    const desk = await after(latest.desk);
    if (desk !== latest.desk) await commitSession(env, { ...latest, desk }, latest);
  } catch (error) {
    console.warn(`after-route work failed: ${error instanceof Error ? error.message : "error"}`);
  }
}

/** 段ごとの時間を測り、Server-Timing の値にする。 */
function serverTiming() {
  const steps: string[] = [];
  return {
    async step<T>(name: string, fn: () => Promise<T>): Promise<T> {
      const start = Date.now();
      try {
        return await fn();
      } finally {
        steps.push(`${name};dur=${Date.now() - start}`);
      }
    },
    header: () => steps.join(", ")
  };
}

async function mutate(env: Env, fn: (session: Session) => Session | Promise<Session>): Promise<Response> {
  const session = await loadFullSession(env);
  const next = await commitSession(env, await advanceJobs(env, await fn(session)), session);
  return json(200, await productView(env, next));
}

async function productView(env: Env, session: Session, tokensToday?: number, running?: Awaited<ReturnType<typeof runningSpeakRuns>>): Promise<unknown> {
  const tokenCap = resolveDailyTokenCap(process.env);
  // 互いに待つ必要がないので並べる。
  const [today, activeSpeaks, botMarks] = await Promise.all([
    tokensToday ?? loadTokensToday(env.DB, STUB_USER_ID),
    running ?? runningSpeakRuns(env),
    readBotMarks(env.DB, STUB_USER_ID)
  ]);
  return {
    ...(viewOf(session, { tokensToday: today, tokenCap }) as object),
    ...botMarks,
    activeSpeak: activeSpeaks.at(-1) ?? null,
    activeSpeaks,
    documentsEnabled: Boolean(env.DOCS),
    capabilityGaps: capabilityGapsFromEnv(
      {
        ANTHROPIC_API_KEY: env.ANTHROPIC_API_KEY,
        FUDO_CONTAINERS: env.FUDO_CONTAINERS,
        GITHUB_APP_ID: env.GITHUB_APP_ID,
        GITHUB_APP_PRIVATE_KEY: env.GITHUB_APP_PRIVATE_KEY,
        GITHUB_APP_INSTALLATION_ID: env.GITHUB_APP_INSTALLATION_ID,
        FUDO_AGENT_REPOS: env.FUDO_AGENT_REPOS,
        FUDO_OWNER_EMAIL: env.FUDO_OWNER_EMAIL,
        FUDO_GMAIL_CLIENT_ID: env.FUDO_GMAIL_CLIENT_ID,
        FUDO_GMAIL_CLIENT_SECRET: env.FUDO_GMAIL_CLIENT_SECRET,
        FUDO_GMAIL_REFRESH_TOKEN: env.FUDO_GMAIL_REFRESH_TOKEN
      },
      Boolean(env.DOCS)
    )
  };
}

async function speak(
  request: Request,
  env: Env,
  gapMs: number,
  ctx?: ExecutionContext
): Promise<Response> {
  const body = await readJson(request);
  const textValue = typeof body["text"] === "string" ? body["text"] : "";
  const parsed = parseSpeakAttachments(body["attachments"]);
  if (!parsed.ok) return json(400, { reason: parsed.reason });
  if (textValue.trim().length > UTTERANCE_CHARS) return json(400, { reason: "too_long" });

  // 後から送った指示で、前の指示の返答を止めない。止めるのは、利用者が止める操作をしたときだけ。
  const mine = await currentGeneration(env);
  const loaded = await loadFullSession(env);
  let committed = loaded;
  // 送った画面が開いていた会話に返す。開いている会話はほかの端末と共有なので、それだけを見ると別の会話に入ることがある。
  // threadId が null なら新しい会話、ない（古い画面）なら今の会話。消えた会話なら、新しい会話にする。
  if (body["threadId"] !== undefined) committed = inSpokenThread(committed, body["threadId"]);
  // 会話がまだなければ、受け付けた時点で作る。返答ごとに作ると、続けて送った返答が同じ id の会話を別々に作り、片方が消えるため。
  if (!committed.activeThreadId) committed = createThread(committed, Date.now());
  if (committed !== loaded) committed = await commitSession(env, committed, loaded);
  const runId = newSpeakRunId();
  const originThreadId = committed.activeThreadId;
  await startSpeakRun(env, { runId, threadId: originThreadId, generation: mine, label: speakRunLabel(textValue, parsed.attachments) });
  const canvas = canvasSelection(body["canvas"]);
  const turn: SpeakTurnInput = { runId, text: textValue, attachments: parsed.attachments, generation: mine, originThreadId, gapMs, ...(canvas ? { canvas } : {}) };
  // 返答は、画面との接続から切り離して SessionDO の予約実行で最後まで走らせる。スマホの画面を閉じても打ち切られない。
  // 予約実行を使えない環境（手元など）では、これまでどおりこの要求の中で走らせる。
  if (!(await enqueueSpeakRun(env, turn))) {
    const work = runSpeakTurn(env, turn, committed);
    if (ctx) ctx.waitUntil(work);
    else void work;
  }

  return speakLogSseResponse(
    runId,
    (id, after) => readSpeakRun(env, id, after),
    corsHeadersFor(request, env),
    Math.max(20, gapMs)
  );
}

/** 送った画面が開いていた会話を、今の会話にする。 */
function inSpokenThread(session: Session, threadId: unknown): Session {
  const id = typeof threadId === "string" && session.threads.some((thread) => thread.id === threadId) ? threadId : null;
  return id === session.activeThreadId ? session : { ...session, activeThreadId: id };
}

export interface SpeakTurnInput {
  runId: string;
  text: string;
  attachments: SpeakAttachment[];
  /** 受け付けたときの世代。あとから送られた発話があれば、この返答は書き戻さない。 */
  generation: number;
  originThreadId: string | null;
  gapMs: number;
  /** Canvas を開いて送ったとき、その Canvas と、選んでいた項目と、見えていた範囲。 */
  canvas?: CanvasSelection;
}

/** 返答を1回走らせ、進み具合と結果を SessionDO の記録に書く。base がなければ、走り始めた時点のセッションを読む。 */
export async function runSpeakTurn(env: Env, input: SpeakTurnInput, base?: Session): Promise<void> {
  const { runId, originThreadId, gapMs } = input;
  const textValue = input.text;
  const mine = input.generation;
  const parsed = { attachments: input.attachments };
  const loaded = base ?? await loadFullSession(env);
  // 順番を待つ間に利用者が別の会話を開いていても、送った会話に対して返答する。
  const committed = originThreadId && loaded.activeThreadId !== originThreadId && loaded.threads.some((thread) => thread.id === originThreadId)
    ? { ...loaded, activeThreadId: originThreadId }
    : loaded;
  const tokenCap = resolveDailyTokenCap(process.env);
  const [tokensToday, bots, canvas] = await Promise.all([loadTokensToday(env.DB, STUB_USER_ID), readBotBriefs(env.DB, STUB_USER_ID), canvasForTurn(env, input.canvas)]);
  let lastStatus = "考えています…";
  const push = async (name: string, data: unknown) => {
    if (name === "status" && data && typeof data === "object" && typeof (data as { text?: unknown }).text === "string") lastStatus = (data as { text: string }).text;
    await appendSpeakEvent(env, runId, { name, data });
  };
  // 資料を何件も読むときなど、長く何も書かない間も生きていると分かるよう、状態を書き直す（SessionDO が止まった返答を見分ける）。
  const heartbeat = setInterval(() => {
    void push("status", { text: lastStatus }).catch(() => undefined);
  }, SPEAK_HEARTBEAT_MS);
  try {
    await push("run", { runId, threadId: originThreadId });
    await push("status", { text: "考えています…" });
    await wait(gapMs);
    if (!(await speakRunWanted(env, runId, mine))) {
      await push("done", { interrupted: true, view: await productView(env, committed, tokensToday) });
      await finishSpeakRun(env, runId, "interrupted");
      return;
    }
    console.log("[fudo] speak run start", runId, parsed.attachments.length, Math.round(parsed.attachments.reduce((sum, item) => sum + item.dataBase64.length + (item.pages ?? []).reduce((pages, page) => pages + page.dataBase64.length, 0), 0) / 1024));
    const draft = await draftSpeak(committed, textValue, Date.now(), undefined, parsed.attachments, {
      tokensToday,
      tokenCap
    }, {
      onStatus: (text) => {
        void push("status", { text });
      },
      cliRunner: sandboxCliRunner(env, STUB_USER_ID),
      agentHost: agentHostFor(env, STUB_USER_ID),
      browserSession: productBrowserSessionFromWorker(env),
      documentStore: domainDocumentStore(env),
      bots,
      ...canvas,
      onTool: (event) => {
        void push("tool", event);
        void push("status", { text: event.status === "running" ? event.label : "考えています…" });
      }
    });
    if (draft.rejected) {
      await push("done", {
        interrupted: true,
        view: await productView(env, committed, tokensToday),
        reason: draft.rejected
      });
      await finishSpeakRun(env, runId, "interrupted");
      return;
    }
    if (!(await speakRunWanted(env, runId, mine))) {
      await push("done", { interrupted: true, view: await productView(env, committed, tokensToday) });
      await finishSpeakRun(env, runId, "interrupted");
      return;
    }
    // 返答の文は組み上がっているので、まとめて少ない回数で流す（1回の起動で DO へ出せる要求の数に上限がある）。
    for (const text of tokenBatches(draft.tokens)) {
      if (!(await speakRunWanted(env, runId, mine))) {
        await push("done", { interrupted: true, view: await productView(env, committed, tokensToday) });
        await finishSpeakRun(env, runId, "interrupted");
        return;
      }
      await push("token", { text });
    }
    const pin = originThreadId ?? draft.next.activeThreadId;
    // Canvas は先に当て、当てられなかった分を返答に書いてから保存する。
    const spoken = withCanvasOutcome(seatBotRooms(draft.next, pin), pin, await applyCanvasOpsOf(env, draft.sessionOps));
    const latest = await loadFullSession(env);
    // ターンの間にほかが保存した記録（外の走らせ先の結果など）を、ターンを始めたときの状態で上書きしない。
    const next = await commitSession(
      env,
      applySessionOps(pin ? mergeSpeakCommit(latest, spoken, pin, committed) : mergeCommit(committed, spoken, latest), draft.sessionOps, Date.now()),
      latest
    );
    await applyBotOps(env, draft.sessionOps, pin, Date.now());
    const after = draft.tokensUsed > 0
      ? await addTokens(env.DB, STUB_USER_ID, draft.tokensUsed)
      : tokensToday;
    await push("done", { interrupted: false, view: await productView(env, next, after) });
    await finishSpeakRun(env, runId, "done");
  } catch (error) {
    console.error("[fudo] speak run failed", runId, error instanceof Error ? `${error.name}: ${error.message}`.slice(0, 300) : "unknown");
    try {
      await push("done", { interrupted: true, view: await productView(env, committed, tokensToday) });
    } catch {
      // ignore
    }
    await finishSpeakRun(env, runId, "failed");
  } finally {
    clearInterval(heartbeat);
  }
}

async function browserHandoff(
  request: Request,
  env: Env,
  gapMs: number,
  ctx?: ExecutionContext
): Promise<Response> {
  const body = await readJson(request);
  const action = text(body, "action");
  if (action === "type") {
    const typed = typeof body["text"] === "string" ? body["text"] : "";
    const committed = await loadFullSession(env);
    const browser = productBrowserSessionFromWorker(env) ?? productBrowserSession(process.env);
    const result = await typeBrowserHandoff(committed, typed, browser);
    if (!result.ok) return json(400, { reason: result.reason });
    return json(200, { ok: true });
  }
  if (action !== "complete" && action !== "fail") return json(400, { reason: "invalid_action" });

  const note = typeof body["note"] === "string" ? body["note"] : undefined;
  const resolve =
    action === "fail"
      ? { outcome: "failed" as const, note }
      : { outcome: "done" as const };

  const mine = await currentGeneration(env);
  const committed = await loadFullSession(env);
  const tokenCap = resolveDailyTokenCap(process.env);
  const tokensToday = await loadTokensToday(env.DB, STUB_USER_ID);
  const runId = newSpeakRunId();
  const originThreadId = browserHandoffThreadId(committed) ?? committed.activeThreadId;
  await startSpeakRun(env, { runId, threadId: originThreadId, generation: mine });

  const work = (async () => {
    let lastStatus = "考えています…";
    const push = async (name: string, data: unknown) => {
      if (name === "status" && data && typeof data === "object" && typeof (data as { text?: unknown }).text === "string") lastStatus = (data as { text: string }).text;
      await appendSpeakEvent(env, runId, { name, data });
    };
    // 資料を何件も読むときなど、長く何も書かない間も生きていると分かるよう、状態を書き直す（SessionDO が止まった返答を見分ける）。
    const heartbeat = setInterval(() => {
      void push("status", { text: lastStatus }).catch(() => undefined);
    }, SPEAK_HEARTBEAT_MS);
    try {
      await push("run", { runId, threadId: originThreadId });
      await push("status", { text: "考えています…" });
      await wait(gapMs);
      if (!(await speakRunWanted(env, runId, mine))) {
        await push("done", { interrupted: true, view: await productView(env, committed, tokensToday) });
        await finishSpeakRun(env, runId, "interrupted");
        return;
      }
      const draft = await completeBrowserHandoff(
        committed,
        Date.now(),
        undefined,
        { tokensToday, tokenCap },
        {
          cliRunner: sandboxCliRunner(env, STUB_USER_ID),
        agentHost: agentHostFor(env, STUB_USER_ID),
          browserSession: productBrowserSessionFromWorker(env),
          onTool: (event) => {
            void push("tool", event);
            void push("status", { text: event.status === "running" ? event.label : "考えています…" });
          }
        },
        resolve
      );
      if (!(await speakRunWanted(env, runId, mine))) {
        await push("done", { interrupted: true, view: await productView(env, committed, tokensToday) });
        await finishSpeakRun(env, runId, "interrupted");
        return;
      }
      // 返答の文は組み上がっているので、まとめて少ない回数で流す（1回の起動で DO へ出せる要求の数に上限がある）。
      for (const text of tokenBatches(draft.tokens)) {
        if (!(await speakRunWanted(env, runId, mine))) {
          await push("done", { interrupted: true, view: await productView(env, committed, tokensToday) });
          await finishSpeakRun(env, runId, "interrupted");
          return;
        }
        await push("token", { text });
      }
      const latest = await loadFullSession(env);
      const pin = originThreadId ?? draft.next.activeThreadId;
      // ターンの間にほかが保存した記録（外の走らせ先の結果など）を、ターンを始めたときの状態で上書きしない。
      const next = await commitSession(
        env,
        applySessionOps(pin ? mergeSpeakCommit(latest, draft.next, pin, committed) : mergeCommit(committed, draft.next, latest), draft.sessionOps, Date.now()),
        latest
      );
      const after = draft.tokensUsed > 0
        ? await addTokens(env.DB, STUB_USER_ID, draft.tokensUsed)
        : tokensToday;
      await push("done", { interrupted: false, view: await productView(env, next, after) });
      await finishSpeakRun(env, runId, "done");
    } catch (error) {
      console.error("[fudo] speak run failed", runId, error instanceof Error ? `${error.name}: ${error.message}`.slice(0, 300) : "unknown");
      try {
        await push("done", { interrupted: true, view: await productView(env, committed, tokensToday) });
      } catch {
        // ignore
      }
      await finishSpeakRun(env, runId, "failed");
    } finally {
      clearInterval(heartbeat);
    }
  })();

  if (ctx) ctx.waitUntil(work);
  else void work;

  return speakLogSseResponse(
    runId,
    (id, after) => readSpeakRun(env, id, after),
    corsHeadersFor(request, env),
    Math.max(20, gapMs)
  );
}

function shareView(row: ShareRow, env: Env, request: Request): { token: string; url: string; createdAt: number; expiresAt: number; mode: ShareRow["mode"] } {
  return { token: row.token, url: `${shareOrigin(env, request)}${SHARE_PATH}${row.token}`, createdAt: row.createdAt, expiresAt: row.expiresAt, mode: row.mode };
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" }
  });
}

async function readJson(request: Request): Promise<Record<string, unknown>> {
  const raw = await request.text();
  if (!raw) return {};
  const parsed = JSON.parse(raw) as unknown;
  return parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : {};
}

function text(body: Record<string, unknown>, key: string): string {
  const value = body[key];
  return typeof value === "string" ? value : "";
}

function scheduleOf(body: Record<string, unknown>): unknown {
  const kind = text(body, "schedule") || "daily";
  if (kind === "interval") {
    return { kind: "interval", everyHours: intOf(body, "everyHours", 1) };
  }
  const hour = intOf(body, "hour", 9);
  const minute = intOf(body, "minute", 0);
  if (kind === "weekly") return { kind: "weekly", weekday: intOf(body, "weekday", 4), hour, minute };
  if (kind === "monthly") return { kind: "monthly", date: intOf(body, "date", 15), hour, minute };
  return { kind: "daily", hour, minute };
}

function intOf(body: Record<string, unknown>, key: string, fallback: number): number {
  const value = body[key];
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? Math.trunc(parsed) : fallback;
}

/** date + 任意の時分を日本時間の壁時計として UTC ms にする。既定は 9:00。 */
function morningUtc(date: string, hour = 9, minute = 0): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return Date.parse("2026-10-15T00:00:00Z");
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), hour, minute, 0) - 9 * 60 * 60 * 1000;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** パックが預けた資料の原本を、画面で開けるように返す。どの原本かはパックが決め、殻は中身を見ない。 */
async function domainDocumentResponse(env: Env, docId: string): Promise<Response> {
  const bucket = env.DOCS;
  if (!bucket || !/^[0-9A-Za-z-]{1,80}$/.test(docId)) return json(404, { reason: "not_found" });
  const session = await loadFullSession(env);
  const original = domainPack().documentOriginal?.(session.desk.domain, docId) ?? null;
  if (!original) return json(404, { reason: "not_found" });
  const object = await bucket.get(original.key);
  if (!object) return json(404, { reason: "not_found" });
  return new Response(object.body, {
    status: 200,
    headers: {
      "content-type": original.media,
      "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(original.name)}`,
      "x-content-type-options": "nosniff",
      // docId は預けるたびに振り直すので、同じ id の中身は変わらない。端末にだけ置き、開き直すたびに取りに行かない。
      "cache-control": "private, max-age=31536000, immutable"
    }
  });
}
