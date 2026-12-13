// 全アドオン共通の出力項目定義（Excel・Google スプレッドシート・kintone・Shopify・ウィジェット）。
import type { Level, ParsedAddress } from "./types.ts";

export type FieldId =
  | "normalized" | "prefecture" | "city" | "ward" | "town" | "block" | "building" | "floor" | "room"
  | "zip" | "jis" | "lat" | "lon" | "precision" | "approx" | "level" | "reason" | "review"
  | "fingerprint" | "parcelFingerprint";

export interface OutputField {
  id: FieldId;
  /** Japanese label: the column heading, the kintone field name suggestion, the metafield name. */
  label: string;
  kind: "text" | "number";
  /** What to write. Empty string / null when there is nothing: an add-on writes an empty cell, never a guess. */
  get(a: ParsedAddress, reviewBelow?: Level): string | number | null;
}

/** Below this level an address is flagged 要確認. L5 full hierarchy · L4 symbolic · L3 plausible, unverified · L2 degraded · L1 rejected. */
export const DEFAULT_REVIEW_BELOW: Level = 4;

export const LEVEL_NAME_JA: Record<Level, string> = { 5: "全階層", 4: "記号的に検証", 3: "妥当・未検証", 2: "劣化", 1: "却下" };

// API が返す検証理由コードの日本語表示（未知のコードはそのまま返します）。
export const REASON_JA: Record<string, string> = {
  full_hierarchy: "都道府県から町字まで一致",
  town_unverified: "町字を地図データで確認できません",
  plausible_unverified: "形は妥当ですが、確認できていません",
  hierarchy_conflict: "都道府県・市区町村・町字の組み合わせが一致しません",
};

export function needsReview(a: ParsedAddress, reviewBelow: Level = DEFAULT_REVIEW_BELOW): boolean {
  return !a.ok || a.level === null || a.level < reviewBelow;
}

export function reasonJa(a: ParsedAddress): string {
  if (!a.ok) return "解析できませんでした";
  return REASON_JA[a.levelReason] ?? a.levelReason;
}

export const OUTPUT_FIELDS: readonly OutputField[] = [
  { id: "normalized", label: "正規化した住所", kind: "text", get: (a) => a.normalized },
  { id: "prefecture", label: "都道府県", kind: "text", get: (a) => a.prefecture },
  { id: "city", label: "市区町村", kind: "text", get: (a) => a.city },
  { id: "ward", label: "区", kind: "text", get: (a) => a.ward },
  { id: "town", label: "町字", kind: "text", get: (a) => a.town },
  { id: "block", label: "丁目・番地・号", kind: "text", get: (a) => a.block },
  { id: "building", label: "建物名", kind: "text", get: (a) => a.building },
  { id: "floor", label: "階", kind: "text", get: (a) => a.floor },
  { id: "room", label: "部屋", kind: "text", get: (a) => a.room },
  { id: "zip", label: "郵便番号", kind: "text", get: (a) => a.zip },
  { id: "jis", label: "全国地方公共団体コード", kind: "text", get: (a) => a.jisCode },
  { id: "lat", label: "緯度", kind: "number", get: (a) => (a.location ? a.location.lat : null) },
  { id: "lon", label: "経度", kind: "number", get: (a) => (a.location ? a.location.lon : null) },
  { id: "precision", label: "座標の精度", kind: "text", get: (a) => (a.location ? a.location.precision : "") },
  { id: "approx", label: "座標の種類", kind: "text", get: (a) => (a.location && a.location.approximate ? "代表点" : "") },
  { id: "level", label: "検証レベル", kind: "text", get: (a) => (a.level === null ? "" : `L${a.level}`) },
  { id: "reason", label: "検証の理由", kind: "text", get: (a) => reasonJa(a) },
  { id: "fingerprint", label: "住所の指紋", kind: "text", get: (a) => a.fingerprint },
  { id: "parcelFingerprint", label: "地番の指紋", kind: "text", get: (a) => a.parcelFingerprint },
  { id: "review", label: "要確認", kind: "text", get: (a, below) => (needsReview(a, below ?? DEFAULT_REVIEW_BELOW) ? "要確認" : "") },
];

export const FIELD_BY_ID: Readonly<Record<FieldId, OutputField>> = Object.fromEntries(OUTPUT_FIELDS.map((f) => [f.id, f])) as Record<FieldId, OutputField>;

/** Fields that make sense to write to a column or field without the person choosing: the short list the Excel pane starts with. */
export const DEFAULT_FIELDS: readonly FieldId[] = ["normalized", "prefecture", "city", "town", "block", "building", "lat", "lon", "level", "review"];
