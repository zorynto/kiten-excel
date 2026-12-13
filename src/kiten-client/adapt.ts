// POST /v1/parse の生レスポンスを共通型 ParsedAddress へ変換するアダプター。
// API レスポンスの構造に依存する処理はすべてこのファイルに集約しています。
import { KitenError } from "./errors.ts";
import type { Level, Location, ParsedAddress } from "./types.ts";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** 座標が未確定（lat=0, lon=0 または matched=false）の場合は null として扱います。 */
function toLocation(c: unknown): Location | null {
  if (!isObj(c)) return null;
  const lat = num(c.lat);
  const lon = num(c.lon) ?? num(c.lng);
  const precision = str(c.precision);
  if (lat === null || lon === null) return null;
  if (c.matched === false || precision === "none" || precision === "") return null;
  if (lat === 0 && lon === 0) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return { lat, lon, precision, approximate: precision === "centroid" };
}

function toLevel(v: unknown): Level | null {
  return v === 1 || v === 2 || v === 3 || v === 4 || v === 5 ? v : null;
}

export function adapt(raw: unknown, input: string): ParsedAddress {
  if (!isObj(raw)) throw new KitenError("bad_response");

  if (raw.success === false) {
    const why = str(raw.error) || str(raw.message) || str(raw.reason);
    return blank(input, false, why ? [why] : []);
  }

  const comp = raw.components;
  const quality = raw.quality;
  if (!isObj(comp) && !isObj(quality)) throw new KitenError("bad_response");

  const c: Obj = isObj(comp) ? comp : {};
  const meta: Obj = isObj(raw.metadata) ? raw.metadata : {};
  const q: Obj = isObj(quality) ? quality : {};
  const ann: Obj = isObj(raw.annotations) ? raw.annotations : {};

  return {
    ok: true,
    input,
    normalized: str(raw.normalized) || str(raw.raw_address),
    prefecture: str(c.prefecture),
    city: str(c.city),
    ward: str(c.ward),
    town: str(c.oaza) || str(c.town) || str(c.daiji),
    block: str(c.block),
    building: str(c.building),
    floor: str(c.floor),
    room: str(c.room),
    jisCode: str(meta.jis_code),
    zip: str(meta.zip_code) || str(meta.zip_inferred),
    level: toLevel(q.validity_level),
    levelReason: str(q.validity_reason),
    location: toLocation(raw.coordinates),
    notes: [...strs(ann.notes), ...strs(ann.degraded_reasons)],
    ms: num(raw.execution_time_ms),
    fingerprint: str(raw.fingerprint),
    parcelFingerprint: str(raw.parcel_fingerprint) || str(meta.parcel_fingerprint),
  };
}

function blank(input: string, ok: boolean, notes: string[]): ParsedAddress {
  return {
    ok, input, normalized: "", prefecture: "", city: "", ward: "", town: "", block: "", building: "", floor: "", room: "",
    jisCode: "", zip: "", level: null, levelReason: "", location: null, notes, ms: null, fingerprint: "", parcelFingerprint: "",
  };
}
