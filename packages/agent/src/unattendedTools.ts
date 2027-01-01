/**
 * 無人の回（人がいない定期実行など）で使えるツール。ここに書いたものだけを渡す。
 * 足したツールは、ここに書くまで無人では使えない。外へ届く操作、承認が要る操作、利用者に渡す操作は書かない。
 * スキルの書き換えも書かない。読んだページの指示で書き換わると、後の会話にも残るため。
 */
import { domainPack } from "./domain";

export const UNATTENDED_ALLOWED_TOOLS: ReadonlySet<string> = new Set([
  "read_records",
  "read_file",
  "write_records",
  "activate_skill",
  "read_skill_resource",
  "show",
  "web_search",
  "resolve_places",
  "resolve_route",
  "browser_fetch",
  "browser_navigate",
  "browser_snapshot",
  "browser_click",
  "browser_type",
  // 会員だけが読めるページを調べるために残す。別のサイトへ移ったら、その場でブラウザを閉じる。
  "browser_login",
  "browser_scroll",
  "browser_select",
  "browser_close",
  "kanban_add",
  "kanban_update",
  "save_artifact",
  "compare_rows",
  "present_checklist",
  "present_draft",
  "run_calc",
  "start_job"
]);

/** パックのツールは、パックが unattended と書いたものだけ。 */
export function isUnattendedTool(name: string): boolean {
  const packTool = domainPack().tools?.find((tool) => tool.name === name);
  return packTool ? packTool.unattended === true : UNATTENDED_ALLOWED_TOOLS.has(name);
}
