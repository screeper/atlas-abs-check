import type { AbsRecord } from './types';
import { checkRecord } from './sia';

export interface DiameterSummary {
  diameter: number;
  barCount: number;
  totalLengthM: number;
  totalWeightKg: number;
  positionCount: number;
}

export interface GroupSummary {
  totalWeightKg: number;
  totalPositions: number;
  totalBars: number;
  byDiameter: DiameterSummary[];
}

export interface MatTypeSummary {
  matType: string;
  matCount: number;
  totalWeightKg: number;
  positionCount: number;
}

export interface MatGroupSummary {
  totalWeightKg: number;
  totalPositions: number;
  matCount: number;
  byType: MatTypeSummary[];
}

export interface OverallSummary {
  totalWeightKg: number;
  totalPositions: number;
  /** Straight bars without bends: Fixlängen / Lagerlängen. */
  fixed: GroupSummary;
  /** Bars with at least one real bend (Bearbeitungsgrad 1/2/S). */
  bent: GroupSummary;
  /** Mats (BFMA), present only if the file contains any. */
  mats: MatGroupSummary | null;
}

/** "Bearbeitet" = at least one real bend (corner or arc, BF2D or BF3D). */
export function isProcessed(record: AbsRecord): boolean {
  return checkRecord(record).length > 0;
}

function emptyGroup(): GroupSummary {
  return { totalWeightKg: 0, totalPositions: 0, totalBars: 0, byDiameter: [] };
}

function addToGroup(group: GroupSummary, map: Map<number, DiameterSummary>, r: AbsRecord): void {
  const weight = (r.weightPerBar ?? 0) * r.quantity;
  group.totalWeightKg += weight;
  group.totalPositions += 1;
  group.totalBars += r.quantity;

  const entry = map.get(r.diameter) ?? {
    diameter: r.diameter,
    barCount: 0,
    totalLengthM: 0,
    totalWeightKg: 0,
    positionCount: 0,
  };
  entry.barCount += r.quantity;
  entry.totalLengthM += (r.totalLength * r.quantity) / 1000;
  entry.totalWeightKg += weight;
  entry.positionCount += 1;
  map.set(r.diameter, entry);
}

export function buildSummary(records: AbsRecord[]): OverallSummary {
  const fixed = emptyGroup();
  const bent = emptyGroup();
  const fixedMap = new Map<number, DiameterSummary>();
  const bentMap = new Map<number, DiameterSummary>();
  const matTypes = new Map<string, MatTypeSummary>();
  let matWeight = 0;
  let matPositions = 0;
  let matCount = 0;
  let totalWeightKg = 0;

  for (const r of records) {
    const weight = (r.weightPerBar ?? 0) * r.quantity;
    totalWeightKg += weight;

    if (r.format === 'BFMA') {
      matWeight += weight;
      matPositions += 1;
      matCount += r.quantity;
      const key = r.matType ?? '(ohne Typ)';
      const entry = matTypes.get(key) ?? { matType: key, matCount: 0, totalWeightKg: 0, positionCount: 0 };
      entry.matCount += r.quantity;
      entry.totalWeightKg += weight;
      entry.positionCount += 1;
      matTypes.set(key, entry);
      continue;
    }

    if (isProcessed(r)) addToGroup(bent, bentMap, r);
    else addToGroup(fixed, fixedMap, r);
  }

  const sortDiameters = (map: Map<number, DiameterSummary>): DiameterSummary[] =>
    [...map.values()].sort((a, b) => a.diameter - b.diameter);
  fixed.byDiameter = sortDiameters(fixedMap);
  bent.byDiameter = sortDiameters(bentMap);

  return {
    totalWeightKg,
    totalPositions: records.length,
    fixed,
    bent,
    mats:
      matPositions > 0
        ? {
            totalWeightKg: matWeight,
            totalPositions: matPositions,
            matCount,
            byType: [...matTypes.values()].sort((a, b) => a.matType.localeCompare(b.matType)),
          }
        : null,
  };
}
