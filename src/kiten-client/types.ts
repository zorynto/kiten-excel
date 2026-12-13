// 全アドオン共通の型定義。API レスポンスとの変換は adapt.ts のみが担当します。

export type Level = 1 | 2 | 3 | 4 | 5;

export interface Location {
  lat: number;
  lon: number;
  /** API が返す座標精度（abr_meter, abr_block, isj, centroid など）。 */
  precision: string;
  /** 町字・市区町村の代表点の場合 true。 */
  approximate: boolean;
}

export interface ParsedAddress {
  /** The API answered with success:true. */
  ok: boolean;
  /** The text that was sent, as it was written. */
  input: string;
  normalized: string;
  prefecture: string;
  city: string;
  ward: string;
  /** 町字・大字。 */
  town: string;
  /** components.block: the 丁目 / 番地 / 号 part, as the API returns it. */
  block: string;
  building: string;
  floor: string;
  room: string;
  jisCode: string;
  zip: string;
  level: Level | null;
  /** validity_reason from the API (full_hierarchy, town_unverified …). */
  levelReason: string;
  /** null when the API found no point. The API then returns 0,0 with matched:false; that is never passed on. */
  location: Location | null;
  /** annotations.notes and degraded reasons. Internal wording: do not show to end users as is. */
  notes: string[];
  /** The server's own processing time, in ms. */
  ms: number | null;
  /** The address fingerprint (16 hex): the same address, however it is written, gives the same value. Empty when the plan does not include it. */
  fingerprint: string;
  /** The parcel fingerprint (16 hex): the same land, whatever floor or room it is, gives the same value. Empty when the plan does not include it. */
  parcelFingerprint: string;
}

export type ErrorCode =
  | "no_key" // nothing was sent: the key is empty
  | "bad_request" // 400
  | "auth" // 401
  | "quota" // 402, the monthly limit is used up
  | "forbidden" // 403, not available on the plan (not billed)
  | "not_found" // 404
  | "rate" // 429
  | "busy" // 503
  | "server" // other 5xx
  | "timeout"
  | "aborted" // the person cancelled the run
  | "network"
  | "bad_response"; // the answer was not the shape this client knows

export interface ClientOptions {
  apiKey: string;
  /** The transport adds the key itself (kintone's proxy keeps it server-side): no Authorization header is set and an empty key is allowed. */
  keyless?: boolean;
  /** Default https://api.zorynto.com. https only (localhost may use http). */
  baseUrl?: string;
  /** Requests started per second. Default 2 (the Developer plan). Starter 5, Growth 20, Business 50. */
  rps?: number;
  /** Retries on 429 / 503 / network errors. Default 3. */
  maxRetries?: number;
  /** Per request, ms. Default 30000. */
  timeoutMs?: number;
  fetch?: typeof fetch;
  /** Test hooks. */
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  random?: () => number;
}

export type Outcome =
  | { status: "ok"; input: string; address: ParsedAddress }
  | { status: "error"; input: string; error: import("./errors.ts").KitenError }
  /** A blank input: nothing is sent and nothing is billed. */
  | { status: "empty"; input: string }
  /** Not sent: an earlier error (key, plan or monthly limit) would fail every request the same way. */
  | { status: "stopped"; input: string; error: import("./errors.ts").KitenError };

export interface ManyOptions {
  /** Parallel requests. Default: the rps, at most 4. */
  concurrency?: number;
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
}
