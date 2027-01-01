import { useSyncExternalStore } from "react";

/** 画面の操作が届かなかったときの知らせ。どの画面で起きても1枚だけ出す。 */
export type OpFailure = {
  text: string;
  /** 再読み込みで直ることがある（ログインが切れているときは、読み直すとログインの画面に出る）。 */
  reload: boolean;
};

/** サーバーが、画面の状態ではなくエラーを返した。 */
export class PostError extends Error {
  constructor(readonly status: number, readonly reason: string | null) {
    super(reason ?? `status ${status}`);
    this.name = "PostError";
  }
}

/** 版が古いときは、別の帯が再読み込みを促すので、ここでは何も出さない。 */
export function opFailureOf(error: unknown): OpFailure | null {
  if (error instanceof Error && error.message === "stale_build") return null;
  if (error instanceof PostError) {
    return error.status === 401 || error.status === 403
      ? { text: "ログインを確かめられませんでした。再読み込みしてください", reload: true }
      : { text: "できませんでした。もう一度試してください", reload: false };
  }
  return { text: "つながりませんでした。続くときは再読み込みしてください", reload: true };
}

let current: OpFailure | null = null;
const listeners = new Set<() => void>();

function set(next: OpFailure | null): void {
  if (current === next) return;
  current = next;
  for (const listener of listeners) listener();
}

export function reportOpFailure(error: unknown): void {
  const next = opFailureOf(error);
  if (next) set(next);
}

export function clearOpFailure(): void {
  set(null);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useOpFailure(): OpFailure | null {
  return useSyncExternalStore(subscribe, () => current);
}
