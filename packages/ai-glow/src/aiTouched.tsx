/**
 * AI が変えたものに、光を1度だけ流す。見た目は ai-glow.css。ここは「どれが変わったか」を数える。
 *
 * - 比べる相手は、その一覧を前に見たときの状態（seenStore.ts）。端末に残し、サーバーを通してほかの端末とも合わせる。
 * - 利用者が自分で書いたあと（ownWrite）しばらくの変化は光らせない。
 * - 光は、その欄の大半が画面に入ったときに流す。画面の外の欄は、見えるまで待つ。
 */
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { browserStorage, createSeenStore, hashRows } from "./seenStore";

/** 利用者が自分で書いたあと、この間に変わった値は光らせない（その返事で変わる値を含む）。 */
const OWN_WRITE_QUIET_MS = 6000;
/** 光を待つ長さ。画面の外の欄は、この間にスクロールして見えたときに流す。 */
const TRAIL_MS = 30_000;

/** 端末とサーバーに残す置き場の名前。 */
export const SEEN_STORE_KEY = "fudo-ai-seen:main";

/** 試していたときの置き場（殻とパックで分けていた）。残っていれば消す。 */
const LEGACY_STORE_KEYS = ["fudo-ai-seen:shell", "fudo-ai-seen:pack"];
try {
  for (const key of LEGACY_STORE_KEYS) globalThis.localStorage?.removeItem(key);
} catch {
  // 端末の置き場が使えないときは何もしない。
}

/** 一覧ごとに、前に見た状態（ハッシュ）。 */
const lastSeen = createSeenStore(SEEN_STORE_KEY, browserStorage());

/** 画面から書いた時刻。画面の書き込み（殻の postJson、パックの write）が書く。 */
export const ownWrite = { at: 0 };

export interface TouchedOptions {
  /** 隠れている間（別の画面を見ている間）は比べない。見えたときに、前に見た状態と比べる。 */
  hidden?: boolean;
  /** 新しく現れた行は光らせない（利用者が作るもの。会話の一覧など）。 */
  ignoreNew?: boolean;
}

/**
 * 表示している値（行 → 表示の文字）を前に見た状態と比べ、変わった行を返す。初めて見る一覧では光らせない。
 * 返す値は回数つき（同じ行が続けて変わっても、もう一度流す）。
 */
export function useAiTouched(scope: string, values: Readonly<Record<string, string>>, options: TouchedOptions = {}): ReadonlyMap<string, number> {
  const { hidden = false, ignoreNew = false } = options;
  const [touched, setTouched] = useState<ReadonlyMap<string, number>>(new Map());
  const signature = JSON.stringify(values);
  useEffect(() => {
    if (hidden) return;
    const before = lastSeen.get(scope);
    const now = hashRows(values);
    lastSeen.set(scope, now);
    if (!before) return;
    if (Date.now() - ownWrite.at < OWN_WRITE_QUIET_MS) return;
    const changed = Object.keys(now).filter((key) => now[key] !== before[key] && !(ignoreNew && before[key] === undefined));
    if (changed.length === 0) return;
    const marks = new Map<string, number>();
    setTouched((current) => {
      const next = new Map(current);
      for (const key of changed) {
        const count = (current.get(key) ?? 0) + 1;
        next.set(key, count);
        marks.set(key, count);
      }
      return next;
    });
    // 次の変化で消さないよう、片付けは描画と切り離す。消すのは、その後にまた光っていない行だけ。
    setTimeout(() => {
      setTouched((current) => {
        const next = new Map(current);
        for (const [key, count] of marks) if (next.get(key) === count) next.delete(key);
        return next;
      });
    }, TRAIL_MS);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, signature, hidden]);
  return touched;
}

/** 変わった欄の中に置く光。置く側の要素は position: relative にする。 */
export function AiTrail(props: { count: number | undefined }) {
  if (!props.count) return null;
  return <TrailLight key={props.count} />;
}

function TrailLight() {
  const ref = useRef<HTMLSpanElement>(null);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry && entry.intersectionRatio >= 0.6) {
        setPlaying(true);
        observer.disconnect();
      }
    }, { threshold: [0.6] });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return <span ref={ref} aria-hidden className="fudo-ai-trail" data-playing={playing ? "" : undefined} />;
}

/** フックを JSX の途中で使うための包み。 */
export function TouchedScope(props: { scope: string; values: Readonly<Record<string, string>>; options?: TouchedOptions; children: (touched: ReadonlyMap<string, number>) => ReactNode }) {
  const touched = useAiTouched(props.scope, props.values, props.options);
  return <>{props.children(touched)}</>;
}

/** 一覧の行が何か所かで描かれるときに、変わった行を配る。 */
export const TouchedContext = createContext<ReadonlyMap<string, number>>(new Map());

/** 行の id で、配られた光を置く。 */
export function ContextTrail(props: { id: string }) {
  return <AiTrail count={useContext(TouchedContext).get(props.id)} />;
}
