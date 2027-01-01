import { useKeyboardInset } from "./keyboardInset";
import {
  Banner,
  Button,
  Popover,
  Checkbox,
  Collapsible,
  Dialog,
  DropdownMenu,
  Empty,
  Input,
  InputArea,
  LayerCard,
  LayerDialog,
  Link,
  Loader,
  Select,
  Sidebar,
  Switch,
  Tabs,
  Text,
  Tooltip,
  useSidebar
} from "@cloudflare/kumo";
import {
  ArticleIcon,
  BrowserIcon,
  CaretDownIcon,
  CheckIcon,
  CaretLeftIcon,
  CaretRightIcon,
  CurrencyJpyIcon,
  CircleDashedIcon,
  ClockIcon,
  DotsSixVerticalIcon,
  DotsThreeIcon,
  FlowArrowIcon,
  FrameCornersIcon,
  HourglassMediumIcon,
  KanbanIcon,
  DesktopIcon,
  GlobeIcon,
  MagnifyingGlassIcon,
  NotebookIcon,
  NoteIcon,
  PaperclipIcon,
  PaperPlaneTiltIcon,
  PencilSimpleIcon,
  PlugsConnectedIcon,
  PlayIcon,
  PlusIcon,
  QuestionIcon,
  SealCheckIcon,
  SidebarSimpleIcon,
  SparkleIcon,
  StopIcon,
  TerminalWindowIcon,
  TrashIcon,
  CalculatorIcon,
  EnvelopeSimpleIcon,
  FileTextIcon,
  GearSixIcon,
  GithubLogoIcon,
  KeyIcon,
  FlagIcon,
  ListChecksIcon,
  XIcon
} from "@phosphor-icons/react";
import type { Icon } from "@phosphor-icons/react";
import {
  type ComponentProps,
  useCallback,
  Fragment,
  Suspense,
  useEffect,
  useId,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode
} from "react";
import { matchShortcut, shortcutHelp, stepOwnLine } from "./shortcuts";
import {
  capabilityCatalog,
  MCP_FREE_BEARER_HINT,
  SPEAK_ATTACH_MAX_BYTES,
  SPEAK_ATTACH_MAX_COUNT,
  SPEAK_ATTACH_MAX_TOTAL_BYTES,
  type ActivityKind,
  type CapabilityGapId,
  type McpBearerHint,
  type ToolProgress
} from "agent";
import { DocumentPreviewDialog } from "./ui/DocumentPreview";
import {
  fileToSpeakAttach,
  getSession,
  openBrowserHandoffComplete,
  mentionBots,
  openSpeak,
  openSpeakStream,
  postBrowserHandoffType,
  postJson,
  searchThreads,
  submit,
  deleteVault,
  apiFetch,
  postMail,
  postMailEnabled,
  postVault,
  readEvents,
  documentHref,
  listDocuments,
  listDocumentVersions,
  startMcpOAuthConnect,
  uploadDocument,
  type DocumentView,
  type SpeakAttachPayload
} from "./api";
import { ChatMarkdown } from "./ChatMarkdown";
import { NEW_DRAFT, readDraft, saveDraft } from "./drafts";
import { placeSearch, readPlace } from "./place";
import { PostError, reportOpFailure } from "./opFailure";
import { OpFailureNotice } from "./OpFailureNotice";
import { ErrorBoundary, LoadFailure } from "./ui/ErrorBoundary";
import { clockText, dayBreaks, dayKey, dayLabel, fullTimeText } from "./chatTime";
import { abilityStatusBadge, mcpConnectionStatus, type AbilityStatus } from "./abilityStatus";
import {
  capabilityGapCopy,
  capabilityGapSignature,
  readDismissedCapabilityGaps,
  readyCapabilities,
  writeDismissedCapabilityGaps
} from "./capabilityGapNotice";
import { BrowserHandoffBar, formatBytes, isHandoffTaskEcho, PlanHitlBanner } from "./ui/hitl";
import { ReportDialog } from "./ReportDialog";
import { DismissibleNoticeBanner } from "./ui/noticeBanner";
import { McpConfigureDialog } from "./ui/mcpConfigureDialog";
import { ActionConfirmDialog, readActionConfirm, type ActionConfirm } from "./ui/ActionConfirmDialog";
import { OPEN_WORKSPACE_EVENT } from "./ui/WorkspaceLinkPart";
import { OPEN_BOT_EVENT } from "./ui/BotCardPart";
import { MentionList, useMention } from "./MentionList";
import { mentionedBots, splitMentions, type MentionBot } from "./mention";
import { BotsPane } from "./BotsPane";
import { SidebarBots } from "./SidebarBots";
import { getBotMarks, type BotMarks } from "./bots";
import { ElementCommentLayer } from "./ui/ElementComment";
import { pickSelectionText, placeSelectionText } from "./ui/parts";
import { DashboardGallery, readDashboardGalleryQuery } from "./ui/DashboardGallery";
import { FormsGallery, clearGallerySearchParam, readFormsGalleryQuery } from "./ui/FormsGallery";
import { UiSurfaceError, UiSurfacePending } from "./ui/UiSurfacePending";
import { UnattendedCostPage, yenText, type UnattendedCost } from "./UnattendedCostPage";
import { renderUiParts } from "./ui/registry";
import { FormInput, FormInputArea, FormSelect } from "./fields";
import { FileDropZone } from "./FileDrop";
import { hasMcpServiceMark, mcpServiceMark } from "./mcp-logos";
import { shouldClearClientProgressOnStreamEnd } from "./progress-owner";
import { applyStatusProgress, applyTokenProgress, applyToolProgress } from "./speakThreadProgress";
import {
  endRun,
  isWaiting,
  lineFromLabel,
  patchRun,
  pruneEnded,
  reconnectPlan,
  removeRun,
  runNote,
  runningThreadIds as listRunningThreadIds,
  runsInThread,
  startRun,
  type SpeakRun
} from "./speakRuns";

/** 受信の切れた返答を、つなぎ直す回数。 */
const RECONNECT_TRIES = 6;

/** 画面が前に出るまで待つ。うしろにある間は、つなぎ直しても OS に切られる。 */
function whenVisible(): Promise<void> {
  if (typeof document === "undefined" || document.visibilityState === "visible") return Promise.resolve();
  return new Promise((resolve) => {
    const onChange = () => {
      if (document.visibilityState !== "visible") return;
      document.removeEventListener("visibilitychange", onChange);
      resolve();
    };
    document.addEventListener("visibilitychange", onChange);
  });
}
import {
  clearReloadedFlag,
  reloadPhase,
  setRestoreProvider,
  subscribeReloadPhase,
  takeRestoreState,
  type ReloadPhase
} from "./stale-build";
import {
  applyColorPreference,
  colorPreferenceLabel,
  readColorPreference,
  type ColorPreference
} from "./color-mode";
import { readDeveloperMode, writeDeveloperMode } from "./developer-mode";
import { registeredWorkspace, type WorkspaceSlot } from "./workspace";
import {
  CARD_STATES,
  type CardView,
  type FormValue,
  type MemoView,
  type NoteView,
  type Pane,
  type PickItem,
  type ActiveSpeak,
  type ProductView,
  type SkillView,
  type ThreadLine,
  type UiPart,
  type ChatModelChoice,
  type WorkflowView
} from "./types";
import { BrandLogo } from "./brand";
import { ArtifactsPane } from "./ArtifactsPane";
import { CANVAS_CHANGED_EVENT, OPEN_CANVAS_EVENT, canvasWide, openCanvas, type CanvasFocus, type CanvasPick, type CanvasSpeak } from "./canvas";
import { CanvasPane } from "./CanvasPane";
import { CanvasPlace, placeableParts } from "./CanvasPlace";
import { CanvasKindIcon } from "./ui/CanvasKindIcon";
import { botActions } from "./bots";
import { livePick, skillUtterance } from "./skillPick";
import { AiTrail, ContextTrail, TouchedContext, useAiTouched } from "ai-glow";

const ATTACH_HINT = `PDF / PNG / JPEG、${SPEAK_ATTACH_MAX_COUNT}件まで、1件3MB・合計12MBまで`;
const CARD_DRAG = "application/x-fudo-card";

/** まだ何も話していない会話の見え方。 */
const BLANK_THREAD = {
  activeThreadId: null,
  lines: [],
  planPending: false,
  pendingPlan: null,
  pendingHeld: false,
  pendingDelete: null,
  pendingMcp: null,
  pendingWorkflow: null,
  pendingAgentWrite: null,
  pendingBrowserHandoff: null
} satisfies Partial<ProductView>;

export function App() {
  const restored = useRef(takeRestoreState());
  const [view, setView] = useState<ProductView | null>(null);
  const [pane, setPane] = useState<Pane>(() => {
    const here = readPlace(window.location.search).pane;
    if (here) return here;
    return restored.current?.pane ?? "chat";
  });
  const [colorPreference, setColorPreference] = useState<ColorPreference>(() => readColorPreference());
  const [developerMode, setDeveloperMode] = useState(() => readDeveloperMode());
  const [dashboardGallery, setDashboardGallery] = useState(
    () => readDeveloperMode() && readDashboardGalleryQuery()
  );
  const [formsGallery, setFormsGallery] = useState(() => readDeveloperMode() && readFormsGalleryQuery());
  function leaveGallery() {
    if (!dashboardGallery && !formsGallery) return;
    setDashboardGallery(false);
    setFormsGallery(false);
    clearGallerySearchParam();
  }
  const [draft, setDraftNow] = useState(() => restored.current?.draft ?? "");
  /** 入力欄が指している会話。書きかけは会話ごとに覚える。 */
  const draftKey = useRef<string | null>(null);
  const setDraft = useCallback((next: string | ((now: string) => string)) => {
    setDraftNow((now) => {
      const text = typeof next === "function" ? next(now) : next;
      if (draftKey.current) saveDraft(draftKey.current, text);
      return text;
    });
  }, []);
  const [error, setError] = useState("");
  const [attachments, setAttachments] = useState<SpeakAttachPayload[]>([]);
  /** チャット欄の下で選んだスキル。次に送る発言に添える。 */
  const [skillPick, setSkillPick] = useState<string | null>(null);
  const [artifactSelect, setArtifactSelect] = useState<{ id: string | null; nonce: number } | null>(null);
  /** Bot の画面で開いている Bot か、Bot 同士の会話。どちらもなければ、初めの画面。 */
  const [botAt, setBotAt] = useState<{ bot?: string; room?: string }>(() => {
    const { bot } = readPlace(window.location.search);
    return bot ? { bot } : {};
  });
  const [botCreating, setBotCreating] = useState(false);
  const [canvasRequest, setCanvasRequest] = useState<{ id: string; item?: string; nonce: number } | null>(null);
  /** Canvas で選んでいる項目。チャットの画面へ移っても、外すか送るまで添える。 */
  const [canvasFocus, setCanvasFocus] = useState<CanvasFocus | null>(null);
  const [canvasChat, setCanvasChat] = useState(true);
  /** スマホの上の帯の、画面の題を出す所。広い画面では帯がないので null。 */
  const [mobileBar, setMobileBar] = useState<HTMLElement | null>(null);
  /** 返答が終わるたびに増やし、Canvas を読み直す。 */
  const [canvasStamp, setCanvasStamp] = useState(0);
  const canvasView = useRef<{ id: string; view: CanvasSpeak["view"] } | null>(null);
  const canvasNow = useRef({ pane, focus: canvasFocus });
  canvasNow.current = { pane, focus: canvasFocus };
  const [abilityFilterAsk, setAbilityFilterAsk] = useState<{ value: AbilityFilter; nonce: number } | null>(null);
  /** 走っている返答。続けて送った指示は、それぞれ別の返答として並んで走る。 */
  const [runs, setRunsState] = useState<SpeakRun[]>([]);
  const runsRef = useRef<SpeakRun[]>([]);
  const runAborts = useRef(new Map<string, AbortController>());
  const reconnecting = useRef(new Set<string>());
  const runSeq = useRef(0);
  const [workspaceTarget, setWorkspaceTarget] = useState<{ value: string; nonce: number } | null>(null);
  /** ワークスペースを一度でも開いたか。開くまでは作らない。 */
  const workspaceOpened = useRef(false);
  const [actionAsk, setActionAsk] = useState<{ request: { path: string; body: Record<string, unknown> }; confirm: ActionConfirm } | null>(null);
  const [editingThreadId, setEditingThreadId] = useState<string | null>(null);
  const [buildPhase, setBuildPhase] = useState<ReloadPhase>(() => reloadPhase());
  const [composerFocusNonce, setComposerFocusNonce] = useState(0);
  if (pane === "workspace") workspaceOpened.current = true;
  /** サーバー view 反映前でも「今見ているスレッド」を先に切る。 */
  const viewingThreadIdRef = useRef<string | null>(null);
  const viewRef = useRef<ProductView | null>(null);
  const width = storedWidth();

  useEffect(() => {
    viewRef.current = view;
    viewingThreadIdRef.current = view?.activeThreadId ?? null;
  }, [view]);

  useEffect(() => {
    applyColorPreference(colorPreference);
    if (colorPreference !== "system") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => applyColorPreference("system");
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [colorPreference]);

  /** 最初の読み込みができなかった。 */
  const [bootFailed, setBootFailed] = useState(false);
  function boot() {
    setBootFailed(false);
    void getSession().then((next) => {
      setView(next);
      viewingThreadIdRef.current = next.activeThreadId;
      const running = next.activeSpeaks ?? (next.activeSpeak ? [next.activeSpeak] : []);
      for (const run of running) void resumeSpeakRun(run.runId, run.threadId, lineFromLabel(run.label));
      goToThread(readPlace(window.location.search).thread, next);
    }).catch(() => setBootFailed(true));
  }
  useEffect(() => {
    clearReloadedFlag();
    boot();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    // スマホでほかのアプリから戻ったとき。離れている間に終わった返答は会話に、続いている返答は進み具合に出す。
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      // うしろにある間に止まった受信は、切れたことが知らされないまま黙ることがある。受け付け済みの返答は、受信を切ってつなぎ直す。
      for (const run of runsRef.current) {
        if (run.runId && run.speaking && !run.ended && !reconnecting.current.has(run.key)) runAborts.current.get(run.key)?.abort();
      }
      void getSession().then((next) => {
        setView(next);
        // 受け付けの知らせの前に切れた返答があれば、そちらのつなぎ直しが拾う。
        if (runsRef.current.some((run) => !run.runId && !run.ended)) return;
        const running = next.activeSpeaks ?? (next.activeSpeak ? [next.activeSpeak] : []);
        for (const run of running) void resumeSpeakRun(run.runId, run.threadId, lineFromLabel(run.label));
      }).catch(() => undefined);
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pageshow", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", onVisible);
    };
  }, []);

  useEffect(() => {
    return setRestoreProvider(() => ({ pane, draft }));
  }, [pane, draft]);

  useEffect(() => subscribeReloadPhase(() => setBuildPhase(reloadPhase())), []);

  /** 会話を移っている途中（moving）か、移り終えたところ（moved）か。 */
  const threadMove = useRef<"moving" | "moved" | null>(null);
  const [placeTick, setPlaceTick] = useState(0);
  const placeBefore = useRef<Pane | null>(null);
  /** 別の Bot を自分で開いた。「戻る」で前の Bot に帰れるよう、履歴に足す。 */
  const botMoved = useRef(false);
  const loaded = view !== null;
  const openThreadId = view?.activeThreadId ?? null;
  useEffect(() => {
    // 会話を開いている途中は待つ。途中の会話まで「戻る」の行き先に残さない。
    if (!loaded || threadMove.current === "moving") return;
    const moved = threadMove.current === "moved" || (placeBefore.current !== null && placeBefore.current !== pane) || botMoved.current;
    botMoved.current = false;
    threadMove.current = null;
    placeBefore.current = pane;
    const next = placeSearch(window.location.search, { pane, thread: openThreadId, bot: botAt.bot ?? null });
    if (next === window.location.search) return;
    // 自分で移ったときだけ履歴に足す。ほかの端末で会話が替わったときなどは、今の行き先を書き換えるだけにする。
    window.history[moved ? "pushState" : "replaceState"]({}, "", window.location.pathname + next + window.location.hash);
  }, [loaded, pane, openThreadId, botAt.bot, placeTick]);
  useEffect(() => {
    const onPop = () => {
      const place = readPlace(window.location.search);
      // 戻った先を、もう一度履歴に足さない。
      placeBefore.current = null;
      setEditingThreadId(null);
      setPane(place.pane ?? "chat");
      setBotAt(place.bot ? { bot: place.bot } : {});
      goToThread(place.thread);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** 会話ごとの、まだ送っていない添付と選んだスキル。文は端末に残し、こちらは画面を閉じるまで覚える。 */
  const parked = useRef(new Map<string, { attachments: SpeakAttachPayload[]; skill: string | null }>());
  const composerNow = useRef({ attachments, skill: skillPick });
  composerNow.current = { attachments, skill: skillPick };
  /** この画面で作った会話。新しい会話の入力欄に書いていたものを、その会話へ引き継ぐ。 */
  const bornThread = useRef<string | null>(null);

  /** 入力欄を、別の会話のものに替える。carry なら、今の中身を持っていく。 */
  function switchComposer(key: string, carry: boolean) {
    const before = draftKey.current;
    if (before === key) return;
    draftKey.current = key;
    const kept = readDraft(key);
    if (carry) {
      if (before) saveDraft(before, "");
      setDraft((now) => [kept, now].filter((part) => part.trim()).join("\n\n"));
      return;
    }
    if (before) parked.current.set(before, composerNow.current);
    const next = parked.current.get(key);
    parked.current.delete(key);
    setAttachments(next?.attachments ?? []);
    setSkillPick(next?.skill ?? null);
    setDraftNow(kept);
  }
  useEffect(() => {
    if (!loaded) return;
    const before = draftKey.current;
    const born = openThreadId !== null && bornThread.current === openThreadId;
    if (born) bornThread.current = null;
    // 更新の再読み込みから戻した書きかけも、開いた会話のものにする。
    const restoredDraft = before === null && draft.trim() !== "" && readDraft(openThreadId ?? NEW_DRAFT).trim() === "";
    switchComposer(openThreadId ?? NEW_DRAFT, restoredDraft || (born && before === NEW_DRAFT));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, openThreadId]);

  useEffect(() => {
    return () => {
      // SSE 購読だけ切る。サーバーの返答は止めない（止めるのは /api/interrupt）。
      for (const abort of runAborts.current.values()) abort.abort();
      runAborts.current.clear();
    };
  }, []);

  function setRuns(update: (prev: SpeakRun[]) => SpeakRun[]) {
    runsRef.current = update(runsRef.current);
    setRunsState(runsRef.current);
  }

  /** 表示する会話を変える。走っている返答は止めない。 */
  function showThreadProgress(threadId: string | null) {
    viewingThreadIdRef.current = threadId;
  }

  /** 返答1つを始める。返す key で、その返答の進み具合を書き換える。 */
  function beginRun(input: { threadId: string | null; line: ThreadLine | null; runId?: string | null }, status?: string): { key: string; abort: AbortController } {
    const key = `run-${++runSeq.current}`;
    const abort = new AbortController();
    runAborts.current.set(key, abort);
    setRuns((prev) => [...pruneEnded(prev, input.threadId), startRun({ ...input, key }, status)]);
    return { key, abort };
  }

  function dropRun(key: string) {
    runAborts.current.get(key)?.abort();
    runAborts.current.delete(key);
    setRuns((prev) => removeRun(prev, key));
  }

  async function attachSpeakStream(response: Response, key: string): Promise<void> {
    let spoken = "";
    let receivedDone = false;
    try {
      await readEvents(response, (name, data) => {
        const run = runsRef.current.find((item) => item.key === key);
        // 止めた返答の残りのイベントは見ない。
        if (!run || run.ended) return;
        if (name === "run" && data && typeof data === "object") {
          const runId = "runId" in data && typeof (data as { runId: unknown }).runId === "string" ? (data as { runId: string }).runId : null;
          const threadId = "threadId" in data && typeof (data as { threadId: unknown }).threadId === "string" ? (data as { threadId: string }).threadId : null;
          setRuns((prev) => patchRun(prev, key, (item) => ({ ...item, ...(runId ? { runId } : {}), ...(threadId ? { threadId } : {}) })));
          // 新しい会話で送ったときは、サーバーが受け付けた時点で会話を作る。まだ新しい会話を見ていれば、その会話を開いたことにする。
          if (threadId && run.threadId === null && viewingThreadIdRef.current === null) {
            showThreadProgress(threadId);
            bornThread.current = threadId;
            setView((current) => (current && current.activeThreadId === null ? { ...current, activeThreadId: threadId } : current));
          }
        }
        if (name === "status" && data && typeof data === "object" && "text" in data) {
          setRuns((prev) => patchRun(prev, key, (item) => ({ ...item, ...applyStatusProgress(item, String(data.text)) })));
        }
        if (name === "tool" && data && typeof data === "object" && "id" in data && "label" in data) {
          setRuns((prev) => patchRun(prev, key, (item) => ({ ...item, ...applyToolProgress(item, data as ToolProgress) })));
        }
        if (name === "token" && data && typeof data === "object" && "text" in data) {
          spoken += String(data.text);
          setRuns((prev) => patchRun(prev, key, (item) => ({ ...item, ...applyTokenProgress(item, spoken) })));
        }
        if (name === "done" && data && typeof data === "object" && "view" in data) {
          receivedDone = true;
          const interrupted = "interrupted" in data && Boolean(data.interrupted);
          const lost = "reason" in data && (data as { reason?: unknown }).reason === "lost";
          const nextView = data.view as ProductView | null;
          if (nextView) {
            setView(nextView);
            showThreadProgress(nextView.activeThreadId);
          }
          if (interrupted) {
            const text = lost ? "返答が途中で止まりました。もう一度送ってください" : "";
            setRuns((prev) => patchRun(prev, key, (item) => endRun(item, "interrupted", text)));
            runAborts.current.delete(key);
          } else {
            runAborts.current.delete(key);
            setRuns((prev) => removeRun(prev, key));
            setCanvasStamp((count) => count + 1);
          }
        }
      });
    } catch {
      // 購読の切断。サーバーの返答は続いている（画面を開き直せば activeSpeaks から再開する）。
    }
    if (shouldClearClientProgressOnStreamEnd(receivedDone)) {
      // 終わりの印なしに切れた（スマホで画面を離れたなど）。サーバーの返答は続いているので、消さずにつなぎ直す。
      const run = runsRef.current.find((item) => item.key === key);
      if (run && !run.ended) void reconnectRun(key);
    }
  }

  /**
   * 受信の切れた返答を、画面が前に出てからつなぎ直す。発言と進み具合は画面に残したままにする。
   * 受け付け済みならその id で読み直す（終わっていれば、終わりまでの記録が返る）。受け付けの知らせの前に切れたときは、
   * サーバーで走っている返答から同じ会話のものを探す。見つからなければ、届かなかったかもしれないと伝える。
   */
  async function reconnectRun(key: string): Promise<void> {
    if (reconnecting.current.has(key)) return;
    reconnecting.current.add(key);
    setRuns((prev) => patchRun(prev, key, (item) => ({ ...item, reconnecting: true })));
    try {
      for (let attempt = 0; attempt < RECONNECT_TRIES; attempt += 1) {
        await whenVisible();
        if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, Math.min(1000 * 2 ** attempt, 15_000)));
        const run = runsRef.current.find((item) => item.key === key);
        if (!run || run.ended) return;
        let active: ActiveSpeak[] = [];
        if (!run.runId) {
          const next = await getSession().catch(() => null);
          if (!next) continue;
          active = next.activeSpeaks ?? (next.activeSpeak ? [next.activeSpeak] : []);
        }
        const plan = reconnectPlan(run, active, runsRef.current);
        if (plan.kind === "lost") {
          const next = await getSession().catch(() => null);
          if (next) setView(next);
          dropRun(key);
          setError("送信が届いたか確かめられませんでした。会話に出ていなければ、もう一度送ってください");
          return;
        }
        setRuns((prev) => patchRun(prev, key, (item) => ({ ...item, runId: plan.runId })));
        const abort = new AbortController();
        runAborts.current.set(key, abort);
        let response: Response;
        try {
          response = await openSpeakStream(plan.runId, { signal: abort.signal });
        } catch {
          continue;
        }
        if (!response.ok) continue;
        setRuns((prev) => patchRun(prev, key, (item) => ({ ...item, reconnecting: false })));
        reconnecting.current.delete(key);
        await attachSpeakStream(response, key);
        return;
      }
      setRuns((prev) => patchRun(prev, key, (item) => endRun(item, "interrupted", "接続し直せませんでした。返答はサーバーで続いているので、画面を開き直すと続きを表示します")));
    } finally {
      reconnecting.current.delete(key);
    }
  }

  async function resumeSpeakRun(runId: string, threadId: string | null, line: ThreadLine | null) {
    if (runsRef.current.some((run) => run.runId === runId)) return;
    // 画面は移さない。返答が走っている会話には、一覧に印が出る。
    const { key, abort } = beginRun({ threadId, line, runId }, "再開しています…");
    let response: Response;
    try {
      response = await openSpeakStream(runId, { signal: abort.signal });
    } catch {
      dropRun(key);
      return;
    }
    if (!response.ok) {
      dropRun(key);
      return;
    }
    await attachSpeakStream(response, key);
  }

  /** 会話を見える所に出す。Canvas の横に並べられる幅なら、Canvas を開いたままにする。 */
  function showChat() {
    if (canvasNow.current.pane === "canvas" && canvasWide()) setCanvasChat(true);
    else setPane("chat");
  }

  /**
   * 発話に添える Canvas。選んだ項目は、チップが見えている入力欄から送ったときだけ添える（written）。
   * ほかの画面のボタンや、候補を押した発話には、開いている Canvas だけを伝える。
   */
  function canvasForSpeak(written: boolean): { speak: CanvasSpeak; picks: CanvasPick[] } | null {
    const { pane: at, focus: held } = canvasNow.current;
    const focus = held && !written ? { ...held, picks: [] } : held;
    if (!focus || (at !== "canvas" && focus.picks.length === 0)) return null;
    const seen = canvasView.current;
    return { speak: { id: focus.id, selected: focus.picks.map((pick) => pick.id), view: seen?.id === focus.id ? seen.view : { x: 0, y: 0, w: 0, h: 0 } }, picks: focus.picks };
  }

  async function send(text: string, payloads: SpeakAttachPayload[], started?: { key: string; abort: AbortController }, written = false, typed?: { text: string; skill: string | null }) {
    const utterance = text.trim();
    if (!utterance && payloads.length === 0) {
      if (started) dropRun(started.key);
      return;
    }
    if (utterance.length > 20_000) {
      setError("メッセージは 20,000 文字以内で入力してください");
      return;
    }
    // 走っている返答があっても止めない。この指示は別の返答として並んで走る。
    // 新しい会話を作っている途中なら、作り終えるのを待って、その会話に送る。
    const making = creating.current;
    let target = making ? null : viewRef.current?.activeThreadId ?? null;
    const canvas = canvasForSpeak(written);
    /** 届かなかった文、添付、添えた項目を入力欄へ戻す。待つ間に書き足した文は、後ろに残す。 */
    const giveBack = () => {
      const home = target ?? NEW_DRAFT;
      if (draftKey.current !== home) {
        // 送ったあとで別の会話へ移っていた。今の会話に混ぜず、送った会話の欄に戻す。
        const held = parked.current.get(home);
        saveDraft(home, [typed?.text ?? utterance, readDraft(home)].filter((part) => part.trim()).join("\n\n"));
        parked.current.set(home, { attachments: [...payloads, ...(held?.attachments ?? [])], skill: held?.skill ?? typed?.skill ?? null });
        return;
      }
      setDraft((now) => [typed?.text ?? utterance, now].filter((part) => part.trim()).join("\n\n"));
      if (typed?.skill) setSkillPick((now) => now ?? typed.skill);
      setAttachments((now) => [...payloads, ...now]);
      if (written && canvas) setCanvasFocus((focus) => (focus && focus.id === canvas.speak.id && focus.picks.length === 0 ? { ...focus, picks: canvas.picks } : focus));
    };
    setError("");
    setDraft("");
    setAttachments([]);
    // Canvas を開いている間は、選んだままにする。離れていれば、添えるのは1回だけ。
    if (written && canvasNow.current.pane !== "canvas") setCanvasFocus((focus) => (focus ? { ...focus, picks: [] } : null));
    showChat();
    const line: ThreadLine = {
      role: "user",
      text: utterance || "（添付のみ）",
      ...(payloads.length > 0 ? { attachments: payloads.map((payload) => ({ name: payload.name, media: payload.media })) } : {}),
      ...(canvas && canvas.picks.length > 0 ? { refs: canvas.picks.map((pick) => ({ canvas: canvas.speak.id, item: pick.id, kind: pick.kind, ref: "", title: pick.title })) } : {}),
      at: Date.now()
    };
    const { key, abort } = started ?? beginRun({ threadId: target, line });
    if (started) setRuns((prev) => patchRun(prev, key, (item) => ({ ...item, line, status: "送っています…" })));
    if (making) {
      target = await making;
      setRuns((prev) => patchRun(prev, key, (item) => ({ ...item, threadId: target })));
    }
    // @ で呼んだ Bot がいれば、その Bot だけに聞く。答えは、この会話に届いた順に出る。
    const called = mentionedBots(utterance, viewRef.current?.bots ?? [], pickedBots.current);
    if (called.length > 0) {
      pickedBots.current = [];
      const asked = await mentionBots({ threadId: target, text: utterance, bots: called, ...(canvas && canvas.picks.length > 0 ? { about: { canvas: canvas.speak.id, items: canvas.speak.selected } } : {}) });
      dropRun(key);
      if (!asked.ok) {
        giveBack();
        setError(asked.message);
        return;
      }
      // 待っている間に別の会話へ移っていたら、そちらを動かさない。
      const here = viewRef.current?.activeThreadId ?? null;
      if (here !== target) return setView(await getSession().catch(() => viewRef.current!));
      if (target === null) bornThread.current = asked.view.activeThreadId;
      setView(asked.view);
      return;
    }
    let response: Response;
    try {
      response = await openSpeak(utterance, payloads, { signal: abort.signal, threadId: target, ...(canvas ? { canvas: canvas.speak } : {}) });
    } catch {
      const aborted = abort.signal.aborted;
      dropRun(key);
      if (!aborted) {
        giveBack();
        setError("送れませんでした。書いた内容は、送った会話の入力欄に戻しました");
      }
      return;
    }
    if (!response.ok) {
      dropRun(key);
      giveBack();
      const body = await response.json().catch(() => ({})) as { reason?: string };
      setError(speakError(body.reason) || "送れませんでした。書いた内容は、送った会話の入力欄に戻しました");
      return;
    }
    await attachSpeakStream(response, key);
  }

  const sendRef = useRef(send);
  sendRef.current = send;
  const beginRunRef = useRef(beginRun);
  beginRunRef.current = beginRun;
  const dropRunRef = useRef(dropRun);
  dropRunRef.current = dropRun;
  useEffect(() => {
    // ワークスペースのボタンからチャットへ頼む。file があれば資料として添えて送る。
    // newRecord は「この資料から新しい記録を作る」。既存の記録の資料にはしない。
    const onSpeak = (event: Event) => {
      const detail = (event as CustomEvent<{ text?: unknown; file?: unknown; files?: unknown; newRecord?: unknown; target?: unknown }>).detail;
      const text = detail && typeof detail.text === "string" ? detail.text : "";
      const files = [
        ...(detail && Array.isArray(detail.files) ? detail.files.filter((item): item is File => item instanceof File) : []),
        ...(detail && detail.file instanceof File ? [detail.file] : [])
      ];
      if (files.length === 0) {
        if (text.trim()) void sendRef.current(text, []);
        return;
      }
      const hints = {
        ...(detail.newRecord === true ? { newRecord: true } : {}),
        ...(typeof detail.target === "string" && detail.target ? { target: detail.target } : {})
      };
      // 資料の下ごしらえ（PDF のページを画像にするなど）は時間がかかる。その間も発言と進み具合を出しておく。
      const started = beginRunRef.current({
        threadId: viewRef.current?.activeThreadId ?? null,
        line: { role: "user", text: text.trim() || "（添付のみ）", attachments: files.map((file) => ({ name: file.name, media: file.type })) }
      }, "資料を準備しています…");
      void readSpeakFiles(files, []).then((read) => {
        if (!read.ok) {
          dropRunRef.current(started.key);
          setError(read.error);
          return;
        }
        void sendRef.current(text, read.payloads.map((payload) => ({ ...payload, ...hints })), started);
      });
    };
    window.addEventListener("fudo-speak", onSpeak);
    return () => window.removeEventListener("fudo-speak", onSpeak);
  }, []);
  useEffect(() => {
    // ワークスペース（パックの画面）が Artifact を書き出したら、一覧を読み直してその Artifact を開く。
    const onArtifact = (event: Event) => {
      const id = (event as CustomEvent<{ id?: string }>).detail?.id ?? null;
      void getSession().then((next) => {
        setView(next);
        setArtifactSelect((current) => ({ id, nonce: (current?.nonce ?? 0) + 1 }));
        leaveGallery();
        setPane("artifacts");
      }).catch(reportOpFailure);
    };
    window.addEventListener("fudo-artifact", onArtifact);
    return () => window.removeEventListener("fudo-artifact", onArtifact);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    // 返答の入口（bot_card）から、Bot の画面のその Bot か会話を開く。
    const onOpen = (event: Event) => {
      const { id, room } = (event as CustomEvent<{ id?: unknown; room?: unknown }>).detail ?? {};
      if (typeof id !== "string" && typeof room !== "string") return;
      openBotsRef.current(typeof room === "string" ? { room } : { bot: id as string });
    };
    window.addEventListener(OPEN_BOT_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_BOT_EVENT, onOpen);
  }, []);
  useEffect(() => {
    // 返答の入口（canvas_card）と本文のリンクから、Canvas とその項目を開く。
    const onOpen = (event: Event) => {
      const { id, item } = (event as CustomEvent<{ id?: unknown; item?: unknown }>).detail ?? {};
      if (typeof id !== "string") return;
      setCanvasRequest({ id, ...(typeof item === "string" ? { item } : {}), nonce: Date.now() });
      setCanvasStamp((count) => count + 1);
      setPane("canvas");
    };
    const onChanged = () => setCanvasStamp((count) => count + 1);
    window.addEventListener(OPEN_CANVAS_EVENT, onOpen);
    window.addEventListener(CANVAS_CHANGED_EVENT, onChanged);
    return () => {
      window.removeEventListener(OPEN_CANVAS_EVENT, onOpen);
      window.removeEventListener(CANVAS_CHANGED_EVENT, onChanged);
    };
  }, []);
  useEffect(() => {
    // 返答の入口（workspace_link）から、ワークスペースの画面のその場所を開く。
    const onOpen = (event: Event) => {
      const detail = (event as CustomEvent<{ target?: unknown }>).detail;
      if (!detail || typeof detail.target !== "string" || !registeredWorkspace()) return;
      setWorkspaceTarget({ value: detail.target, nonce: Date.now() });
      setPane("workspace");
    };
    window.addEventListener(OPEN_WORKSPACE_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_WORKSPACE_EVENT, onOpen);
  }, []);

  async function completeHandoff(outcome: "done" | "failed" = "done") {
    const originThreadId = viewRef.current?.activeThreadId ?? null;
    setError("");
    showChat();
    const { key, abort } = beginRun({ threadId: originThreadId, line: null });
    let response: Response;
    try {
      response = await openBrowserHandoffComplete({ signal: abort.signal, outcome });
    } catch {
      const aborted = abort.signal.aborted;
      dropRun(key);
      if (!aborted) setError("応答の再開に失敗しました");
      return;
    }
    if (!response.ok) {
      dropRun(key);
      setError("応答の再開に失敗しました");
      return;
    }
    await attachSpeakStream(response, key);
  }

  /** 候補から選んだ Bot。同じ名前の Bot がいるときに、どちらを呼んだかを見分ける。 */
  const pickedBots = useRef<string[]>([]);

  function sendDraft() {
    const picked = livePick(skillPick, viewRef.current?.skills ?? []);
    const utterance = picked ? skillUtterance(picked, draft) : draft.trim();
    if (!utterance && attachments.length === 0) return;
    if (utterance.length > 20_000) {
      setError("メッセージは 20,000 文字以内で入力してください");
      return;
    }
    if ((attachments.length > 0 || picked) && mentionedBots(draft, viewRef.current?.bots ?? [], pickedBots.current).length > 0) {
      setError("Bot に渡せるのは、文と、Canvas で選んだ項目だけです。資料かスキルを外すか、@ を外してください");
      return;
    }
    setSkillPick(null);
    void send(utterance, attachments, undefined, true, { text: draft, skill: skillPick });
  }

  /** 返答を止める。key を渡せばその返答だけ、なければ今の会話で走っている返答をすべて。ほかの会話の返答は止めない。 */
  async function stopSpeaking(key?: string) {
    const threadId = viewRef.current?.activeThreadId ?? null;
    const targets = runsRef.current.filter((run) => run.speaking && (key ? run.key === key : run.threadId === threadId));
    if (targets.length === 0) return;
    for (const run of targets) {
      runAborts.current.get(run.key)?.abort();
      runAborts.current.delete(run.key);
    }
    const keys = new Set(targets.map((run) => run.key));
    setRuns((prev) => prev.map((run) => (keys.has(run.key) ? endRun(run, "stopped", isWaiting(run) ? "取り消しました" : "") : run)));
    const runIds = targets.flatMap((run) => (run.runId ? [run.runId] : []));
    if (runIds.length === 0) return;
    try {
      const next = await postJson("/api/interrupt", { runIds });
      setView(next);
      showThreadProgress(next.activeThreadId);
    } catch {
      // 画面では止めた。サーバーに伝わらなくても、返答の結果は保存されて会話に出る。
    }
  }

  function onDraftKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      sendDraft();
    }
  }

  /** 会話を移る頼みの番号。あとから別の会話へ移ったら、前の頼みの応答で画面を変えない。 */
  const moveSeq = useRef(0);
  /** 開くのを頼んでいる会話。 */
  const wantThread = useRef<string | null>(null);
  /** 作っている途中の会話。作れたら id、作れなければ null。 */
  const creating = useRef<Promise<string | null> | null>(null);

  /** 会話を移り終えた。push なら「戻る」の行き先に足す。移れなかったら、開いたままの会話の進み具合を見る。 */
  function settleMove(seq: number, moved: boolean, push: boolean) {
    if (seq !== moveSeq.current) return;
    wantThread.current = null;
    if (!moved) showThreadProgress(viewRef.current?.activeThreadId ?? null);
    threadMove.current = moved && push ? "moved" : null;
    setPlaceTick((tick) => tick + 1);
  }

  function selectThread(id: string, push: boolean) {
    const seq = ++moveSeq.current;
    wantThread.current = id;
    threadMove.current = "moving";
    showThreadProgress(id);
    void submit("/api/thread", { id }, (next) => {
      if (seq !== moveSeq.current) return;
      setView(next);
      showThreadProgress(next.activeThreadId);
    }).then((moved) => settleMove(seq, moved, push));
  }

  /** URL の指す会話を開く（再読み込み、戻る、進む）。消えた会話なら、今の会話のまま。 */
  function goToThread(id: string | null, now: ProductView | null = viewRef.current) {
    if (!id || !now || id === (wantThread.current ?? now.activeThreadId) || !now.threads.some((thread) => thread.id === id)) return;
    selectThread(id, false);
  }

  /** besideCanvas なら、Canvas を開いたまま、横のチャットだけを新しい会話にする。 */
  function createThread(besideCanvas = false) {
    setEditingThreadId(null);
    leaveGallery();
    if (!besideCanvas) setPane("chat");
    const before = viewRef.current;
    const seq = ++moveSeq.current;
    wantThread.current = null;
    threadMove.current = "moving";
    showThreadProgress(null);
    // 作り終えるのを待たずに空の会話を見せる。すぐに書き始めた文が、前の会話の書きかけに混ざらない。
    if (before) setView({ ...before, ...BLANK_THREAD });
    setComposerFocusNonce((n) => n + 1);
    let made: string | null = null;
    const work = submit("/api/thread", {}, (next) => {
      made = next.activeThreadId;
      if (seq !== moveSeq.current) return;
      bornThread.current = made;
      setView(next);
      showThreadProgress(made);
    }).then((moved) => {
      if (creating.current === work) creating.current = null;
      if (!moved && seq === moveSeq.current && before) setView(before);
      settleMove(seq, moved, true);
      return made;
    });
    creating.current = work;
  }

  /** Bot の画面を開く。何も渡さなければ、初めの画面。 */
  function openBots(at: { bot?: string; room?: string }) {
    leaveGallery();
    botMoved.current = pane === "bots" && at.bot !== botAt.bot;
    setBotAt(at);
    setBotCreating(false);
    setPane("bots");
  }
  const openBotsRef = useRef(openBots);
  openBotsRef.current = openBots;
  const onMarks = useCallback((marks: BotMarks) => setView((now) => (now && JSON.stringify([now.bots, now.botsStopped]) !== JSON.stringify([marks.bots, marks.botsStopped]) ? { ...now, ...marks } : now)), []);
  // ほかの画面を見ている間も、動き出した、確認を待っている、を一覧に映す。
  const watchBots = pane !== "bots" && (view?.bots ?? []).some((bot) => bot.status === "active");
  useEffect(() => {
    if (!watchBots) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void getBotMarks().then(onMarks).catch(() => undefined);
    }, BOT_MARKS_MS);
    return () => window.clearInterval(timer);
  }, [watchBots, onMarks]);

  function openThread(id: string) {
    setEditingThreadId(null);
    leaveGallery();
    setPane("chat");
    if (id === (wantThread.current ?? viewRef.current?.activeThreadId)) return;
    selectThread(id, true);
  }

  function stepThread(delta: -1 | 1) {
    const threads = viewRef.current?.threads ?? [];
    if (!threads.length) return;
    const current = viewRef.current?.activeThreadId;
    const index = threads.findIndex((thread) => thread.id === current);
    const nextIndex = index < 0 ? (delta > 0 ? 0 : threads.length - 1) : index + delta;
    const next = threads[nextIndex];
    if (!next || next.id === current) return;
    openThread(next.id);
  }

  function focusComposer() {
    leaveGallery();
    showChat();
    setComposerFocusNonce((n) => n + 1);
  }

  const onCanvasView = useCallback((id: string, rect: CanvasSpeak["view"]) => {
    canvasView.current = { id, view: rect };
  }, []);

  /** 会話の画面。Canvas の横にも、同じものを並べる。 */
  function chatPane(view: ProductView) {
    return (
      <ChatPane
        threadId={view.activeThreadId}
        lines={view.lines}
        cards={view.cards}
        runs={runsInThread(runs, view.activeThreadId)}
        notice={view.notice}
        tokenCapReached={view.tokenCapReached}
        tokenCapMessage={view.tokenCapMessage}
        planPending={view.planPending}
        pendingPlan={view.pendingPlan}
        pendingHeld={view.pendingHeld === true}
        pendingDelete={view.pendingDelete}
        pendingMcp={view.pendingMcp}
        pendingWorkflow={view.pendingWorkflow}
        pendingAgentWrite={view.pendingAgentWrite}
        pendingBrowserHandoff={view.pendingBrowserHandoff}
        draft={draft}
        error={error}
        onDismissError={() => setError("")}
        attachments={attachments}
        last={view.last}
        focusNonce={composerFocusNonce}
        model={view.model}
        modelChoices={view.modelChoices ?? []}
        onModel={(model) => {
          const threadId = view.activeThreadId;
          const target = threadId
            ? Promise.resolve(threadId)
            : postJson("/api/thread", {}).then((next) => {
              bornThread.current = next.activeThreadId;
              return next.activeThreadId;
            });
          void target.then(async (id) => {
            if (!id) return;
            setView(await postJson("/api/thread", { id, model }));
          }).catch((error: unknown) => {
            if (error instanceof PostError && error.status === 400) setError("このモデルは選択できません");
            else reportOpFailure(error);
          });
        }}
        bots={view.bots ?? []}
        onPickBot={(id) => { pickedBots.current = [...pickedBots.current, id]; }}
        onDraft={setDraft}
        onKeyDown={onDraftKey}
        onSend={sendDraft}
        onStop={(key) => {
          void stopSpeaking(key);
        }}
        onDismissNotice={() => {
          void submit("/api/notice", { scope: "notice" }, setView);
        }}
        onPlan={(decision) => {
          // 削除とパックの保留は承認時に卓が適用済み。「続けて。」だと、済んだ操作をもう一度承認待ちと言い直す。
          const skipContinue = decision === "approve" && (view.pendingDelete !== null || view.pendingMcp !== null || view.pendingWorkflow !== null || view.pendingHeld === true);
          void submit("/api/plan", { decision, threadId: view.activeThreadId }, (next) => {
            setView(next);
            if (decision === "approve" && !skipContinue) void send("続けて。", []);
          });
        }}
        onPick={(text) => {
          void send(text, []);
        }}
        onCardAction={(item) => {
          const request = cardActionRequest(item);
          if (!request) {
            void send(pickSelectionText(item), []);
            return;
          }
          void runCardAction(request).then((result) => {
            if (result.kind === "view") setView(result.view);
            else if (result.kind === "confirm") setActionAsk({ request, confirm: result.confirm });
            else setError(result.message);
          });
        }}
        actionDone={view.actionDone ?? []}
        sendEnabled={view.sendEnabled === true}
        onMailSend={async (payload, address) => {
          const result = await postMail(payload, address);
          if (result.ok) setView(result.view);
          return result.ok ? { ok: true } : { ok: false, reason: result.reason, ...(result.detail ? { detail: result.detail } : {}) };
        }}
        onFormCommit={(values, speakSummary, path) => {
          if (speakSummary) {
            void send(`前提を更新します。${speakSummary}`, []);
            return;
          }
          // パックの経路へ直接送る。登録したワークスペースが許した経路だけ。
          const request = path ? { path, body: values as Record<string, unknown> } : null;
          if (!request || registeredWorkspace()?.allowAction?.(request) !== true) {
            setError("このフォームは送れません");
            return;
          }
          void submit(request.path, request.body, setView);
        }}
        onBrowserHandoffComplete={(outcome) => {
          void completeHandoff(outcome ?? "done");
        }}
        onBrowserHandoffType={async (value) => {
          await postBrowserHandoffType(value);
        }}
        onAttach={async (files) => {
          const read = await readSpeakFiles(files, attachments);
          if (!read.ok) {
            setError(read.error);
            return;
          }
          setError("");
          setAttachments((current) => [...current, ...read.payloads]);
        }}
        picks={canvasFocus?.picks ?? []}
        onRemovePick={(id) => setCanvasFocus((focus) => (focus ? { ...focus, picks: focus.picks.filter((pick) => pick.id !== id) } : null))}
        onRemoveAttach={(index) => setAttachments((current) => current.filter((_, at) => at !== index))}
        skills={view.skills}
        skillPick={livePick(skillPick, view.skills)}
        onSkillPick={(name) => {
          setSkillPick(name);
          setComposerFocusNonce((n) => n + 1);
        }}
        onManageSkills={() => {
          setAbilityFilterAsk((current) => ({ value: "skill", nonce: (current?.nonce ?? 0) + 1 }));
          setPane("ability");
        }}
      />
    );
  }

  return (
    <>
    <OpFailureNotice />
    <ActionConfirmDialog
      confirm={actionAsk?.confirm ?? null}
      onCancel={() => setActionAsk(null)}
      onConfirm={() => {
        const asked = actionAsk;
        setActionAsk(null);
        if (!asked) return;
        void runCardAction({ path: asked.request.path, body: { ...asked.request.body, ...asked.confirm.retry } }).then((result) => {
          if (result.kind === "view") setView(result.view);
          else if (result.kind === "error") setError(result.message);
        });
      }}
    />
    <Sidebar.Provider
      className="app-shell pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]"
      defaultOpen
      resizable
      minWidth={192}
      maxWidth={384}
      defaultWidth={width}
      mobileBreakpoint={760}
      onWidthChange={(next) => localStorage.setItem("nav-width", String(next))}
    >
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-kumo-base focus:px-3 focus:py-2 focus:text-sm focus:ring focus:ring-kumo-focus"
      >
        本文へ
      </a>
      <ElementCommentLayer
        onSend={(text) => {
          void send(text, []);
        }}
      />
      <ShortcutKeys
        onNewThread={() => createThread()}
        onPrevThread={() => stepThread(-1)}
        onNextThread={() => stepThread(1)}
        onStop={() => void stopSpeaking()}
        onFocusComposer={focusComposer}
      />
      <Sidebar>
        {/* 閉じた細い帯では、ボタンを縦に積む。Kumo の見出しと足元は高さが決まっているので、閉じたときだけ中身の高さにする。 */}
        <Sidebar.Header className="group-data-[state=collapsed]/sidebar:h-auto group-data-[state=collapsed]/sidebar:py-2">
          <div className="flex min-w-0 flex-1 items-center gap-2 px-2 group-data-[state=collapsed]/sidebar:flex-col group-data-[state=collapsed]/sidebar:gap-1 group-data-[state=collapsed]/sidebar:px-0">
            <div className="min-w-0 flex-1 truncate group-data-[state=collapsed]/sidebar:hidden">
              <BrandLogo />
            </div>
            <ShortcutHelp />
            <SidebarSettings
              active={pane === "settings" || pane === "ability"}
              onOpen={() => {
                leaveGallery();
                setPane("settings");
              }}
            />
          </div>
          <MobileSidebarClose />
        </Sidebar.Header>
        <Sidebar.Content>
          {view ? (
            <SidebarBotsInDrawer
              bots={view.bots ?? []}
              stopped={view.botsStopped === true}
              open={pane === "bots"}
              selected={botAt.room ? "" : botAt.bot ?? null}
              onOpen={(id) => openBots(id ? { bot: id } : {})}
              onCreate={() => {
                openBots({});
                setBotCreating(true);
              }}
            />
          ) : null}
          <SidebarThreadList
            pane={pane}
            threads={view?.threads ?? []}
            activeThreadId={view?.activeThreadId ?? null}
            runningThreadIds={listRunningThreadIds(runs)}
            editingThreadId={editingThreadId}
            onEditingThreadId={setEditingThreadId}
            onView={(next) => {
              setView(next);
              showThreadProgress(next.activeThreadId);
            }}
            onCreateThread={() => createThread()}
            onOpenThread={openThread}
          />
        </Sidebar.Content>
        {/* 幅が足りなければ折り返す。1行に固定すると、端のボタンが切れて押せない。指で使う画面はボタンが大きいので、間を詰めて1行に収める。 */}
        <Sidebar.Footer className="h-auto min-h-12 py-2">
          <div className="flex w-full flex-wrap items-center gap-1 pointer-coarse:-mx-2 pointer-coarse:w-[calc(100%+1rem)] pointer-coarse:justify-between pointer-coarse:gap-0 group-data-[state=collapsed]/sidebar:flex-col">
          <SidebarPaneButtons
            pane={pane}
            documentsEnabled={view?.documentsEnabled === true}
            workspaceLabel={registeredWorkspace()?.label ?? null}
            workspaceIcon={registeredWorkspace()?.icon ?? null}
            onPane={(next) => {
              leaveGallery();
              setPane(next);
            }}
          />
          <DesktopSidebarToggle />
          </div>
        </Sidebar.Footer>
      </Sidebar>
      {/* relative で、中の位置を指定した要素（読み上げ用の隠し表など）の基準を main にする。基準が外にあると overflow で切れず、ページ全体が下へ伸びる。 */}
      <main id="main" data-pane={pane} className="app-main relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-kumo-base">
        <MobileSidebarOpen title={setMobileBar} />
        {buildPhase === "failed" ? (
          <div className="px-5 py-3">
            <Banner
              variant="alert"
              title="アプリが更新されました"
              description="再読み込みして最新バージョンを反映してください。"
              action={
                <Banner.Action variant="primary" type="button" onClick={() => globalThis.location.reload()}>
                  再読み込み
                </Banner.Action>
              }
            />
          </div>
        ) : null}
        <ErrorBoundary resetKey={`${pane}:${openThreadId ?? ""}`}>
        {dashboardGallery ? (
          <DashboardGallery />
        ) : formsGallery ? (
          <FormsGallery />
        ) : !view && bootFailed ? (
          <LoadFailure onRetry={boot} />
        ) : !view ? (
          <div role="status" className="flex min-h-0 flex-1 items-center justify-center">
            <Loader />
            <span className="sr-only">読み込み中</span>
          </div>
        ) : pane === "chat" ? chatPane(view) : pane === "canvas" ? (
          <CanvasPane
            bar={mobileBar}
            request={canvasRequest}
            onRequestDone={() => setCanvasRequest(null)}
            stamp={canvasStamp}
            focus={canvasFocus}
            onFocus={setCanvasFocus}
            onView={onCanvasView}
            product={view}
            chat={chatPane(view)}
            chatOpen={canvasChat}
            onChatOpen={setCanvasChat}
            onNewThread={() => createThread(true)}
            onTalk={focusComposer}
            onPane={setPane}
            onThread={openThread}
            onArtifact={(id) => {
              setArtifactSelect((current) => ({ id, nonce: (current?.nonce ?? 0) + 1 }));
              setPane("artifacts");
            }}
          />
        ) : pane === "workspace" && registeredWorkspace() ? null : pane === "artifacts" ? (
          <ArtifactsPane artifacts={view.artifacts ?? []} selectRequest={artifactSelect} onChange={setView} />
        ) : pane === "bots" ? (
          <BotsPane
            selected={botAt.bot ?? null}
            talk={botAt.room ?? null}
            onSelect={openBots}
            creating={botCreating}
            onCreating={setBotCreating}
            onMarks={onMarks}
            records={[...view.cards, ...(view.artifacts ?? [])]}
          />
        ) : pane === "kanban" ? (
          <KanbanPane cards={view.cards} notice={view.notice} onChange={setView} />
        ) : pane === "documents" ? (
          <DocumentsPane documentsEnabled={view?.documentsEnabled === true} />
        ) : pane === "settings" ? (
          <SettingsPane
            capabilityGaps={view?.capabilityGaps ?? []}
            vaultSites={view?.vaultSites ?? []}
            sendEnabled={view?.sendEnabled === true}
            unattendedCost={view?.unattendedCost ?? null}
            botAskFirst={view?.botAskFirst === true}
            onBotAskFirst={(on) => {
              void botActions.askFirst(on).then(async (result) => {
                if (!result.ok) throw new PostError(500, null);
                setView(await getSession());
              }).catch(reportOpFailure);
            }}
            onMailEnabled={(enabled) => {
              void postMailEnabled(enabled).then((result) => {
                if (!result.ok) throw new PostError(500, result.reason);
                setView(result.view);
              }).catch(reportOpFailure);
            }}
            developerMode={developerMode}
            colorPreference={colorPreference}
            onColorPreference={setColorPreference}
            onChange={setView}
            onCustomize={() => {
              setAbilityFilterAsk(null);
              setPane("ability");
            }}
            onDeveloperMode={(next) => {
              setDeveloperMode(next);
              writeDeveloperMode(next);
              if (!next) {
                setDashboardGallery(false);
                setFormsGallery(false);
                clearGallerySearchParam();
              }
            }}
          />
        ) : (
          <AbilityPane
            skills={view.skills}
            workflows={view.workflows}
            posts={view.posts}
            ran={view.ran}
            notes={view.notes}
            memos={view.memos}
            jobs={view.jobs}
            mcpServers={view.mcpServers ?? []}
            mcpCatalog={view.mcpCatalog ?? []}
            mcpHostAllow={view.mcpHostAllow ?? []}
            cliAllow={view.cliAllow ?? []}
            notice={view.abilityNotice}
            developerMode={developerMode}
            filterAsk={abilityFilterAsk}
            onBack={() => setPane("settings")}
            onChange={setView}
          />
        )}
        </ErrorBoundary>
        {/* ワークスペースは一度開いたら作り直さず隠す。戻ったときに手元の内容をすぐ出し、裏で読み直す。 */}
        {view && !dashboardGallery && !formsGallery && workspaceOpened.current && registeredWorkspace() ? (
          <div className={pane === "workspace" ? "contents" : "hidden"}>
            <ErrorBoundary resetKey={pane}><WorkspaceFrame target={workspaceTarget} active={pane === "workspace"} /></ErrorBoundary>
          </div>
        ) : null}
      </main>
    </Sidebar.Provider>
    </>
  );
}

function storedWidth(): number {
  const stored = Number(localStorage.getItem("nav-width"));
  return stored >= 192 && stored <= 384 ? stored : 256;
}

function speakError(reason: string | undefined): string {
  if (reason === "too_long" || reason === "message_too_long") return "メッセージは 20,000 文字以内で入力してください";
  if (reason === "too_many") return `添付できるファイルは${SPEAK_ATTACH_MAX_COUNT}件までです（${ATTACH_HINT}）`;
  if (reason === "too_large") return `ファイルサイズが上限を超えています（${ATTACH_HINT}）`;
  if (reason === "bad_media" || reason === "bad_payload") return `対応していないファイル形式です（${ATTACH_HINT}）`;
  if (reason === "bad_pages") return "PDF のページ画像を受け付けられませんでした。添付し直してください";
  return "";
}

/** 選んだファイルを添付の形にする。件数と大きさの上限は、すでに添えた分と合わせて見る。 */
async function readSpeakFiles(
  files: readonly File[],
  current: readonly SpeakAttachPayload[]
): Promise<{ ok: true; payloads: SpeakAttachPayload[] } | { ok: false; error: string }> {
  if (current.length + files.length > SPEAK_ATTACH_MAX_COUNT) {
    return { ok: false, error: `添付できるファイルは${SPEAK_ATTACH_MAX_COUNT}件までです（${ATTACH_HINT}）` };
  }
  const already = current.reduce((sum, item) => sum + Math.floor((item.dataBase64.length * 3) / 4), 0);
  const adding = files.reduce((sum, file) => sum + file.size, 0);
  const tooLarge = files.find((file) => file.size > SPEAK_ATTACH_MAX_BYTES);
  if (tooLarge || already + adding > SPEAK_ATTACH_MAX_TOTAL_BYTES) {
    return { ok: false, error: `${tooLarge ? `${tooLarge.name} の` : "合計の"}ファイルサイズが上限を超えています（${ATTACH_HINT}）` };
  }
  const payloads: SpeakAttachPayload[] = [];
  for (const file of files) {
    const read = await fileToSpeakAttach(file);
    if (!read.ok) return { ok: false, error: `${file.name}: ${attachReadError(read.reason)}` };
    payloads.push(read.payload);
  }
  return { ok: true, payloads };
}

function attachReadError(reason: "bad_media" | "pdf_unreadable" | "pdf_page_too_large"): string {
  if (reason === "pdf_unreadable") return "PDF を開けませんでした。パスワード付きか壊れている可能性があります";
  if (reason === "pdf_page_too_large") return "PDF のページを画像にすると 1MB を超えます。ページを画像で添付してください";
  return `対応していないファイル形式です（${ATTACH_HINT}）`;
}

function useCloseMobileDrawer() {
  const { isMobile, setOpenMobile } = useSidebar();
  return () => {
    if (isMobile) setOpenMobile(false);
  };
}

function MobileSidebarOpen(props: { title: (slot: HTMLElement | null) => void }) {
  const { isMobile } = useSidebar();
  if (!isMobile) return null;
  return (
    <div className="sticky top-0 z-20 flex h-[calc(3rem+env(safe-area-inset-top))] shrink-0 items-center border-b border-kumo-line bg-kumo-base px-3 pt-[env(safe-area-inset-top)]">
      <Sidebar.Trigger aria-label="メニューを開く" />
      <div ref={props.title} className="flex min-w-0 flex-1 items-center" />
    </div>
  );
}

/** 幅の広い画面で、サイドバーを畳む。スマホのドロワーは上の閉じるボタンで閉じるので出さない。 */
function DesktopSidebarToggle() {
  const { isMobile, open } = useSidebar();
  if (isMobile) return null;
  return (
    <Tooltip
      content={open ? "サイドバーを閉じる" : "サイドバーを開く"}
      render={<Sidebar.Trigger className="ml-auto group-data-[state=collapsed]/sidebar:ml-0" aria-label="サイドバー" />}
    >
      <SidebarSimpleIcon size={16} aria-hidden />
    </Tooltip>
  );
}

function MobileSidebarClose() {
  const { isMobile } = useSidebar();
  if (!isMobile) return null;
  return <Sidebar.Close aria-label="閉じる" />;
}

function SidebarSettings(props: { active: boolean; onOpen: () => void }) {
  const closeDrawer = useCloseMobileDrawer();
  return (
    <Button
      size="sm"
      shape="square"
      variant={props.active ? "secondary" : "ghost"}
      type="button"
      aria-label="設定"
      title="設定"
      aria-pressed={props.active}
      className="shrink-0"
      onClick={() => {
        props.onOpen();
        closeDrawer();
      }}
    >
      <GearSixIcon size={16} aria-hidden />
    </Button>
  );
}

/** ほかの画面を見ている間に、Bot の様子を読み直す間。 */
const BOT_MARKS_MS = 15_000;

function WorkspaceFrame(props: { target: { value: string; nonce: number } | null; active: boolean }) {
  const Panel = registeredWorkspace()?.Panel;
  // 画面の部品は初めて開いたときに読み込む（最初の表示の JS を軽くする）。
  return Panel ? (
    <Suspense fallback={<div role="status" className="flex min-h-0 flex-1 items-center justify-center"><Loader /><span className="sr-only">読み込み中</span></div>}>
      <Panel fetch={apiFetch} target={props.target} active={props.active} />
    </Suspense>
  ) : null;
}

/** スマホでは、選んだらサイドバーを閉じる。 */
function SidebarBotsInDrawer(props: ComponentProps<typeof SidebarBots>) {
  const closeDrawer = useCloseMobileDrawer();
  return (
    <SidebarBots
      {...props}
      onOpen={(id) => {
        closeDrawer();
        props.onOpen(id);
      }}
      onCreate={() => {
        closeDrawer();
        props.onCreate();
      }}
    />
  );
}

function SidebarPaneButtons(props: {
  pane: Pane;
  documentsEnabled: boolean;
  workspaceLabel: string | null;
  workspaceIcon: WorkspaceSlot["icon"] | null;
  onPane: (pane: Pane) => void;
}) {
  const closeDrawer = useCloseMobileDrawer();
  const WorkspaceIcon = props.workspaceIcon;
  function openPane(next: Pane) {
    props.onPane(next);
    closeDrawer();
  }
  return (
    <>
      <Button
        size="sm"
        shape="square"
        variant={props.pane === "kanban" ? "secondary" : "ghost"}
        type="button"
        aria-label="カンバン"
        title="カンバン"
        aria-pressed={props.pane === "kanban"}
        onClick={() => openPane("kanban")}
      >
        <KanbanIcon size={16} aria-hidden />
      </Button>
      {props.workspaceLabel ? (
        <Button
          size="sm"
          shape="square"
          variant={props.pane === "workspace" ? "secondary" : "ghost"}
          type="button"
          aria-label={props.workspaceLabel}
          title={props.workspaceLabel}
          aria-pressed={props.pane === "workspace"}
          onClick={() => openPane("workspace")}
        >
          {WorkspaceIcon ? <WorkspaceIcon size={16} aria-hidden /> : null}
        </Button>
      ) : null}
      {props.documentsEnabled ? (
        <Button
          size="sm"
          shape="square"
          variant={props.pane === "documents" ? "secondary" : "ghost"}
          type="button"
          aria-label="書類"
          title="書類"
          aria-pressed={props.pane === "documents"}
          onClick={() => openPane("documents")}
        >
          <FileTextIcon size={16} aria-hidden />
        </Button>
      ) : null}
      <Button
        size="sm"
        shape="square"
        variant={props.pane === "artifacts" ? "secondary" : "ghost"}
        type="button"
        aria-label="Artifact"
        title="Artifact"
        aria-pressed={props.pane === "artifacts"}
        onClick={() => openPane("artifacts")}
      >
        <ArticleIcon size={16} aria-hidden />
      </Button>
      <Button
        size="sm"
        shape="square"
        variant={props.pane === "canvas" ? "secondary" : "ghost"}
        type="button"
        aria-label="Canvas"
        title="Canvas"
        aria-pressed={props.pane === "canvas"}
        onClick={() => openPane("canvas")}
      >
        <FrameCornersIcon size={16} aria-hidden />
      </Button>
    </>
  );
}

/** 表示に使う修飾キー。 */
function shortcutMod(): string {
  return typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl+";
}

/** キーボードの操作の一覧。指で触る端末ではキーを押せないので出さない。 */
function ShortcutHelp() {
  const mod = shortcutMod();
  return (
    <Popover.Root>
      <Popover.Trigger
        render={
          <Button size="sm" shape="square" variant="ghost" type="button" aria-label="ヘルプ" title="ヘルプ" className="shrink-0 pointer-coarse:hidden">
            <QuestionIcon size={16} aria-hidden />
          </Button>
        }
      />
      <Popover.Content side="bottom" align="end" className="w-72 px-4 py-4">
        <Popover.Title>ショートカット</Popover.Title>
        <ul className="mt-4 flex flex-col gap-2">
          {shortcutHelp(mod).map((row) => (
            <li key={row.action} className="flex min-h-8 items-center justify-between gap-4">
              <span>{row.action}</span>
              <span className="flex shrink-0 items-center gap-1">
                {row.keys.map((chord) => (
                  <kbd
                    key={chord}
                    className="inline-flex h-6 min-w-6 items-center justify-center rounded-md bg-kumo-tint px-1.5 text-xs text-kumo-default tabular-nums ring ring-kumo-line"
                  >
                    {chord}
                  </kbd>
                ))}
              </span>
            </li>
          ))}
        </ul>
      </Popover.Content>
    </Popover.Root>
  );
}

function ShortcutKeys(props: {
  onNewThread: () => void;
  onPrevThread: () => void;
  onNextThread: () => void;
  onStop: () => void;
  onFocusComposer: () => void;
}) {
  const closeDrawer = useCloseMobileDrawer();
  const propsRef = useRef(props);
  const closeRef = useRef(closeDrawer);
  propsRef.current = props;
  closeRef.current = closeDrawer;
  useEffect(() => {
    function onKey(event: globalThis.KeyboardEvent) {
      const action = matchShortcut({
        key: event.key,
        metaKey: event.metaKey,
        ctrlKey: event.ctrlKey,
        altKey: event.altKey,
        shiftKey: event.shiftKey,
        repeat: event.repeat,
        composing: event.isComposing
      });
      if (!action || event.defaultPrevented) return;
      if (action === "stop") {
        propsRef.current.onStop();
        return;
      }
      event.preventDefault();
      closeRef.current();
      if (action === "new-thread") propsRef.current.onNewThread();
      else if (action === "prev-thread") propsRef.current.onPrevThread();
      else if (action === "next-thread") propsRef.current.onNextThread();
      else propsRef.current.onFocusComposer();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return null;
}

/** 発言まで含めて探す。打つ手が止まってから送る。結果は会話の id と、見つかったところの前後。null はまだ届いていない。 */
function useThreadSearch(query: string | null): Map<string, string> | null {
  const [found, setFound] = useState<Map<string, string> | null>(null);
  const word = (query ?? "").trim();
  useEffect(() => {
    setFound(null);
    if (!word) return;
    let stale = false;
    const timer = window.setTimeout(() => {
      void searchThreads(word).then((rows) => {
        if (!stale) setFound(new Map(rows.map((row) => [row.id, row.snippet])));
      }).catch(() => {
        // 発言の中は探せなくても、題の一致は出ている。
        if (!stale) setFound(new Map());
      });
    }, 250);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [word]);
  return found;
}

function SidebarThreadList(props: {
  pane: Pane;
  threads: ProductView["threads"];
  activeThreadId: string | null;
  runningThreadIds: readonly string[];
  editingThreadId: string | null;
  onEditingThreadId: (id: string | null) => void;
  onView: (view: ProductView) => void;
  onCreateThread: () => void;
  onOpenThread: (id: string) => void;
}) {
  const closeDrawer = useCloseMobileDrawer();
  const running = new Set(props.runningThreadIds);
  /** 探している語。null は探していない。 */
  const [query, setQuery] = useState<string | null>(null);
  const found = useThreadSearch(query);
  const key = (query ?? "").normalize("NFKC").toLowerCase().trim();
  // 題の一致はその場で出し、発言の一致はサーバーの結果が届いたら足す。
  const shown = key
    ? props.threads.flatMap((thread) => {
      const hit = found?.get(thread.id);
      return hit !== undefined || thread.title.normalize("NFKC").toLowerCase().includes(key) ? [{ ...thread, snippet: hit ?? "" }] : [];
    })
    : props.threads.map((thread) => ({ ...thread, snippet: "" }));
  // AI が会話の題を付けたり変えたりしたら、題に光を流す。新しく作った会話は光らせない。
  const threadTouched = useAiTouched("threads", Object.fromEntries(props.threads.map((thread) => [thread.id, thread.title])), { ignoreNew: true });
  return (
    <Sidebar.Group>
      <div className="mt-4 mb-2 flex items-center gap-1 px-1 group-data-[state=collapsed]/sidebar:justify-center group-data-[state=collapsed]/sidebar:px-0 [[data-sidebar=group]:first-child_&]:mt-2">
        <span className="min-w-0 flex-1 truncate px-2 text-sm font-medium text-kumo-subtle group-data-[state=collapsed]/sidebar:hidden">会話</span>
        <Button
          size="sm"
          shape="square"
          variant={query === null ? "ghost" : "secondary"}
          type="button"
          aria-label="会話を探す"
          title="会話を探す"
          aria-expanded={query !== null}
          className="group-data-[state=collapsed]/sidebar:hidden"
          onClick={() => setQuery(query === null ? "" : null)}
        >
          <MagnifyingGlassIcon size={14} aria-hidden />
        </Button>
        <Button
          size="sm"
          shape="square"
          variant="ghost"
          type="button"
          aria-label="新しい会話"
          aria-keyshortcuts="Meta+Shift+O Control+Shift+O Meta+N Control+N"
          title={`新しい会話（${shortcutMod()}⇧O）`}
          onClick={() => {
            closeDrawer();
            props.onCreateThread();
          }}
        >
          <PlusIcon size={14} aria-hidden />
        </Button>
      </div>
      {query !== null ? (
        <div className="mb-2 px-1 group-data-[state=collapsed]/sidebar:hidden">
          <Input
            size="sm"
            type="search"
            autoFocus
            aria-label="会話を探す"
            placeholder="題や発言の語"
            className="w-full"
            value={query}
            onValueChange={setQuery}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              event.preventDefault();
              event.stopPropagation();
              setQuery(null);
            }}
          />
          {key && shown.length === 0 && found ? <p role="status" className="m-0 px-2 pt-3 text-sm text-kumo-subtle">見つかりません</p> : null}
        </div>
      ) : null}
      {/* 閉じた細い帯では題が1字に切れて読めないので、一覧は出さない。新しい会話のボタンだけ残す。 */}
      <Sidebar.Menu className="group-data-[state=collapsed]/sidebar:hidden">
        {shown.map((thread) => (
          <Sidebar.MenuItem key={thread.id} className="group/thread relative">
            {props.editingThreadId === thread.id ? (
              <ThreadTitleEditor
                title={thread.title}
                onCancel={() => props.onEditingThreadId(null)}
                onSave={(title) => {
                  props.onEditingThreadId(null);
                  void submit("/api/thread", { id: thread.id, title }, props.onView);
                }}
              />
            ) : (
              <>
              <Sidebar.MenuButton
                className={`pr-9 ${thread.snippet ? "h-auto min-h-8.5 py-1.5" : ""}`}
                active={props.pane === "chat" && thread.id === props.activeThreadId}
                onClick={() => {
                  closeDrawer();
                  props.onOpenThread(thread.id);
                }}
                onDoubleClick={(event) => {
                  event.preventDefault();
                  props.onEditingThreadId(thread.id);
                }}
              >
                <span className="relative min-w-0 flex-1 truncate rounded-sm">
                  <AiTrail count={threadTouched.get(thread.id)} />
                  {thread.title}
                  {thread.snippet ? <span className="block truncate text-xs font-normal text-kumo-subtle">{thread.snippet}</span> : null}
                </span>
                {running.has(thread.id) ? null : thread.awaiting === "handoff" ? (
                  <span className="flex shrink-0 text-kumo-warning" role="img" aria-label="ブラウザ使用中" title="ブラウザ使用中">
                    <BrowserIcon size={14} aria-hidden />
                  </span>
                ) : thread.awaiting === "approval" ? (
                  <span
                    className="size-1.5 shrink-0 rounded-full bg-kumo-warning"
                    role="img"
                    aria-label="承認待ち"
                    title="承認待ち"
                  />
                ) : null}
                {running.has(thread.id) ? (
                  <span className="flex shrink-0 text-kumo-subtle" title="応答中">
                    <Loader size="sm" aria-label="応答中" />
                  </span>
                ) : null}
              </Sidebar.MenuButton>
              <DropdownMenu>
                <DropdownMenu.Trigger
                  render={
                    <Button
                      size="sm"
                      shape="square"
                      variant="ghost"
                      type="button"
                      aria-label={`「${thread.title}」の操作`}
                      title="会話の操作"
                      className="absolute top-1/2 right-1 -translate-y-1/2 opacity-0 group-hover/thread:opacity-100 focus-visible:opacity-100 data-[popup-open]:opacity-100 pointer-coarse:opacity-60"
                    >
                      <DotsThreeIcon size={16} weight="bold" aria-hidden />
                    </Button>
                  }
                />
                <DropdownMenu.Content>
                  <DropdownMenu.Item icon={PencilSimpleIcon} onClick={() => props.onEditingThreadId(thread.id)}>名前を変える</DropdownMenu.Item>
                  <DropdownMenu.Item
                    icon={TrashIcon}
                    variant="danger"
                    disabled={running.has(thread.id)}
                    onClick={() => {
                      if (!window.confirm(`「${thread.title}」を消します。元に戻せません。`)) return;
                      void submit("/api/thread/delete", { id: thread.id }, (next) => {
                        saveDraft(thread.id, "");
                        props.onView(next);
                      });
                    }}
                  >
                    消す
                  </DropdownMenu.Item>
                </DropdownMenu.Content>
              </DropdownMenu>
              </>
            )}
          </Sidebar.MenuItem>
        ))}
      </Sidebar.Menu>
    </Sidebar.Group>
  );
}

function ThreadTitleEditor(props: {
  title: string;
  onSave: (title: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(props.title);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, []);

  function commit() {
    const next = value.trim();
    if (!next || next === props.title) {
      props.onCancel();
      return;
    }
    props.onSave(next);
  }

  return (
    <div
      className="relative flex min-h-8.5 w-full min-w-0 items-center rounded-lg bg-(--sidebar-active-bg) px-3 py-0"
      data-sidebar="menu-button"
    >
      <input
        ref={inputRef}
        aria-label="会話名"
        className="w-full min-w-0 border-0 bg-transparent p-0 text-sm font-medium text-kumo-default outline-none"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            props.onCancel();
            return;
          }
          if (event.key === "Enter" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            event.currentTarget.blur();
          }
        }}
      />
    </div>
  );
}

/** 走っている返答1つ。利用者の発言と、返答の進み具合（保存せずに終わったときはその旨）を出す。 */
function SpeakRunBlock(props: { run: SpeakRun; onStop?: () => void }) {
  const { run } = props;
  const livePreview = [...run.tools].reverse().find((row) => row.preview)?.preview;
  const liveViewUrl = [...run.tools]
    .reverse()
    .find((row) => typeof row.liveViewUrl === "string" && row.liveViewUrl.startsWith("http"))
    ?.liveViewUrl;
  return (
    <>
      {run.line ? <Message line={run.line} /> : null}
      {run.speaking ? (
        <div className="flex flex-col gap-1">
          <Message
            line={{ role: "assistant", text: run.live || run.status || "…" }}
            busy
            statusPending={!run.live && Boolean(run.status)}
            liveTools={run.tools}
            livePreview={livePreview}
            liveViewUrl={liveViewUrl}
          />
          {runNote(run) ? <Text variant="secondary" size="xs" as="p" role="status">{runNote(run)}</Text> : null}
          {props.onStop ? (
            <div className="flex">
              {isWaiting(run) ? (
                <Button size="sm" variant="ghost" type="button" onClick={props.onStop}>
                  取り消す
                </Button>
              ) : (
                <Button size="sm" variant="ghost" type="button" icon={<StopIcon size={16} weight="fill" aria-hidden />} onClick={props.onStop}>
                  止める
                </Button>
              )}
            </div>
          ) : null}
        </div>
      ) : run.ended ? (
        <Text variant="secondary" size="sm" as="p" role="status">{run.endedText}</Text>
      ) : null}
    </>
  );
}

function ChatPane(props: {
  /** 開いている会話。返答の報告で、どの会話のどの行かを送る。 */
  threadId: string | null;
  lines: ThreadLine[];
  cards: CardView[];
  /** この会話で走っている返答（と、保存せずに終わった返答の跡）。送った順。 */
  runs: SpeakRun[];
  notice: string | null;
  tokenCapReached: boolean;
  tokenCapMessage: string;
  planPending: boolean;
  pendingPlan: string | null;
  pendingHeld: boolean;
  pendingDelete: ProductView["pendingDelete"];
  pendingMcp: ProductView["pendingMcp"];
  pendingWorkflow: ProductView["pendingWorkflow"];
  pendingAgentWrite: ProductView["pendingAgentWrite"];
  pendingBrowserHandoff: ProductView["pendingBrowserHandoff"];
  draft: string;
  error: string;
  onDismissError: () => void;
  attachments: SpeakAttachPayload[];
  last: ProductView["last"];
  focusNonce: number;
  model: string;
  modelChoices: ChatModelChoice[];
  onModel: (model: string) => void;
  /** @ から選ぶ Bot。 */
  bots: readonly MentionBot[];
  onPickBot: (id: string) => void;
  onDraft: (value: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  onSend: () => void;
  /** key を渡せばその返答だけ、なければこの会話の返答をすべて止める。 */
  onStop: (key?: string) => void;
  onDismissNotice: () => void;
  onPlan: (decision: "approve" | "reject") => void;
  onPick: (text: string) => void;
  /** 候補カードの操作。直接の操作（request）があればそれを、無ければチャットへ送る。 */
  onCardAction: (item: PickItem) => void;
  actionDone: readonly string[];
  onFormCommit: (values: Record<string, FormValue>, speakSummary?: string, path?: string) => void;
  sendEnabled: boolean;
  onMailSend: (
    payload: Record<string, unknown>,
    address: string
  ) => Promise<{ ok: true } | { ok: false; reason: string; detail?: string }>;
  onBrowserHandoffComplete: (outcome?: "done" | "failed") => void;
  onBrowserHandoffType: (text: string) => Promise<void>;
  onAttach: (files: File[]) => void | Promise<void>;
  onRemoveAttach: (index: number) => void;
  /** Canvas で選んだ、次の発話に添える項目。 */
  picks: readonly CanvasPick[];
  onRemovePick: (id: string) => void;
  skills: SkillView[];
  skillPick: string | null;
  onSkillPick: (name: string | null) => void;
  onManageSkills: () => void;
}) {
  useKeyboardInset();
  const listRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const composerRef = useRef<HTMLDivElement>(null);
  /** 入力欄に、@ の案内まで1行で入る幅か。 */
  const [roomy, setRoomy] = useState(false);
  useEffect(() => {
    const box = composerRef.current;
    if (!box) return;
    // Canvas の横では、広い画面でも欄が狭い。画面ではなく、欄の幅で決める。
    const observer = new ResizeObserver(() => setRoomy(box.offsetWidth >= 480));
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  const mention = useMention({ bots: props.bots, draft: props.draft, onDraft: props.onDraft, onPick: props.onPickBot, box: composerRef });
  const [tokenCapHidden, setTokenCapHidden] = useState(false);
  const speaking = props.runs.some((run) => run.speaking);
  const runningCount = props.runs.filter((run) => run.speaking).length;
  const stopLabel = runningCount > 1 ? "この会話の返答をすべて止める" : "停止";
  useEffect(() => {
    if (!props.tokenCapReached) setTokenCapHidden(false);
  }, [props.tokenCapReached]);
  /** 自分の発言をたどる。使ったキーなら true。欄の中の文字の移動は奪わないので、欄からは文の初めにいるときだけ。 */
  function stepOwn(event: KeyboardEvent<HTMLElement>, from: HTMLElement | null): boolean {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.nativeEvent.isComposing) return false;
    const own = [...(listRef.current?.querySelectorAll<HTMLElement>("[data-own-line]") ?? [])];
    const next = stepOwnLine(event.key, from ? own.indexOf(from) : own.length, own.length);
    if (next === null) return false;
    // Esc で、走っている返答まで止めない。
    event.preventDefault();
    const target = own[next] ?? composerRef.current?.querySelector("textarea");
    target?.focus({ preventScroll: true });
    if (own[next]) own[next].scrollIntoView({ block: "nearest" });
    return true;
  }
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    // 前の発言を見ている間は、返答が進んでも引き戻さない。
    if (document.activeElement instanceof HTMLElement && document.activeElement.matches("[data-own-line]:focus-visible")) return;
    // スマホ幅では会話の枠は伸びきり、文書がスクロールする。広い画面では枠の中でスクロールする。
    if (getComputedStyle(list).overflowY === "visible") {
      const page = document.scrollingElement;
      if (page) page.scrollTop = page.scrollHeight;
    } else {
      list.scrollTop = list.scrollHeight;
    }
  }, [
    props.lines.length,
    props.runs.map((run) => `${run.key}:${run.live.length}:${run.status}:${run.tools.length}:${run.ended ?? ""}`).join("|"),
    props.notice,
    props.planPending,
    props.pendingBrowserHandoff,
    props.last?.operation?.reason
  ]);

  const cardTitles: Record<string, string> = {};
  for (const card of props.cards) {
    if (card.id && card.title) cardTitles[card.id] = card.title;
  }
  // 入場させるのは、同じスレッドに 1 件足されたときの末尾だけ。スレッド切替や履歴の再描画では動かさない。
  const prevLineCount = useRef(props.lines.length);
  const enterIndex = useRef(-1);
  if (prevLineCount.current !== props.lines.length) {
    enterIndex.current =
      prevLineCount.current > 0 && props.lines.length === prevLineCount.current + 1 ? props.lines.length - 1 : -1;
    prevLineCount.current = props.lines.length;
  }

  useEffect(() => {
    if (props.focusNonce === 0) return;
    const id = requestAnimationFrame(() => {
      composerRef.current?.querySelector("textarea")?.focus();
    });
    return () => cancelAnimationFrame(id);
  }, [props.focusNonce]);

  // 日が変わるところに日付の区切りを置く（時刻のない古い発言は数えない）。
  const breaks = dayBreaks(props.lines);
  /** 報告しようとしている返答の行。null なら閉じている。 */
  const [reportIndex, setReportIndex] = useState<number | null>(null);
  const showFail = Boolean(props.last?.operation && !props.last.operation.ok);
  const failLabel = showFail
    ? [
        failReasonLabel(props.last!.operation.reason),
        props.last!.unconfirmed.length > 0
          ? `未確認 ${props.last!.unconfirmed.map((item) => item.value).join(", ")}`
          : null
      ].filter(Boolean).join(" / ")
    : "";

  return (
    <FileDropZone
      enabled={!props.tokenCapReached}
      className="chat-pane flex w-full flex-1 flex-col gap-3 overflow-hidden py-5"
      onFiles={(files) => {
        void props.onAttach([...files]);
      }}
    >
      {/* 画面に見出しは出さないが、読み上げで今どの画面かが分かるようにする（ほかの画面は見出しを出している）。 */}
      <h1 className="sr-only">会話</h1>
      <ReportDialog threadId={props.threadId} lineIndex={reportIndex} onOpenChange={(open) => { if (!open) setReportIndex(null); }} />
      <div
        ref={listRef}
        className="chat-list relative flex min-h-0 flex-1 flex-col overflow-auto"
        onKeyDown={(event) => {
          // 押して選んだだけの発言では、矢印でふつうに送れるようにする。
          if (event.target instanceof HTMLElement && event.target.matches("[data-own-line]:focus-visible")) stepOwn(event, event.target);
        }}
      >
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-3 px-6 pt-0.5 pb-1">
        {props.lines.length === 0 && props.runs.length === 0 ? (
          <Empty title="まだやり取りはありません" />
        ) : null}
        {props.lines.map((line, index) => (
          <Fragment key={index}>
          {breaks.has(index) && typeof line.at === "number" ? <DayBreak at={line.at} /> : null}
          <Message
            line={line}
            enter={index === enterIndex.current}
            handoff={
              index === props.lines.length - 1 &&
              line.role === "assistant" &&
              props.pendingBrowserHandoff &&
              !speaking
                ? props.pendingBrowserHandoff
                : null
            }
            onHandoffComplete={props.onBrowserHandoffComplete}
            onHandoffType={props.onBrowserHandoffType}
            onPick={
              index === props.lines.length - 1 && line.role === "assistant"
                ? props.onPick
                : undefined
            }
            onAction={line.role === "assistant" ? props.onCardAction : undefined}
            actionDone={props.actionDone}
            onFormCommit={
              index === props.lines.length - 1 && line.role === "assistant"
                ? props.onFormCommit
                : undefined
            }
            threadLineKey={`line-${index}`}
            threadId={props.threadId}
            cardTitles={cardTitles}
            sendEnabled={props.sendEnabled}
            onMailSend={props.onMailSend}
            speaking={speaking}
            onReport={line.role === "assistant" && props.threadId ? () => setReportIndex(index) : undefined}
          />
          </Fragment>
        ))}
        {props.runs.map((run) => (
          <SpeakRunBlock
            key={run.key}
            run={run}
            // 返答が2つ以上（走っている返答と順番待ち）あるときだけ、返答ごとに止める・取り消すを出す。1つなら入力欄の停止で足りる。
            onStop={runningCount > 1 ? () => props.onStop(run.key) : undefined}
          />
        ))}
        {props.pendingBrowserHandoff && props.lines.length === 0 ? (
          <BrowserHandoffBar
            handoff={props.pendingBrowserHandoff}
            disabled={speaking}
            onComplete={props.onBrowserHandoffComplete}
            onType={props.onBrowserHandoffType}
          />
        ) : null}
        {showFail ? (
          <div className="flex flex-wrap items-center gap-2 p-0.5">
            <Text variant="secondary" size="sm" as="p" role="status">{failLabel}</Text>
          </div>
        ) : null}
        </div>
      </div>
      <div className="chat-dock mx-auto flex w-full max-w-3xl flex-col gap-2 px-5">
        {props.planPending ? (
          <PlanHitlBanner
            pendingPlan={props.pendingPlan}
            pendingHeld={props.pendingHeld}
            pendingDelete={props.pendingDelete}
            pendingMcp={props.pendingMcp}
            pendingWorkflow={props.pendingWorkflow}
            pendingAgentWrite={props.pendingAgentWrite}
            onPlan={props.onPlan}
          />
        ) : null}
        {props.notice ? (
          <DismissibleNoticeBanner title={props.notice} onDismiss={props.onDismissNotice} />
        ) : null}
        {props.tokenCapReached && !tokenCapHidden ? (
          <DismissibleNoticeBanner
            variant="alert"
            title={props.tokenCapMessage || "本日の利用上限に達しました。明日以降に再度ご利用ください。"}
            onDismiss={() => setTokenCapHidden(true)}
          />
        ) : null}
        {props.picks.length > 0 ? (
          <ul className="m-0 flex max-h-24 list-none flex-wrap gap-1.5 overflow-y-auto p-0.5" aria-label="Canvas で選んだ項目">
            {props.picks.map((pick) => (
              <li key={pick.id} className="flex max-w-full items-center gap-1.5 rounded-full py-0.5 pr-1 pl-2.5 text-xs ring ring-kumo-line">
                <CanvasKindIcon kind={pick.kind} size={12} />
                <span className="max-w-48 truncate">{pick.title}</span>
                <button type="button" aria-label={`${pick.title} を外す`} title="外す" className="flex size-5 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-0 text-kumo-subtle hover:bg-kumo-tint focus-visible:ring-2 focus-visible:ring-kumo-brand" onClick={() => props.onRemovePick(pick.id)}>
                  <XIcon size={10} aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {props.attachments.length > 0 ? (
          <ul className="flex flex-col gap-1 px-1" aria-label="添付する資料">
            {props.attachments.map((item, index) => (
              <li key={`${item.name}-${index}`} className="flex flex-wrap items-center gap-2">
                <Text size="sm" as="span">{item.name}</Text>
                {item.pages && item.pageCount && item.pageCount > item.pages.length ? (
                  <Text variant="secondary" size="sm" as="span">
                    {`先頭 ${item.pages.length} / ${item.pageCount} ページ`}
                  </Text>
                ) : null}
                <Button size="sm" variant="ghost" type="button" aria-label={`${item.name} を外す`} onClick={() => props.onRemoveAttach(index)}>外す</Button>
              </li>
            ))}
          </ul>
        ) : null}
        <input
          ref={fileRef}
          type="file"
          accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
          multiple
          className="hidden"
          tabIndex={-1}
          onChange={(event) => {
            const files = [...(event.currentTarget.files ?? [])];
            event.currentTarget.value = "";
            if (files.length > 0) void props.onAttach(files);
          }}
        />
        {props.error ? (
          <DismissibleNoticeBanner title={props.error} onDismiss={props.onDismissError} />
        ) : null}
        <div
          ref={composerRef}
          data-ai-active={speaking ? "" : undefined}
          className="relative flex items-center gap-1.5 rounded-[1.75rem] bg-kumo-tint p-1.5 ring ring-kumo-line"
        >
          <Button
            size="sm"
            shape="circle"
            variant="secondary"
            type="button"
            aria-label="資料を添付"
            title="資料を添付"
            className="self-center"
            onClick={() => fileRef.current?.click()}
          >
            <PlusIcon size={16} aria-hidden />
          </Button>
          <MentionList mention={mention} />
          <InputArea
            aria-label="メッセージ"
            {...mention.field}
            className="min-w-0 flex-1 border-0 bg-transparent py-1.5 shadow-none ring-0 focus-visible:ring-0"
            placeholder={roomy && props.bots.some((bot) => bot.status === "active") ? "メッセージ（@ で Bot）" : "メッセージ"}
            value={props.draft}
            maxLength={20000}
            autoResize
            minRows={1}
            maxRows={6}
            onValueChange={props.onDraft}
            onKeyDown={(event) => {
              if (mention.onKey(event)) return;
              const { selectionStart, selectionEnd } = event.currentTarget;
              if (selectionStart === 0 && selectionEnd === 0 && stepOwn(event, null)) return;
              props.onKeyDown(event);
            }}
          />
          <ModelPicker
            model={props.model}
            choices={props.modelChoices}
            disabled={false}
            onModel={props.onModel}
          />
          {speaking ? (
            <Button
              size="sm"
              shape="circle"
              variant="secondary"
              type="button"
              aria-label={stopLabel}
              title={stopLabel}
              className="self-center"
              onClick={() => props.onStop()}
            >
              <StopIcon size={16} weight="fill" aria-hidden />
            </Button>
          ) : null}
          {/* 返答の途中でも送れる。送った指示は別の返答として並んで走る。 */}
          <Button
            size="sm"
            shape="circle"
            variant="primary"
            type="button"
            aria-label="送る"
            title="送る"
            className="self-center"
            disabled={!props.draft.trim() && props.attachments.length === 0 && props.skillPick === null}
            onClick={props.onSend}
          >
            <PaperPlaneTiltIcon size={16} aria-hidden />
          </Button>
        </div>
        <SkillPicker
          skills={props.skills}
          pick={props.skillPick}
          onPick={props.onSkillPick}
          onManage={props.onManageSkills}
        />
      </div>
    </FileDropZone>
  );
}

const KANBAN_LANES: Record<
  (typeof CARD_STATES)[number],
  { icon: Icon; fill: string; accent: string }
> = {
  未着手: { icon: CircleDashedIcon, fill: "bg-kumo-tint", accent: "text-kumo-subtle" },
  実行中: { icon: PlayIcon, fill: "bg-kumo-tint", accent: "text-kumo-info" },
  確認待ち: { icon: HourglassMediumIcon, fill: "bg-kumo-tint", accent: "text-kumo-warning" },
  完了: { icon: SealCheckIcon, fill: "bg-kumo-tint", accent: "text-kumo-success" }
};

function KanbanPane(props: {
  cards: CardView[];
  notice: string | null;
  onChange: (view: ProductView) => void;
}) {
  const [addingState, setAddingState] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  // AI が足したり動かしたりしたカードに光を流す。
  const cardTouched = useAiTouched("cards", Object.fromEntries(props.cards.map((card) => [card.id, JSON.stringify(card)])));

  function moveCard(id: string, state: string) {
    void submit("/api/move", { id, state }, props.onChange);
  }

  function discardDraft() {
    setAddingState(null);
    setTitle("");
  }

  function commitDraft(state: string) {
    const next = title.trim();
    if (!next) {
      discardDraft();
      return;
    }
    setAddingState(null);
    setTitle("");
    void submit("/api/card", { title: next, state }, props.onChange).then((saved) => {
      // 届かなかったら、書いた件名を欄に戻す。ほかを書き始めていれば、それを残す。
      if (saved) return;
      setAddingState((now) => now ?? state);
      setTitle((now) => now || next);
    });
  }

  function acceptLaneDrag(event: DragEvent<HTMLElement>, state: string) {
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (dropTarget !== state) setDropTarget(state);
  }

  function dropOnLane(event: DragEvent<HTMLElement>, state: string) {
    event.preventDefault();
    setDropTarget(null);
    const id = event.dataTransfer.getData(CARD_DRAG) || event.dataTransfer.getData("text/plain");
    setDraggingId(null);
    if (!id) return;
    const card = props.cards.find((item) => item.id === id);
    if (!card || card.state === state) return;
    moveCard(id, state);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden p-5">
      <Text variant="heading" size="lg" as="h1">カンバン</Text>
      {props.notice ? (
        <DismissibleNoticeBanner
          title={props.notice}
          onDismiss={() => {
            void submit("/api/notice", { scope: "notice" }, props.onChange);
          }}
        />
      ) : null}
      <div className="grid min-h-0 min-w-0 flex-1 grid-cols-1 gap-3 overflow-x-auto p-0.5 md:grid-cols-[repeat(4,minmax(16rem,1fr))]">
        {CARD_STATES.map((state) => {
          const lane = KANBAN_LANES[state];
          const LaneIcon = lane.icon;
          const dragging = draggingId ? props.cards.find((card) => card.id === draggingId) : undefined;
          const showDropSlot = dropTarget === state && dragging !== undefined && dragging.state !== state;
          return (
            <div
              key={state}
              className={`flex h-full min-h-0 min-w-64 flex-col overflow-hidden rounded-lg p-3 ring ${lane.fill} ${
                showDropSlot ? "ring-2 ring-kumo-line" : "ring-kumo-line"
              }`}
              onDragEnter={(event) => acceptLaneDrag(event, state)}
              onDragOver={(event) => acceptLaneDrag(event, state)}
              onDragLeave={(event) => {
                const next = event.relatedTarget;
                if (next instanceof Node && event.currentTarget.contains(next)) return;
                setDropTarget((current) => (current === state ? null : current));
              }}
              onDrop={(event) => dropOnLane(event, state)}
            >
              <div className="flex shrink-0 items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <LaneIcon size={16} className={`shrink-0 ${lane.accent}`} aria-hidden />
                  <Text variant="heading" as="h2" DANGEROUS_className="whitespace-nowrap">{state}</Text>
                </div>
                <Button
                  size="sm"
                  shape="square"
                  variant="ghost"
                  type="button"
                  aria-label={`${state}に追加`}
                  title={`${state}に追加`}
                  onClick={() => {
                    setAddingState(state);
                    setTitle("");
                  }}
                >
                  <PlusIcon size={14} aria-hidden />
                </Button>
              </div>
              <div className="mt-3 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-0.5">
                <div
                  className={`fudo-drop-slot pointer-events-none shrink-0 rounded-lg bg-kumo-base ${
                    showDropSlot ? "fudo-drop-slot-open ring-1 ring-kumo-line" : ""
                  }`}
                  aria-hidden
                />
                {addingState === state ? (
                  <KanbanTitleDraft
                    title={title}
                    onTitle={setTitle}
                    onCommit={() => commitDraft(state)}
                    onDiscard={discardDraft}
                  />
                ) : null}
                {props.cards.filter((card) => card.state === state).map((card) => (
                  <article
                    key={card.id}
                    className={`fudo-kanban-card relative flex gap-2 rounded-lg bg-kumo-base p-3 ring ring-kumo-line ${
                      draggingId === card.id ? "fudo-kanban-card-dragging" : ""
                    }`}
                    draggable
                    onDragStart={(event: DragEvent<HTMLElement>) => {
                      if ((event.target as HTMLElement).closest("[data-no-drag]")) {
                        event.preventDefault();
                        return;
                      }
                      event.dataTransfer.setData(CARD_DRAG, card.id);
                      event.dataTransfer.setData("text/plain", card.id);
                      event.dataTransfer.effectAllowed = "move";
                      setDraggingId(card.id);
                    }}
                    onDragEnd={() => {
                      setDraggingId(null);
                      setDropTarget(null);
                    }}
                  >
                    <AiTrail count={cardTouched.get(card.id)} />
                    <span
                      className="mt-0.5 shrink-0 cursor-grab text-kumo-subtle active:cursor-grabbing"
                      title="ドラッグして移動"
                      aria-hidden
                    >
                      <DotsSixVerticalIcon size={16} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        className="block w-full cursor-pointer rounded-sm border-0 bg-transparent p-0 text-left text-base/[inherit] break-keep text-kumo-default [overflow-wrap:anywhere] hover:underline focus-visible:ring-2 focus-visible:ring-kumo-brand"
                        aria-label={`「${card.title}」を開く`}
                        onClick={() => setOpened(card.id)}
                      >
                        {card.title}
                      </button>
                      {card.body ? <p className="m-0 mt-1 line-clamp-2 text-sm break-words text-kumo-subtle">{card.body}</p> : null}
                      <div className="mt-2 flex flex-wrap items-center gap-2" data-no-drag>
                        <Select
                          className="min-w-0 flex-1"
                          size="sm"
                          aria-label={`${card.title}の状態`}
                          value={card.state}
                          onValueChange={(value) => {
                            if (value) moveCard(card.id, value);
                          }}
                        >
                          {CARD_STATES.map((next) => (
                            <Select.Option key={next} value={next}>{next}</Select.Option>
                          ))}
                        </Select>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            </div>
          );
        })}
      </div>
      <CardDialog key={opened ?? "none"} card={props.cards.find((card) => card.id === opened) ?? null} onClose={() => setOpened(null)} onChange={props.onChange} />
    </div>
  );
}

/** カードの件名と本文を直す。消すのもここから。 */
function CardDialog(props: { card: CardView | null; onClose: () => void; onChange: (view: ProductView) => void }) {
  const { card } = props;
  const [title, setTitle] = useState(card?.title ?? "");
  const [body, setBody] = useState(card?.body ?? "");
  const [saving, setSaving] = useState(false);
  const formId = useId();
  async function send(path: string, request: Record<string, unknown>) {
    setSaving(true);
    const done = await submit(path, request, props.onChange);
    setSaving(false);
    if (done) props.onClose();
  }
  return (
    <LayerDialog.Root open={card !== null} onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <LayerDialog.Content size="base" closeLabel="閉じる">
        <LayerDialog.Title>カード</LayerDialog.Title>
        <LayerDialog.Body>
          <form
            id={formId}
            className="flex flex-col gap-4 p-0.5"
            onSubmit={(event) => {
              event.preventDefault();
              if (card) void send("/api/card", { id: card.id, title, body });
            }}
          >
            <FormInput label="件名" value={title} onValueChange={setTitle} required />
            <FormInputArea label="本文" value={body} onValueChange={setBody} rows={6} />
            <div>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={saving}
                onClick={() => {
                  if (!card || !window.confirm(`「${card.title}」を消します。`)) return;
                  void send("/api/delete", { kind: "card", id: card.id });
                }}
              >
                <TrashIcon size={14} aria-hidden />
                カードを消す
              </Button>
            </div>
          </form>
        </LayerDialog.Body>
        <LayerDialog.Actions dismissLabel="やめる">
          <LayerDialog.Action type="submit" form={formId} disabled={saving || !title.trim()}>保存</LayerDialog.Action>
        </LayerDialog.Actions>
      </LayerDialog.Content>
    </LayerDialog.Root>
  );
}

function KanbanTitleDraft(props: {
  title: string;
  onTitle: (value: string) => void;
  onCommit: () => void;
  onDiscard: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const discardRef = useRef(false);
  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
  }, []);

  return (
    <article className="flex gap-2 rounded-lg bg-kumo-base p-3 ring ring-kumo-interact">
      <span className="mt-0.5 shrink-0 text-kumo-subtle" aria-hidden>
        <DotsSixVerticalIcon size={16} />
      </span>
      <input
        ref={inputRef}
        aria-label="件名"
        className="w-full min-w-0 border-0 bg-transparent p-0 text-sm text-kumo-default outline-none"
        value={props.title}
        onChange={(event) => props.onTitle(event.target.value)}
        onBlur={() => {
          if (discardRef.current) return;
          if (!props.title.trim()) props.onDiscard();
          else props.onCommit();
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            discardRef.current = true;
            props.onDiscard();
            return;
          }
          if (event.key === "Enter" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            event.currentTarget.blur();
          }
        }}
      />
    </article>
  );
}

type AbilityKind = "memory" | "skill" | "automation" | "mcp" | "document";
type AbilityFilter = "all" | Exclude<AbilityKind, "document">;
type CreateKind = "note" | "memo" | "skill" | "workflow";

type AbilityItem = {
  id: string;
  kind: AbilityKind;
  title: string;
  detail: string;
  icon?: Icon;
  /** Phosphor の代わりにサービスロゴなどを置く。 */
  mark?: ReactNode;
  action?: ReactNode;
  /** MCP 内の塊。接続済みと追加候補を分けて見せる。 */
  group?: "connected" | "available";
  /** 状態バッジ。null / 未設定は表示なし。active | need_action | error。 */
  status?: AbilityStatus;
  /** 行クリック（アクション以外）。 */
  onActivate?: () => void;
  /** 行内の一過性フィードバック（接続テストなど）。時間経過で消える。 */
  feedback?: {
    text: string;
    tone: "pending" | "ok" | "error";
  };
};

const ABILITY_FILTERS: { id: AbilityFilter; label: string }[] = [
  { id: "all", label: "すべて" },
  { id: "memory", label: "記憶" },
  { id: "skill", label: "スキル" },
  { id: "automation", label: "自動化" },
  { id: "mcp", label: "MCP" }
];

function AbilityPane(props: {
  skills: SkillView[];
  workflows: WorkflowView[];
  posts: string[];
  ran: string[];
  notes: NoteView[];
  memos: MemoView[];
  jobs: string[];
  mcpServers: ProductView["mcpServers"];
  mcpCatalog: ProductView["mcpCatalog"];
  mcpHostAllow: string[];
  cliAllow: string[];
  notice: string | null;
  developerMode: boolean;
  /** 外から開いたときに絞る種類。nonce が変わるたびに合わせ直す。 */
  filterAsk?: { value: AbilityFilter; nonce: number } | null;
  onBack: () => void;
  onChange: (view: ProductView) => void;
}) {
  const [filter, setFilter] = useState<AbilityFilter>(() => props.filterAsk?.value ?? "all");
  useEffect(() => {
    if (props.filterAsk) setFilter(props.filterAsk.value);
  }, [props.filterAsk?.nonce]);
  const [createKind, setCreateKind] = useState<CreateKind | null>(null);
  const [editingSkill, setEditingSkill] = useState<SkillView | null>(null);
  const [mcpConnect, setMcpConnect] = useState<ProductView["mcpCatalog"][number] | null>(null);
  /** カタログ外の自由登録（URL 手入力）。「追加」メニューとは別導線。 */
  const [mcpUrlForm, setMcpUrlForm] = useState(false);
  const [clockDate, setClockDate] = useState("2026-10-15");
  const [clockHour, setClockHour] = useState("9");
  const [clockMinute, setClockMinute] = useState("0");
  const [probingId, setProbingId] = useState<string | null>(null);
  const [configureId, setConfigureId] = useState<string | null>(null);

  function openCreate(kind: CreateKind) {
    setMcpConnect(null);
    setMcpUrlForm(false);
    setEditingSkill(null);
    setCreateKind(kind);
  }

  function openEditSkill(skill: SkillView) {
    setCreateKind(null);
    setMcpConnect(null);
    setMcpUrlForm(false);
    setEditingSkill(skill);
  }

  function openMcpUrlForm() {
    setCreateKind(null);
    setEditingSkill(null);
    setMcpConnect(null);
    setMcpUrlForm(true);
  }
  const connectedServers = props.mcpServers.filter(
    (server) => server.auth === "none" || server.hasSecret || server.needsReauth
  );

  // 接続テストの行内 notice は ✗ で消さず、数秒で自動消去。
  useEffect(() => {
    const timers: number[] = [];
    for (const server of props.mcpServers) {
      const probe = server.lastProbe;
      if (!probe) continue;
      const wait = Math.max(0, 4_000 - (Date.now() - probe.at));
      const id = server.id;
      timers.push(
        window.setTimeout(() => {
          void submit("/api/notice", { scope: "ability", id }, props.onChange);
        }, wait)
      );
    }
    return () => {
      for (const timer of timers) window.clearTimeout(timer);
    };
  }, [props.mcpServers, props.onChange]);

  const registeredCatalog = new Set(
    connectedServers
      .filter((server) => !server.needsReauth)
      .map((server) => server.catalogId)
      .filter(Boolean)
  );
  const catalogAvailable = props.mcpCatalog.filter((entry) => !registeredCatalog.has(entry.id));

  function startMcpConnect(entry: ProductView["mcpCatalog"][number]) {
    setCreateKind(null);
    setEditingSkill(null);
    setMcpUrlForm(false);
    const prefer = entry.auth[0];
    if (prefer === "bearer" || (entry.auth.includes("bearer") && !entry.auth.includes("oauth"))) {
      setMcpConnect(entry);
      return;
    }
    if (entry.auth.includes("oauth")) {
      void startMcpOAuthConnect({ catalogId: entry.id }).then((result) => {
        if (typeof result.authorizeUrl === "string" && result.authorizeUrl) {
          window.location.assign(result.authorizeUrl);
          return;
        }
        // DCR 非対応で Bearer 可ならトークン入力へ（技術エラーを面に出さない）。
        if (result.reason === "registration_unsupported" && entry.auth.includes("bearer")) {
          setMcpConnect(entry);
          if ("mcpServers" in result) props.onChange(result as ProductView);
          return;
        }
        // Bearer も無い oauth-only は事前 client が要る。notice を載せて黙殺しない。
        if ("notice" in result || "mcpServers" in result || "reason" in result) {
          props.onChange(result as ProductView);
        }
      });
      return;
    }
    if (entry.auth.includes("none")) {
      void submit("/api/mcp", {
        op: "upsert",
        catalogId: entry.id,
        auth: "none"
      }, props.onChange);
    }
  }

  // AI が書いた記憶・メモ・スキル・ワークフローの行に光を流す。行は何か所かで描くので、context で配る。
  const abilityTouched = useAiTouched("ability", Object.fromEntries([
    ...props.notes.map((note) => [`note:${note.id}`, JSON.stringify(note)]),
    ...props.memos.map((memo) => [`memo:${memo.id}`, JSON.stringify(memo)]),
    ...props.skills.map((skill) => [`skill:${skill.name}`, JSON.stringify(skill)]),
    ...props.workflows.map((flow) => [`flow:${flow.id}`, JSON.stringify(flow)])
  ]));
  const items: AbilityItem[] = [
    ...props.notes.map((note) => ({
      id: `note:${note.id}`,
      kind: "memory" as const,
      title: note.title || note.id,
      detail: note.value !== null ? `${note.id} · ${note.value}` : note.id,
      icon: NotebookIcon,
      action: (
        <Button
          size="sm"
          variant="ghost"
          type="button"
          onClick={() => void submit("/api/delete", { kind: "note", id: note.id }, props.onChange)}
        >
          削除
        </Button>
      )
    })),
    ...props.memos.map((memo) => ({
      id: `memo:${memo.id}`,
      kind: "memory" as const,
      title: memo.body.slice(0, 40) || memo.id,
      detail: `${memo.id} · v${memo.version}`,
      icon: NoteIcon,
      action: (
        <Button
          size="sm"
          variant="ghost"
          type="button"
          onClick={() => void submit("/api/delete", { kind: "thread_memo", id: memo.id }, props.onChange)}
        >
          削除
        </Button>
      )
    })),
    ...props.skills.map((skill) => ({
      id: `skill:${skill.name}`,
      kind: "skill" as const,
      title: skill.name,
      detail: skill.description,
      icon: SparkleIcon,
      action: (
        <div className="flex flex-wrap items-center gap-1">
          <Button size="sm" variant="secondary" type="button" onClick={() => openEditSkill(skill)}>
            編集
          </Button>
          <Button
            size="sm"
            variant="ghost"
            type="button"
            onClick={() => void submit("/api/delete", { kind: "skill", id: skill.name }, props.onChange)}
          >
            削除
          </Button>
        </div>
      )
    })),
    ...props.workflows.map((flow) => ({
      id: `flow:${flow.id}`,
      kind: "automation" as const,
      title: flow.name,
      detail: `${flow.enabled ? "有効" : "無効"} · ${flow.steps.join("+")}`,
      icon: FlowArrowIcon,
      action: (
        <div className="flex flex-wrap items-center gap-1">
          <Button
            size="sm"
            variant="secondary"
            type="button"
            onClick={() => void submit("/api/enable", { id: flow.id, enabled: !flow.enabled }, props.onChange)}
          >
            {flow.enabled ? "止める" : "有効にする"}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            type="button"
            onClick={() => void submit("/api/delete", { kind: "workflow", id: flow.id }, props.onChange)}
          >
            削除
          </Button>
        </div>
      )
    })),
    ...props.jobs.map((name) => ({
      id: `job:${name}`,
      kind: "automation" as const,
      title: name,
      detail: props.ran.includes(name) ? "実行済み" : "未実行",
      icon: PlayIcon,
      action: (
        <Button size="sm" variant="secondary" type="button" onClick={() => void submit("/api/job", { name }, props.onChange)}>
          起動
        </Button>
      )
    })),
    ...connectedServers.map((server) => {
      const catalog = server.catalogId
        ? props.mcpCatalog.find((entry) => entry.id === server.catalogId)
        : undefined;
      const markId = server.catalogId ?? server.id;
      const probing = probingId === server.id;
      const feedback = probing
        ? {
            text: "接続確認中…",
            tone: "pending" as const
          }
        : server.lastProbe
          ? {
              text: server.lastProbe.ok
                ? `接続 OK · ${server.lastProbe.detail}`
                : `接続失敗: ${server.lastProbe.detail}`,
              tone: (server.lastProbe.ok ? "ok" : "error") as "ok" | "error"
            }
          : undefined;
      return {
        id: `mcp:${server.id}`,
        kind: "mcp" as const,
        title: server.name,
        detail: "",
        mark: mcpServiceMark(markId),
        group: "connected" as const,
        status: mcpConnectionStatus(server),
        feedback,
        onActivate: () => setConfigureId(server.id),
        action: (
          <div
            className="flex flex-wrap items-center gap-1"
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.stopPropagation()}
          >
            {server.needsReauth ? (
              <Button
                size="sm"
                variant="secondary"
                type="button"
                onClick={() => {
                  if (catalog) {
                    startMcpConnect(catalog);
                    return;
                  }
                  if (server.auth === "bearer") {
                    setMcpConnect({
                      id: server.catalogId ?? server.id,
                      name: server.name,
                      url: server.url,
                      auth: ["bearer"]
                    });
                    return;
                  }
                  void startMcpOAuthConnect({
                    catalogId: server.catalogId,
                    name: server.name,
                    url: server.url
                  }).then((result) => {
                    if (typeof result.authorizeUrl === "string" && result.authorizeUrl) {
                      window.location.assign(result.authorizeUrl);
                      return;
                    }
                    if ("mcpServers" in result) props.onChange(result as ProductView);
                  });
                }}
              >
                再接続
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="ghost"
              type="button"
              loading={probing}
              disabled={probingId !== null}
              aria-label={`${server.name}の接続をテスト`}
              onClick={() => {
                setProbingId(server.id);
                void submit("/api/mcp", { op: "probe", id: server.id }, props.onChange)
                  .finally(() => setProbingId(null));
              }}
            >
              テスト
            </Button>
            <Button
              size="sm"
              variant="ghost"
              type="button"
              onClick={() => void submit("/api/mcp", { op: "remove", id: server.id }, props.onChange)}
            >
              切断
            </Button>
          </div>
        )
      };
    }),
    ...catalogAvailable.map((entry) => ({
      id: `catalog:${entry.id}`,
      kind: "mcp" as const,
      title: entry.name,
      detail: "",
      mark: mcpServiceMark(entry.id),
      group: "available" as const,
      action: (
        <Button
          size="sm"
          variant="secondary"
          type="button"
          onClick={() => startMcpConnect(entry)}
        >
          接続
        </Button>
      )
    })),
    ...(props.cliAllow.length > 0
      ? [{
          id: "cli-allow",
          kind: "automation" as const,
          title: "CLI 許可",
          detail: props.cliAllow.join(" · "),
          icon: PlayIcon
        }]
      : []),
    ...(props.developerMode
      ? [{
          id: "clock",
          kind: "automation" as const,
          title: "時計",
          detail: "テスト用の時刻送り（日本時間）",
          icon: ClockIcon,
          action: (
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(event: FormEvent) => {
                event.preventDefault();
                void submit("/api/clock", {
                  date: clockDate,
                  hour: Number(clockHour),
                  minute: Number(clockMinute)
                }, props.onChange);
              }}
            >
              <FormInput label="日付" type="date" size="sm" value={clockDate} onValueChange={setClockDate} required />
              <FormInput label="時" type="number" size="sm" min={0} max={23} value={clockHour} onValueChange={setClockHour} required />
              <FormInput label="分" type="number" size="sm" min={0} max={59} value={clockMinute} onValueChange={setClockMinute} required />
              <Button size="sm" variant="secondary" type="submit">進める</Button>
            </form>
          )
        }]
      : [])
  ];

  const visible = filter === "all" ? items : items.filter((item) => item.kind === filter);
  const sections = ABILITY_FILTERS.filter((chip) => chip.id !== "all").flatMap((chip) => {
    const rows = visible.filter((item) => item.kind === chip.id);
    return rows.length > 0 ? [{ id: chip.id, label: chip.label, rows }] : [];
  });

  // 接続テストは行内 feedback。上部 Banner は接続フロー等の abilityNotice だけ。
  return (
    <TouchedContext.Provider value={abilityTouched}>
    <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col gap-4 overflow-hidden p-5">
      <SettingsUp onOpen={props.onBack} />
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <Text variant="heading" size="lg" as="h1">
            カスタマイズ
          </Text>
        </div>
        {filter === "mcp" ? (
          <Button size="sm" variant="secondary" type="button" onClick={openMcpUrlForm}>
            URL で接続
          </Button>
        ) : (
          <DropdownMenu>
            <DropdownMenu.Trigger
              render={
                <Button size="sm" variant="secondary" type="button">
                  <PlusIcon size={14} aria-hidden />
                  追加
                </Button>
              }
            />
            <DropdownMenu.Content>
              <DropdownMenu.Item onClick={() => openCreate("note")}>ノート</DropdownMenu.Item>
              <DropdownMenu.Item onClick={() => openCreate("memo")}>メモ</DropdownMenu.Item>
              <DropdownMenu.Item onClick={() => openCreate("skill")}>スキル</DropdownMenu.Item>
              <DropdownMenu.Item onClick={() => openCreate("workflow")}>
                ワークフロー
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu>
        )}
      </div>
      {props.notice ? (
        <DismissibleNoticeBanner
          title={props.notice}
          onDismiss={() => {
            void submit("/api/notice", { scope: "ability" }, props.onChange);
          }}
        />
      ) : null}
      <Tabs
        size="sm"
        variant="segmented"
        className="w-fit max-w-full self-start"
        value={filter}
        onValueChange={(value) => setFilter(value as AbilityFilter)}
        tabs={ABILITY_FILTERS.map((chip) => ({
          value: chip.id,
          label: chip.label
        }))}
      />
      <AbilityCreateDialog
        kind={createKind}
        jobs={props.jobs}
        onOpenChange={(open) => {
          if (!open) setCreateKind(null);
        }}
        onChange={(view) => {
          props.onChange(view);
          setCreateKind(null);
        }}
      />
      <AbilityEditSkillDialog
        skill={editingSkill}
        onOpenChange={(open) => {
          if (!open) setEditingSkill(null);
        }}
        onChange={(view) => {
          props.onChange(view);
          setEditingSkill(null);
        }}
      />
      <McpUrlConnectDialog
        open={mcpUrlForm}
        mcpHostAllow={props.mcpHostAllow}
        onOpenChange={setMcpUrlForm}
        onChange={(view) => {
          props.onChange(view);
          setMcpUrlForm(false);
        }}
      />
      <ConnectCatalogMcpDialog
        entry={mcpConnect}
        onOpenChange={(open) => {
          if (!open) setMcpConnect(null);
        }}
        onChange={(view) => {
          props.onChange(view);
          setMcpConnect(null);
        }}
      />
      <div className="min-h-0 flex-1 overflow-y-auto px-1">
        {sections.length === 0 ? (
          <Empty title="まだない。" />
        ) : (
          <div className="flex flex-col gap-6">
            {sections.map((section) => {
              const groups =
                section.id === "mcp"
                  ? ([
                      {
                        id: "connected",
                        label: "接続中",
                        rows: section.rows.filter((row) => row.group === "connected")
                      },
                      {
                        id: "catalog",
                        label: "カタログ",
                        rows: section.rows.filter((row) => row.group !== "connected")
                      }
                    ] as const).filter((group) => group.rows.length > 0)
                  : null;
              return (
                <section key={section.id} className="flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-2">
                    <Text variant="heading" as="h2">
                      {section.label}
                    </Text>
                    {section.id === "mcp" && filter !== "mcp" && !mcpUrlForm && !mcpConnect ? (
                      <Button size="sm" variant="ghost" type="button" onClick={openMcpUrlForm}>
                        URL で接続
                      </Button>
                    ) : null}
                  </div>
                  {groups ? (
                    <div className="flex flex-col gap-4 border-t border-kumo-hairline pt-1">
                      {groups.map((group) => (
                        <div key={group.id} className="flex flex-col gap-1">
                          <Text variant="heading" as="h3">
                            {group.label}
                          </Text>
                          <ul className="divide-y divide-kumo-hairline border-t border-kumo-hairline">
                            {group.rows.map((item) => (
                              <AbilityRow key={item.id} item={item} />
                            ))}
                          </ul>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <ul className="divide-y divide-kumo-hairline border-t border-kumo-hairline">
                      {section.rows.map((item) => (
                        <AbilityRow key={item.id} item={item} />
                      ))}
                    </ul>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </div>
      <McpConfigureDialog
        server={
          configureId
            ? (props.mcpServers.find((server) => server.id === configureId) ?? null)
            : null
        }
        open={configureId !== null}
        reloading={configureId !== null && probingId === configureId}
        onOpenChange={(open) => {
          if (!open) setConfigureId(null);
        }}
        onReload={() => {
          if (!configureId) return;
          setProbingId(configureId);
          void submit("/api/mcp", { op: "probe", id: configureId }, props.onChange)
            .finally(() => setProbingId(null));
        }}
        onDisconnect={() => {
          if (!configureId) return;
          const id = configureId;
          setConfigureId(null);
          void submit("/api/mcp", { op: "remove", id }, props.onChange);
        }}
      />
    </div>
    </TouchedContext.Provider>
  );
}

const CAPABILITY_ICONS: Record<CapabilityGapId, Icon> = {
  run_agent: TerminalWindowIcon,
  agent_repos: GithubLogoIcon,
  report_mail: EnvelopeSimpleIcon
};

function vaultSaveError(reason: string): string {
  if (reason === "vault_key_missing") return "保管の鍵が未設定です";
  if (reason === "vault_key_short") return "保管の鍵が短すぎます";
  if (reason === "vault_origin") return "https の URL を入力してください";
  if (reason === "vault_empty") return "ユーザーIDとパスワードを入力してください";
  if (reason === "vault_missing") return "そのサイトはありません";
  return "保存できませんでした";
}

function vaultHostLabel(origin: string): string {
  try {
    return new URL(origin).host;
  } catch {
    return origin;
  }
}

function SettingsPane(props: {
  capabilityGaps: NonNullable<ProductView["capabilityGaps"]>;
  vaultSites: { origin: string; account?: string }[];
  sendEnabled: boolean;
  unattendedCost: UnattendedCost | null;
  botAskFirst: boolean;
  onBotAskFirst: (on: boolean) => void;
  onMailEnabled: (enabled: boolean) => void;
  developerMode: boolean;
  onDeveloperMode: (next: boolean) => void;
  colorPreference: ColorPreference;
  onColorPreference: (next: ColorPreference) => void;
  onCustomize: () => void;
  onChange: (view: ProductView) => void;
}) {
  const [dismissedGaps, setDismissedGaps] = useState(() => readDismissedCapabilityGaps(localStorage));
  const [page, setPage] = useState<null | "vault" | "cost" | CapabilityGapId>(null);
  const openCapabilityGaps = props.capabilityGaps.filter(
    (gap) => !dismissedGaps.has(capabilityGapSignature(gap))
  );

  function dismissCapabilityGap(gap: (typeof props.capabilityGaps)[number]) {
    const next = new Set(dismissedGaps);
    next.add(capabilityGapSignature(gap));
    writeDismissedCapabilityGaps(next, localStorage);
    setDismissedGaps(next);
  }

  const ready = readyCapabilities(capabilityCatalog(), props.capabilityGaps);
  const opened = page && page !== "vault" && page !== "cost" ? ready.find((item) => item.id === page) : undefined;
  if (page === "vault") {
    return (
      <VaultSettingsPage
        vaultSites={props.vaultSites}
        onBack={() => setPage(null)}
        onChange={props.onChange}
      />
    );
  }
  if (page === "cost" && props.unattendedCost) {
    return <UnattendedCostPage cost={props.unattendedCost} up={<SettingsUp onOpen={() => setPage(null)} />} onChange={props.onChange} />;
  }
  if (opened) {
    return <CapabilitySettingsPage label={opened.label} detail={opened.detail} onBack={() => setPage(null)} />;
  }

  const directory: AbilityItem[] = [
    {
      id: "customize",
      kind: "automation",
      title: "カスタマイズ",
      detail: "",
      icon: SparkleIcon,
      onActivate: props.onCustomize,
      action: <SettingsDirectoryMark />
    },
    {
      id: "vault",
      kind: "automation",
      title: "保管庫",
      detail: "",
      icon: KeyIcon,
      onActivate: () => setPage("vault"),
      action: <SettingsDirectoryMark />
    },
    ...(props.unattendedCost
      ? [{
          id: "cost",
          kind: "automation" as const,
          title: "自動実行の費用",
          detail: `今月 ${yenText(props.unattendedCost.monthYen)} / ${yenText(props.unattendedCost.caps.perMonthYen)}`,
          icon: CurrencyJpyIcon,
          onActivate: () => setPage("cost"),
          action: <SettingsDirectoryMark />
        }]
      : []),
    ...ready.map((item) => ({
      id: item.id,
      kind: "automation" as const,
      title: item.label,
      detail: "",
      icon: CAPABILITY_ICONS[item.id],
      onActivate: () => setPage(item.id),
      action: <SettingsDirectoryMark />
    }))
  ];

  return (
    <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col gap-4 overflow-hidden p-5">
      <Text variant="heading" size="lg" as="h1">
        設定
      </Text>
      {openCapabilityGaps.length > 0 ? (
        <div className="flex flex-col gap-2">
          {openCapabilityGaps.map((gap) => {
            const copy = capabilityGapCopy(gap);
            return (
              <DismissibleNoticeBanner
                key={gap.id}
                variant="alert"
                title={copy.title}
                description={copy.description}
                onDismiss={() => dismissCapabilityGap(gap)}
              />
            );
          })}
        </div>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto px-1 pt-1 pb-1">
        <ul className="divide-y divide-kumo-hairline border-t border-kumo-hairline">
          {directory.map((item) => (
            <AbilityRow key={item.id} item={item} />
          ))}
        </ul>
        <div className="flex flex-col gap-3 border-t border-kumo-hairline py-3">
          <Select
            label="表示"
            size="sm"
            value={props.colorPreference}
            renderValue={(value: string) => colorPreferenceLabel(value === "light" || value === "dark" || value === "system" ? value : "light")}
            onValueChange={(value) => {
              if (value === "light" || value === "dark" || value === "system") props.onColorPreference(value);
            }}
          >
            <Select.Option value="light">ライト</Select.Option>
            <Select.Option value="dark">ダーク</Select.Option>
            <Select.Option value="system">システム</Select.Option>
          </Select>
          <Switch
            label="対外送信"
            checked={props.sendEnabled}
            onCheckedChange={(checked) => props.onMailEnabled(checked === true)}
          />
          <Switch
            label="Bot がほかの Bot に頼む前に、許可を求める"
            checked={props.botAskFirst}
            onCheckedChange={(checked) => props.onBotAskFirst(checked === true)}
          />
          <Switch
            label="開発者モード"
            checked={props.developerMode}
            onCheckedChange={(checked) => props.onDeveloperMode(checked === true)}
          />
        </div>
      </div>
    </div>
  );
}

function SettingsDirectoryMark() {
  return <CaretRightIcon size={16} className="text-kumo-subtle" aria-hidden />;
}

function SettingsUp(props: { onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={props.onOpen}
      className="flex w-fit items-center gap-1 rounded-sm text-sm text-kumo-subtle outline-none hover:text-kumo-default focus-visible:ring-2 focus-visible:ring-kumo-brand"
    >
      <CaretLeftIcon size={14} aria-hidden />
      設定
    </button>
  );
}

function VaultSettingsPage(props: {
  vaultSites: { origin: string; account?: string }[];
  onBack: () => void;
  onChange: (view: ProductView) => void;
}) {
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<{ origin: string; account: string } | null>(null);
  const [deleting, setDeleting] = useState<{ origin: string; account: string } | null>(null);
  return (
    <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col gap-4 overflow-hidden p-5">
      <SettingsUp onOpen={props.onBack} />
      <div className="flex items-center justify-between gap-3">
        <Text variant="heading" size="lg" as="h1">
          保管庫
        </Text>
        <Button size="sm" variant="secondary" type="button" onClick={() => { setEditing(null); setCreating(true); }}>
          <PlusIcon size={14} aria-hidden />
          追加
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-1 pt-1 pb-1">
        {props.vaultSites.length > 0 ? (
          <ul className="divide-y divide-kumo-hairline border-t border-kumo-hairline">
            {props.vaultSites.map((site) => (
              <AbilityRow
                key={site.origin}
                item={{
                  id: site.origin,
                  kind: "automation",
                  title: vaultHostLabel(site.origin),
                  detail: site.account ?? "",
                  icon: GlobeIcon,
                  action: (
                    <div className="flex items-center gap-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        type="button"
                        onClick={() => {
                          setCreating(false);
                          setEditing({ origin: site.origin, account: site.account ?? "" });
                        }}
                      >
                        変更
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        type="button"
                        onClick={() => setDeleting({ origin: site.origin, account: site.account ?? "" })}
                      >
                        削除
                      </Button>
                    </div>
                  )
                }}
              />
            ))}
          </ul>
        ) : null}
      </div>
      <VaultLoginDialog
        open={creating || editing !== null}
        origin={editing?.origin}
        account={editing?.account}
        onOpenChange={(open) => {
          if (!open) {
            setCreating(false);
            setEditing(null);
          }
        }}
        onChange={props.onChange}
      />
      <VaultDeleteDialog
        site={deleting}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        onChange={props.onChange}
      />
    </div>
  );
}

function CapabilitySettingsPage(props: { label: string; detail: string; onBack: () => void }) {
  return (
    <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col gap-4 overflow-hidden p-5">
      <SettingsUp onOpen={props.onBack} />
      <Text variant="heading" size="lg" as="h1">
        {props.label}
      </Text>
      <Text as="p">{props.detail}</Text>
    </div>
  );
}

function VaultLoginDialog(props: {
  open: boolean;
  origin?: string;
  account?: string;
  onOpenChange: (open: boolean) => void;
  onChange: (view: ProductView) => void;
}) {
  const [siteUrl, setSiteUrl] = useState("");
  const [siteUser, setSiteUser] = useState("");
  const [sitePassword, setSitePassword] = useState("");
  const [vaultError, setVaultError] = useState("");
  const [saving, setSaving] = useState(false);
  const formId = "vault-login";
  const editing = Boolean(props.origin);

  useEffect(() => {
    if (!props.open) return;
    setSiteUrl(props.origin ?? "");
    setSiteUser(props.account ?? "");
    setSitePassword("");
    setVaultError("");
  }, [props.open, props.origin, props.account]);

  function reset() {
    setSiteUrl("");
    setSiteUser("");
    setSitePassword("");
    setVaultError("");
  }

  return (
    <AbilityFormDialog
      open={props.open}
      title={editing ? "変更" : "保管庫"}
      formId={formId}
      submitLabel="保存"
      submitDisabled={saving || (!editing && !siteUrl.trim()) || !siteUser.trim() || !sitePassword}
      onOpenChange={(open) => {
        if (!open) reset();
        props.onOpenChange(open);
      }}
    >
      <form
        id={formId}
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (saving) return;
          setSaving(true);
          setVaultError("");
          void postVault({ origin: editing ? props.origin ?? "" : siteUrl, username: siteUser, password: sitePassword }).then((saved) => {
            setSaving(false);
            if (!saved.ok) {
              setVaultError(vaultSaveError(saved.reason));
              return;
            }
            reset();
            props.onChange(saved.view);
            props.onOpenChange(false);
          });
        }}
      >
        {editing ? (
          <Text as="p">{vaultHostLabel(props.origin ?? "")}</Text>
        ) : (
          <FormInput label="サイトの URL" type="url" value={siteUrl} onValueChange={setSiteUrl} autoComplete="url" required />
        )}
        <FormInput label="ユーザーID" value={siteUser} onValueChange={setSiteUser} autoComplete="username" required />
        <FormInput
          label="パスワード"
          type="password"
          value={sitePassword}
          onValueChange={setSitePassword}
          autoComplete="new-password"
          required
        />
        {vaultError ? <Banner variant="error" title={vaultError} /> : null}
      </form>
    </AbilityFormDialog>
  );
}

function VaultDeleteDialog(props: {
  site: { origin: string; account: string } | null;
  onOpenChange: (open: boolean) => void;
  onChange: (view: ProductView) => void;
}) {
  const [vaultError, setVaultError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const formId = "vault-delete";
  return (
    <AbilityFormDialog
      open={props.site !== null}
      title={props.site ? vaultHostLabel(props.site.origin) : ""}
      formId={formId}
      submitLabel="削除"
      submitDisabled={deleting}
      onOpenChange={(open) => {
        if (!open) setVaultError("");
        props.onOpenChange(open);
      }}
    >
      <form
        id={formId}
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (!props.site || deleting) return;
          setDeleting(true);
          setVaultError("");
          void deleteVault(props.site.origin).then((saved) => {
            setDeleting(false);
            if (!saved.ok) {
              setVaultError(vaultSaveError(saved.reason));
              return;
            }
            props.onChange(saved.view);
            props.onOpenChange(false);
          });
        }}
      >
        {props.site?.account ? <Text as="p">{props.site.account}</Text> : null}
        {vaultError ? <Banner variant="error" title={vaultError} /> : null}
      </form>
    </AbilityFormDialog>
  );
}

function DocumentsPane(props: { documentsEnabled: boolean }) {
  /** null は読んでいる途中。 */
  const [documents, setDocuments] = useState<DocumentView[] | null>(null);
  const [listFailed, setListFailed] = useState(false);
  const [documentError, setDocumentError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ name: string; media: string; href: string } | null>(null);
  const documentInput = useRef<HTMLInputElement>(null);
  const documentsEnabled = props.documentsEnabled;

  const readList = useCallback(async () => {
    setListFailed(false);
    try {
      setDocuments(await listDocuments());
    } catch {
      setListFailed(true);
    }
  }, []);
  useEffect(() => {
    if (documentsEnabled) void readList();
  }, [documentsEnabled, readList]);

  async function addDocuments(files: FileList | null) {
    if (!files || files.length === 0) return;
    setDocumentError(null);
    for (const file of Array.from(files)) {
      const uploaded = await uploadDocument(file).catch(() => null);
      if (!uploaded?.ok) {
        setDocumentError(uploaded ? documentUploadError(file.name, uploaded.reason) : `${file.name} を追加できませんでした。通信を確かめて、もう一度試してください`);
        break;
      }
    }
    await readList();
  }

  const items: AbilityItem[] = (documents ?? []).map((doc) => ({
    id: `doc:${doc.docId}`,
    kind: "document",
    title: doc.name,
    detail: `v${doc.version} · ${formatBytes(doc.bytes)}`,
    icon: FileTextIcon,
    onActivate: () =>
      setPreview({ name: doc.name, media: doc.media, href: documentHref(doc.docId, doc.version) }),
    action: (
      <DocumentVersionsMenu
        doc={doc}
        onOpen={(version) =>
          setPreview({
            name: doc.name,
            media: version.media,
            href: documentHref(doc.docId, version.version)
          })
        }
      />
    )
  }));

  return (
    <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col gap-4 overflow-hidden p-5">
      <div className="flex items-center justify-between gap-3">
        <Text variant="heading" size="lg" as="h1">
          書類
        </Text>
        {documentsEnabled ? (
          <Button size="sm" variant="secondary" type="button" onClick={() => documentInput.current?.click()}>
            <PlusIcon size={14} aria-hidden />
            追加
          </Button>
        ) : null}
        <input
          ref={documentInput}
          type="file"
          multiple
          className="hidden"
          aria-label="書類を追加"
          onChange={(event) => {
            const input = event.currentTarget;
            void addDocuments(input.files).finally(() => {
              input.value = "";
            });
          }}
        />
      </div>
      {documentError ? (
        <DismissibleNoticeBanner
          variant="error"
          title={documentError}
          onDismiss={() => setDocumentError(null)}
        />
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto p-0.5">
        {listFailed ? (
          <LoadFailure onRetry={() => void readList()} />
        ) : documentsEnabled && documents === null ? (
          <div role="status" className="flex justify-center p-10"><Loader /><span className="sr-only">読み込み中</span></div>
        ) : items.length === 0 ? (
          <Empty title="書類はまだありません" />
        ) : (
          <ul className="divide-y divide-kumo-hairline border-t border-kumo-hairline">
            {items.map((item) => (
              <AbilityRow key={item.id} item={item} />
            ))}
          </ul>
        )}
      </div>
      {preview ? (
        <DocumentPreviewDialog
          open
          onOpenChange={(open) => {
            if (!open) setPreview(null);
          }}
          title={preview.name}
          href={preview.href}
          media={preview.media}
        />
      ) : null}
    </div>
  );
}

function documentUploadError(name: string, reason: string): string {
  if (reason === "too_large") return `${name} は 20MB を超えるため追加できません`;
  if (reason === "invalid_name") {
    return `${name} はファイル名に使用できない文字が含まれています（先頭のドットや一部の記号は使用不可）`;
  }
  return `${name} を追加できませんでした`;
}

/** 版の一覧。開いたときだけ取りに行く。選んだ版を製品内で開く。 */
function DocumentVersionsMenu(props: { doc: DocumentView; onOpen: (version: DocumentView) => void }) {
  const [versions, setVersions] = useState<DocumentView[] | null>(null);
  return (
    <DropdownMenu
      onOpenChange={(open) => {
        if (open && versions === null) {
          void listDocumentVersions(props.doc.docId).then(setVersions, () => setVersions([]));
        }
      }}
    >
      <DropdownMenu.Trigger
        render={
          <Button size="sm" variant="ghost" type="button" aria-label={`${props.doc.name} のバージョン`}>
            v{props.doc.version}
            <CaretDownIcon size={12} aria-hidden />
          </Button>
        }
      />
      <DropdownMenu.Content>
        {(versions ?? [props.doc])
          .slice()
          .reverse()
          .map((version) => (
            <DropdownMenu.Item
              key={version.version}
              onClick={() => props.onOpen(version)}
            >
              <span className="flex w-full items-baseline justify-between gap-4">
                <span className="tabular-nums">v{version.version}</span>
                <span className="text-xs tabular-nums text-kumo-subtle">
                  {new Date(version.updatedAt).toLocaleString("ja-JP", { dateStyle: "short", timeStyle: "short" })}
                </span>
              </span>
            </DropdownMenu.Item>
          ))}
      </DropdownMenu.Content>
    </DropdownMenu>
  );
}

function AbilityRow(props: { item: AbilityItem }) {
  const Glyph = props.item.icon;
  const hasMark = Boolean(props.item.mark);
  const status = props.item.status ?? null;
  const statusBadge = abilityStatusBadge(status);
  const feedbackTone =
    props.item.feedback?.tone === "ok"
      ? "text-kumo-success"
      : props.item.feedback?.tone === "error"
        ? "text-kumo-danger"
        : "text-kumo-info";
  const clickable = Boolean(props.item.onActivate);
  const markClass = hasMark
    ? "relative flex size-9 shrink-0 items-center justify-center rounded-lg bg-white ring ring-kumo-line"
    : "relative flex size-9 shrink-0 items-center justify-center rounded-lg bg-kumo-tint text-kumo-default ring ring-kumo-line";
  const content = (
    <>
      <span className={markClass}>
        {props.item.mark ?? (Glyph ? <Glyph size={18} aria-hidden /> : null)}
        {statusBadge ? (
          <span
            className={
              statusBadge.variant === "success"
                ? "absolute -right-0.5 -top-0.5 z-10 size-2.5 rounded-full bg-kumo-success ring-2 ring-kumo-base"
                : statusBadge.variant === "warning"
                  ? "absolute -right-0.5 -top-0.5 z-10 size-2.5 rounded-full bg-kumo-warning ring-2 ring-kumo-base"
                  : "absolute -right-0.5 -top-0.5 z-10 size-2.5 rounded-full bg-kumo-danger ring-2 ring-kumo-base"
            }
            title={statusBadge.label}
            aria-label={statusBadge.label}
          />
        ) : null}
      </span>
      {/* ボタンの中に置けるよう、段落ではなく span で組む。 */}
      <span className="flex min-w-0 flex-1 flex-col">
        <Text as="span">{props.item.title}</Text>
        {props.item.detail ? <Text variant="secondary" size="sm" as="span">{props.item.detail}</Text> : null}
        {props.item.feedback ? (
          <span className={`mt-1 text-sm ${feedbackTone}`}>{props.item.feedback.text}</span>
        ) : null}
      </span>
    </>
  );
  // 行全体を押せる行は、印と文を本物のボタンにする。li に role="button" を付けると一覧の構造が壊れ、右の操作ボタンも入れ子になる。
  return (
    <li
      className={clickable ? "relative flex cursor-pointer items-center gap-3 hover:bg-kumo-tint/60" : "relative flex items-center gap-3 py-3"}
      onClick={clickable ? () => props.item.onActivate?.() : undefined}
    >
      <ContextTrail id={props.item.id} />
      {clickable ? (
        <button
          type="button"
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 border-0 bg-transparent p-0 py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-kumo-brand"
          onClick={(event) => {
            event.stopPropagation();
            props.item.onActivate?.();
          }}
        >
          {content}
        </button>
      ) : (
        content
      )}
      {props.item.action ? (
        <div className="shrink-0" onClick={(event) => event.stopPropagation()}>
          {props.item.action}
        </div>
      ) : null}
    </li>
  );
}

const CREATE_KIND_TITLE: Record<CreateKind, string> = {
  note: "ノート",
  memo: "メモ",
  skill: "スキル",
  workflow: "ワークフロー"
};

/**
 * 能力の作成／接続フォーム用ダイアログ。
 * LayerDialog は dismiss=ghost＋Actions が左右両端で、本文との余白も固定が狭い。
 * 入力タスクは ImageGallery と同様に Kumo `Dialog` で組む（secondary fill・右寄せフッタ）。
 */
function AbilityFormDialog(props: {
  open: boolean;
  title: string;
  formId: string;
  submitLabel: string;
  submitDisabled?: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <Dialog.Root open={props.open} onOpenChange={props.onOpenChange}>
      <Dialog
        size="lg"
        className="top-1/2 flex max-h-[85dvh] -translate-x-1/2 -translate-y-1/2 flex-col gap-5 p-5 sm:top-1/2 sm:p-6"
      >
        <div className="flex items-start justify-between gap-3">
          <Dialog.Title className="m-0 text-base font-medium text-kumo-default">
            {props.title}
          </Dialog.Title>
          <Dialog.Close
            aria-label="閉じる"
            render={(closeProps) => (
              <Button
                {...closeProps}
                type="button"
                size="sm"
                variant="secondary"
                shape="square"
                aria-label="閉じる"
                title="閉じる"
              >
                <XIcon size={16} aria-hidden />
              </Button>
            )}
          />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-0.5">{props.children}</div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={() => props.onOpenChange(false)}
          >
            やめる
          </Button>
          <Button
            type="submit"
            form={props.formId}
            variant="primary"
            disabled={props.submitDisabled}
          >
            {props.submitLabel}
          </Button>
        </div>
      </Dialog>
    </Dialog.Root>
  );
}

function AbilityCreateDialog(props: {
  kind: CreateKind | null;
  jobs: string[];
  onOpenChange: (open: boolean) => void;
  onChange: (view: ProductView) => void;
}) {
  const kind = props.kind;
  const formId = kind ? `ability-create-${kind}` : "ability-create";
  return (
    <AbilityFormDialog
      open={kind !== null}
      title={kind ? CREATE_KIND_TITLE[kind] : ""}
      formId={formId}
      submitLabel="保存"
      onOpenChange={props.onOpenChange}
    >
      {kind === "note" ? <CreateNoteForm formId={formId} onChange={props.onChange} /> : null}
      {kind === "memo" ? <CreateMemoForm formId={formId} onChange={props.onChange} /> : null}
      {kind === "skill" ? <CreateSkillForm formId={formId} onChange={props.onChange} /> : null}
      {kind === "workflow" ? (
        <CreateWorkflowForm formId={formId} jobs={props.jobs} onChange={props.onChange} />
      ) : null}
    </AbilityFormDialog>
  );
}

function McpUrlConnectDialog(props: {
  open: boolean;
  mcpHostAllow: string[];
  onOpenChange: (open: boolean) => void;
  onChange: (view: ProductView) => void;
}) {
  const formId = "mcp-url-connect";
  return (
    <AbilityFormDialog
      open={props.open}
      title="URL で接続"
      formId={formId}
      submitLabel="接続"
      onOpenChange={props.onOpenChange}
    >
      <CreateMcpForm
        formId={formId}
        mcpHostAllow={props.mcpHostAllow}
        onChange={props.onChange}
      />
    </AbilityFormDialog>
  );
}

function CreateNoteForm(props: { formId: string; onChange: (view: ProductView) => void }) {
  const [noteId, setNoteId] = useState("n1");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [value, setValue] = useState("");
  return (
    <form
      id={props.formId}
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        const parsed = value.trim() === "" ? undefined : Number(value);
        void submit("/api/note", {
          id: noteId,
          title,
          body,
          ...(parsed !== undefined && Number.isFinite(parsed) ? { value: parsed } : {})
        }, props.onChange);
      }}
    >
      <FormInput label="ID" value={noteId} onValueChange={setNoteId} required />
      <FormInput label="件名" value={title} onValueChange={setTitle} required />
      <FormInputArea label="本文" value={body} onValueChange={setBody} rows={3} required />
      <FormInput label="数値" value={value} onValueChange={setValue} required={false} />
    </form>
  );
}

function CreateMemoForm(props: { formId: string; onChange: (view: ProductView) => void }) {
  const [memoId, setMemoId] = useState("m1");
  const [memoBody, setMemoBody] = useState("");
  return (
    <form
      id={props.formId}
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void submit("/api/memo", { id: memoId, body: memoBody }, props.onChange);
      }}
    >
      <FormInput label="ID" value={memoId} onValueChange={setMemoId} required />
      <FormInputArea label="本文" value={memoBody} onValueChange={setMemoBody} rows={3} required />
    </form>
  );
}

function CreateSkillForm(props: { formId: string; onChange: (view: ProductView) => void }) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [body, setBody] = useState("");
  const [memo, setMemo] = useState(false);
  return (
    <form
      id={props.formId}
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void submit("/api/skill", {
          name,
          description,
          body,
          material: memo ? "memo" : "utterance"
        }, props.onChange);
      }}
    >
      <FormInput label="名称" value={name} onValueChange={setName} required />
      <FormInput label="利用場面" value={description} onValueChange={setDescription} required />
      <FormInputArea label="本文" value={body} onValueChange={setBody} rows={4} required />
      <Checkbox
        label="素材を貼ったメモにする"
        checked={memo}
        onCheckedChange={(value) => setMemo(value === true)}
      />
    </form>
  );
}

function AbilityEditSkillDialog(props: {
  skill: SkillView | null;
  onOpenChange: (open: boolean) => void;
  onChange: (view: ProductView) => void;
}) {
  const skill = props.skill;
  const formId = "ability-edit-skill";
  return (
    <AbilityFormDialog
      open={skill !== null}
      title={skill ? `スキル「${skill.name}」` : ""}
      formId={formId}
      submitLabel="保存"
      onOpenChange={props.onOpenChange}
    >
      {skill ? (
        <EditSkillForm formId={formId} skill={skill} onChange={props.onChange} />
      ) : null}
    </AbilityFormDialog>
  );
}

function EditSkillForm(props: {
  formId: string;
  skill: SkillView;
  onChange: (view: ProductView) => void;
}) {
  const [description, setDescription] = useState(props.skill.description);
  const [body, setBody] = useState(props.skill.body);
  useEffect(() => {
    setDescription(props.skill.description);
    setBody(props.skill.body);
  }, [props.skill.name, props.skill.description, props.skill.body]);
  return (
    <form
      id={props.formId}
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void submit("/api/skill", {
          name: props.skill.name,
          description,
          body,
          material: props.skill.material
        }, props.onChange);
      }}
    >
      <FormInput label="利用場面" value={description} onValueChange={setDescription} required />
      <FormInputArea label="本文" value={body} onValueChange={setBody} rows={8} required />
    </form>
  );
}

function ConnectCatalogMcpDialog(props: {
  entry: ProductView["mcpCatalog"][number] | null;
  onOpenChange: (open: boolean) => void;
  onChange: (view: ProductView) => void;
}) {
  const entry = props.entry;
  const [secret, setSecret] = useState("");
  useEffect(() => {
    setSecret("");
  }, [entry?.id]);
  const formId = "mcp-catalog-bearer";
  const hint: McpBearerHint = entry
    ? (entry.bearer ?? {
        label: `${entry.name} のトークン`,
        where: `${entry.name} の開発者設定で発行する認証トークン`,
        placeholder: "…"
      })
    : { label: "トークン", where: "", placeholder: "…" };
  return (
    <AbilityFormDialog
      open={entry !== null}
      title={entry?.name ?? ""}
      formId={formId}
      submitLabel="接続"
      submitDisabled={!secret.trim()}
      onOpenChange={props.onOpenChange}
    >
      {entry ? (
        <form
          id={formId}
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (!secret.trim()) return;
            void submit("/api/mcp", {
              op: "upsert",
              catalogId: entry.id,
              auth: "bearer",
              secret: secret.trim()
            }, props.onChange);
          }}
        >
          <McpBearerSecretField hint={hint} value={secret} onValueChange={setSecret} />
        </form>
      ) : null}
    </AbilityFormDialog>
  );
}

function McpBearerSecretField(props: {
  hint: McpBearerHint;
  value: string;
  onValueChange: (value: string) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <FormInput
        label={props.hint.label}
        type="password"
        value={props.value}
        onValueChange={props.onValueChange}
        placeholder={props.hint.placeholder ?? "…"}
        required
        autoComplete="off"
      />
      <Text variant="secondary" size="sm" as="p">
        {props.hint.createUrl ? (
          <>
            {props.hint.where} ·{" "}
            <Link href={props.hint.createUrl} target="_blank" rel="noreferrer">
              発行する
            </Link>
          </>
        ) : (
          props.hint.where
        )}
      </Text>
    </div>
  );
}

function CreateMcpForm(props: {
  formId: string;
  mcpHostAllow: string[];
  onChange: (view: ProductView) => void;
}) {
  const [name, setName] = useState("");
  const [url, setUrl] = useState("https://");
  const [auth, setAuth] = useState<"none" | "bearer">("none");
  const [secret, setSecret] = useState("");
  const [confirmUnknown, setConfirmUnknown] = useState(false);
  const hosts = props.mcpHostAllow;
  let hostHint = "";
  try {
    hostHint = new URL(url).hostname.toLowerCase();
  } catch {
    hostHint = "";
  }
  const known = !hostHint || hosts.some((entry) => hostHint === entry || hostHint.endsWith(`.${entry}`));
  const canConnect = auth === "none" || secret.trim().length > 0;
  return (
    <form
      id={props.formId}
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!known && !confirmUnknown) return;
        if (!canConnect) return;
        void submit("/api/mcp", {
          op: "upsert",
          name,
          url,
          auth,
          ...(auth === "bearer" ? { secret: secret.trim() } : {}),
          confirmUnknownHost: !known && confirmUnknown
        }, props.onChange);
      }}
    >
      <FormInput label="名称" value={name} onValueChange={setName} placeholder="例: docs" required />
      <FormInput
        label="エンドポイント"
        value={url}
        onValueChange={setUrl}
        placeholder="https://mcp.notion.com/mcp"
        inputMode="url"
        required
      />
      {!known && hostHint ? (
        <Checkbox
          label={`カタログ外ホスト ${hostHint} を許可して接続する`}
          checked={confirmUnknown}
          onCheckedChange={(value) => setConfirmUnknown(value === true)}
        />
      ) : null}
      <FormSelect
        label="認証"
        hideLabel={false}
        required
        value={auth}
        onValueChange={(value) => {
          if (value === "none" || value === "bearer") setAuth(value);
        }}
      >
        <FormSelect.Option value="none">なし</FormSelect.Option>
        <FormSelect.Option value="bearer">Bearer</FormSelect.Option>
      </FormSelect>
      {auth === "bearer" ? (
        <McpBearerSecretField hint={MCP_FREE_BEARER_HINT} value={secret} onValueChange={setSecret} />
      ) : null}
    </form>
  );
}

function CreateWorkflowForm(props: {
  formId: string;
  jobs: string[];
  onChange: (view: ProductView) => void;
}) {
  const [name, setName] = useState("");
  const [post, setPost] = useState("起きた");
  const [schedule, setSchedule] = useState("daily");
  const [hour, setHour] = useState("9");
  const [minute, setMinute] = useState("0");
  const [weekday, setWeekday] = useState("4");
  const [monthDate, setMonthDate] = useState("15");
  const [everyHours, setEveryHours] = useState("3");
  const [kind, setKind] = useState<"post" | "job">("post");
  const [job, setJob] = useState(props.jobs[0] ?? "demo.ping");
  return (
    <form
      id={props.formId}
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void submit("/api/workflow", {
          name,
          post,
          schedule,
          ...(schedule === "interval"
            ? { everyHours: Number(everyHours) }
            : {
                hour: Number(hour),
                minute: Number(minute),
                ...(schedule === "weekly" ? { weekday: Number(weekday) } : {}),
                ...(schedule === "monthly" ? { date: Number(monthDate) } : {})
              }),
          ...(kind === "job" ? { job } : {})
        }, props.onChange);
      }}
    >
      <FormInput label="名称" value={name} onValueChange={setName} required />
      <FormSelect
        label="段の種類"
        hideLabel={false}
        required
        value={kind}
        onValueChange={(value) => {
          if (value === "post" || value === "job") setKind(value);
        }}
      >
        <FormSelect.Option value="post">スレッド投稿</FormSelect.Option>
        <FormSelect.Option value="job">ジョブ起動</FormSelect.Option>
      </FormSelect>
      {kind === "post" ? (
        <FormInput label="スレッドへ出す文" value={post} onValueChange={setPost} required={false} />
      ) : (
        <FormSelect
          label="ジョブ"
          hideLabel={false}
          required
          value={job}
          onValueChange={(value) => {
            if (typeof value === "string") setJob(value);
          }}
        >
          {props.jobs.map((jobName) => (
            <FormSelect.Option key={jobName} value={jobName}>{jobName}</FormSelect.Option>
          ))}
        </FormSelect>
      )}
      <FormSelect
        label="周期"
        hideLabel={false}
        required
        value={schedule}
        onValueChange={(value) => {
          if (typeof value === "string") setSchedule(value);
        }}
      >
        <FormSelect.Option value="daily">毎日</FormSelect.Option>
        <FormSelect.Option value="weekly">毎週</FormSelect.Option>
        <FormSelect.Option value="monthly">毎月</FormSelect.Option>
        <FormSelect.Option value="interval">間隔（時間）</FormSelect.Option>
      </FormSelect>
      {schedule === "interval" ? (
        <FormInput label="間隔（時間）" type="number" min={1} value={everyHours} onValueChange={setEveryHours} required />
      ) : (
        <>
          {schedule === "weekly" ? (
            <FormSelect
              label="曜日"
              hideLabel={false}
              required
              value={weekday}
              onValueChange={(value) => {
                if (typeof value === "string") setWeekday(value);
              }}
            >
              <FormSelect.Option value="0">日</FormSelect.Option>
              <FormSelect.Option value="1">月</FormSelect.Option>
              <FormSelect.Option value="2">火</FormSelect.Option>
              <FormSelect.Option value="3">水</FormSelect.Option>
              <FormSelect.Option value="4">木</FormSelect.Option>
              <FormSelect.Option value="5">金</FormSelect.Option>
              <FormSelect.Option value="6">土</FormSelect.Option>
            </FormSelect>
          ) : null}
          {schedule === "monthly" ? (
            <FormInput label="日付" type="number" min={1} max={31} value={monthDate} onValueChange={setMonthDate} required />
          ) : null}
          <div className="flex flex-wrap gap-3">
            <FormInput label="時" type="number" min={0} max={23} value={hour} onValueChange={setHour} required />
            <FormInput label="分" type="number" min={0} max={59} value={minute} onValueChange={setMinute} required />
          </div>
        </>
      )}
    </form>
  );
}

function activityGlyph(row: ToolProgress): ReactNode {
  if (row.kind === "mcp" && hasMcpServiceMark(row.target)) {
    return mcpServiceMark(row.target, 14);
  }
  const map: Record<ActivityKind, Icon> = {
    memory: NotebookIcon,
    skill: SparkleIcon,
    automation: FlowArrowIcon,
    mcp: PlugsConnectedIcon,
    search: MagnifyingGlassIcon,
    browser: GlobeIcon,
    calc: CalculatorIcon,
    cli: TerminalWindowIcon,
    plan: ListChecksIcon,
    ui: DesktopIcon,
    other: CircleDashedIcon
  };
  const Glyph = map[row.kind] ?? CircleDashedIcon;
  return <Glyph size={14} aria-hidden />;
}

function activitySummary(rows: NonNullable<ToolProgress[] | ThreadLine["activities"]>): string {
  const fail = rows.filter((row) => row.status === "fail").length;
  return fail > 0 ? `${rows.length}件の作業 · 失敗 ${fail}` : `${rows.length}件の作業`;
}

function ActivityRows({ rows }: { rows: NonNullable<ToolProgress[] | ThreadLine["activities"]> }) {
  return (
    <ul className="flex flex-col gap-0.5" aria-live="polite">
      {rows.map((row) => {
        const running = row.status === "running";
        return (
          <li key={row.id} className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <span className="flex size-5 shrink-0 items-center justify-center text-kumo-subtle">
                {activityGlyph(row as ToolProgress)}
              </span>
              <span
                className={
                  running ? "fudo-status-shimmer text-sm text-kumo-default" : "text-sm text-kumo-subtle"
                }
              >
                {row.label}
              </span>
              {row.status === "fail" ? (
                <Text variant="secondary" size="sm" as="span">
                  失敗
                </Text>
              ) : null}
            </div>
            {row.quote ? (
              <blockquote className="ml-7 border-l-2 border-kumo-line pl-2.5 text-xs leading-relaxed whitespace-pre-wrap break-words text-kumo-subtle">
                {row.quote}
              </blockquote>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function ActivityDisclosure({
  rows
}: {
  rows: NonNullable<ToolProgress[] | ThreadLine["activities"]>;
}) {
  const failCount = rows.filter((row) => row.status === "fail").length;
  const [open, setOpen] = useState(failCount > 0);
  return (
    <Collapsible.Root open={open} onOpenChange={setOpen}>
      <Collapsible.Trigger
        render={<Button variant="ghost" size="sm" type="button" />}
        className="gap-1 px-1.5 text-kumo-subtle"
      >
        <CaretDownIcon
          size={12}
          aria-hidden
          className={`fudo-collapsible-caret shrink-0 ${open ? "rotate-180" : ""}`}
        />
        {activitySummary(rows)}
      </Collapsible.Trigger>
      <Collapsible.Panel className="fudo-collapsible-panel mt-0.5">
        <ActivityRows rows={rows} />
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}

/** 実行中は展開。完了後は折りたたみ（失敗ありは既定で開く）。 */
function ActivityList({ rows }: { rows: ToolProgress[] | ThreadLine["activities"] }) {
  if (!rows || rows.length === 0) return null;
  if (rows.some((row) => row.status === "running")) return <ActivityRows rows={rows} />;
  return <ActivityDisclosure rows={rows} />;
}

/** 横に張る Controlled GenUI。吹き出し 85% 上限を外して列幅いっぱいにする。 */
function uiNeedsColumnWidth(ui: ThreadLine["ui"]): boolean {
  return (ui ?? []).some(
    (part) =>
      part.kind === "dashboard" ||
      part.kind === "chart" ||
      part.kind === "map_snip" ||
      part.kind === "place_list" ||
      part.kind === "compare_table" ||
      part.kind === "draft_preview" ||
      part.kind === "mail_card"
  );
}

function Message({
  line,
  busy = false,
  statusPending = false,
  liveTools,
  livePreview,
  liveViewUrl,
  handoff = null,
  onHandoffComplete,
  onHandoffType,
  onPick,
  onAction,
  actionDone = [],
  onFormCommit,
  threadLineKey,
  threadId,
  cardTitles,
  sendEnabled = false,
  onMailSend,
  speaking = false,
  onReport,
  enter = false
}: {
  enter?: boolean;
  /** 返答の「問題を報告」。履歴の返答にだけ付ける（走っている返答には付けない）。 */
  onReport?: () => void;
  line: ThreadLine;
  busy?: boolean;
  /** 「考えています」等の待機表示。ストリーミング本文には付けない。 */
  statusPending?: boolean;
  liveTools?: ToolProgress[];
  livePreview?: ToolProgress["preview"];
  liveViewUrl?: string;
  handoff?: ProductView["pendingBrowserHandoff"];
  onHandoffComplete?: (outcome?: "done" | "failed") => void;
  onHandoffType?: (text: string) => Promise<void>;
  onPick?: (text: string) => void;
  /** 候補カードの操作。どの返答のカードからでも送る。 */
  onAction?: (item: PickItem) => void;
  actionDone?: readonly string[];
  onFormCommit?: (values: Record<string, FormValue>, speakSummary?: string, path?: string) => void;
  threadLineKey?: string;
  /** この返答のある会話。 */
  threadId?: string | null;
  cardTitles?: Record<string, string>;
  sendEnabled?: boolean;
  onMailSend?: (
    payload: Record<string, unknown>,
    address: string
  ) => Promise<{ ok: true } | { ok: false; reason: string; detail?: string }>;
  speaking?: boolean;
}) {
  const mine = line.role === "user";
  const placeable = mine ? [] : placeableParts(line.ui);
  const activities = liveTools ?? line.activities;
  const historyPreview = !liveTools
    ? [...(line.activities ?? [])].reverse().find((row) => row.preview)?.preview
    : undefined;
  const preview = livePreview ?? historyPreview;
  const showLiveView =
    typeof liveViewUrl === "string" && liveViewUrl.startsWith("http");
  const wide = !mine && uiNeedsColumnWidth(line.ui);
  const handoffTask = handoff?.task?.trim() ?? "";
  const hideHandoffEcho =
    Boolean(handoff) && Boolean(line.text) && isHandoffTaskEcho(line.text, handoffTask);
  const showText = Boolean(line.text) && !hideHandoffEcho;
  const showBubble =
    (line.attachments && line.attachments.length > 0) ||
    showText ||
    (!mine && !statusPending && Boolean(line.ui?.length)) ||
    (!mine &&
      !statusPending &&
      !(line.ui && line.ui.length > 0) &&
      Boolean(
        activities?.some(
          (row) =>
            row.status === "running" || (row.status === "fail" && row.kind === "calc")
        )
      ));
  return (
    <div className={`flex ${mine ? "justify-end" : "justify-start"} ${enter ? "fudo-msg-enter" : ""}`}>
      <div
        className={`flex flex-col gap-2 ${wide ? "w-full max-w-full" : "max-w-[85%]"}`}
        {...(busy ? { "aria-busy": true } : {})}
      >
        {!mine &&
        ((activities && activities.length > 0) ||
          preview ||
          showLiveView ||
          (handoff && onHandoffComplete && onHandoffType)) ? (
          <div className="flex flex-col gap-2 p-0.5">
            <ActivityList rows={activities} />
            {showLiveView ? (
              <iframe
                title="ブラウザ画面"
                src={liveViewUrl}
                sandbox="allow-scripts allow-same-origin"
                className="pointer-events-none h-56 w-full max-w-md rounded-lg ring ring-kumo-line"
              />
            ) : preview ? (
              <img
                src={`data:${preview.mime};base64,${preview.base64}`}
                alt=""
                className="max-h-56 w-full max-w-md rounded-lg object-contain ring ring-kumo-line"
              />
            ) : null}
            {handoff && onHandoffComplete && onHandoffType ? (
              <BrowserHandoffBar
                handoff={handoff}
                disabled={speaking}
                onComplete={onHandoffComplete}
                onType={onHandoffType}
              />
            ) : null}
          </div>
        ) : null}
        {showBubble ? (
        <div
          className={`rounded-2xl px-3.5 py-2.5 ${mine ? "scroll-my-3 bg-fudo-chat-mine outline-none focus-visible:ring-2 focus-visible:ring-kumo-brand" : "flex flex-col gap-3 bg-transparent"}`}
          {...(mine ? { "data-own-line": "", tabIndex: -1, role: "group", "aria-label": "自分の発言" } : {})}
        >
          {line.attachments && line.attachments.length > 0 ? (
            <Text variant="secondary" size="sm" as="p">
              {line.attachments.map((item) => item.name).join(", ")}
            </Text>
          ) : null}
          {line.refs && line.refs.length > 0 ? (
            <ul aria-label="Canvas で選んだ項目" className="m-0 mb-1 flex list-none flex-wrap gap-1 p-0">
              {line.refs.map((ref) => (
                <li key={ref.item} className="max-w-full">
                  <button type="button" className="flex max-w-full cursor-pointer items-center gap-1 rounded-full border-0 bg-kumo-base px-2 py-0.5 text-xs text-kumo-default focus-visible:ring-2 focus-visible:ring-kumo-brand" title="Canvas で見る" onClick={() => openCanvas(ref.canvas, ref.item)}>
                    <CanvasKindIcon kind={ref.kind} size={12} />
                    <span className="truncate">{ref.title}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {showText ? (
            statusPending ? (
              <p className="fudo-status-shimmer m-0 text-sm text-kumo-default">{line.text}</p>
            ) : line.mentions ? (
              <p className="m-0 text-sm whitespace-pre-wrap break-words">
                {splitMentions(line.text, line.mentions).map((part, index) => (part.mention ? <span key={index} className="font-medium text-kumo-link">{part.text}</span> : part.text))}
              </p>
            ) : (
              <ChatMarkdown text={line.text} />
            )
          ) : null}
          {!mine && !statusPending
            ? renderUiParts(line.ui, {
                pickDisabled: speaking || !onPick,
                onPick: onPick
                  ? (item) => {
                      onPick(pickSelectionText(item));
                    }
                  : undefined,
                onAction,
                actionDone,
                actionDisabled: speaking,
                onPlace: onPick
                  ? (item) => {
                      onPick(placeSelectionText(item));
                    }
                  : undefined,
                onFormCommit,
                threadLineKey,
                cardTitles,
                sendEnabled,
                onMailSend,
                onComparePick: onPick
                  ? (rowId) => {
                      const compare = line.ui?.find((p) => p.kind === "compare_table");
                      if (!compare || compare.kind !== "compare_table") return;
                      const row = compare.rows.find((r) => r.id === rowId);
                      const title = row?.cells.title;
                      if (typeof title !== "string" || !title) return;
                      onPick(
                        rowId.startsWith("https://")
                          ? `「${title}」を採用します。${rowId}`
                          : `「${title}」を採用します。`
                      );
                    }
                  : undefined
              })
            : null}
          {!mine &&
          !statusPending &&
          !(line.ui && line.ui.length > 0) &&
          activities?.some((row) => row.status === "running") ? (
            <UiSurfacePending label="結果を準備しています" />
          ) : null}
          {!mine &&
          !statusPending &&
          !(line.ui && line.ui.length > 0) &&
          // 1度目の計算が失敗しても、AI が直して2度目が通っていれば返答は計算に基づいている。どれも通らなかったときだけ出す。
          activities?.some((row) => row.status === "fail" && row.kind === "calc") &&
          !activities.some((row) => row.status === "ok" && row.kind === "calc") ? (
            <UiSurfaceError message="計算できませんでした" />
          ) : null}
        </div>
        ) : null}
        {mine && typeof line.at === "number" ? (
          <div className="-mt-1 flex justify-end px-3.5">
            <MessageTime at={line.at} />
          </div>
        ) : null}
        {!mine && (typeof line.at === "number" || (onReport && !statusPending)) ? (
          <div className="flex min-h-6.5 items-center gap-2 px-3.5">
            {typeof line.at === "number" ? <MessageTime at={line.at} /> : null}
            {onReport && !statusPending && placeable.length > 0 ? <CanvasPlace parts={placeable} threadId={threadId ?? null} /> : null}
            {onReport && !statusPending ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                shape="square"
                aria-label="問題を報告"
                title="問題を報告"
                className="text-kumo-subtle"
                onClick={onReport}
              >
                <FlagIcon size={14} aria-hidden />
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** 発言の時刻。時と分だけを出し、触れると秒までの日時を出す。 */
function MessageTime(props: { at: number }) {
  return (
    <time dateTime={new Date(props.at).toISOString()} title={fullTimeText(props.at)} className="text-xs tabular-nums text-kumo-subtle">
      {clockText(props.at)}
    </time>
  );
}

/** 日が変わるところの区切り。 */
function DayBreak(props: { at: number }) {
  return (
    <p className="m-0 pt-2 text-center text-xs text-kumo-subtle">
      <time dateTime={dayKey(props.at)}>{dayLabel(props.at, Date.now())}</time>
    </p>
  );
}

function modelLabelOf(choices: ChatModelChoice[], id: string): string {
  return choices.find((choice) => choice.id === id)?.label ?? id;
}

const MODEL_GROUPS: { billing: ChatModelChoice["billing"]; label: string }[] = [
  { billing: "free_allocation", label: "無料枠" },
  { billing: "gateway", label: "クレジットか自分のキー" }
];

/** チャット欄の下。スキルを選ぶと次の発言に添え、最後に管理の画面へ移る。 */
function SkillPicker(props: {
  skills: SkillView[];
  pick: string | null;
  onPick: (name: string | null) => void;
  onManage: () => void;
}) {
  return (
    <div className="flex items-center gap-1 px-1">
      <DropdownMenu>
        <DropdownMenu.Trigger
          render={
            <Button size="sm" variant={props.pick ? "secondary" : "ghost"} type="button" aria-label="スキルを選ぶ">
              <SparkleIcon size={14} weight={props.pick ? "fill" : "regular"} aria-hidden />
              <span className="max-w-48 truncate">{props.pick ?? "スキル"}</span>
              <CaretDownIcon size={12} aria-hidden />
            </Button>
          }
        />
        <DropdownMenu.Content align="start" className="max-h-80 max-w-80 overflow-y-auto">
          {props.skills.length > 0 ? (
            <>
              <DropdownMenu.Group>
                {props.skills.map((skill) => (
                  <DropdownMenu.Item key={skill.name} onClick={() => props.onPick(skill.name)}>
                    <span className="flex min-w-0 flex-col">
                      <span className="flex items-center gap-1.5">
                        {skill.name}
                        {skill.name === props.pick ? <CheckIcon size={12} aria-label="選択中" /> : null}
                      </span>
                      <span className="line-clamp-1 text-xs text-kumo-subtle">{skill.description}</span>
                    </span>
                  </DropdownMenu.Item>
                ))}
              </DropdownMenu.Group>
              <DropdownMenu.Separator />
            </>
          ) : null}
          <DropdownMenu.Item onClick={props.onManage}>
            <GearSixIcon size={14} aria-hidden />
            スキルを管理
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu>
      {props.pick ? (
        <Button
          size="sm"
          shape="square"
          variant="ghost"
          type="button"
          aria-label={`スキル「${props.pick}」を外す`}
          title={`スキル「${props.pick}」を外す`}
          onClick={() => props.onPick(null)}
        >
          <XIcon size={12} aria-hidden />
        </Button>
      ) : null}
    </div>
  );
}

function ModelPicker(props: {
  model: string;
  choices: ChatModelChoice[];
  disabled: boolean;
  onModel: (model: string) => void;
}) {
  if (props.choices.length === 0) return null;
  return (
    <Select
      size="sm"
      aria-label="対話モデル"
      className="max-w-40 shrink-0 self-center"
      value={props.model}
      disabled={props.disabled}
      renderValue={(value: string) => modelLabelOf(props.choices, value)}
      onValueChange={(value) => {
        if (typeof value === "string" && value && value !== props.model) props.onModel(value);
      }}
    >
      {MODEL_GROUPS.map((group) => {
        const items = props.choices.filter((choice) => choice.billing === group.billing);
        if (items.length === 0) return null;
        return (
          <Select.Group key={group.billing}>
            <Select.GroupLabel>{group.label}</Select.GroupLabel>
            {items.map((choice) => (
              <Select.Option key={choice.id} value={choice.id}>
                {choice.label}
              </Select.Option>
            ))}
          </Select.Group>
        );
      })}
    </Select>
  );
}

/**
 * 候補カードの直接の操作。保存した返答から任意の API を呼ばせないよう、
 * 登録したワークスペースが許した操作だけを通す。登録がなければ直接は呼ばず、チャットへ送る。
 */
function cardActionRequest(item: PickItem): { path: string; body: Record<string, unknown> } | null {
  const request = item.action?.request;
  if (!request) return null;
  return registeredWorkspace()?.allowAction?.(request) === true ? request : null;
}

type CardActionResult =
  | { kind: "view"; view: ProductView }
  | { kind: "confirm"; confirm: ActionConfirm }
  | { kind: "error"; message: string };

async function runCardAction(request: { path: string; body: Record<string, unknown> }): Promise<CardActionResult> {
  const failed: CardActionResult = { kind: "error", message: "操作できませんでした。時間を置いて試してください" };
  try {
    const response = await apiFetch(request.path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(request.body)
    });
    if (!response.ok) return failed;
    const result = (await response.json()) as { constraint?: unknown; confirm?: unknown };
    const confirm = readActionConfirm(result.confirm);
    if (confirm) return { kind: "confirm", confirm };
    if (typeof result.constraint === "string" && result.constraint) return { kind: "error", message: result.constraint };
    return { kind: "view", view: await getSession() };
  } catch {
    return failed;
  }
}

/** 確定できなかった理由を、利用者が読める言葉にする。コードのままでは保存されなかったことに気づけない。 */
function failReasonLabel(reason: string): string {
  if (reason === "interrupted") return "中断したため、変更は保存していません";
  if (reason === "token_cap") return "利用の上限に達したため、変更は保存していません";
  if (reason === "plan_pending") return "承認待ちの変更があるため、保存していません";
  return "書き込みは保存されていません";
}
