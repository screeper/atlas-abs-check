import type { AbsRecord, ParseError } from './types';
import type { OverallSummary } from './summary';
import { checkRecord } from './sia';
import { drawGeometrySvg } from './geometry-svg';

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  children: (Node | string)[] = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else node.setAttribute(k, v);
  }
  for (const child of children) {
    node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

function fmt(n: number, digits = 2): string {
  return n.toLocaleString('de-CH', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function renderErrors(errors: ParseError[], container: HTMLElement): void {
  container.innerHTML = '';
  if (errors.length === 0) {
    container.hidden = true;
    return;
  }
  container.hidden = false;
  container.appendChild(el('h2', {}, [`${errors.length} Zeile(n) konnten nicht gelesen werden`]));
  const list = el('ul', { class: 'error-list' });
  for (const e of errors) {
    list.appendChild(el('li', {}, [`Zeile ${e.lineNumber}: ${e.message}`]));
  }
  container.appendChild(list);
}

export function renderSummary(summary: OverallSummary, container: HTMLElement): void {
  container.innerHTML = '';
  container.hidden = false;

  const overview = el('div', { class: 'overview' }, [
    el('div', { class: 'stat' }, [
      el('span', { class: 'stat-value' }, [fmt(summary.totalWeightKg)]),
      el('span', { class: 'stat-label' }, ['Gesamtgewicht [kg]']),
    ]),
    el('div', { class: 'stat' }, [
      el('span', { class: 'stat-value' }, [String(summary.totalPositions)]),
      el('span', { class: 'stat-label' }, ['Anzahl Positionen']),
    ]),
  ]);
  container.appendChild(overview);

  const note = el('p', { class: 'hint' }, [
    'Vergleichen Sie diese Werte mit dem "Gesamttotal", "Anzahl Positionen" und der ' +
      'Tabelle nach Durchmesser in der Stabliste (PDF).',
  ]);
  container.appendChild(note);

  const table = el('table', { class: 'data-table' });
  table.appendChild(
    el('thead', {}, [
      el('tr', {}, [
        el('th', {}, ['⌀ [mm]']),
        el('th', {}, ['Anzahl Stäbe']),
        el('th', {}, ['Gesamtlänge [m]']),
        el('th', {}, ['Gesamtgewicht [kg]']),
        el('th', {}, ['Positionen']),
      ]),
    ]),
  );
  const tbody = el('tbody');
  for (const d of summary.byDiameter) {
    tbody.appendChild(
      el('tr', {}, [
        el('td', {}, [String(d.diameter)]),
        el('td', {}, [String(d.barCount)]),
        el('td', {}, [fmt(d.totalLengthM)]),
        el('td', {}, [fmt(d.totalWeightKg)]),
        el('td', {}, [String(d.positionCount)]),
      ]),
    );
  }
  table.appendChild(tbody);
  container.appendChild(table);
}

function geometrySummaryText(record: AbsRecord): string {
  if (record.geometry.length === 0) return 'gerade / Coil';
  const angles = record.geometry
    .map((s) => s.bendAfter)
    .filter((b): b is NonNullable<typeof b> => !!b)
    .map((b) => `${b.angle}°`);
  return `${record.geometry.length} Segmente (${angles.join(', ')})`;
}

export function renderPositionsTable(
  records: AbsRecord[],
  container: HTMLElement,
  onSelect: (record: AbsRecord) => void,
): void {
  container.innerHTML = '';
  container.hidden = false;

  const table = el('table', { class: 'data-table positions-table' });
  table.appendChild(
    el('thead', {}, [
      el('tr', {}, [
        el('th', {}, ['Pos.']),
        el('th', {}, ['⌀ [mm]']),
        el('th', {}, ['Länge [mm]']),
        el('th', {}, ['Anzahl']),
        el('th', {}, ['Gewicht/Stab [kg]']),
        el('th', {}, ['Gesamtgewicht [kg]']),
        el('th', {}, ['Dorn ⌀ s [mm]']),
        el('th', {}, ['Geometrie']),
        el('th', {}, ['Status']),
        el('th', {}, ['15d Hinweis']),
      ]),
    ]),
  );

  const tbody = el('tbody');
  for (const r of records) {
    const checks = checkRecord(r);
    const hasFail = checks.some((c) => c.steelStatus === 'fail');
    const hasConcreteFail = checks.some((c) => c.concreteStatus === 'fail');
    const hasNonStandard = checks.some((c) => c.nonStandardAngle);

    const statusBadge = el('span', { class: `badge ${hasFail ? 'badge-fail' : 'badge-ok'}` }, [
      hasFail ? 'FAIL' : 'OK',
    ]);
    if (hasNonStandard) {
      statusBadge.appendChild(el('span', { class: 'badge badge-info', title: 'Nicht-Standard-Winkel' }, ['∠']));
    }

    const concreteCell = hasConcreteFail
      ? el('span', { class: 'badge badge-info' }, ['15d'])
      : document.createTextNode('');

    const row = el('tr', { class: 'clickable-row' }, [
      el('td', {}, [r.position]),
      el('td', {}, [String(r.diameter)]),
      el('td', {}, [String(r.totalLength)]),
      el('td', {}, [String(r.quantity)]),
      el('td', {}, [fmt(r.weightPerBar, 3)]),
      el('td', {}, [fmt(r.weightPerBar * r.quantity)]),
      el('td', {}, [String(r.mandrelDiameter)]),
      el('td', {}, [geometrySummaryText(r)]),
      el('td', {}, [statusBadge]),
      el('td', {}, [concreteCell]),
    ]);
    row.addEventListener('click', () => onSelect(r));
    tbody.appendChild(row);
  }
  table.appendChild(tbody);
  container.appendChild(table);
}

export function renderDetail(record: AbsRecord, container: HTMLElement, titleEl: HTMLElement): void {
  container.innerHTML = '';
  container.hidden = false;
  titleEl.hidden = false;
  titleEl.textContent = `Position ${record.position}`;

  const checks = checkRecord(record);
  const checkBySegment = new Map(checks.map((c) => [c.segmentIndex, c]));

  container.appendChild(drawGeometrySvg(record, checks));

  if (record.geometry.length > 0) {
    const table = el('table', { class: 'data-table' });
    table.appendChild(
      el('thead', {}, [
        el('tr', {}, [
          el('th', {}, ['Segment']),
          el('th', {}, ['Länge [mm]']),
          el('th', {}, ['Biegewinkel']),
          el('th', {}, ['Radius (effektiv) [mm]']),
          el('th', {}, ['4d/7d (Stahl)']),
          el('th', {}, ['15d (Beton, Hinweis)']),
        ]),
      ]),
    );
    const tbody = el('tbody');
    record.geometry.forEach((seg, idx) => {
      const check = checkBySegment.get(idx);
      tbody.appendChild(
        el('tr', {}, [
          el('td', {}, [String(idx + 1)]),
          el('td', {}, [String(seg.length)]),
          el('td', {}, [seg.bendAfter ? `${seg.bendAfter.angle}°` : '–']),
          el('td', {}, [check ? String(check.effectiveRadius) : '–']),
          el('td', {}, [check ? badgeFor(check.steelStatus) : '–']),
          el('td', {}, [check ? badgeFor(check.concreteStatus, true) : '–']),
        ]),
      );
    });
    table.appendChild(tbody);
    container.appendChild(table);
  }

  const notes: string[] = [];
  for (const c of checks) {
    if (c.steelStatus === 'fail') {
      notes.push(
        `Segment ${c.segmentIndex + 1}: Dornendurchmesser s=${c.mandrelDiameter}mm < erforderlich ` +
          `${c.minMandrelSteel}mm (4d/7d-Regel für ⌀${record.diameter}mm).`,
      );
    }
    if (c.concreteStatus === 'fail') {
      notes.push(
        `Segment ${c.segmentIndex + 1}: Dornendurchmesser s=${c.mandrelDiameter}mm < 15·d=${c.minMandrelConcrete}mm ` +
          `(SIA 262 Betonversagen-Kriterium für Abbiegungen — Anwendungsbedingungen prüfen).`,
      );
    }
    if (c.nonStandardAngle) {
      notes.push(`Segment ${c.segmentIndex + 1}: Nicht-Standard-Biegewinkel ${c.angle}°.`);
    }
  }

  if (notes.length > 0) {
    container.appendChild(el('h3', {}, ['Hinweise']));
    const list = el('ul', { class: 'note-list' });
    for (const n of notes) list.appendChild(el('li', {}, [n]));
    container.appendChild(list);
  }
}

function badgeFor(status: 'ok' | 'fail', infoOnly = false): HTMLElement {
  if (status === 'ok') return el('span', { class: 'badge badge-ok' }, ['OK']);
  return el('span', { class: `badge ${infoOnly ? 'badge-info' : 'badge-fail'}` }, ['FAIL']);
}
