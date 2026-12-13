import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseHTML } from "linkedom";
import fx from "./fixtures/real-responses.json" with { type: "json" };
import { adapt, KitenError, type Outcome } from "../src/kiten-client/index.ts";
import { MAX_ROWS, SLICE, execute, formatsFor, headerFor, looksLikeHeader, orderFields, planRun, rowFor, summaryText, type Cell, type Runner, type Selection, type SheetIO } from "../src/plan.ts";
import { initPane, SAMPLE_ADDRESS, type PaneClient } from "../src/pane.ts";
import type { Store } from "../src/storage.ts";

const R = fx as Record<string, any>;
const A = (k: string) => adapt(R[k], "x");
const sel = (values: unknown[], over: Partial<Selection> = {}): Selection => ({ sheet: "Sheet1", address: "Sheet1!A1:A9", row: 0, col: 0, rows: values.length, cols: 1, values: values.map((v) => [v]), ...over });

// ---------------------------------------------------------------- plan
test("plan: one column only, something to send, not too many rows", () => {
  assert.equal(planRun(sel(["a"], { cols: 2 }), false).ok, false);
  assert.equal(planRun(sel(["住所"]), true).ok, false, "only a header");
  assert.equal(planRun(sel(["", " "]), false).ok, false, "nothing but blanks");
  const big = planRun(sel(Array.from({ length: MAX_ROWS + 1 }, (_, i) => `a${i}`)), false);
  assert.equal(big.ok, false);
  assert.match((big as any).message, /5,000行/);
});

test("plan: the same address is sent once, blanks are skipped, the header is not an address", () => {
  const p = planRun(sel(["住所", "東京都A", "", "東京都B", "東京都A ", 12345]), true);
  assert.ok(p.ok);
  if (!p.ok) return;
  assert.equal(p.first, 1);
  assert.deepEqual([...p.texts.keys()], ["東京都A", "東京都B", "12345"]);
  assert.deepEqual(p.texts.get("東京都A"), [1, 4]);
  assert.equal(p.blanks, 1);
});

test("plan: header guess", () => {
  assert.equal(looksLikeHeader("住所"), true);
  assert.equal(looksLikeHeader("お届け先"), true);
  assert.equal(looksLikeHeader("東京都港区六本木6-10-1"), false);
  assert.equal(looksLikeHeader("東京都港区"), false, "a 都道府県 character → treat as data");
  assert.equal(looksLikeHeader(""), false);
});

test("plan: text columns are formatted as text before anything is written (1-2 must not become a date)", () => {
  const ids = orderFields(["lat", "block", "normalized", "review"]);
  assert.deepEqual(ids, ["normalized", "block", "lat", "review"], "the list's order, not the ticking order");
  assert.deepEqual(formatsFor(ids), ["@", "@", "0.000000", "@"]);
  assert.deepEqual(headerFor(ids), ["正規化した住所", "丁目・番地・号", "緯度", "要確認"]);
});

test("plan: a row for a good address, a failed point and a failed request", () => {
  const ids = orderFields(["normalized", "lat", "lon", "level", "review", "reason"]);
  const at = (k: string) => ids.indexOf(k as never);
  const good = rowFor({ status: "ok", input: "x", address: A("l5_isj") }, ids, 4)!;
  assert.equal(good[at("normalized")], "東京都町田市森野6丁目");
  assert.equal(typeof good[at("lat")], "number");
  assert.equal(good[at("level")], "L5");
  assert.equal(good[at("review")], "");
  const nopoint = rowFor({ status: "ok", input: "x", address: A("l3_none") }, ids, 4)!;
  assert.equal(nopoint[at("lat")], "", "no 0,0 in the sheet");
  assert.equal(nopoint[at("lon")], "");
  assert.equal(nopoint[at("review")], "要確認");
  const failed = rowFor({ status: "error", input: "x", error: new KitenError("bad_request", 400) }, ids, 4)!;
  assert.equal(failed[at("review")], "要確認");
  assert.match(String(failed[at("reason")]), /住所/);
  assert.equal(rowFor({ status: "error", input: "x", error: new KitenError("quota", 402) }, ids, 4), null, "a limit error is not a verdict on the address");
  assert.equal(rowFor({ status: "stopped", input: "x", error: new KitenError("quota", 402) }, ids, 4), null);
});

// ---------------------------------------------------------------- execute
function fakeIO() {
  const log = { prepared: null as null | { formats: string[]; header: string[] | null }, writes: [] as { rel: number; cells: Cell[] }[][] };
  const io: SheetIO = {
    countFilled: async () => 0,
    prepare: async (formats, header) => { log.prepared = { formats, header }; },
    write: async (e) => { log.writes.push(e); },
  };
  return { io, log };
}
const plan = (values: unknown[], header = false) => {
  const p = planRun(sel(values), header);
  assert.ok(p.ok);
  return p as Extract<typeof p, { ok: true }>;
};
const okOutcome = (input: string, key = "l5_isj"): Outcome => ({ status: "ok", input, address: A(key) });

test("execute: formats first, header, one write per round, the same text written to every row", async () => {
  const { io, log } = fakeIO();
  const client: Runner = { parseMany: async (inputs) => inputs.map((t) => okOutcome(t)) };
  const s = await execute(plan(["住所", "A", "B", "A"], true), orderFields(["normalized", "lat", "review"]), { client, io, reviewBelow: 4 });
  assert.deepEqual(log.prepared, { formats: ["@", "0.000000", "@"], header: ["正規化した住所", "緯度", "要確認"] });
  assert.equal(log.writes.length, 1);
  assert.deepEqual(log.writes[0]!.map((e) => e.rel).sort(), [1, 2, 3]);
  assert.deepEqual({ w: s.written, r: s.review, f: s.failed, n: s.notSent }, { w: 3, r: 0, f: 0, n: 0 });
});

test("execute: review is counted even when the review column is not chosen", async () => {
  const { io } = fakeIO();
  const client: Runner = { parseMany: async (inputs) => inputs.map((t) => okOutcome(t, "l3_none")) };
  const s = await execute(plan(["A", "B"]), orderFields(["normalized"]), { client, io, reviewBelow: 4 });
  assert.equal(s.review, 2);
});

test("execute: rounds of SLICE; a monthly-limit error stops the run and keeps what was written", async () => {
  const { io, log } = fakeIO();
  const many = Array.from({ length: SLICE * 3 }, (_, i) => `addr${i}`);
  let round = 0;
  const client: Runner = {
    parseMany: async (inputs) => {
      round++;
      if (round === 1) return inputs.map((t) => okOutcome(t));
      const e = new KitenError("quota", 402);
      return inputs.map((t, i): Outcome => (i === 0 ? { status: "error", input: t, error: e } : { status: "stopped", input: t, error: e }));
    },
  };
  const s = await execute(plan(many), orderFields(["normalized"]), { client, io, reviewBelow: 4 });
  assert.equal(round, 2, "the third round is never started");
  assert.equal(s.written, SLICE);
  assert.equal(s.notSent, SLICE * 2);
  assert.equal(s.stoppedBy, "quota");
  assert.equal(log.writes.length, 1, "only the first round wrote");
  assert.match(summaryText(s), /今月の上限/);
});

test("execute: one bad address does not stop the others", async () => {
  const { io, log } = fakeIO();
  const client: Runner = { parseMany: async (inputs) => inputs.map((t): Outcome => (t === "bad" ? { status: "error", input: t, error: new KitenError("bad_request", 400) } : okOutcome(t))) };
  const s = await execute(plan(["a", "bad", "c"]), orderFields(["normalized", "review"]), { client, io, reviewBelow: 4 });
  assert.deepEqual({ w: s.written, f: s.failed, n: s.notSent, st: s.stoppedBy }, { w: 2, f: 1, n: 0, st: null });
  assert.equal(log.writes[0]!.length, 3);
});

test("execute: cancel between rounds", async () => {
  const { io, log } = fakeIO();
  const ctl = new AbortController();
  const many = Array.from({ length: SLICE * 2 }, (_, i) => `addr${i}`);
  const client: Runner = { parseMany: async (inputs) => { ctl.abort(); return inputs.map((t) => okOutcome(t)); } };
  const s = await execute(plan(many), orderFields(["normalized"]), { client, io, reviewBelow: 4, signal: ctl.signal });
  assert.equal(s.cancelled, true);
  assert.equal(s.written, SLICE);
  assert.equal(s.notSent, SLICE);
  assert.equal(log.writes.length, 1);
  assert.match(summaryText(s), /中止しました/);
});

// ---------------------------------------------------------------- pane (real HTML, fake Excel)
function memStore(init: Record<string, string> = {}): Store & { data: Map<string, string> } {
  const data = new Map(Object.entries(init));
  return { data, get: (k) => data.get(k) ?? null, set: (k, v) => void data.set(k, v), remove: (k) => void data.delete(k) };
}

function pane(opts: { selection?: Selection | null; store?: Store; client?: Partial<PaneClient> } = {}) {
  const html = readFileSync(new URL("../public/taskpane.html", import.meta.url), "utf8");
  const { document } = parseHTML(html);
  const store = opts.store ?? memStore();
  const calls = { parseMany: [] as string[][], parse: [] as string[], clientOpts: [] as any[], writes: [] as any[] };
  const selection = opts.selection === undefined ? sel(["住所", "東京都町田市森野6丁目", "東京都町田市森野6丁目", "大阪府大阪市北区梅田2-5-25"], { address: "Sheet1!A1:A4" }) : opts.selection;
  const client: PaneClient = {
    parse: async (t) => { calls.parse.push(t); return A("l5_isj"); },
    parseMany: async (inputs) => { calls.parseMany.push(inputs); return inputs.map((t) => okOutcome(t)); },
    ...opts.client,
  };
  let cb = () => {};
  initPane({
    doc: document as any,
    store,
    readSelection: async () => selection,
    makeIO: () => ({ countFilled: async () => 3, prepare: async () => {}, write: async (e) => void calls.writes.push(e) }),
    makeClient: (o) => { calls.clientOpts.push(o); return client; },
    onSelectionChange: (f) => { cb = f; },
  });
  const $ = (id: string) => document.getElementById(id) as any;
  const flush = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
  return { $, calls, store, flush, fire: () => cb() };
}

test("pane: the selection is shown and a header is guessed", async () => {
  const p = pane();
  await p.flush();
  assert.match(p.$("sel").textContent, /Sheet1!A1:A4（4行）/);
  assert.equal(p.$("header").checked, true);
});

test("pane: the default columns are ticked, in the list's order", () => {
  const p = pane();
  assert.equal(p.$("f-normalized").checked, true);
  assert.equal(p.$("f-lat").checked, true);
  assert.equal(p.$("f-zip").checked, false);
});

test("pane: no key → nothing is sent and the person is told", async () => {
  const p = pane();
  await p.flush();
  p.$("run").click();
  await p.flush();
  assert.match(p.$("status").textContent, /APIキー/);
  assert.equal(p.$("confirm").hidden, true);
  assert.equal(p.calls.parseMany.length, 0);
});

test("pane: it asks first, with the number of requests and the overwrite warning; 'no' sends nothing", async () => {
  const p = pane();
  await p.flush();
  p.$("key").value = " kiten_live_TESTONLY\n";
  p.$("run").click();
  await p.flush();
  const text = p.$("confirm-text").textContent as string;
  assert.equal(p.$("confirm").hidden, false);
  assert.match(text, /3行を整えます/);
  assert.match(text, /最大2回/, "the same address is counted once");
  assert.match(text, /入力済みのセルが3個あります。上書きされます。/);
  p.$("confirm-no").click();
  await p.flush();
  assert.equal(p.calls.parseMany.length, 0);
  assert.equal(p.$("run").disabled, false);
});

test("pane: yes → one request per distinct address, results written, summary shown", async () => {
  const p = pane();
  await p.flush();
  p.$("key").value = "kiten_live_TESTONLY";
  p.$("run").click();
  await p.flush();
  p.$("confirm-yes").click();
  await p.flush();
  assert.deepEqual(p.calls.parseMany, [["東京都町田市森野6丁目", "大阪府大阪市北区梅田2-5-25"]]);
  assert.equal(p.calls.writes.length, 1);
  assert.match(p.$("status").textContent, /3行に書き込みました/);
  assert.equal(p.$("working").hidden, true);
  assert.equal(p.calls.clientOpts[0].apiKey, "kiten_live_TESTONLY");
});

test("pane: the key is saved on this computer only when asked, and can be deleted", async () => {
  const on = pane();
  await on.flush();
  on.$("key").value = "kiten_live_TESTONLY";
  on.$("run").click();
  await on.flush();
  assert.equal(on.store.get("zorynto.kiten.key"), "kiten_live_TESTONLY");
  on.$("forget").click();
  assert.equal(on.store.get("zorynto.kiten.key"), null);
  assert.equal(on.$("key").value, "");

  const off = pane();
  await off.flush();
  off.$("remember").checked = false;
  off.$("key").value = "kiten_live_TESTONLY";
  off.$("run").click();
  await off.flush();
  assert.equal(off.store.get("zorynto.kiten.key"), null);
});

test("pane: a stored key is shown again on the next start", () => {
  const p = pane({ store: memStore({ "zorynto.kiten.key": "kiten_live_STORED" }) });
  assert.equal(p.$("key").value, "kiten_live_STORED");
  assert.equal(p.$("remember").checked, true);
});

test("pane: only https endpoints; a column is required; more than one column is refused", async () => {
  const p = pane();
  await p.flush();
  p.$("key").value = "kiten_live_TESTONLY";
  p.$("base").value = "http://api.zorynto.com";
  p.$("run").click();
  await p.flush();
  assert.match(p.$("status").textContent, /https/);

  const wide = pane({ selection: sel(["a"], { cols: 3 }) });
  await wide.flush();
  wide.$("key").value = "kiten_live_TESTONLY";
  wide.$("run").click();
  await wide.flush();
  assert.match(wide.$("status").textContent, /1列だけ/);

  const none = pane({ selection: null });
  await none.flush();
  none.$("key").value = "kiten_live_TESTONLY";
  none.$("run").click();
  await none.flush();
  assert.match(none.$("status").textContent, /住所の列を選んでください/);
});

test("pane: the connection test sends the sample address and says what came back", async () => {
  const p = pane();
  await p.flush();
  p.$("key").value = "kiten_live_TESTONLY";
  p.$("test").click();
  await p.flush();
  assert.deepEqual(p.calls.parse, [SAMPLE_ADDRESS]);
  assert.match(p.$("status").textContent, /接続できました/);

  const bad = pane({ client: { parse: async () => { throw new KitenError("auth", 401); } } });
  await bad.flush();
  bad.$("key").value = "kiten_live_WRONG";
  bad.$("test").click();
  await bad.flush();
  assert.match(bad.$("status").textContent, /APIキーが正しくない/);

  const net = pane({ client: { parse: async () => { throw new KitenError("network"); } } });
  await net.flush();
  net.$("key").value = "kiten_live_TESTONLY";
  net.$("test").click();
  await net.flush();
  assert.match(net.$("status").textContent, /社内のネットワーク/);
});

test("manifest: the template carries no secrets and loads over https only", () => {
  const xml = readFileSync(new URL("../manifest.template.xml", import.meta.url), "utf8");
  assert.ok(!/kiten_(live|test)_/.test(xml));
  const urls = [...xml.matchAll(/http:\/\/[^"\s]+/g)].map((m) => m[0]);
  assert.ok(urls.every((u) => u.startsWith("http://schemas.microsoft.com/") || u.startsWith("http://www.w3.org/")), "only XML namespaces use http");
  assert.match(xml, /<Permissions>ReadWriteDocument<\/Permissions>/);
});
