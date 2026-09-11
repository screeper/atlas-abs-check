import type { AbsRecord, GeometryElement } from './types';

/**
 * Check A — minimum bending-roller (mandrel) diameter to prevent bending cracks
 * in the reinforcing steel ("Biegerisse im Betonstahl").
 *
 * SIA 262:2025 (in Kraft seit 1.11.2025), Ziff. 5.2.4.1: "Zur Verhinderung von
 * Biegerissen im Betonstahl dürfen folgende minimale Biegerollendurchmesser
 * nicht unterschritten werden: für Bügel, Endhaken, Winkelhaken und Schlaufen
 *   d3 = 4*d für Stäbe <= 16 mm
 *   d3 = 7*d für Stäbe > 16 mm"
 *
 * (Unverändert gegenüber SIA 262:2013; die im Vernehmlassungsentwurf
 * prSIA 262:2024-04 vorgesehene dritte Stufe 10*d für Stäbe > 30 mm wurde in
 * der publizierten Norm nicht übernommen. Die Kategorie d2 wurde gestrichen.)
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
 * SIA 262:2025 Ziff. 5.2.4.1 (unverändert gegenüber 2013): "Zur Verhinderung von
 * Betonversagen darf folgender Biegerollendurchmesser nicht unterschritten werden:
 * für Abbiegungen: d1 = 15*Ø".
 *
 * Whether a bend is an "Abbiegung" of a stressed bar is not derivable from the
 * .abs file — this stays a supplementary hint.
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

/** True for 'bend' elements that are mere w0 separators/terminators, not real bends. */
export function isFillerBend(el: GeometryElement): boolean {
  return el.kind === 'bend' && Math.abs(el.angle) <= ANGLE_TOLERANCE;
}

export interface BendCheck {
  position: string;
  /** Index into record.geometry (BF2D/BFMA) or corner index (BF3D). */
  elementIndex: number;
  /** 1-based running number of the real bends of this record. */
  ordinal: number;
  /** 'bend' = corner bend with the header mandrel, 'arc' = radially bent leg. */
  kind: 'bend' | 'arc';
  angle: number;
  /** Inner bend radius acting on this bend: explicit arc radius, else s/2. */
  effectiveRadius: number;
  /** Mandrel diameter acting on THIS bend: 2*r for arcs (BVBS 'r' = inner radius), else header 's'. */
  effectiveMandrel: number;
  /** Header mandrel diameter 's' of the record, for reference. */
  mandrelDiameter: number;
  minMandrelSteel: number;
  steelStatus: 'ok' | 'fail';
  minMandrelConcrete: number;
  concreteStatus: 'ok' | 'fail';
  nonStandardAngle: boolean;
}

/** Diameter that governs the bend checks (bent-direction bars for mats). */
export function checkDiameter(record: AbsRecord): number {
  if (record.format !== 'BFMA' || record.matBars.length === 0) return record.diameter;
  const dir = record.bentDirection;
  const candidates = record.matBars.filter((b) => (dir ? b.direction === dir : true));
  const pool = candidates.length > 0 ? candidates : record.matBars;
  return Math.max(...pool.map((b) => b.diameter).filter((d) => !Number.isNaN(d)), 0);
}

/**
 * Runs the SIA 262 bend checks for every real bend of a record.
 *
 * Corner bends are checked against the header mandrel 's'; radially bent legs
 * (BVBS arc elements) against their own inner radius (mandrel = 2*r). Records
 * whose header 's' passes can therefore still FAIL on individual arcs.
 */
export function checkRecord(record: AbsRecord): BendCheck[] {
  const checks: BendCheck[] = [];
  const diameter = checkDiameter(record);
  if (!diameter) return checks;
  const minMandrelSteel = minMandrelDiameterSteel(diameter);
  const minMandrelConcrete = minMandrelDiameterConcrete(diameter);
  let ordinal = 0;

  const push = (elementIndex: number, kind: 'bend' | 'arc', angle: number, innerRadius: number): void => {
    const effectiveMandrel = 2 * innerRadius;
    checks.push({
      position: record.position,
      elementIndex,
      ordinal: ++ordinal,
      kind,
      angle,
      effectiveRadius: innerRadius,
      effectiveMandrel,
      mandrelDiameter: record.mandrelDiameter,
      minMandrelSteel,
      steelStatus: effectiveMandrel >= minMandrelSteel ? 'ok' : 'fail',
      minMandrelConcrete,
      concreteStatus: effectiveMandrel >= minMandrelConcrete ? 'ok' : 'fail',
      nonStandardAngle: !isStandardAngle(angle),
    });
  };

  if (record.format === 'BF3D') {
    const dirs = record.geometry3d;
    for (let i = 0; i + 1 < dirs.length; i++) {
      const angle = angleBetween(dirs[i], dirs[i + 1]);
      if (angle <= ANGLE_TOLERANCE) continue;
      push(i, 'bend', Math.round(angle * 10) / 10, record.mandrelDiameter / 2);
    }
    return checks;
  }

  record.geometry.forEach((el, idx) => {
    if (el.kind === 'leg') return;
    if (Math.abs(el.angle) <= ANGLE_TOLERANCE) return; // w0 separators / degenerate arcs
    if (el.kind === 'arc') push(idx, 'arc', el.angle, el.radius);
    else push(idx, 'bend', el.angle, record.mandrelDiameter / 2);
  });

  return checks;
}

function angleBetween(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }): number {
  const la = Math.hypot(a.x, a.y, a.z);
  const lb = Math.hypot(b.x, b.y, b.z);
  if (la === 0 || lb === 0) return 0;
  const dot = (a.x * b.x + a.y * b.y + a.z * b.z) / (la * lb);
  return (Math.acos(Math.min(1, Math.max(-1, dot))) * 180) / Math.PI;
}

/**
 * Check D — minimum leg lengths ("Mindestmasse der Schenkellängen") per
 * SSHV/SIA-Richtlinie Betonstahlverarbeitung, 1. Auflage 2025, Ziff. 3.2,
 * Tabelle 1 (reinforcement bent with d3):
 *   Ø 6–16  (d3 = 4Ø):  Mittelschenkel A >= 10*Ø, Anfangs-/Endschenkel B >= 8*Ø
 *   Ø 18–40 (d3 = 7Ø):  A >= 14*Ø, B >= 12*Ø
 *
 * Legs adjacent to a d1-type bend (mandrel >= 15*Ø) follow Tabelle 2 with
 * shape-dependent values; those legs are skipped here to avoid false alarms.
 * Producibility hint, not a norm requirement — reported as info.
 */
export interface LegCheck {
  /** Index into record.geometry, or leg index for BF3D. */
  elementIndex: number;
  length: number;
  minLength: number;
  place: 'Anfangs-/Endschenkel' | 'Mittelschenkel';
  status: 'ok' | 'short';
}

export function checkMinLegLengths(record: AbsRecord): LegCheck[] {
  const diameter = checkDiameter(record);
  if (!diameter) return [];
  const aMin = (diameter <= 16 ? 10 : 14) * diameter;
  const bMin = (diameter <= 16 ? 8 : 12) * diameter;
  const d1Threshold = CONCRETE_MANDREL_FACTOR * diameter;

  interface Leg {
    elementIndex: number;
    length: number;
    bendBefore?: number; // effective mandrel of the nearest real bend before/after
    bendAfter?: number;
  }
  const legs: Leg[] = [];

  if (record.format === 'BF3D') {
    const s = record.mandrelDiameter;
    record.geometry3d.forEach((v, i) => {
      const len = Math.hypot(v.x, v.y, v.z);
      legs.push({
        elementIndex: i,
        length: Math.round(len),
        bendBefore: i > 0 ? s : undefined,
        bendAfter: i < record.geometry3d.length - 1 ? s : undefined,
      });
    });
  } else {
    const els = record.geometry;
    const realBendMandrel = (from: number, step: -1 | 1): number | undefined => {
      for (let j = from; j >= 0 && j < els.length; j += step) {
        const el = els[j];
        if (el.kind === 'leg') return undefined;
        if (Math.abs(el.angle) <= ANGLE_TOLERANCE) continue;
        return el.kind === 'arc' ? 2 * el.radius : record.mandrelDiameter;
      }
      return undefined;
    };
    els.forEach((el, i) => {
      if (el.kind !== 'leg') return;
      legs.push({
        elementIndex: i,
        length: el.length,
        bendBefore: realBendMandrel(i - 1, -1),
        bendAfter: realBendMandrel(i + 1, 1),
      });
    });
  }

  const checks: LegCheck[] = [];
  legs.forEach((leg, legIdx) => {
    if (leg.bendBefore === undefined && leg.bendAfter === undefined) return; // straight bar / free leg
    const adjacent = [leg.bendBefore, leg.bendAfter].filter((m): m is number => m !== undefined);
    if (adjacent.some((m) => m >= d1Threshold)) return; // d1 table (Tabelle 2) not modeled
    const isEnd = legIdx === 0 || legIdx === legs.length - 1;
    const minLength = isEnd ? bMin : aMin;
    checks.push({
      elementIndex: leg.elementIndex,
      length: leg.length,
      minLength,
      place: isEnd ? 'Anfangs-/Endschenkel' : 'Mittelschenkel',
      status: leg.length >= minLength ? 'ok' : 'short',
    });
  });
  return checks;
}

/**
 * Check B — plausibility of the declared weight ('e' field) against the
 * nominal mass (rho = 7850 kg/m3, Nennmasse gemäss SIA 262 / EN 10080).
 * Bars: from diameter and total length. Mats: from the X/Y/E bar blocks.
 * Catches records whose 'd'/'l'/'e' fields are inconsistent.
 */
export const STEEL_DENSITY_KG_M3 = 7850;
export const WEIGHT_TOLERANCE_REL = 0.02;

export function kgPerMeter(diameter: number): number {
  return (Math.PI / 4) * (diameter / 1000) ** 2 * STEEL_DENSITY_KG_M3;
}

export interface WeightCheck {
  expectedKg: number;
  declaredKg: number;
  deviationRel: number;
  status: 'ok' | 'fail' | 'na';
}

export function checkWeight(record: AbsRecord): WeightCheck {
  const declaredKg = record.weightPerBar ?? NaN;

  let expectedKg: number;
  if (record.format === 'BFMA') {
    if (record.matBars.length === 0) {
      // Stock mat (Lagermatte): weight comes from the mat catalog, not computable.
      return { expectedKg: NaN, declaredKg, deviationRel: 0, status: 'na' };
    }
    expectedKg = 0;
    for (const block of record.matBars) {
      if (Number.isNaN(block.diameter)) continue;
      const units = 1 + block.spacings.length;
      const lengthPerUnitM = block.length.reduce((sum, l) => sum + l, 0) / 1000;
      expectedKg += units * lengthPerUnitM * kgPerMeter(block.diameter);
    }
  } else {
    expectedKg = (record.totalLength / 1000) * kgPerMeter(record.diameter);
  }

  if (record.weightPerBar === undefined) {
    return { expectedKg, declaredKg, deviationRel: 0, status: 'na' };
  }
  const deviationRel = expectedKg > 0 ? (declaredKg - expectedKg) / expectedKg : 0;
  // 0.005 kg absolute floor so gram-rounding of very light bars never trips the check.
  const tolerance = Math.max(WEIGHT_TOLERANCE_REL * expectedKg, 0.005);
  return {
    expectedKg,
    declaredKg,
    deviationRel,
    status: Math.abs(declaredKg - expectedKg) <= tolerance ? 'ok' : 'fail',
  };
}
