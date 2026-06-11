import type { AbsRecord } from './types';

/**
 * Check A — minimum bending-roller (mandrel) diameter to prevent steel fracture.
 * SIA 262 / EC2 Table 8.1N: 4*d for d<=16mm, 7*d for d>16mm.
 */
const STEEL_MANDREL_RULES: Array<{ maxDiameter: number; factor: number }> = [
  { maxDiameter: 16, factor: 4 },
  { maxDiameter: Infinity, factor: 7 },
];

export function minMandrelDiameterSteel(diameter: number): number {
  const rule = STEEL_MANDREL_RULES.find((r) => diameter <= r.maxDiameter)!;
  return rule.factor * diameter;
}

/**
 * Check C — minimum bending-roller (mandrel) diameter to prevent concrete failure.
 * SIA 262: "Zur Verhinderung von Betonversagen darf folgender Biegerollendurchmesser
 * nicht unterschritten werden: für Abbiegungen: d1 = 15*d".
 *
 * Applicability conditions (concrete cover, bar spacing, bend location etc.) are NOT
 * modeled here — this is a blanket 15*d check shown as supplementary information only.
 * VERIFY against SIA 262 before treating a failure here as a hard error.
 */
export const CONCRETE_MANDREL_FACTOR = 15;

export function minMandrelDiameterConcrete(diameter: number): number {
  return CONCRETE_MANDREL_FACTOR * diameter;
}

export const STANDARD_ANGLES = [0, 45, 90, 135, 180];
/** Tolerance for matching against STANDARD_ANGLES, tuned so e.g. 44.6deg/135.4deg are flagged. */
export const ANGLE_TOLERANCE = 0.3;

export function isStandardAngle(angle: number): boolean {
  const a = Math.abs(angle);
  return STANDARD_ANGLES.some((std) => Math.abs(a - std) <= ANGLE_TOLERANCE);
}

export interface BendCheck {
  position: string;
  segmentIndex: number;
  angle: number;
  effectiveRadius: number;
  mandrelDiameter: number;
  minMandrelSteel: number;
  steelStatus: 'ok' | 'fail';
  minMandrelConcrete: number;
  concreteStatus: 'ok' | 'fail';
  nonStandardAngle: boolean;
}

/**
 * Runs the SIA 262 bend checks for every real bend in a record.
 *
 * The mandatory trailing 'w0' on the last segment (BVBS: "if a reinforcing bar ends
 * without an angle, a w0 must be appended") is not a real bend and is skipped.
 */
export function checkRecord(record: AbsRecord): BendCheck[] {
  const checks: BendCheck[] = [];
  const minMandrelSteel = minMandrelDiameterSteel(record.diameter);
  const minMandrelConcrete = minMandrelDiameterConcrete(record.diameter);
  const steelStatus: 'ok' | 'fail' = record.mandrelDiameter >= minMandrelSteel ? 'ok' : 'fail';
  const concreteStatus: 'ok' | 'fail' = record.mandrelDiameter >= minMandrelConcrete ? 'ok' : 'fail';

  record.geometry.forEach((seg, segIndex) => {
    const bend = seg.bendAfter;
    if (!bend) return;

    const isLast = segIndex === record.geometry.length - 1;
    const isTerminalMarker = isLast && Math.abs(bend.angle) <= ANGLE_TOLERANCE && bend.radius === undefined;
    if (isTerminalMarker) return;

    const effectiveRadius = bend.radius ?? record.mandrelDiameter / 2;

    checks.push({
      position: record.position,
      segmentIndex: segIndex,
      angle: bend.angle,
      effectiveRadius,
      mandrelDiameter: record.mandrelDiameter,
      minMandrelSteel,
      steelStatus,
      minMandrelConcrete,
      concreteStatus,
      nonStandardAngle: !isStandardAngle(bend.angle),
    });
  });

  return checks;
}
