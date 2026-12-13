// Pure rules of a run: what is sent, what is written, in which cells. No Excel calls here, so all of it is tested in Node.
import { FIELD_BY_ID, OUTPUT_FIELDS, describeError, needsReview, type FieldId, type Level, type Outcome } from "./kiten-client/index.ts";

/** One run covers at most this many rows. A whole-column selection is cut to the used cells first. */
export const MAX_ROWS = 5000;
/** Addresses sent per round. After each round the results are written, so a stop or a failure keeps what was done. */
export const SLICE = 50;

export interface Selection {
  sheet: string;
  address: string;
  /** 0-based, absolute (the first cell of the selection that holds data). */
  row: number;
  col: number;
  rows: number;
  cols: number;
  values: unknown[][];
}

export type Plan =
  | { ok: false; message: string }
  | {
      ok: true;
      header: boolean;
      /** The first data row, relative to the selection. */
      first: number;
      /** text → rows (relative to the selection). The same text is sent once. */
      texts: Map<string, number[]>;
      rows: number;
      blanks: number;
    };

const cellText = (v: unknown): string => (v === null || v === undefined ? "" : String(v).trim());

/** A header is likely when the first cell holds no digit and no prefecture ending: "住所", "Address", "お届け先". */
export function looksLikeHeader(first: unknown): boolean {
  const t = cellText(first);
  return t !== "" && !/[0-9０-９]/.test(t) && !/[都道府県]/.test(t);
}

export function planRun(sel: Selection, header: boolean): Plan {
  if (sel.cols !== 1) return { ok: false, message: "住所が入っている列を、1列だけ選んでください。" };
  const first = header ? 1 : 0;
  const rows = sel.rows - first;
  if (rows <= 0) return { ok: false, message: "住所のセルを選んでください。" };
  if (rows > MAX_ROWS) return { ok: false, message: `一度に処理できるのは${MAX_ROWS.toLocaleString("ja-JP")}行までです。範囲を分けて実行してください。` };
  const texts = new Map<string, number[]>();
  let blanks = 0;
  for (let r = first; r < sel.rows; r++) {
    const t = cellText(sel.values[r]?.[0]);
    if (!t) { blanks++; continue; }
    const list = texts.get(t);
    if (list) list.push(r);
    else texts.set(t, [r]);
  }
  if (!texts.size) return { ok: false, message: "住所が入っているセルがありません。" };
  return { ok: true, header, first, texts, rows, blanks };
}

/** Text columns are formatted as text BEFORE anything is written: otherwise Excel reads "1-2" as a date and "0123" as 123. */
export const TEXT_FORMAT = "@";
export const NUMBER_FORMAT = "0.000000";
export const formatsFor = (ids: FieldId[]): string[] => ids.map((id) => (FIELD_BY_ID[id].kind === "number" ? NUMBER_FORMAT : TEXT_FORMAT));
export const headerFor = (ids: FieldId[]): string[] => ids.map((id) => FIELD_BY_ID[id].label);

/** Fields in the order of the list, whatever order they were ticked in. */
export const orderFields = (ids: Iterable<FieldId>): FieldId[] => {
  const set = new Set(ids);
  return OUTPUT_FIELDS.filter((f) => set.has(f.id)).map((f) => f.id);
};

export type Cell = string | number;

export function rowFor(o: Outcome, ids: FieldId[], reviewBelow: Level): Cell[] | null {
  if (o.status === "ok") {
    return ids.map((id) => {
      const v = FIELD_BY_ID[id].get(o.address, reviewBelow);
      return v === null ? "" : typeof v === "number" ? Number(v.toFixed(6)) : v;
    });
  }
  if (o.status === "error" && !o.error.fatal) {
    // this one address could not be sent: leave a visible mark in the columns that can carry it, and nothing else
    return ids.map((id) => (id === "review" ? "要確認" : id === "reason" ? describeError(o.error) : ""));
  }
  return null; // empty, stopped, or a fatal error (key, plan, limit): the address was never judged, so the cells are left as they were
}

export interface RunSummary { written: number; review: number; failed: number; notSent: number; stoppedBy: string | null; cancelled: boolean }

export function summaryText(s: RunSummary): string {
  const n = (x: number) => x.toLocaleString("ja-JP");
  const parts = [`${n(s.written)}行に書き込みました。`];
  if (s.review) parts.push(`要確認は${n(s.review)}行です。`);
  if (s.failed) parts.push(`${n(s.failed)}行は、住所を送れませんでした。`);
  if (s.cancelled) parts.push(`中止しました。残り${n(s.notSent)}行は処理していません。`);
  else if (s.notSent && s.stoppedBy) parts.push(`${describeError({ code: s.stoppedBy as never })}残り${n(s.notSent)}行は処理していません。`);
  return parts.join("");
}

export interface SheetIO {
  /** Counts the cells in the output block that already hold something (the header row included), before anything is written. */
  countFilled(): Promise<number>;
  /** Formats the whole output block (text / number) and writes the header, if there is one. */
  prepare(formats: string[], header: string[] | null): Promise<void>;
  /** Writes each row (relative to the selection) in one round trip. */
  write(entries: { rel: number; cells: Cell[] }[]): Promise<void>;
}

export interface Runner {
  parseMany(inputs: string[], o: { signal?: AbortSignal; onProgress?: (d: number, t: number) => void }): Promise<Outcome[]>;
}

export async function execute(
  plan: Extract<Plan, { ok: true }>,
  ids: FieldId[],
  o: { client: Runner; io: SheetIO; reviewBelow: Level; signal?: AbortSignal; onProgress?: (done: number, total: number) => void },
): Promise<RunSummary> {
  await o.io.prepare(formatsFor(ids), plan.header ? headerFor(ids) : null);
  const unique = [...plan.texts.keys()];
  const rowsOf = (t: string) => plan.texts.get(t) as number[];
  const s: RunSummary = { written: 0, review: 0, failed: 0, notSent: 0, stoppedBy: null, cancelled: false };
  let done = 0;
  for (let i = 0; i < unique.length; i += SLICE) {
    const rest = () => { for (const t of unique.slice(i)) s.notSent += rowsOf(t).length; };
    if (o.signal?.aborted) { s.cancelled = true; rest(); break; }
    const slice = unique.slice(i, i + SLICE);
    const outcomes = await o.client.parseMany(slice, { signal: o.signal, onProgress: (d) => o.onProgress?.(done + d, unique.length) });
    const entries: { rel: number; cells: Cell[] }[] = [];
    let stop = false;
    slice.forEach((text, k) => {
      const out = outcomes[k] as Outcome;
      const rows = rowsOf(text);
      const cells = rowFor(out, ids, o.reviewBelow);
      if (cells) for (const rel of rows) entries.push({ rel, cells });
      if (out.status === "ok") {
        s.written += rows.length;
        if (needsReview(out.address, o.reviewBelow)) s.review += rows.length;
      } else if (out.status === "error" && !out.error.fatal) {
        s.failed += rows.length;
      } else {
        // stopped, or the error that stopped the run: not judged, not written
        s.notSent += rows.length;
        stop = true;
        if (out.status !== "empty") s.stoppedBy ??= out.error.code;
      }
    });
    if (entries.length) await o.io.write(entries);
    done += slice.length;
    o.onProgress?.(done, unique.length);
    if (stop || o.signal?.aborted) {
      if (s.stoppedBy === "aborted" || o.signal?.aborted) s.cancelled = true;
      // what the next rounds would have covered
      for (const t of unique.slice(i + SLICE)) s.notSent += rowsOf(t).length;
      break;
    }
  }
  return s;
}
