// The task pane: reads the selected column, shows what is about to happen, asks, then runs. Japanese; text only through textContent.
import { DEFAULT_BASE_URL, DEFAULT_FIELDS, KitenError, LEVEL_NAME_JA, OUTPUT_FIELDS, checkBaseUrl, cleanKey, createClient, describeError, type FieldId, type Level, type ParsedAddress } from "./kiten-client/index.ts";
import { execute, looksLikeHeader, orderFields, planRun, summaryText, type Runner, type Selection, type SheetIO } from "./plan.ts";
import { K, type Store } from "./storage.ts";

export interface PaneClient extends Runner {
  parse(text: string): Promise<ParsedAddress>;
}
export interface PaneDeps {
  doc: Document;
  store: Store;
  readSelection(): Promise<Selection | null>;
  makeIO(sel: Selection, nCols: number): SheetIO;
  makeClient(o: { apiKey: string; baseUrl: string; rps: number }): PaneClient;
  onSelectionChange(cb: () => void): void;
}

/** A known address of a public building, used only by "接続を確かめる". */
export const SAMPLE_ADDRESS = "東京都千代田区永田町1-7-1";

export const defaultMakeClient = (o: { apiKey: string; baseUrl: string; rps: number }): PaneClient => createClient(o);

export function initPane(d: PaneDeps): void {
  const $ = <T extends HTMLElement>(id: string): T => d.doc.getElementById(id) as T;
  const keyEl = $<HTMLInputElement>("key"), rememberEl = $<HTMLInputElement>("remember"), baseEl = $<HTMLInputElement>("base"), rpsEl = $<HTMLInputElement>("rps");
  const headerEl = $<HTMLInputElement>("header"), reviewEl = $<HTMLSelectElement>("review"), fieldsEl = $("fields"), selEl = $("sel");
  const runEl = $<HTMLButtonElement>("run"), testEl = $<HTMLButtonElement>("test"), forgetEl = $<HTMLButtonElement>("forget");
  const confirmEl = $("confirm"), confirmText = $("confirm-text"), yesEl = $<HTMLButtonElement>("confirm-yes"), noEl = $<HTMLButtonElement>("confirm-no");
  const workingEl = $("working"), progressEl = $<HTMLProgressElement>("progress"), cancelEl = $<HTMLButtonElement>("cancel"), statusEl = $("status");

  const say = (m: string) => { statusEl.textContent = m; };
  const explain = (e: unknown): string => {
    if (!(e instanceof KitenError)) return "予期しないエラーが起きました。もう一度お試しください。";
    return describeError(e) + (e.code === "network" ? "社内のネットワークで接続が制限されている場合も、この表示になります。" : "");
  };

  // ---- stored settings (this computer only; never the workbook)
  const storedKey = d.store.get(K.key);
  if (storedKey) keyEl.value = storedKey;
  rememberEl.checked = storedKey !== null || d.store.get(K.base) === null; // first start: on
  baseEl.value = d.store.get(K.base) ?? DEFAULT_BASE_URL;
  rpsEl.value = d.store.get(K.rps) ?? "2";
  const wantReview = d.store.get(K.review) ?? "4";
  reviewEl.querySelectorAll("option").forEach((o) => { (o as HTMLOptionElement).selected = (o as HTMLOptionElement).value === wantReview; });
  let chosen: Set<FieldId>;
  try {
    const raw = JSON.parse(d.store.get(K.fields) ?? "null");
    chosen = new Set(Array.isArray(raw) ? (raw.filter((x) => OUTPUT_FIELDS.some((f) => f.id === x)) as FieldId[]) : DEFAULT_FIELDS);
  } catch {
    chosen = new Set(DEFAULT_FIELDS);
  }
  const boxes = new Map<FieldId, HTMLInputElement>();
  for (const f of OUTPUT_FIELDS) {
    const wrap = d.doc.createElement("div");
    wrap.className = "chk";
    const box = d.doc.createElement("input");
    box.type = "checkbox";
    box.id = `f-${f.id}`;
    box.checked = chosen.has(f.id);
    const label = d.doc.createElement("label");
    label.setAttribute("for", box.id);
    label.textContent = f.label;
    wrap.append(box, label);
    fieldsEl.append(wrap);
    boxes.set(f.id, box);
  }

  const settings = (): { apiKey: string; baseUrl: string; rps: number; reviewBelow: Level; ids: FieldId[] } | string => {
    const apiKey = cleanKey(keyEl.value);
    if (!apiKey) return describeError({ code: "no_key" });
    let baseUrl: string;
    try {
      baseUrl = checkBaseUrl(baseEl.value.trim() || DEFAULT_BASE_URL);
    } catch {
      return "接続先は、https で始まる正しい URL にしてください。";
    }
    const rps = Math.max(1, Math.min(100, Math.floor(Number(rpsEl.value)) || 2));
    const ids = orderFields([...boxes].filter(([, b]) => b.checked).map(([id]) => id));
    if (!ids.length) return "書き込む列を、1つ以上選んでください。";
    return { apiKey, baseUrl, rps, reviewBelow: Number(reviewEl.value) as Level, ids };
  };
  const persist = (s: { apiKey: string; baseUrl: string; rps: number; ids: FieldId[]; reviewBelow: Level }) => {
    if (rememberEl.checked) d.store.set(K.key, s.apiKey);
    else d.store.remove(K.key);
    d.store.set(K.base, s.baseUrl);
    d.store.set(K.rps, String(s.rps));
    d.store.set(K.fields, JSON.stringify(s.ids));
    d.store.set(K.review, String(s.reviewBelow));
  };

  // ---- the selection
  async function refreshSelection(): Promise<Selection | null> {
    const sel = await d.readSelection();
    if (!sel || sel.rows === 0) {
      selEl.textContent = "住所の列を選んでください。";
      return sel;
    }
    selEl.textContent = `選択中：${sel.address}（${sel.rows.toLocaleString("ja-JP")}行）`;
    headerEl.checked = looksLikeHeader(sel.values[0]?.[0]);
    return sel;
  }
  d.onSelectionChange(() => { if (workingEl.hidden && confirmEl.hidden) void refreshSelection(); });
  void refreshSelection();

  // ---- connection test
  testEl.addEventListener("click", async () => {
    const s = settings();
    if (typeof s === "string" && s !== "書き込む列を、1つ以上選んでください。") return say(s);
    const base = typeof s === "string" ? { apiKey: cleanKey(keyEl.value), baseUrl: baseEl.value.trim() || DEFAULT_BASE_URL, rps: 2 } : s;
    testEl.disabled = true;
    say("確認しています…");
    try {
      const a = await d.makeClient(base).parse(SAMPLE_ADDRESS);
      say(a.ok && a.level !== null ? `接続できました。サンプルの住所は L${a.level}（${LEVEL_NAME_JA[a.level]}）でした。` : "接続できましたが、サンプルの住所を解析できませんでした。");
    } catch (e) {
      say(explain(e));
    } finally {
      testEl.disabled = false;
    }
  });

  forgetEl.addEventListener("click", () => {
    d.store.remove(K.key);
    keyEl.value = "";
    say("保存したキーを削除しました。");
  });

  // ---- run: plan → ask → write
  const okSettings = (x: ReturnType<typeof settings>) => (typeof x === "string" ? null : x);
  let pending: { sel: Selection; ids: FieldId[]; s: NonNullable<ReturnType<typeof okSettings>> } | null = null;

  runEl.addEventListener("click", async () => {
    say("");
    const raw = settings();
    const s = okSettings(raw);
    if (!s) return say(raw as string);
    persist(s);
    const sel = await refreshSelection();
    if (!sel || sel.rows === 0) return say("住所の列を選んでください。");
    const plan = planRun(sel, headerEl.checked);
    if (!plan.ok) return say(plan.message);
    runEl.disabled = true;
    try {
      const filled = await d.makeIO(sel, s.ids.length).countFilled();
      const unique = plan.texts.size;
      const labels = s.ids.map((id) => OUTPUT_FIELDS.find((f) => f.id === id)?.label).join("、");
      confirmText.textContent =
        `${sel.address} の${(sel.rows - plan.first).toLocaleString("ja-JP")}行を整えます。\n` +
        `API の利用は最大${unique.toLocaleString("ja-JP")}回です（同じ住所は1回にまとめます）。\n` +
        `結果は、右の${s.ids.length}列（${labels}）に書き込みます。` +
        (filled ? `\n右の列に、入力済みのセルが${filled.toLocaleString("ja-JP")}個あります。上書きされます。` : "");
      pending = { sel, ids: s.ids, s };
      confirmEl.hidden = false;
      yesEl.focus();
    } catch {
      say("Excel から、シートを読み取れませんでした。もう一度お試しください。");
      runEl.disabled = false;
    }
  });

  noEl.addEventListener("click", () => {
    pending = null;
    confirmEl.hidden = true;
    runEl.disabled = false;
    say("中止しました。");
  });

  yesEl.addEventListener("click", async () => {
    if (!pending) return;
    const { sel, ids, s } = pending;
    pending = null;
    confirmEl.hidden = true;
    const plan = planRun(sel, headerEl.checked);
    if (!plan.ok) { runEl.disabled = false; return say(plan.message); }
    const ctl = new AbortController();
    const stop = () => ctl.abort();
    cancelEl.addEventListener("click", stop, { once: true });
    workingEl.hidden = false;
    progressEl.setAttribute("value", "0");
    say("確認しています…");
    try {
      const summary = await execute(plan, ids, {
        client: d.makeClient(s),
        io: d.makeIO(sel, ids.length),
        reviewBelow: s.reviewBelow,
        signal: ctl.signal,
        onProgress: (done, total) => { progressEl.setAttribute("value", String(total ? done / total : 1)); say(`確認しています… ${done.toLocaleString("ja-JP")} / ${total.toLocaleString("ja-JP")}`); },
      });
      say(summaryText(summary));
    } catch {
      say("Excel への書き込みでエラーが起きました。シートが保護されていないか、確かめてください。");
    } finally {
      cancelEl.removeEventListener("click", stop);
      workingEl.hidden = true;
      runEl.disabled = false;
    }
  });
}

