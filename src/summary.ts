import type { AbsRecord } from './types';

export interface DiameterSummary {
  diameter: number;
  barCount: number;
  totalLengthM: number;
  totalWeightKg: number;
  positionCount: number;
}

export interface OverallSummary {
  totalWeightKg: number;
  totalPositions: number;
  byDiameter: DiameterSummary[];
}

export function buildSummary(records: AbsRecord[]): OverallSummary {
  const map = new Map<number, DiameterSummary>();
  let totalWeightKg = 0;

  for (const r of records) {
    const weight = r.weightPerBar * r.quantity;
    totalWeightKg += weight;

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

  return {
    totalWeightKg,
    totalPositions: records.length,
    byDiameter: [...map.values()].sort((a, b) => a.diameter - b.diameter),
  };
}
