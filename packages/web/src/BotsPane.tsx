/** Bot の画面。目的を持って自分で動く Bot を作り、試し、有効にする。書き込みの提案と質問は、ここに集まる。 */
import { LoadFailure } from "./ui/ErrorBoundary";
import { Badge, Banner, Button, Checkbox, DropdownMenu, Empty, InputArea, Loader, Text } from "@cloudflare/kumo";
import {
  ArrowLeftIcon,
  ChatsCircleIcon,
  CheckCircleIcon,
  CircleDashedIcon,
  CircleIcon,
  DotsThreeIcon,
  MinusCircleIcon,
  PauseIcon,
  PencilSimpleIcon,
  PlayIcon,
  PlusIcon,
  TrashIcon,
  XIcon
} from "@phosphor-icons/react";
import {
  BOT_AUTONOMY_LABEL,
  BOT_OUTCOME_LABEL,
  BOT_STATUS_LABEL,
  BOT_TRIGGER_LABEL,
  TASK_STATE_LABEL,
  hideIds,
  plainRecordLinks,
  nextBotFace,
  type BotOutcome,
  type BotStatus,
  type BotTaskState,
  type DomainChange
} from "agent";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { BotDialog } from "./BotDialog";
import { RoomPane } from "./RoomPane";
import { ChatMarkdown } from "./ChatMarkdown";
import { botActions, getBotDetail, getBots, type BotDetailView, type BotReviewView, type BotRunStatus, type BotRunView, type BotsResult, type BotsView, type BotView } from "./bots";
import { clockText, dayKey, dayLabel } from "./chatTime";
import { BotFace, BotIcon, Faces, type BotMood } from "./ui/BotFace";
import { yenText } from "./UnattendedCostPage";

/** 動いている回があるあいだの、読み直しの間隔。 */
const POLL_MS = 3000;

type BadgeVariant = "success" | "secondary" | "warning" | "error" | "info" | "outline";

const STATUS_VARIANT: Record<BotStatus, BadgeVariant> = { draft: "outline", active: "success", paused: "secondary", done: "info" };
const OUTCOME_VARIANT: Record<BotOutcome, BadgeVariant> = { no_change: "secondary", progress: "success", done: "info", stuck: "warning", ask: "warning" };
/** 途中で終わった回。 */
const STOP_LABEL: Record<Exclude<BotRunStatus, "running" | "finished">, string> = {
  budget: "費用上限で停止",
  timeout: "時間切れ",
  failed: "失敗",
  lost: "中断",
  stopped: "停止",
  no_budget: "費用上限で未実行"
};

function whenText(at: number): string {
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  return `${dayKey(at) === dayKey(tomorrow.getTime()) ? "明日" : dayLabel(at, Date.now())} ${clockText(at)}`;
}

function wakeText(bot: BotView, stopped: boolean): string {
  if (bot.summary.runningSince !== null) return "実行中";
  if (bot.status !== "active") return BOT_STATUS_LABEL[bot.status];
  if (stopped) return "すべて停止中";
  if (bot.summary.wakeAt === null) return "待機中";
  return bot.summary.wakeAt <= Date.now() ? "まもなく実行" : `次回 ${whenText(bot.summary.wakeAt)}`;
}

/** 顔の目。持ち主を待っているときは、動いていなくても目を開ける。 */
function moodOf(bot: BotView, stopped: boolean, waiting: boolean): BotMood {
  if (bot.summary.runningSince !== null) return "working";
  if (waiting) return "asking";
  return bot.status === "active" && !stopped ? "awake" : "asleep";
}

export function BotsPane(props: {
  selectRequest: { id: string | null; room?: string; nonce: number } | null;
  /** 確認待ちの件数や記録が変わったので、画面の状態を読み直す。 */
  onRefresh: () => void;
  /** 文の中の id を、題に置き換えるための一覧。 */
  records: readonly { id: string; title: string }[];
}) {
  const [view, setView] = useState<BotsView | null>(null);
  const [selected, setSelected] = useState<string | null>(props.selectRequest?.id ?? null);
  /** 開いている会話。room が null なら、これから始める。 */
  const [talk, setTalk] = useState<{ room: string | null; startWith: string[] } | null>(props.selectRequest?.room ? { room: props.selectRequest.room, startWith: [] } : null);
  const [detail, setDetail] = useState<{ id: string; body: BotDetailView } | null>(null);
  const [editing, setEditing] = useState<"new" | "current" | null>(null);
  const [error, setError] = useState("");
  const [failed, setFailed] = useState(false);
  const { onRefresh } = props;

  const reload = useCallback(async () => {
    try {
      setView(await getBots());
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => void reload(), [reload]);
  useEffect(() => {
    if (!props.selectRequest) return;
    setSelected(props.selectRequest.id);
    setTalk(props.selectRequest.room ? { room: props.selectRequest.room, startWith: [] } : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.selectRequest?.nonce]);

  const names = useMemo(() => new Map([...props.records.map((row): [string, string] => [row.id, row.title]), ...(view?.bots ?? []).map((bot): [string, string] => [bot.id, bot.config.name])]), [props.records, view]);
  const openBot = (id: string | null) => {
    setSelected(id);
    setTalk(null);
  };
  const openTalk = (room: string | null, startWith: string[] = []) => {
    setSelected(null);
    setTalk({ room, startWith });
  };
  const current = view?.bots.find((bot) => bot.id === selected) ?? null;
  // 一覧の要約が変わったか、ここで何か操作したら、開いている Bot の中身も読み直す。
  const [acted, setActed] = useState(0);
  const stamp = current ? JSON.stringify([current.version, current.status, current.summary, view?.reviews.length, acted]) : "";
  useEffect(() => {
    if (!selected || !stamp) return;
    let stale = false;
    void getBotDetail(selected).then((body) => {
      if (!stale && body) setDetail({ id: selected, body });
    }).catch(() => undefined);
    return () => {
      stale = true;
    };
  }, [selected, stamp]);

  const soon = view?.bots.some((bot) => bot.summary.runningSince !== null || (bot.status === "active" && !view.stopped && bot.summary.wakeAt !== null && bot.summary.wakeAt <= Date.now() + 60_000)) || view?.rooms.some((room) => room.open) || false;
  const working = detail?.body.runs.some((run) => run.status === "running") ?? false;
  useEffect(() => {
    if (!soon && !working) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void reload();
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [soon, working, reload]);

  async function act(request: Promise<BotsResult>, after?: (view: BotsView) => void): Promise<boolean> {
    setError("");
    const result = await request;
    if (result.ok) {
      setView(result.view);
      // 一覧に出ない変化（書き込みの制限を解いたなど）も、開いている Bot に映す。
      setActed((count) => count + 1);
      after?.(result.view);
    } else {
      setError(result.message);
      // 断られたのは、ほかで変わったからかもしれない。
      await reload();
    }
    onRefresh();
    return result.ok;
  }

  if (!view) {
    if (failed) return <LoadFailure onRetry={() => void reload()} />;
    return <div role="status" className="flex min-h-0 flex-1 items-center justify-center"><Loader /><span className="sr-only">読み込み中</span></div>;
  }

  return (
    <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col gap-4 overflow-hidden p-5">
      <div className={`flex-wrap items-center gap-2 ${current || talk ? "hidden sm:flex" : "flex"}`}>
        <Text variant="heading" size="lg" as="h1" DANGEROUS_className="flex-1">Bot</Text>
        {view.bots.some((bot) => bot.status === "active") || view.stopped ? (
          <Button size="sm" variant="secondary" type="button" onClick={() => void act(botActions.stopAll(!view.stopped))}>
            {view.stopped ? <PlayIcon size={14} aria-hidden /> : <PauseIcon size={14} aria-hidden />}
            {view.stopped ? "すべて再開" : "すべて止める"}
          </Button>
        ) : null}
        <span className="basis-full sm:hidden" aria-hidden />
        {view.bots.some((bot) => bot.status === "active") && !view.stopped ? (
          <Button size="sm" variant="secondary" type="button" onClick={() => openTalk(null)}>
            <ChatsCircleIcon size={14} aria-hidden />
            話しかける
          </Button>
        ) : null}
        <Button size="sm" variant="primary" type="button" onClick={() => setEditing("new")}>
          <PlusIcon size={14} aria-hidden />
          Bot を作る
        </Button>
      </div>
      {error ? <Banner variant="error" size="sm" title={error} /> : null}
      {view.stopped ? <Banner variant="alert" size="sm" title="自動実行をすべて止めています。Bot と定期実行は動きません" /> : null}
      {view.bots.length === 0 ? (
        <Empty icon={<BotIcon size={32} />} title="Bot はまだいません" description="「○○を見張って」「△△がそろうまで進めて」とチャットで頼むか、ここで作ります。" />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto sm:flex-row sm:overflow-hidden">
          <div className={`shrink-0 flex-col gap-6 p-0.5 sm:w-64 sm:overflow-y-auto ${current || talk ? "hidden sm:flex" : "order-last flex sm:order-none"}`}>
          <ul aria-label="Bot の一覧" className="m-0 flex list-none flex-col gap-1 p-0">
            {view.bots.map((bot) => {
              const waiting = view.reviews.filter((review) => review.botId === bot.id).length;
              return (
                <li key={bot.id}>
                  <button
                    type="button"
                    aria-current={bot.id === selected ? "true" : undefined}
                    className={`flex w-full items-center gap-2 rounded-md border-0 px-2 py-1.5 text-left text-sm focus-visible:ring-2 focus-visible:ring-kumo-brand ${bot.id === selected ? "bg-kumo-tint" : "bg-transparent"}`}
                    onClick={() => openBot(bot.id)}
                  >
                    <BotFace face={bot.config.face} mood={moodOf(bot, view.stopped, waiting > 0)} size={32} />
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="truncate text-kumo-default">{bot.config.name}</span>
                      <span className="truncate text-xs text-kumo-subtle tabular-nums">{wakeText(bot, view.stopped)}</span>
                    </span>
                    {waiting > 0 ? <Badge variant="warning"><span className="sr-only">確認待ち </span>{waiting}</Badge> : null}
                  </button>
                </li>
              );
            })}
          </ul>
          {view.rooms.length > 0 ? (
            <section aria-labelledby="bot-rooms" className="flex min-w-0 flex-col gap-1">
              <h2 id="bot-rooms" className="m-0 px-2 pb-1 text-sm font-medium text-kumo-subtle">会話</h2>
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {view.rooms.map((room) => (
                  <li key={room.id}>
                    <button
                      type="button"
                      aria-current={talk?.room === room.id ? "true" : undefined}
                      className={`flex w-full items-center gap-2 rounded-md border-0 px-2 py-1.5 text-left text-sm focus-visible:ring-2 focus-visible:ring-kumo-brand ${talk?.room === room.id ? "bg-kumo-tint" : "bg-transparent"}`}
                      onClick={() => openTalk(room.id)}
                    >
                      <Faces people={room.members} size={22} />
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="truncate text-kumo-default">{room.last?.text ?? ""}</span>
                        <span className="truncate text-xs text-kumo-subtle">{room.open ? "回答待ち" : room.members.map((member) => member.name).join("、")}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          </div>
          {talk ? (
            <RoomPane
              key={talk.room ?? "new"}
              roomId={talk.room}
              startWith={talk.startWith}
              bots={view.bots}
              stamp={JSON.stringify(view.rooms.find((room) => room.id === talk.room) ?? null)}
              act={act}
              onOpened={(room) => openTalk(room)}
              onBack={() => openBot(null)}
            />
          ) : current ? (
            <BotDetail
              names={names}
              key={current.id}
              bot={current}
              stopped={view.stopped}
              capabilities={view.capabilities}
              reviews={view.reviews.filter((review) => review.botId === current.id)}
              detail={detail?.id === current.id ? detail.body : null}
              act={act}
              onBack={() => openBot(null)}
              onTalk={() => openTalk(null, [current.id])}
              onEdit={() => setEditing("current")}
            />
          ) : view.reviews.length > 0 ? (
            <section aria-labelledby="bot-waiting" className="flex min-w-0 flex-col gap-3 p-0.5 sm:min-h-0 sm:flex-1 sm:overflow-y-auto">
              <Text variant="heading" as="h2" id="bot-waiting">確認待ち</Text>
              {view.reviews.map((review) => <ReviewCard key={review.id} review={review} bot={view.bots.find((bot) => bot.id === review.botId)?.config} act={act} />)}
            </section>
          ) : (
            <div className="hidden flex-1 items-center justify-center sm:flex">
              <Text variant="secondary" size="sm" as="p">左から選んでください</Text>
            </div>
          )}
        </div>
      )}
      <BotDialog
        bot={editing === "current" ? current : null}
        newFace={nextBotFace(view.bots.map((bot) => bot.config.face))}
        capabilities={view.capabilities}
        watches={view.watches}
        open={editing !== null}
        onOpenChange={(open) => (open ? undefined : setEditing(null))}
        onSaved={(next) => {
          setView(next);
          if (next.created) openBot(next.created);
          onRefresh();
        }}
      />
    </div>
  );
}

/** Bot が自分のために書いた文を見せる形にする。記録のリンクは名前だけにし、id は題に置き換える。 */
const shownText = (text: string, names: ReadonlyMap<string, string>): string => hideIds(plainRecordLinks(text, () => null), names);

type Act = (request: Promise<BotsResult>, after?: (view: BotsView) => void) => Promise<boolean>;

function BotDetail(props: {
  bot: BotView;
  /** 記録の id と題。Bot が自分のために書いた文の id を、題に置き換えて見せる。保存した文は変えない（次の回の Bot が、id で記録を見分けるため）。 */
  names: ReadonlyMap<string, string>;
  stopped: boolean;
  capabilities: BotsView["capabilities"];
  reviews: BotReviewView[];
  detail: BotDetailView | null;
  act: Act;
  onBack: () => void;
  onTalk: () => void;
  onEdit: () => void;
}) {
  const { bot, detail, act } = props;
  const running = bot.summary.runningSince !== null || (detail?.runs.some((run) => run.status === "running") ?? false);
  // 「範囲内で実行」でも、まだ自分で書き込ませないわけ。
  const held = bot.config.autonomy !== "act" || !detail ? null
    : detail.state.guarded ? "外のページを読んだ Bot やチャットの言葉を受け取ったので、書き込みを提案に下げています。"
      : !detail.state.proven ? "最初の提案を承認すると、次からは自分で書き込みます。" : null;
  return (
    <section aria-labelledby="bot-title" className="flex min-w-0 flex-1 flex-col gap-6 p-0.5 sm:min-h-0 sm:overflow-y-auto">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" shape="square" variant="ghost" type="button" aria-label="一覧へ戻る" title="一覧へ戻る" className="sm:hidden" onClick={props.onBack}>
          <ArrowLeftIcon size={16} aria-hidden />
        </Button>
        <BotFace face={bot.config.face} mood={moodOf(bot, props.stopped, props.reviews.length > 0)} size={36} />
        <Text variant="heading" as="h2" id="bot-title" DANGEROUS_className="min-w-0 truncate">{bot.config.name}</Text>
        <Badge variant={STATUS_VARIANT[bot.status]}>{BOT_STATUS_LABEL[bot.status]}</Badge>
        <span className="flex-1" />
        {bot.status === "active" ? (
          <>
            <Button size="sm" variant="secondary" type="button" disabled={props.stopped} onClick={props.onTalk}>
              <ChatsCircleIcon size={14} aria-hidden />
              話しかける
            </Button>
            <Button size="sm" variant="secondary" type="button" disabled={running || props.stopped} onClick={() => void act(botActions.run(bot.id))}>
              {running ? "実行中" : "今すぐ動かす"}
            </Button>
            <Button size="sm" variant="secondary" type="button" onClick={() => void act(botActions.pause(bot.id))}>
              <PauseIcon size={14} aria-hidden />
              止める
            </Button>
          </>
        ) : (
          <>
            <Button size="sm" variant="primary" type="button" disabled={running} onClick={() => void act(botActions.enable(bot.id, bot.version))}>
              <PlayIcon size={14} aria-hidden />
              {bot.status === "paused" ? "再開" : "有効にする"}
            </Button>
          </>
        )}
        <DropdownMenu>
          <DropdownMenu.Trigger render={<Button size="sm" shape="square" variant="ghost" type="button" aria-label="ほかの操作" title="ほかの操作"><DotsThreeIcon size={16} aria-hidden /></Button>} />
          <DropdownMenu.Content>
            <DropdownMenu.Item icon={PencilSimpleIcon} onClick={props.onEdit}>設定を変える</DropdownMenu.Item>
            <DropdownMenu.Item
              icon={TrashIcon}
              variant="danger"
              onClick={() => {
                if (!window.confirm(`「${bot.config.name}」を消します。やること一覧と記録も消えます。`)) return;
                void act(botActions.remove(bot.id), props.onBack);
              }}
            >
              消す
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu>
      </div>
      {props.reviews.map((review) => <ReviewCard key={review.id} review={review} act={act} />)}
      {held ? (
        <div className="flex flex-wrap items-center gap-3 rounded-lg bg-kumo-tint px-3 py-2.5 text-sm">
          <p className="m-0 min-w-0 flex-1 basis-60">{held}</p>
          <Button size="sm" variant="secondary" type="button" onClick={() => void act(botActions.trust(bot.id))}>自分で書き込ませる</Button>
        </div>
      ) : null}
      <Charter bot={bot} stopped={props.stopped} capabilities={props.capabilities} sites={detail?.state.sites ?? []} onForbid={(site) => void act(botActions.forbidSite(bot.id, site))} />
      {detail ? (
        <>
          {detail.state.tasks.length > 0 ? (
            <section aria-labelledby="bot-tasks" className="flex flex-col gap-2">
              <h3 id="bot-tasks" className="m-0 text-sm font-medium">やること</h3>
              <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                {detail.state.tasks.map((task) => (
                  <li key={task.id} className="flex items-start gap-2 text-sm">
                    <TaskMark state={task.state} />
                    <span className={`min-w-0 break-words ${task.state === "done" || task.state === "dropped" ? "text-kumo-subtle" : ""}`}>
                      <span className="sr-only">{TASK_STATE_LABEL[task.state]} </span>
                      <span className={task.state === "dropped" ? "line-through" : ""}>{shownText(task.title, props.names)}</span>
                      {task.note ? <span className="text-kumo-subtle">（{shownText(task.note, props.names)}）</span> : null}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          <TellBox botId={bot.id} act={act} />
          {detail.runs.length > 0 ? (
            <section aria-labelledby="bot-runs" className="flex flex-col gap-3">
              <h3 id="bot-runs" className="m-0 text-sm font-medium">記録</h3>
              <ol className="m-0 flex list-none flex-col gap-4 p-0">
                {detail.runs.map((run) => <RunRow key={run.id} run={run} />)}
              </ol>
            </section>
          ) : null}
          {detail.state.memo ? (
            <details className="text-sm">
              <summary className="cursor-pointer font-medium">作業メモ</summary>
              <p className="mt-2 mb-0 whitespace-pre-wrap break-words text-kumo-subtle">{shownText(detail.state.memo, props.names)}</p>
            </details>
          ) : null}
        </>
      ) : (
        <div role="status"><Loader /><span className="sr-only">読み込み中</span></div>
      )}
    </section>
  );
}

function Charter(props: { bot: BotView; stopped: boolean; capabilities: BotsView["capabilities"]; sites: readonly string[]; onForbid: (site: string) => void }) {
  const { config, summary } = props.bot;
  const using = props.capabilities.filter((item) => config.capabilities.includes(item.id) && (config.autonomy !== "observe" || !item.writes)).map((item) => item.label);
  const rows: [string, ReactNode][] = [
    ["目的", config.purpose],
    ["完了の条件", config.doneWhen],
    ["知らせる条件", config.notifyWhen],
    ["しないこと", config.never.join("、")],
    ["自律の段階", BOT_AUTONOMY_LABEL[config.autonomy]],
    ["使えるもの", using.join("、") || "記録を読むだけ"],
    ["操作できるサイト", props.sites.length > 0 ? (
      <span className="flex flex-wrap gap-1.5">
        {props.sites.map((site) => (
          <span key={site} className="inline-flex max-w-full items-center gap-0.5 rounded-full bg-kumo-tint py-0.5 pr-0.5 pl-2.5">
            <span className="min-w-0 truncate">{site}</span>
            <Button size="sm" shape="square" variant="ghost" type="button" aria-label={`${site} の許可を取り消す`} title="許可を取り消す" onClick={() => props.onForbid(site)}><XIcon size={12} aria-hidden /></Button>
          </span>
        ))}
      </span>
    ) : ""],
    ["見張るページ", config.pages.length > 0 ? <span className="flex flex-col">{config.pages.map((url) => <a key={url} href={url} target="_blank" rel="noreferrer" className="break-all text-kumo-link">{url}</a>)}</span> : ""],
    ["動くとき", props.bot.status === "active" && !props.stopped && summary.wakeAt !== null ? `${props.bot.wakes}（${wakeText(props.bot, props.stopped)}）` : props.bot.wakes],
    ["今月の費用", `${yenText(summary.monthYen)}／${yenText(config.monthYen)}`]
  ];
  return (
    <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
      {rows.filter(([, value]) => value !== "").map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-kumo-subtle">{label}</dt>
          <dd className="m-0 min-w-0 whitespace-pre-wrap break-words tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function TaskMark(props: { state: BotTaskState }) {
  return (
    <span className={`mt-0.5 shrink-0 ${props.state === "doing" ? "" : "text-kumo-subtle"}`} title={TASK_STATE_LABEL[props.state]} aria-hidden>
      {props.state === "done" ? <CheckCircleIcon size={16} weight="fill" />
        : props.state === "doing" ? <CircleDashedIcon size={16} />
          : props.state === "dropped" ? <MinusCircleIcon size={16} />
            : <CircleIcon size={16} />}
    </span>
  );
}

function RunRow(props: { run: BotRunView }) {
  const { run } = props;
  return (
    <li className="flex flex-col gap-1 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        {run.status === "running" ? <Badge variant="info">実行中</Badge>
          : run.status === "finished" && run.outcome ? <Badge variant={OUTCOME_VARIANT[run.outcome]}>{BOT_OUTCOME_LABEL[run.outcome]}</Badge>
            : run.status === "finished" ? null : <Badge variant="secondary">{STOP_LABEL[run.status]}</Badge>}
        {run.notified ? <Badge variant="warning">通知</Badge> : null}
        <span className="text-xs text-kumo-subtle tabular-nums">
          {whenText(run.at)}・{BOT_TRIGGER_LABEL[run.trigger]}{run.yen > 0 ? `・${yenText(run.yen)}` : ""}
        </span>
      </div>
      {run.talk ? <p className="m-0 break-words text-kumo-subtle">{run.talk.from}から: {run.talk.text}</p> : null}
      {run.summary ? <div className="min-w-0 break-words"><ChatMarkdown text={run.summary} /></div> : null}
      {run.asked ? <p className="m-0 break-words text-kumo-subtle">{run.asked.names.join("、")} に頼んだこと: {run.asked.text}</p> : null}
      {run.question ? <p className="m-0 break-words">質問: {run.question}</p> : null}
      {run.steps.length > 0 || run.sources.length > 0 ? (
        <details className="text-xs text-kumo-subtle">
          <summary className="cursor-pointer">したこと（{run.steps.length}）</summary>
          <ol className="mt-1.5 mb-0 flex flex-col gap-0.5 pl-5">
            {run.steps.map((step, index) => <li key={index}>{step.label}</li>)}
          </ol>
          {run.sources.length > 0 ? (
            <ul className="mt-1.5 mb-0 flex list-none flex-col gap-0.5 p-0">
              {run.sources.map((url) => <li key={url} className="truncate"><a href={url} target="_blank" rel="noreferrer" className="text-kumo-link">{url}</a></li>)}
            </ul>
          ) : null}
        </details>
      ) : null}
    </li>
  );
}

/** 長い本文を、カードいっぱいに広げないための高さ。 */
const LONG_TEXT = 160;

function ChangeView(props: { change: DomainChange }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="font-medium break-words">{props.change.title}</span>
      {props.change.lines.length > 0 ? (
        <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          {props.change.lines.map((line, index) => (
            <div key={index} className="contents">
              <dt className="text-kumo-subtle">{line.label}</dt>
              <dd className="m-0 min-w-0 break-words">
                {line.before !== undefined ? <><del className="text-kumo-subtle"><span className="sr-only">変える前 </span>{line.before}</del>{" → "}</> : null}
                {line.after.length > LONG_TEXT ? <div className="max-h-60 overflow-y-auto rounded-md border border-kumo-line p-2"><ChatMarkdown text={line.after} /></div> : <span className="whitespace-pre-wrap">{line.after}</span>}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
}

function ReviewCard(props: { review: BotReviewView; bot?: BotView["config"]; act: Act }) {
  const { review, act } = props;
  const [text, setText] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const changes = review.changes ?? [];
  const [dropped, setDropped] = useState<ReadonlySet<number>>(new Set());
  const picked = changes.map((_, index) => index).filter((index) => !dropped.has(index));
  const choosing = review.kind === "proposal" && changes.length > 1 && !rejecting;
  async function send(request: Promise<BotsResult>) {
    setBusy(true);
    await act(request);
    setBusy(false);
  }
  const question = review.kind === "question";
  const notice = review.kind === "notice";
  const { talk, sites } = review;
  const permit = talk !== undefined || sites !== undefined;
  return (
    <section aria-label={question ? "Bot からの質問" : notice ? "Bot からの知らせ" : talk ? "ほかの Bot に頼む許可" : sites ? "サイトを操作する許可" : "承認待ちの書き込み"} className="flex min-w-0 flex-col gap-3 rounded-lg bg-kumo-warning-tint px-3 py-2.5 text-sm">
      <span className="flex items-center gap-1.5 text-xs text-kumo-subtle tabular-nums">
        {props.bot ? <BotFace face={props.bot.face} mood="asking" size={20} /> : null}
        <span className="min-w-0">{props.bot ? `${props.bot.name}・` : ""}{whenText(review.at)}</span>
      </span>
      {review.via ? <p className="m-0 break-words text-kumo-subtle">{review.via}</p> : null}
      {talk ? (
        <div className="flex min-w-0 flex-col gap-1">
          <p className="m-0 font-medium">{talk.names.join("、")} に頼む</p>
          <p className="m-0 whitespace-pre-wrap break-words">{talk.text}</p>
          {talk.outside ? <p className="m-0 text-xs text-kumo-subtle">外のページを読んで書いた頼みです</p> : null}
        </div>
      ) : sites ? (
        <div className="flex min-w-0 flex-col gap-1">
          <p className="m-0 font-medium break-words">{review.title}</p>
          <p className="m-0">許可すると、このサイトでクリック、入力、ログインができます。</p>
        </div>
      ) : question ? <p className="m-0 font-medium whitespace-pre-wrap break-words">{review.title}</p> : notice ? <ChatMarkdown text={review.title} /> : changes.map((change, index) => (choosing ? (
        <div key={index} className="flex min-w-0 items-start gap-2">
          <Checkbox
            aria-label={`${change.title}を承認する`}
            checked={!dropped.has(index)}
            onCheckedChange={(checked) => setDropped((current) => {
              const next = new Set(current);
              if (checked) next.delete(index);
              else next.add(index);
              return next;
            })}
          />
          <div className="min-w-0 flex-1"><ChangeView change={change} /></div>
        </div>
      ) : <ChangeView key={index} change={change} />))}
      {question || rejecting ? (
        <InputArea aria-label={question ? "返事" : permit ? "断る理由" : "却下の理由"} placeholder={question ? undefined : "理由（書くと、Bot が次に読みます）"} rows={2} value={text} onValueChange={setText} />
      ) : null}
      <div className="flex flex-wrap gap-2">
        {question ? (
          <Button size="sm" variant="primary" type="button" disabled={busy || !text.trim()} onClick={() => void send(botActions.tell(review.botId, text.trim()))}>返事を送る</Button>
        ) : notice ? (
          <Button size="sm" variant="secondary" type="button" disabled={busy} onClick={() => void send(botActions.decide(review.id, "approve"))}>読んだ</Button>
        ) : rejecting ? (
          <>
            <Button size="sm" variant="primary" type="button" disabled={busy} onClick={() => void send(botActions.decide(review.id, "reject", { note: text.trim() }))}>{permit ? "断る" : "却下する"}</Button>
            <Button size="sm" variant="secondary" type="button" disabled={busy} onClick={() => setRejecting(false)}>戻る</Button>
          </>
        ) : (
          <>
            <Button size="sm" variant="primary" type="button" disabled={busy || (choosing && picked.length === 0)} onClick={() => void send(botActions.decide(review.id, "approve", choosing && dropped.size > 0 ? { picked } : {}))}>
              {permit ? "許可" : busy ? "反映しています" : dropped.size > 0 && choosing ? `${picked.length}件を承認` : "承認"}
            </Button>
            <Button size="sm" variant="secondary" type="button" disabled={busy} onClick={() => setRejecting(true)}>{permit ? "断る" : "却下"}</Button>
          </>
        )}
      </div>
    </section>
  );
}

function TellBox(props: { botId: string; act: Act }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="flex items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!text.trim() || busy) return;
        setBusy(true);
        void props.act(botActions.tell(props.botId, text.trim())).then((ok) => {
          if (ok) setText("");
          setBusy(false);
        });
      }}
    >
      <div className="min-w-0 flex-1"><InputArea label="この Bot に伝える" rows={2} value={text} onValueChange={setText} /></div>
      <Button size="sm" variant="secondary" type="submit" disabled={busy || !text.trim()}>送る</Button>
    </form>
  );
}
