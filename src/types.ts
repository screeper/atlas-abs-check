export interface Bend {
  /** Bend angle in degrees (can be negative or decimal). */
  angle: number;
  /** Explicit bend radius in mm, if specified ('r' precedes this 'w' in the BVBS geometry block). */
  radius?: number;
}

export interface GeometrySegment {
  /** Straight leg length in mm. */
  length: number;
  /** Bend following this leg, if any (the last leg may end with a trailing w0 or no bend at all). */
  bendAfter?: Bend;
}

export interface AbsRecord {
  /** Format marker, always "BF2D". */
  format: string;
  /** 'j' sub-field of the header block: project number (optional). */
  projectNumber: string;
  /** 'r' field: schedule number of the associated drawing. */
  drawingNumber: string;
  /** 'i' field: revision of the associated drawing (often empty). */
  revision: string;
  /** 'p' field: bar mark / position. */
  position: string;
  /** 'l' field: bar length in mm. */
  totalLength: number;
  /** 'n' field: quantity of identical bars. */
  quantity: number;
  /** 'e' field: weight per bar in kg. */
  weightPerBar: number;
  /** 'd' field: steel diameter in mm. */
  diameter: number;
  /** 'g' field: steel grade, e.g. "500S" (sample data uses "SIA"). */
  steelGrade: string;
  /** 's' field: diameter of mandrel in mm. */
  mandrelDiameter: number;
  /** Geometry segments parsed from the 'G' block; empty for uncut/straight coils with no 'G' block. */
  geometry: GeometrySegment[];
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
