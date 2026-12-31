/** 試験用。D1 と Durable Object を、Node 同梱の SQLite の上で動かす。SQL は本物を実行する。 */
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

type Db = InstanceType<typeof DatabaseSync>;

function rows(db: Db, sql: string, raw: readonly unknown[]): { results: Record<string, unknown>[]; changes: number } {
  const statement = db.prepare(sql);
  const values = raw as SQLInputValue[];
  if (/^\s*(SELECT|PRAGMA)/i.test(sql)) return { results: statement.all(...values).map((row) => ({ ...row })), changes: 0 };
  return { results: [], changes: Number(statement.run(...values).changes) };
}

/** clear は全部の表を空にする。表を作ったことは、読む側がプロセスごとに覚えているので、DB は使い回す。 */
export function fakeD1(): D1Database & { clear(): void } {
  const db = new DatabaseSync(":memory:");
  const prepare = (sql: string, values: readonly unknown[] = []): D1PreparedStatement => {
    const run = async () => {
      const out = rows(db, sql, values);
      return { success: true, meta: { changes: out.changes }, results: out.results };
    };
    return {
      bind: (...next: unknown[]) => prepare(sql, next),
      run,
      all: run,
      first: async () => (await run()).results[0] ?? null
    } as unknown as D1PreparedStatement;
  };
  return {
    clear() {
      for (const row of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()) db.exec(`DELETE FROM "${String(row["name"])}"`);
    },
    prepare: (sql: string) => prepare(sql),
    batch: async (statements: D1PreparedStatement[]) => {
      const out = [];
      for (const statement of statements) out.push(await statement.run());
      return out;
    }
  } as unknown as D1Database & { clear(): void };
}

export interface FakeObject {
  fetch(request: Request): Promise<Response>;
  alarm?(): Promise<void>;
}

export interface FakeNamespace extends DurableObjectNamespace {
  /** 予約された時刻。無ければ null。 */
  alarmOf(name: string): number | null;
  /** 予約を1回実行する。本物と同じく、始めるときに予約は消える。 */
  fire(name: string): Promise<void>;
}

export function fakeNamespace(make: (state: DurableObjectState, name: string) => FakeObject, exportsOf: () => Record<string, unknown> = () => ({})): FakeNamespace {
  const objects = new Map<string, { object: FakeObject; alarm: { at: number | null } }>();
  const open = (name: string) => {
    const found = objects.get(name);
    if (found) return found;
    const db = new DatabaseSync(":memory:");
    const alarm = { at: null as number | null };
    const state = {
      storage: {
        sql: {
          exec(sql: string, ...values: unknown[]) {
            if (values.length === 0 && sql.includes(";") && !/^\s*SELECT/i.test(sql)) {
              db.exec(sql);
              return { toArray: () => [], one: () => undefined };
            }
            const out = rows(db, sql, values);
            return { toArray: () => out.results, one: () => out.results[0] };
          }
        },
        setAlarm: async (at: number | Date) => {
          alarm.at = Number(at);
        },
        deleteAlarm: async () => {
          alarm.at = null;
        },
        getAlarm: async () => alarm.at
      },
      get exports() {
        return exportsOf();
      },
      blockConcurrencyWhile: <T>(callback: () => Promise<T>) => callback()
    } as unknown as DurableObjectState;
    const made = { object: make(state, name), alarm };
    objects.set(name, made);
    return made;
  };
  return {
    idFromName: (name: string) => ({ toString: () => name }),
    get: (id: DurableObjectId) => ({ fetch: (input: unknown, init?: RequestInit) => open(id.toString()).object.fetch(new Request(input as string, init)) }) as DurableObjectStub,
    alarmOf: (name: string) => open(name).alarm.at,
    async fire(name: string) {
      const target = open(name);
      target.alarm.at = null;
      await target.object.alarm?.();
    }
  };
}
