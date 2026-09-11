/**
 * One element of a BF2D geometry block (BVBS-Richtlinie 3.1, Geometrieblock).
 *
 * The grammar distinguishes (see spec p. 9 "Definition der Teillängen"):
 *  - 'leg':  straight leg ('l'), dimensioned per DIN EN ISO 3766 (Aussenmasse).
 *  - 'bend': corner bend ('w' without preceding 'r') using the header mandrel 's'.
 *            w0 entries (explicit "no bend" separators / terminator) are kept
 *            but treated as no-ops by checks and rendering.
 *  - 'arc':  radially bent leg ('r' + 'w'): a curved leg with inner radius r
 *            and opening angle w. Its length is NOT included in adjacent legs.
 */
export type GeometryElement =
  | { kind: 'leg'; length: number }
  | { kind: 'bend'; angle: number }
  | { kind: 'arc'; angle: number; radius: number };

/** Axis-delta of one leg of a BF3D bar (Achsmasse, right-handed coordinates). */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** One X/Y/E bar block of a BFMA mat (Stabblock). */
export interface MatBarBlock {
  /** X = bars along the x axis, Y = along y, E = inclined (angle in `angle`). */
  direction: 'X' | 'Y' | 'E';
  /** Bar diameter in mm. */
  diameter: number;
  /** True for double bars ('d' suffix, e.g. "Yd6d"). */
  double: boolean;
  /** Bar start coordinates in mm; double bars may carry two values each. */
  x: number[];
  y: number[];
  /** Bar length(s) in mm. */
  length: number[];
  /** Expanded spacing list in mm (one entry per additional bar). */
  spacings: number[];
  /** Angle to the x axis, only for E blocks. */
  angle?: number;
  /** Z position (laying order), optional. */
  z?: number;
}

export type AbsFormat = 'BF2D' | 'BF3D' | 'BFMA';

export interface AbsRecord {
  /** Record type marker. */
  format: AbsFormat;
  /** 'j' sub-field of the header block: project number (optional). */
  projectNumber: string;
  /** 'r' field: schedule number of the associated drawing. */
  drawingNumber: string;
  /** 'i' field: revision of the associated drawing (often empty). */
  revision: string;
  /** 'p' field: bar mark / position. */
  position: string;
  /** 'l' field: bar length / mat length in mm (Verkaufslänge = sum of leg dims). */
  totalLength: number;
  /** 'n' field: quantity of identical bars/mats. */
  quantity: number;
  /** 'e' field: weight per bar/mat in kg; undefined if not supplied. */
  weightPerBar?: number;
  /** 'd' field: steel diameter in mm (BF2D/BF3D; per-bar for BFMA). */
  diameter: number;
  /** 'g' field: steel grade, e.g. "500S" (sample data uses "SIA"). */
  steelGrade: string;
  /** 's' field: diameter of mandrel in mm. */
  mandrelDiameter: number;
  /** 'm' field: mat type, e.g. "Q257" (BFMA only). */
  matType?: string;
  /** 'b' field: mat width in mm (BFMA only). */
  matWidth?: number;
  /** BFMA bent mats: which bars are bent ('Gx' → X bars, 'Gy' → Y bars). */
  bentDirection?: 'X' | 'Y';
  /** BF2D geometry elements (also used for the bending profile of bent mats). */
  geometry: GeometryElement[];
  /** BF3D axis deltas, one per leg. */
  geometry3d: Vec3[];
  /** BFMA bar blocks. */
  matBars: MatBarBlock[];
  /** 'C' field: trailing check code. */
  checkCode: number;
  /** Original source line, for debugging. */
  raw: string;
  /** 1-based line number in the source file. */
  lineNumber: number;
}

export interface ParseError {
  lineNumber: number;
  message: string;
  raw: string;
}

export interface ParseResult {
  records: AbsRecord[];
  errors: ParseError[];
}
