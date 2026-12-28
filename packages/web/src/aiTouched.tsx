/**
 * 試作（ai-glow-trial.css）: AI が変えたものに、光を1度だけ流す。殻の画面（会話の一覧、Artifact、カンバン、記憶とスキル）で使う。
 * 見た目は ai-glow-trial.css が開発者モードのときだけ付ける。ここは「どれが変わったか」を数えるだけ。
 * ドメインのパックにも同じ仕組みの写しがある（殻はパックを import しないため）。外すときは両方を消す。
 */
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { browserStorage, createSeenStore, hashRows } from "./seenStore";

/** 利用者が自分で書いたあと、この間に変わった値は光らせない（その返事で変わる値を含む）。 */
const OWN_WRITE_QUIET_MS = 6000;
/** 光を待つ長さ。画面の外の欄は、この間にスクロールして見えたときに流す。 */
const TRAIL_MS = 30_000;

/** 一覧ごとに、最後に見た値（のハッシュ）。端末に残し、再読み込みしても前に見たときと比べる（seenStore.ts）。 */
const lastSeen = createSeenStore("fudo-ai-seen:shell", browserStorage());

/** 画面で直した時刻。api.ts の postJson が書く。 */
export const ownWrite = { at: 0 };

/**
 * 表示している値（見出し → 表示の文字）を前の描画と比べ、変わった見出しを返す。
 * 比べる相手は、その一覧を最後に見たときの値（端末に残る）。チャットで変えてから画面を開き直しても光る。
 * 初めて見る一覧では光らせない。
 * 返す値は、光らせ直すための回数つき（同じ欄が続けて変わっても、もう一度流す）。
 */
export function useAiTouched(scope: string, values: Readonly<Record<string, string>>, hidden = false, ignoreNew = false): ReadonlyMap<string, number> {
  const [touched, setTouched] = useState<ReadonlyMap<string, number>>(new Map());
  const signature = JSON.stringify(values);
  useEffect(() => {
    // 隠れている間に読み直した値は、見えたときに光らせる。隠れている間は覚えない。
    if (hidden) return;
    const before = lastSeen.get(scope);
    const now = hashRows(values);
    lastSeen.set(scope, now);
    if (!before) return;
    if (Date.now() - ownWrite.at < OWN_WRITE_QUIET_MS) return;
    // ignoreNew: 新しく現れたものは光らせない（会話は利用者が作るので、題が変わったときだけ光らせる）。
    const changed = Object.keys(values).filter((key) => now[key] !== before[key] && !(ignoreNew && before[key] === undefined));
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
    // 次の変化で消さないよう、片付けは描画と切り離す。消すのは、その後にまた光っていない欄だけ。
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

/**
 * 変わった欄の中に置く光。置く側の要素は position: relative にする。
 * 欄の大半が画面に入ったときに1度だけ流す。画面の外（下のほうの行など）で流しても見えないため。
 */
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
export function TouchedScope(props: { scope: string; values: Readonly<Record<string, string>>; hidden?: boolean; children: (touched: ReadonlyMap<string, number>) => ReactNode }) {
  const touched = useAiTouched(props.scope, props.values, props.hidden);
  return <>{props.children(touched)}</>;
}

/** 一覧の行が多くの場所で描かれるとき（能力の画面）に、変わった行を配る。 */
export const TouchedContext = createContext<ReadonlyMap<string, number>>(new Map());

/** 行の id で、配られた光を置く。 */
export function ContextTrail(props: { id: string }) {
  return <AiTrail count={useContext(TouchedContext).get(props.id)} />;
}
