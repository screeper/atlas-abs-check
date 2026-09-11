import type {
  AbsFormat,
  AbsRecord,
  GeometryElement,
  MatBarBlock,
  ParseError,
  ParseResult,
  Vec3,
} from './types';

const SUPPORTED_FORMATS: AbsFormat[] = ['BF2D', 'BF3D', 'BFMA'];

/**
 * Parses BF2D geometry tokens into elements (BVBS-Richtlinie 3.1 Geometrieblock).
 *
 * Grammar: 'l' = straight leg, 'w' = angle. A 'w' directly preceded by an 'r'
 * forms a radially bent leg (arc with inner radius r and opening angle w); a
 * 'w' on its own is a corner bend using the header mandrel. This keeps chains
 * like "l400@w45@r400@w90@w45@l400" (bend, arc, bend — spec example 5) intact.
 */
class Geometry2dBuilder {
  readonly elements: GeometryElement[] = [];
  private pendingRadius: number | null = null;

  add(prefix: string, value: number): void {
    if (prefix === 'l') {
      this.elements.push({ kind: 'leg', length: value });
    } else if (prefix === 'r') {
      this.pendingRadius = value;
    } else if (prefix === 'w') {
      if (this.pendingRadius !== null) {
        this.elements.push({ kind: 'arc', angle: value, radius: this.pendingRadius });
        this.pendingRadius = null;
      } else {
        this.elements.push({ kind: 'bend', angle: value });
      }
    }
    // 'c' (last length of staggered reinforcement) is ignored.
  }
}

/** Collects BF3D axis deltas; a component key restarting the x→y→z order opens a new vector. */
class Geometry3dBuilder {
  readonly vectors: Vec3[] = [];
  private current: Partial<Vec3> = {};

  private static order: Record<string, number> = { x: 0, y: 1, z: 2 };

  add(prefix: string, value: number): void {
    const ord = Geometry3dBuilder.order[prefix];
    if (ord === undefined) return;
    const keys = Object.keys(this.current);
    const lastOrd = keys.length > 0 ? Math.max(...keys.map((k) => Geometry3dBuilder.order[k])) : -1;
    if (ord <= lastOrd) this.flush();
    this.current[prefix as keyof Vec3] = value;
  }

  flush(): void {
    if (Object.keys(this.current).length > 0) {
      this.vectors.push({ x: this.current.x ?? 0, y: this.current.y ?? 0, z: this.current.z ?? 0 });
      this.current = {};
    }
  }
}

/** Splits "175;175" into [175, 175]. */
function parsePair(raw: string): number[] {
  return raw
    .split(';')
    .filter((s) => s.length > 0)
    .map((s) => parseFloat(s));
}

/** Expands "25,1;250,9" into [25, 250×9] (mm,count pairs, count defaults to 1). */
function parseSpacings(raw: string): number[] {
  const out: number[] = [];
  for (const part of raw.split(';')) {
    if (!part) continue;
    const [mm, count] = part.split(',');
    const value = parseFloat(mm);
    const n = count !== undefined ? parseInt(count, 10) : 1;
    if (Number.isNaN(value) || Number.isNaN(n)) continue;
    for (let i = 0; i < n; i++) out.push(value);
  }
  return out;
}

/**
 * Parses a BVBS bending-schedule file (one record per line, '@'-delimited
 * fields). Supports BF2D, BF3D and BFMA records.
 */
export function parseAbsFile(content: string): ParseResult {
  const records: AbsRecord[] = [];
  const errors: ParseError[] = [];

  const lines = content.split('\n').map((l) => l.trim()).filter((l) => l.length > 0);

  lines.forEach((raw, idx) => {
    const lineNumber = idx + 1;
    const tokens = raw.replace(/@$/, '').split('@');
    const format = tokens[0] as AbsFormat;

    if (!SUPPORTED_FORMATS.includes(format)) {
      errors.push({
        lineNumber,
        message: `Satztyp "${tokens[0]}" wird nicht unterstützt (unterstützt: ${SUPPORTED_FORMATS.join(', ')})`,
        raw,
      });
      return;
    }

    const record: Partial<AbsRecord> & { geometry: GeometryElement[]; geometry3d: Vec3[]; matBars: MatBarBlock[] } = {
      format,
      projectNumber: '',
      drawingNumber: '',
      revision: '',
      position: '',
      steelGrade: '',
      geometry: [],
      geometry3d: [],
      matBars: [],
      raw,
      lineNumber,
    };

    type Mode = 'header' | 'geom2d' | 'geom3d' | 'barblock' | 'skip';
    let mode: Mode = 'header';
    let geom2d: Geometry2dBuilder | null = null;
    let geom3d: Geometry3dBuilder | null = null;
    let barBlock: MatBarBlock | null = null;

    const finishBlocks = (): void => {
      if (geom3d) geom3d.flush();
    };

    for (let i = 1; i < tokens.length; i++) {
      const tok = tokens[i];
      if (tok.length === 0) continue;
      const prefix = tok[0];
      const rest = tok.slice(1);

      // Block starts (uppercase identifiers) switch the mode.
      if (prefix >= 'A' && prefix <= 'Z') {
        switch (prefix) {
          case 'H':
            mode = 'header';
            // 'Hj...' carries the project number in the 'j' sub-field.
            record.projectNumber = rest.startsWith('j') ? rest.slice(1) : rest;
            continue;
          case 'G': {
            // BFMA bent mats use 'Gx'/'Gy' to say which bars are bent.
            let geomRest = rest;
            if (format === 'BFMA' && (geomRest[0] === 'x' || geomRest[0] === 'y') && !/^\d/.test(geomRest[1] ?? '')) {
              record.bentDirection = geomRest[0].toUpperCase() as 'X' | 'Y';
              geomRest = geomRest.slice(1);
            }
            if (format === 'BF3D') {
              mode = 'geom3d';
              geom3d = new Geometry3dBuilder();
            } else {
              mode = 'geom2d';
              geom2d = new Geometry2dBuilder();
            }
            // The remainder of the 'G' token is already the first geometry token.
            if (geomRest.length > 0) {
              const p = geomRest[0];
              const v = parseFloat(geomRest.slice(1));
              if (mode === 'geom3d') geom3d!.add(p, v);
              else geom2d!.add(p, v);
            }
            continue;
          }
          case 'X':
          case 'Y':
          case 'E': {
            mode = 'barblock';
            const m = /^d([\d.]+)(d?)$/.exec(rest);
            barBlock = {
              direction: prefix,
              diameter: m ? parseFloat(m[1]) : NaN,
              double: m ? m[2] === 'd' : false,
              x: [0],
              y: [0],
              length: [0],
              spacings: [],
            };
            record.matBars.push(barBlock);
            continue;
          }
          case 'C':
            record.checkCode = parseInt(rest, 10);
            mode = 'skip';
            continue;
          case 'M': // Muffenblock
          case 'A': // Abstandhalterblock
          case 'P': // Privatblock
            mode = 'skip';
            continue;
          default:
            mode = 'skip';
            continue;
        }
      }

      // Lowercase tokens: meaning depends on the current block.
      if (mode === 'geom2d') {
        geom2d!.add(prefix, parseFloat(rest));
        continue;
      }
      if (mode === 'geom3d') {
        geom3d!.add(prefix, parseFloat(rest));
        continue;
      }
      if (mode === 'barblock' && barBlock) {
        switch (prefix) {
          case 'x': barBlock.x = parsePair(rest); break;
          case 'y': barBlock.y = parsePair(rest); break;
          case 'l': barBlock.length = parsePair(rest); break;
          case 'e': barBlock.spacings = parseSpacings(rest); break;
          case 'w': barBlock.angle = parseFloat(rest); break;
          case 'z': barBlock.z = parseFloat(rest); break;
          default: break;
        }
        continue;
      }
      if (mode === 'skip') continue;

      // Header fields.
      switch (prefix) {
        case 'r': record.drawingNumber = rest; break;
        case 'i': record.revision = rest; break;
        case 'p': record.position = rest; break;
        case 'l': record.totalLength = parseFloat(rest); break;
        case 'n': record.quantity = parseInt(rest, 10); break;
        case 'e': record.weightPerBar = rest.length > 0 ? parseFloat(rest) : undefined; break;
        case 'd': record.diameter = parseFloat(rest); break;
        case 'g': record.steelGrade = rest; break;
        case 's': record.mandrelDiameter = parseFloat(rest); break;
        case 'm': record.matType = rest; break;
        case 'b': record.matWidth = parseFloat(rest); break;
        case 'v': // Verfasser — unused.
        case 'a': // Lage — unused.
        case 't': // Delta l gestaffelte Bewehrung — unused.
        case 'c': // Staffelgruppe — unused.
          break;
        default:
          break;
      }
    }

    finishBlocks();
    record.geometry = geom2d?.elements ?? [];
    record.geometry3d = geom3d?.vectors ?? [];

    // Validation.
    const problems: string[] = [];
    if (!record.position) problems.push('Position (p)');
    if (typeof record.totalLength !== 'number' || Number.isNaN(record.totalLength)) problems.push('Länge (l)');
    if (typeof record.quantity !== 'number' || Number.isNaN(record.quantity)) problems.push('Anzahl (n)');
    if (record.weightPerBar !== undefined && Number.isNaN(record.weightPerBar)) problems.push('Gewicht (e)');
    if (format !== 'BFMA') {
      if (typeof record.diameter !== 'number' || Number.isNaN(record.diameter)) problems.push('Durchmesser (d)');
      if (typeof record.mandrelDiameter !== 'number' || Number.isNaN(record.mandrelDiameter)) {
        problems.push('Biegerollendurchmesser (s)');
      }
    } else {
      record.diameter ??= 0;
      record.mandrelDiameter ??= 0;
    }

    if (problems.length > 0) {
      errors.push({ lineNumber, message: `Fehlende/ungültige Felder: ${problems.join(', ')}`, raw });
      return;
    }

    records.push(record as AbsRecord);
  });

  return { records, errors };
}
