import type { AbsRecord } from './types';
import type { BendCheck } from './sia';
import { isStandardAngle } from './sia';

const SVG_NS = 'http://www.w3.org/2000/svg';
const VIEW_W = 400;
const VIEW_H = 280;
const PADDING = 36;
const MIN_SEG_PX = 14;
const MAX_SEG_PX = 200;

function el<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

interface Point {
  x: number;
  y: number;
}

function statusColor(status: BendCheck['steelStatus']): string {
  return status === 'ok' ? '#2e7d32' : '#c62828';
}

/**
 * Renders a schematic SVG sketch of a bar's bent shape. Lengths are not strictly
 * to scale: very short segments are floored to a minimum size, very long
 * segments are capped and marked with a "break" so the overall sketch stays
 * compact, with true lengths always labeled.
 */
export function drawGeometrySvg(record: AbsRecord, checks: BendCheck[]): SVGSVGElement {
  const svg = el('svg', {
    viewBox: `0 0 ${VIEW_W} ${VIEW_H}`,
    class: 'geometry-svg',
  });

  if (record.geometry.length === 0) {
    const text = el('text', { x: VIEW_W / 2, y: VIEW_H / 2, 'text-anchor': 'middle', class: 'geom-placeholder' });
    text.textContent = `${(record.totalLength / 1000).toFixed(1)} m — gerade Stange / Coil (keine Biegegeometrie)`;
    svg.appendChild(text);
    return svg;
  }

  // Pass 1: rough scale estimate from raw mm lengths.
  let heading = 0;
  let pos: Point = { x: 0, y: 0 };
  let minX = 0, maxX = 0, minY = 0, maxY = 0;
  for (const seg of record.geometry) {
    const rad = (heading * Math.PI) / 180;
    pos = { x: pos.x + seg.length * Math.cos(rad), y: pos.y + seg.length * Math.sin(rad) };
    minX = Math.min(minX, pos.x);
    maxX = Math.max(maxX, pos.x);
    minY = Math.min(minY, pos.y);
    maxY = Math.max(maxY, pos.y);
    if (seg.bendAfter) heading += seg.bendAfter.angle;
  }
  const bboxW = Math.max(maxX - minX, 1);
  const bboxH = Math.max(maxY - minY, 1);
  const drawW = VIEW_W - 2 * PADDING;
  const drawH = VIEW_H - 2 * PADDING;
  const scale = Math.min(drawW / bboxW, drawH / bboxH);

  // Pass 2: build display segments with clamped pixel lengths.
  interface DisplaySeg {
    from: Point;
    to: Point;
    length: number;
    capped: boolean;
    bendAfter?: typeof record.geometry[number]['bendAfter'];
  }
  const displaySegs: DisplaySeg[] = [];
  heading = 0;
  pos = { x: 0, y: 0 };
  minX = 0; maxX = 0; minY = 0; maxY = 0;
  for (const seg of record.geometry) {
    let pxLength = seg.length * scale;
    let capped = false;
    if (pxLength > MAX_SEG_PX) {
      pxLength = MAX_SEG_PX;
      capped = true;
    } else if (pxLength < MIN_SEG_PX) {
      pxLength = MIN_SEG_PX;
    }
    const rad = (heading * Math.PI) / 180;
    const next = { x: pos.x + pxLength * Math.cos(rad), y: pos.y + pxLength * Math.sin(rad) };
    displaySegs.push({ from: pos, to: next, length: seg.length, capped, bendAfter: seg.bendAfter });
    minX = Math.min(minX, next.x, pos.x);
    maxX = Math.max(maxX, next.x, pos.x);
    minY = Math.min(minY, next.y, pos.y);
    maxY = Math.max(maxY, next.y, pos.y);
    pos = next;
    if (seg.bendAfter) heading += seg.bendAfter.angle;
  }

  // Center the display polyline in the viewBox.
  const offsetX = PADDING - minX + (drawW - (maxX - minX)) / 2;
  const offsetY = PADDING - minY + (drawH - (maxY - minY)) / 2;
  const tx = (p: Point): Point => ({ x: p.x + offsetX, y: p.y + offsetY });

  // Lookup bend checks by segment index for status coloring.
  const checkBySegment = new Map<number, BendCheck>();
  for (const c of checks) checkBySegment.set(c.segmentIndex, c);

  const group = el('g');

  displaySegs.forEach((seg, idx) => {
    const from = tx(seg.from);
    const to = tx(seg.to);
    group.appendChild(
      el('line', { x1: from.x, y1: from.y, x2: to.x, y2: to.y, class: 'geom-line' }),
    );

    // Break mark for capped (truncated) segments.
    if (seg.capped) {
      const mx = (from.x + to.x) / 2;
      const my = (from.y + to.y) / 2;
      const dx = to.x - from.x;
      const dy = to.y - from.y;
      const len = Math.hypot(dx, dy) || 1;
      const ux = dx / len, uy = dy / len;
      // perpendicular
      const px = -uy, py = ux;
      for (const off of [-4, 4]) {
        const cx = mx + ux * off;
        const cy = my + uy * off;
        group.appendChild(
          el('line', {
            x1: cx + px * 6 - ux * 6,
            y1: cy + py * 6 - uy * 6,
            x2: cx - px * 6 + ux * 6,
            y2: cy - py * 6 + uy * 6,
            class: 'geom-break',
          }),
        );
      }
    }

    // Length label near the segment midpoint.
    const mx = (from.x + to.x) / 2;
    const my = (from.y + to.y) / 2;
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const len = Math.hypot(dx, dy) || 1;
    const px = -dy / len, py = dx / len;
    const label = el('text', {
      x: mx + px * 10,
      y: my + py * 10,
      'text-anchor': 'middle',
      class: 'geom-label',
    });
    label.textContent = `${seg.length} mm`;
    group.appendChild(label);

    // Bend marker at the joint between this segment and the next.
    const bend = seg.bendAfter;
    const isLast = idx === displaySegs.length - 1;
    const isTerminalMarker = isLast && Math.abs(bend?.angle ?? 0) <= 0.3 && bend?.radius === undefined;
    if (bend && !isTerminalMarker) {
      const check = checkBySegment.get(idx);
      const color = check ? statusColor(check.steelStatus) : '#888';
      const circle = el('circle', { cx: to.x, cy: to.y, r: 5, class: 'geom-bend', fill: color });
      const title = el('title');
      if (check) {
        title.textContent =
          `Winkel: ${bend.angle}°, Radius: ${check.effectiveRadius}mm, ` +
          `Dorn ⌀ s=${check.mandrelDiameter}mm (min ${check.minMandrelSteel}mm: ` +
          (check.steelStatus === 'ok' ? 'OK)' : 'FEHLER)');
      }
      circle.appendChild(title);
      group.appendChild(circle);

      // Annotate non-standard angles.
      if (!isStandardAngle(bend.angle)) {
        const angleLabel = el('text', {
          x: to.x,
          y: to.y - 10,
          'text-anchor': 'middle',
          class: 'geom-angle-note',
        });
        angleLabel.textContent = `${bend.angle}°`;
        group.appendChild(angleLabel);
      }
    }
  });

  // Mark the start of the bar.
  const start = tx(displaySegs[0].from);
  group.appendChild(el('circle', { cx: start.x, cy: start.y, r: 4, class: 'geom-start' }));

  svg.appendChild(group);
  return svg;
}
