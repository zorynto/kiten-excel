import type { ErrorCode } from "./types.ts";

export class KitenError extends Error {
  readonly code: ErrorCode;
  readonly status: number | null;
  /** Seconds to wait before a retry, when the API said so. */
  readonly retryAfter: number | null;
  constructor(code: ErrorCode, status: number | null = null, retryAfter: number | null = null) {
    super(code);
    this.name = "KitenError";
    this.code = code;
    this.status = status;
    this.retryAfter = retryAfter;
  }
  /** Waiting can help. */
  get retryable(): boolean {
    return this.code === "rate" || this.code === "busy" || this.code === "network" || this.code === "timeout" || this.code === "server";
  }
  /** Every further request would fail the same way: stop the whole run. */
  get fatal(): boolean {
    return this.code === "aborted" || this.code === "no_key" || this.code === "auth" || this.code === "quota" || this.code === "forbidden";
  }
}

export function codeFromStatus(status: number): ErrorCode {
  if (status === 400 || status === 422) return "bad_request";
  if (status === 401) return "auth";
  if (status === 402) return "quota";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 429) return "rate";
  if (status === 503) return "busy";
  if (status >= 500) return "server";
  return "bad_request";
}

// Japanese messages for the person using an add-on (です・ます). Wording follows docs/get-started/errors.
export function describeError(e: KitenError | { code: ErrorCode }): string {
  switch (e.code) {
    case "no_key":
      return "APIキーが未設定です。設定画面でキーを入力してください。";
    case "auth":
      return "APIキーが正しくないか、無効です。キーを確かめてください。";
    case "quota":
      return "今月の上限を使い切りました。プランを見直してください。";
    case "forbidden":
      return "お使いのプランでは使えない機能です。この操作は課金されていません。";
    case "bad_request":
      return "住所の送信が受け付けられませんでした。住所の文字列を確かめてください。";
    case "not_found":
      return "接続先が見つかりません。接続先のURLを確かめてください。";
    case "rate":
      return "短時間にリクエストが集中しました。少し待ってから、もう一度お試しください。";
    case "busy":
      return "サービスが混み合っています。少し待ってから、もう一度お試しください。";
    case "server":
      return "サービス側でエラーが起きました。少し待ってから、もう一度お試しください。";
    case "timeout":
      return "応答に時間がかかりすぎました。通信の状態を確かめてください。";
    case "aborted":
      return "中止しました。";
    case "network":
      return "サービスに接続できませんでした。通信の状態を確かめてください。";
    case "bad_response":
      return "サービスの応答が想定と異なります。アドオンを最新版にしてください。";
  }
}
