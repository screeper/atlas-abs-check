import type { AbsRecord, GeometrySegment, ParseError, ParseResult } from './types';

/**
 * Parses geometry tokens (between the 'G' and 'C' fields) into segments.
 *
 * BVBS grammar: l (r? w l)* (r? w)?
 * 'l' = leg length, 'w' = angle of the following bend, 'r' = radius of that bend
 * (radius is always specified BEFORE the angle it belongs to).
 */
function parseGeometry(tokens: string[]): GeometrySegment[] {
  const segments: GeometrySegment[] = [];
  let current: GeometrySegment | null = null;
  let pendingRadius: number | undefined;

  for (const tok of tokens) {
    const prefix = tok[0];
    const value = parseFloat(tok.slice(1));
    if (prefix === 'l') {
      if (current) segments.push(current);
      current = { length: value };
    } else if (prefix === 'r') {
      pendingRadius = value;
    } else if (prefix === 'w') {
      if (current) {
        current.bendAfter = { angle: value, radius: pendingRadius };
      }
      pendingRadius = undefined;
    }
  }
  if (current) segments.push(current);
  return segments;
}

/**
 * Parses a BVBS BF2D bending-schedule file (one record per line, '@'-delimited fields).
 */
export function parseAbsFile(content: string): ParseResult {
  const records: AbsRecord[] = [];
  const errors: ParseError[] = [];

  const lines = content.split('\n').map((l) => l.trim()).filter((l) => l.length > 0);

  lines.forEach((raw, idx) => {
    const lineNumber = idx + 1;
    const tokens = raw.replace(/@$/, '').split('@');

    if (tokens[0] !== 'BF2D') {
      errors.push({ lineNumber, message: `Expected "BF2D" record marker, got "${tokens[0]}"`, raw });
      return;
    }

    const record: Partial<AbsRecord> = {
      format: tokens[0],
      projectNumber: '',
      drawingNumber: '',
      revision: '',
      position: '',
      steelGrade: '',
      geometry: [],
      raw,
      lineNumber,
    };

    for (let i = 1; i < tokens.length; i++) {
      const tok = tokens[i];
      const prefix = tok[0];
      const rest = tok.slice(1);

      switch (prefix) {
        case 'H':
          record.projectNumber = rest;
          break;
        case 'r':
          record.drawingNumber = rest;
          break;
        case 'i':
          record.revision = rest;
          break;
        case 'p':
          record.position = rest;
          break;
        case 'l':
          record.totalLength = parseFloat(rest);
          break;
        case 'n':
          record.quantity = parseInt(rest, 10);
          break;
        case 'e':
          record.weightPerBar = parseFloat(rest);
          break;
        case 'd':
          record.diameter = parseFloat(rest);
          break;
        case 'g':
          record.steelGrade = rest;
          break;
        case 's':
          record.mandrelDiameter = parseFloat(rest);
          break;
        case 'v':
          // Designer field, not currently used.
          break;
        case 'G': {
          // The remainder of this token is the first geometry token; consume
          // subsequent tokens until (and excluding) the trailing 'C' token.
          const geomTokens: string[] = [];
          if (rest.length > 0) geomTokens.push(rest);
          let j = i + 1;
          for (; j < tokens.length; j++) {
            if (tokens[j][0] === 'C') break;
            geomTokens.push(tokens[j]);
          }
          record.geometry = parseGeometry(geomTokens);
          i = j - 1;
          break;
        }
        case 'C':
          record.checkCode = parseInt(rest, 10);
          break;
        default:
          // Unknown field, ignore.
          break;
      }
    }

    const numericFields: Array<[keyof AbsRecord, string]> = [
      ['position', 'position (p)'],
      ['totalLength', 'length (l)'],
      ['quantity', 'quantity (n)'],
      ['weightPerBar', 'weight (e)'],
      ['diameter', 'diameter (d)'],
      ['mandrelDiameter', 'mandrel diameter (s)'],
    ];

    let invalid: string | null = null;
    for (const [field, label] of numericFields) {
      const value = record[field];
      if (field === 'position') {
        if (!value) invalid = label;
      } else if (typeof value !== 'number' || Number.isNaN(value)) {
        invalid = label;
      }
      if (invalid) break;
    }

    if (invalid) {
      errors.push({ lineNumber, message: `Missing or invalid ${invalid}`, raw });
      return;
    }

    records.push(record as AbsRecord);
  });

  return { records, errors };
}
