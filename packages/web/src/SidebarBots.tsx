/** サイドバーの「Bot」。会話の一覧の上に、Bot を顔と名前で並べる。 */
import { Badge, Button, Sidebar } from "@cloudflare/kumo";
import { PlusIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { moodOf, wakeText, type BotMark } from "./bots";
import { BotFace, BotIcon } from "./ui/BotFace";

/** これより多ければ、初めはたたむ。会話の一覧を、画面の外まで押し下げないため。 */
const SHOWN = 5;

export function SidebarBots(props: {
  bots: readonly BotMark[];
  stopped: boolean;
  /** Bot の画面を開いている。 */
  open: boolean;
  /** 開いている Bot。 */
  selected: string | null;
  /** null は、確認待ちと全体の操作のある、初めの画面。 */
  onOpen: (id: string | null) => void;
  onCreate: () => void;
}) {
  const { bots, stopped } = props;
  const [all, setAll] = useState(false);
  const folds = bots.length > SHOWN + 1;
  const shown = folds && !all ? bots.slice(0, SHOWN) : bots;
  const rest = bots.slice(shown.length);
  const waiting = bots.reduce((sum, bot) => sum + bot.waiting, 0);
  const label = waiting > 0 ? `Bot（確認待ち ${waiting}件）` : "Bot";
  return (
    <Sidebar.Group>
      <div className="mt-4 mb-2 flex items-center gap-1 px-1 group-data-[state=collapsed]/sidebar:justify-center group-data-[state=collapsed]/sidebar:px-0 [[data-sidebar=group]:first-child_&]:mt-2">
        <button
          type="button"
          aria-label={label}
          aria-current={props.open && props.selected === null ? "page" : undefined}
          className={`min-w-0 flex-1 cursor-pointer truncate rounded-md border-0 bg-transparent px-2 py-0.5 text-left text-sm font-medium hover:text-kumo-default focus-visible:ring-2 focus-visible:ring-kumo-brand group-data-[state=collapsed]/sidebar:hidden ${props.open && props.selected === null ? "text-kumo-default" : "text-kumo-subtle"}`}
          onClick={() => props.onOpen(null)}
        >
          Bot
        </button>
        {bots.length > 0 ? (
          <Button size="sm" shape="square" variant="ghost" type="button" aria-label="Bot を作る" title="Bot を作る" className="group-data-[state=collapsed]/sidebar:hidden" onClick={props.onCreate}>
            <PlusIcon size={14} aria-hidden />
          </Button>
        ) : null}
        {/* 細い帯では一覧を出せないので、入口を1つだけ残す。 */}
        <Button size="sm" shape="square" variant={props.open ? "secondary" : "ghost"} type="button" aria-label={label} title={label} className="hidden group-data-[state=collapsed]/sidebar:flex" onClick={() => props.onOpen(null)}>
          <span className="relative flex">
            <BotIcon size={16} />
            {waiting > 0 ? <span className="absolute -top-1 -right-1 size-2 rounded-full bg-kumo-warning" aria-hidden /> : null}
          </span>
        </Button>
      </div>
      <Sidebar.Menu aria-label="Bot の一覧" className="group-data-[state=collapsed]/sidebar:hidden">
        {bots.length === 0 ? (
          <Sidebar.MenuItem>
            <Sidebar.MenuButton className="text-kumo-subtle" onClick={props.onCreate}>
              <PlusIcon size={16} className="mx-[3px] shrink-0" aria-hidden />
              <span className="min-w-0 flex-1 truncate">Bot を作る</span>
            </Sidebar.MenuButton>
          </Sidebar.MenuItem>
        ) : null}
        {shown.map((bot) => {
          const state = wakeText(bot, stopped);
          return (
            <Sidebar.MenuItem key={bot.id}>
              <Sidebar.MenuButton active={props.open && bot.id === props.selected} title={`${bot.name}・${state}`} onClick={() => props.onOpen(bot.id)}>
                <BotFace face={bot.face} mood={moodOf(bot, stopped)} size={22} />
                <span className="min-w-0 flex-1 truncate">{bot.name}</span>
                {bot.waiting > 0 ? <Badge variant="warning"><span className="sr-only">確認待ち </span>{bot.waiting}</Badge>
                  : bot.running ? <span className="fudo-status-shimmer shrink-0 text-xs font-normal">実行中</span>
                    : bot.status !== "active" ? <span className="shrink-0 text-xs font-normal text-kumo-subtle">{state}</span> : null}
              </Sidebar.MenuButton>
            </Sidebar.MenuItem>
          );
        })}
        {folds ? (
          <Sidebar.MenuItem>
            <Sidebar.MenuButton className="text-kumo-subtle" aria-expanded={all} onClick={() => setAll(!all)}>
              <span className="min-w-0 flex-1 truncate">{all ? "たたむ" : `ほか ${rest.length}体`}</span>
              {rest.some((bot) => bot.waiting > 0) ? <span className="size-1.5 shrink-0 rounded-full bg-kumo-warning" role="img" aria-label="確認待ちあり" title="確認待ちあり" /> : null}
            </Sidebar.MenuButton>
          </Sidebar.MenuItem>
        ) : null}
      </Sidebar.Menu>
    </Sidebar.Group>
  );
}
