import { adapt } from "./adapt.ts";
import { KitenError, codeFromStatus } from "./errors.ts";
import type { ClientOptions, ManyOptions, Outcome, ParsedAddress } from "./types.ts";

export const DEFAULT_BASE_URL = "https://api.zorynto.com";
const REQUEST_FIELD = "address";

/** 貼り付けた API キーに含まれる改行・引用符・"Bearer " 接頭辞を取り除きます。 */
export function cleanKey(k: string | null | undefined): string {
  let s = (k ?? "").trim().replace(/^["'`]+|["'`]+$/g, "").trim();
  s = s.replace(/^bearer\s+/i, "").trim();
  return s;
}

/** HTTPS 接続のみ許可します（開発時の localhost のみ HTTP を許可）。 */
export function checkBaseUrl(url: string): string {
  const u = new URL(url);
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
  if (u.protocol !== "https:" && !(local && u.protocol === "http:")) throw new Error("baseUrl must be https");
  return u.origin + u.pathname.replace(/\/+$/, "");
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export interface Client {
  parse(text: string): Promise<ParsedAddress>;
  parseMany(inputs: string[], opts?: ManyOptions): Promise<Outcome[]>;
}

export function createClient(options: ClientOptions): Client {
  const key = cleanKey(options.apiKey);
  const base = checkBaseUrl(options.baseUrl ?? DEFAULT_BASE_URL);
  const rps = Math.max(1, Math.floor(options.rps ?? 2));
  const maxRetries = Math.max(0, options.maxRetries ?? 3);
  const timeoutMs = options.timeoutMs ?? 30_000;
  const doFetch = options.fetch ?? ((...a: Parameters<typeof fetch>) => globalThis.fetch(...a));
  const sleep = options.sleep ?? realSleep;
  const now = options.now ?? (() => Date.now());
  const random = options.random ?? Math.random;

  // A sliding window: never more than `rps` starts in any 1000 ms. The server counts fixed one-second windows, so this is the safer of the two.
  const starts: number[] = [];
  async function acquire(): Promise<void> {
    for (;;) {
      const t = now();
      while (starts.length && t - (starts[0] as number) >= 1000) starts.shift();
      if (starts.length < rps) {
        starts.push(t);
        return;
      }
      await sleep((starts[0] as number) + 1000 - t + 5);
    }
  }

  async function once(text: string, signal?: AbortSignal): Promise<ParsedAddress> {
    await acquire();
    const ctl = new AbortController();
    const onAbort = () => ctl.abort();
    signal?.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    let res: Response;
    try {
      res = await doFetch(`${base}/v1/parse`, {
        method: "POST",
        headers: options.keyless ? { "Content-Type": "application/json" } : { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ [REQUEST_FIELD]: text }),
        signal: ctl.signal,
      });
    } catch {
      throw new KitenError(signal?.aborted ? "aborted" : ctl.signal.aborted ? "timeout" : "network");
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }

    if (!res.ok) {
      let retryAfter: number | null = null;
      const h = Number(res.headers.get("retry-after"));
      if (Number.isFinite(h) && h > 0) retryAfter = h;
      try {
        const body = (await res.json()) as { retry_after?: unknown };
        if (retryAfter === null && typeof body?.retry_after === "number" && body.retry_after > 0) retryAfter = body.retry_after;
      } catch {
        /* the body is not JSON: the status is enough */
      }
      throw new KitenError(codeFromStatus(res.status), res.status, retryAfter);
    }

    let raw: unknown;
    try {
      raw = await res.json();
    } catch {
      throw new KitenError("bad_response", res.status);
    }
    return adapt(raw, text);
  }

  async function parse(text: string, signal?: AbortSignal): Promise<ParsedAddress> {
    if (!key && !options.keyless) throw new KitenError("no_key");
    const t = (text ?? "").toString().trim();
    if (!t) throw new KitenError("bad_request");
    for (let attempt = 0; ; attempt++) {
      try {
        return await once(t, signal);
      } catch (e) {
        if (!(e instanceof KitenError) || !e.retryable || attempt >= maxRetries) throw e;
        const wait = e.retryAfter !== null ? e.retryAfter * 1000 : Math.min(8000, 500 * 2 ** attempt);
        await sleep(wait * (0.75 + random() * 0.5));
      }
    }
  }

  async function parseMany(inputs: string[], many: ManyOptions = {}): Promise<Outcome[]> {
    const total = inputs.length;
    const outcomes: Outcome[] = new Array(total);
    // the same text twice is sent once (it is billed once): nothing is read into it, the API does the normalising
    const unique = new Map<string, number[]>();
    let done = 0;
    inputs.forEach((raw, i) => {
      const t = (raw ?? "").toString().trim();
      if (!t) {
        outcomes[i] = { status: "empty", input: raw ?? "" };
        done++;
        return;
      }
      const list = unique.get(t);
      if (list) list.push(i);
      else unique.set(t, [i]);
    });
    many.onProgress?.(done, total);

    const queue = [...unique.keys()];
    const concurrency = Math.max(1, Math.min(many.concurrency ?? Math.min(rps, 4), queue.length || 1));
    let fatal: KitenError | null = null;

    async function worker(): Promise<void> {
      while (queue.length) {
        if (many.signal?.aborted) fatal ??= new KitenError("aborted");
        if (fatal) return;
        const text = queue.shift() as string;
        const idx = unique.get(text) as number[];
        try {
          const address = await parse(text, many.signal);
          for (const i of idx) outcomes[i] = { status: "ok", input: inputs[i] as string, address };
        } catch (e) {
          const error = e instanceof KitenError ? e : new KitenError("network");
          if (error.fatal) fatal ??= error;
          for (const i of idx) outcomes[i] = { status: "error", input: inputs[i] as string, error };
        }
        done += idx.length;
        many.onProgress?.(done, total);
      }
    }
    await Promise.all(Array.from({ length: concurrency }, worker));

    // what was never sent because a fatal error ended the run
    if (queue.length) {
      const error = fatal ?? new KitenError("aborted");
      for (const text of queue) for (const i of unique.get(text) as number[]) outcomes[i] = { status: "stopped", input: inputs[i] as string, error };
    }
    return outcomes;
  }

  return { parse: (t) => parse(t), parseMany };
}
