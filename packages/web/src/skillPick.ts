/** チャット欄の下で選んだスキルを、送る発言に添える。 */

/** 選んだスキルを使う指示を、書いた文の前に置く。文が無ければ指示だけを送る。 */
export function skillUtterance(skill: string, draft: string): string {
  const head = `スキル「${skill}」を使って。`;
  const body = draft.trim();
  return body ? `${head}\n${body}` : head;
}

/** 選んだスキルが消えていたら、選んでいない扱いにする。 */
export function livePick(pick: string | null, skills: readonly { name: string }[]): string | null {
  return pick !== null && skills.some((skill) => skill.name === pick) ? pick : null;
}
