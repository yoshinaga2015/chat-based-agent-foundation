/**
 * 保存の三方向の併合。読んだとき（base）から自分が変えたもの（ours）と、その間にほかが保存したもの（theirs）を合わせる。
 * 会話の返答や定期実行は、読んでから保存するまで数秒から数分かかる。その間に外の走らせ先（定期実行、計算の結果など）が
 * 書いた記録を、読んだときの古い状態で上書きしないためのもの。中身の意味は見ず、形だけで合わせる。
 *
 * - 片方だけが変えた所は、変えた側を採る。
 * - 両方が変えたオブジェクトと Map は、キーごとに併合する。
 * - 配列は、要素がすべて id（文字列）を持てば id ごとに併合する。両方が末尾に足しただけなら、両方の追加を残す。
 * - 集合は、自分が足した・消した要素をほかの側に当てる。
 * - それ以外で両方が変えた所は、自分（ours）を採る。
 */

type Plain = Record<string, unknown>;

function isPlain(value: unknown): value is Plain {
  if (!value || typeof value !== "object") return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== "object") {
    return typeof a === "number" && typeof b === "number" && Number.isNaN(a) && Number.isNaN(b);
  }
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, index) => deepEqual(item, b[index]));
  }
  if (a instanceof Map) {
    if (!(b instanceof Map) || a.size !== b.size) return false;
    for (const [key, value] of a) if (!b.has(key) || !deepEqual(value, b.get(key))) return false;
    return true;
  }
  if (a instanceof Set) {
    if (!(b instanceof Set) || a.size !== b.size) return false;
    for (const value of a) if (!b.has(value)) return false;
    return true;
  }
  if (ArrayBuffer.isView(a)) {
    if (!ArrayBuffer.isView(b) || a.byteLength !== b.byteLength) return false;
    const left = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
    const right = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
    return left.every((byte, index) => byte === right[index]);
  }
  if (a instanceof Date) return b instanceof Date && a.getTime() === b.getTime();
  if (!isPlain(a) || !isPlain(b)) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => Object.prototype.hasOwnProperty.call(b, key) && deepEqual(a[key], b[key]));
}

function idOf(value: unknown): string | null {
  return isPlain(value) && typeof value.id === "string" ? value.id : null;
}

function keyedById(values: readonly unknown[]): Map<string, unknown> | null {
  const out = new Map<string, unknown>();
  for (const value of values) {
    const id = idOf(value);
    if (id === null || out.has(id)) return null;
    out.set(id, value);
  }
  return out;
}

function mergeArrays(base: unknown[], ours: unknown[], theirs: unknown[]): unknown[] {
  const baseById = keyedById(base);
  const oursById = keyedById(ours);
  const theirsById = keyedById(theirs);
  if (baseById && oursById && theirsById && (base.length > 0 || ours.length > 0 || theirs.length > 0)) {
    const out: unknown[] = [];
    // 並びは theirs を基にし、自分が足した要素を自分の並びの位置に近い所（末尾）へ足す。
    for (const [id, theirsItem] of theirsById) {
      const baseItem = baseById.get(id);
      if (!oursById.has(id)) {
        // 自分が消した要素は、ほかが変えていなければ消す。
        if (baseItem !== undefined && deepEqual(baseItem, theirsItem)) continue;
        out.push(theirsItem);
        continue;
      }
      out.push(baseItem === undefined ? oursById.get(id) : merge3(baseItem, oursById.get(id), theirsItem));
    }
    for (const [id, oursItem] of oursById) {
      if (theirsById.has(id)) continue;
      // ほかが消した要素は、自分が変えていなければ消したままにする。
      const baseItem = baseById.get(id);
      if (baseItem !== undefined && deepEqual(baseItem, oursItem)) continue;
      out.push(oursItem);
    }
    return out;
  }
  // 両方が末尾に足しただけ（記録の追記）なら、両方の追加を残す。
  const prefix = (list: unknown[]) => list.length >= base.length && base.every((item, index) => deepEqual(item, list[index]));
  if (prefix(ours) && prefix(theirs)) return [...theirs, ...ours.slice(base.length)];
  return ours;
}

function mergeMaps(base: Map<unknown, unknown>, ours: Map<unknown, unknown>, theirs: Map<unknown, unknown>): Map<unknown, unknown> {
  const out = new Map<unknown, unknown>();
  const keys = new Set<unknown>([...theirs.keys(), ...ours.keys()]);
  for (const key of keys) {
    const merged = mergeEntry(base.has(key), base.get(key), ours.has(key), ours.get(key), theirs.has(key), theirs.get(key));
    if (merged.present) out.set(key, merged.value);
  }
  return out;
}

/** 集合は、自分が足した・消した要素を、ほかの側に当てる。 */
function mergeSets(base: Set<unknown>, ours: Set<unknown>, theirs: Set<unknown>): Set<unknown> {
  const out = new Set(theirs);
  for (const value of ours) if (!base.has(value)) out.add(value);
  for (const value of base) if (!ours.has(value)) out.delete(value);
  return out;
}

function mergeObjects(base: Plain, ours: Plain, theirs: Plain): Plain {
  const out: Plain = {};
  const has = (value: Plain, key: string) => Object.prototype.hasOwnProperty.call(value, key);
  const keys = new Set([...Object.keys(theirs), ...Object.keys(ours)]);
  for (const key of keys) {
    const merged = mergeEntry(has(base, key), base[key], has(ours, key), ours[key], has(theirs, key), theirs[key]);
    if (merged.present) out[key] = merged.value;
  }
  return out;
}

/** キー1つの併合。消したことも変更として扱う。 */
function mergeEntry(
  inBase: boolean, base: unknown,
  inOurs: boolean, ours: unknown,
  inTheirs: boolean, theirs: unknown
): { present: boolean; value?: unknown } {
  if (inBase && inOurs && inTheirs) return { present: true, value: merge3(base, ours, theirs) };
  const oursSame = inOurs === inBase && (!inOurs || deepEqual(base, ours));
  if (oursSame) return inTheirs ? { present: true, value: theirs } : { present: false };
  const theirsSame = inTheirs === inBase && (!inTheirs || deepEqual(base, theirs));
  if (theirsSame) return inOurs ? { present: true, value: ours } : { present: false };
  return inOurs ? { present: true, value: ours } : { present: false };
}

/**
 * 入れ物（オブジェクト、Map、配列）は中へ降りて、葉だけを比べる。入れ物ごとに丸ごと比べ直さないので、手間は全体の大きさに比例する。
 */
export function merge3<T>(base: T | undefined, ours: T, theirs: T): T {
  if (ours === base) return theirs;
  if (theirs === base || ours === theirs) return ours;
  if (base === undefined) return ours;
  if (base instanceof Map && ours instanceof Map && theirs instanceof Map) return mergeMaps(base, ours, theirs) as T;
  if (isPlain(base) && isPlain(ours) && isPlain(theirs)) return mergeObjects(base, ours, theirs) as T;
  if (base instanceof Set && ours instanceof Set && theirs instanceof Set) return mergeSets(base, ours, theirs) as T;
  if (deepEqual(ours, base)) return theirs;
  if (deepEqual(theirs, base)) return ours;
  if (Array.isArray(base) && Array.isArray(ours) && Array.isArray(theirs)) return mergeArrays(base, ours, theirs) as T;
  return ours;
}
