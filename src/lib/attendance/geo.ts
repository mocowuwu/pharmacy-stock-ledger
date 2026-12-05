/**
 * Where a phone is, measured against a clinic's circle.
 *
 * Pure, and free of anything server-only: the Confi-D app bundles it to tell
 * the attendee how far away they are before they press the button. The server
 * judges again from the same reading -- the app's answer is a courtesy.
 */

export type Position = { latitude: number; longitude: number };

export type Fix = Position & {
  /** Metres, as Android reports it: the radius it is 68% sure of. */
  accuracy: number;
  /** Android said the reading came from a location-faking app. */
  mock: boolean;
};

export type Perimeter = Position & { radiusM: number; maxAccuracyM: number };

const EARTH_RADIUS_M = 6_371_008.8;

const radians = (degrees: number) => (degrees * Math.PI) / 180;

/** Great-circle distance in metres (haversine). Plenty for a few hundred metres. */
export function distanceM(a: Position, b: Position): number {
  const dLat = radians(b.latitude - a.latitude);
  const dLng = radians(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(a.latitude)) * Math.cos(radians(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export type Judgement = {
  distanceM: number;
  /** The reading is as precise as the clinic asks for. */
  precise: boolean;
  /** Precise, and inside the circle. An imprecise reading is never inside. */
  inside: boolean;
};

export function judge(perimeter: Perimeter, fix: Fix): Judgement {
  const distance = distanceM(perimeter, fix);
  const precise = Number.isFinite(fix.accuracy) && fix.accuracy <= perimeter.maxAccuracyM;
  return { distanceM: distance, precise, inside: precise && distance <= perimeter.radiusM };
}

export function isValidFix(value: unknown): value is Fix {
  if (!value || typeof value !== "object") return false;
  const fix = value as Record<string, unknown>;
  return (
    typeof fix.latitude === "number" &&
    typeof fix.longitude === "number" &&
    typeof fix.accuracy === "number" &&
    typeof fix.mock === "boolean" &&
    Math.abs(fix.latitude) <= 90 &&
    Math.abs(fix.longitude) <= 180 &&
    fix.accuracy >= 0 &&
    Number.isFinite(fix.accuracy)
  );
}
