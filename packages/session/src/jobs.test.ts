import { installDomainPack, resetDomainPack, type DomainJobRun, type DomainPack } from "agent";
import { afterEach, describe, expect, it } from "vitest";
import { advancePackJobs, jobResultOf, settlePackJob, type JobRunner } from "./jobs";
import { createSession, type Session } from "./session";

type Job = { id: string; run?: DomainJobRun; result?: unknown };

function pack(): DomainPack {
  return {
    id: "fake",
    empty: () => ({ jobs: [] as Job[] }),
    dump: (state) => ({ dialogue: state, files: [] }),
    load: (stored) => stored.dialogue ?? { jobs: [] },
    calcNames: [],
    calcs: () => new Map(),
    jobs: [{ kind: "k", steps: () => ["a"], runStep: () => 1 }],
    pendingJobs: (state) => (state as { jobs: Job[] }).jobs.filter((job) => !job.result).map((job) => ({ id: job.id, kind: "k", input: {}, ...(job.run ? { run: job.run } : {}) })),
    noteJobRun: (state, id, run) => ({ jobs: (state as { jobs: Job[] }).jobs.map((job) => (job.id === id ? { ...job, run } : job)) }),
    settleJob: (state, id, result) => {
      const jobs = (state as { jobs: Job[] }).jobs;
      return jobs.some((job) => job.id === id && !job.result) ? { jobs: jobs.map((job) => (job.id === id ? { ...job, result } : job)) } : state;
    }
  } as DomainPack;
}

function withJob(): Session {
  const session = createSession();
  return { ...session, desk: { ...session.desk, domain: { jobs: [{ id: "j1" }] } } };
}

function runner(name: string, timeoutMs: number, calls: string[], fail = false): JobRunner {
  return { name, timeoutMs, dispatch: async (request) => { calls.push(`${name}:${request.id}`); if (fail) throw new Error("quota"); } };
}

const runOf = (session: Session) => (session.desk.domain as { jobs: Job[] }).jobs[0]!.run;

describe("時間のかかる仕事の走らせ先", () => {
  afterEach(() => resetDomainPack());

  it("先頭から頼み、時間切れなら次へ、どこも駄目ならブラウザに回す", async () => {
    installDomainPack(pack());
    const calls: string[] = [];
    const runners = [runner("actions", 300, calls), runner("vercel", 360, calls)];
    const first = await advancePackJobs(withJob(), runners, 1_000);
    expect(runOf(first)).toEqual({ runner: "actions", at: 1_000 });
    // 待ち時間の内は頼み直さない。
    expect(await advancePackJobs(first, runners, 1_200)).toBe(first);
    const second = await advancePackJobs(first, runners, 1_400);
    expect(runOf(second)).toEqual({ runner: "vercel", at: 1_400 });
    const third = await advancePackJobs(second, runners, 2_000);
    expect(runOf(third)).toEqual({ runner: "browser", at: 2_000 });
    expect(await advancePackJobs(third, runners, 9_000)).toBe(third);
    expect(calls).toEqual(["actions:j1", "vercel:j1"]);
  });

  it("頼めなかった走らせ先はすぐ飛ばし、走らせ先が無ければブラウザに回す", async () => {
    installDomainPack(pack());
    const calls: string[] = [];
    const next = await advancePackJobs(withJob(), [runner("actions", 300, calls, true), runner("vercel", 360, calls)], 1_000);
    expect(runOf(next)).toEqual({ runner: "vercel", at: 1_000 });
    expect(runOf(await advancePackJobs(withJob(), [], 5))).toEqual({ runner: "browser", at: 5 });
  });

  it("結果は形を確かめてから当て、待っていない仕事には当てない", () => {
    installDomainPack(pack());
    expect(jobResultOf({ id: "j1", result: { ok: true, output: { a: 1 } } })).toMatchObject({ id: "j1" });
    expect(jobResultOf({ id: "j1", result: { ok: true, output: [1] } })).toBeNull();
    expect(jobResultOf({ id: "", result: { ok: false } })).toBeNull();
    const session = withJob();
    const settled = settlePackJob(session, "j1", { ok: true, output: { a: 1 } });
    expect(settled).not.toBe(session);
    expect(settlePackJob(settled, "j1", { ok: true, output: { a: 2 } })).toBe(settled);
  });
});
