/**
 * パックの時間のかかる仕事の走らせ先。先頭から頼み、時間切れなら次へ回す（session の advancePackJobs）。
 * どちらも配備で鍵を置いたときだけ使う。どちらも無ければ、画面（ブラウザ）が走らせる。
 * 走らせ先は結果を /api/pack-job/result へ、Access のサービストークンで返す。
 */
import { advancePackJobs, type JobRunner } from "session";
import type { DomainJobRequest } from "agent";
import type { Session } from "session";

const ACTIONS_TIMEOUT_MS = 5 * 60_000;
const VERCEL_TIMEOUT_MS = 6 * 60_000;
const WORKFLOW_FILE = "pack-job.yml";

function toBase64(text: string): string {
  return btoa(String.fromCharCode(...new TextEncoder().encode(text)));
}

/** GitHub Actions の workflow_dispatch で頼む。入力は base64 の JSON（Actions の入力は文字列だけ）。 */
function actionsRunner(token: string, repo: string): JobRunner {
  return {
    name: "actions",
    timeoutMs: ACTIONS_TIMEOUT_MS,
    async dispatch(request: DomainJobRequest) {
      const response = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${WORKFLOW_FILE}/dispatches`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          accept: "application/vnd.github+json",
          "x-github-api-version": "2022-11-28",
          "user-agent": "pack-job-dispatch",
          "content-type": "application/json"
        },
        body: JSON.stringify({ ref: "main", inputs: { id: request.id, kind: request.kind, input: toBase64(JSON.stringify(request.input)) } })
      });
      if (response.status !== 204) throw new Error(`actions dispatch ${response.status}`);
    }
  };
}

/** Vercel の関数に頼む。関数はすぐ 202 を返し、組み終えたら結果を返しに来る。 */
function vercelRunner(url: string, secret: string): JobRunner {
  return {
    name: "vercel",
    timeoutMs: VERCEL_TIMEOUT_MS,
    async dispatch(request: DomainJobRequest) {
      const response = await fetch(url, {
        method: "POST",
        headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
        body: JSON.stringify({ id: request.id, kind: request.kind, input: request.input })
      });
      if (response.status !== 202 && response.status !== 200) throw new Error(`vercel dispatch ${response.status}`);
    }
  };
}

export function jobRunnersFromEnv(env: Env): JobRunner[] {
  const runners: JobRunner[] = [];
  if (env.FUDO_JOB_GITHUB_TOKEN && env.FUDO_JOB_GITHUB_REPO) runners.push(actionsRunner(env.FUDO_JOB_GITHUB_TOKEN, env.FUDO_JOB_GITHUB_REPO));
  if (env.FUDO_JOB_VERCEL_URL && env.FUDO_JOB_SECRET) runners.push(vercelRunner(env.FUDO_JOB_VERCEL_URL, env.FUDO_JOB_SECRET));
  return runners;
}

export function advanceJobs(env: Env, session: Session, now = Date.now()): Promise<Session> {
  return advancePackJobs(session, jobRunnersFromEnv(env), now);
}
