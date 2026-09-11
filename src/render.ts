import type { AbsRecord, ParseError } from './types';
import type { GroupSummary, OverallSummary } from './summary';
import type { BendCheck, LegCheck, WeightCheck } from './sia';
import { checkMinLegLengths, checkRecord, checkWeight } from './sia';
import { drawGeometrySvg } from './geometry-svg';

// three.js is heavy; load the 3D viewer only when a detail view is first opened.
let bar3dModule: Promise<typeof import('./geometry-3d')> | null = null;
function loadBar3d(): Promise<typeof import('./geometry-3d')> {
  return (bar3dModule ??= import('./geometry-3d'));
}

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

/** Natural sort by position number ("2" < "10", "10.1" < "10.2"). */
export function sortByPosition(records: AbsRecord[]): AbsRecord[] {
  return [...records].sort((a, b) => a.position.localeCompare(b.position, 'de-CH', { numeric: true }));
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

function diameterTable(group: GroupSummary): HTMLElement {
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
  for (const d of group.byDiameter) {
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
  return table;
}

function groupBlock(title: string, group: GroupSummary): HTMLElement {
  const block = el('div', { class: 'summary-group' });
  block.appendChild(el('h3', {}, [title]));
  if (group.totalPositions === 0) {
    block.appendChild(el('p', { class: 'hint' }, ['Keine Positionen.']));
    return block;
  }
  block.appendChild(
    el('p', { class: 'summary-group-stats' }, [
      `${fmt(group.totalWeightKg)} kg · ${group.totalPositions} Position(en) · ${group.totalBars} Stäbe`,
    ]),
  );
  block.appendChild(diameterTable(group));
  return block;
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

  container.appendChild(groupBlock('Fix- und Lagerlängen (gerade Stäbe)', summary.fixed));
  container.appendChild(groupBlock('Bearbeitet (gebogene Stäbe)', summary.bent));

  if (summary.mats) {
    const block = el('div', { class: 'summary-group' });
    block.appendChild(el('h3', {}, ['Matten']));
    block.appendChild(
      el('p', { class: 'summary-group-stats' }, [
        `${fmt(summary.mats.totalWeightKg)} kg · ${summary.mats.totalPositions} Position(en) · ${summary.mats.matCount} Matten`,
      ]),
    );
    const table = el('table', { class: 'data-table' });
    table.appendChild(
      el('thead', {}, [
        el('tr', {}, [
          el('th', {}, ['Mattentyp']),
          el('th', {}, ['Anzahl']),
          el('th', {}, ['Gesamtgewicht [kg]']),
          el('th', {}, ['Positionen']),
        ]),
      ]),
    );
    const tbody = el('tbody');
    for (const t of summary.mats.byType) {
      tbody.appendChild(
        el('tr', {}, [
          el('td', {}, [t.matType]),
          el('td', {}, [String(t.matCount)]),
          el('td', {}, [fmt(t.totalWeightKg)]),
          el('td', {}, [String(t.positionCount)]),
        ]),
      );
    }
    table.appendChild(tbody);
    block.appendChild(table);
    container.appendChild(block);
  }
}

function geometrySummaryText(record: AbsRecord): string {
  if (record.format === 'BFMA') {
    const dims = record.matWidth ? `${record.totalLength}×${record.matWidth}` : `${record.totalLength}`;
    const bent = record.geometry.length > 0 ? ', gebogen' : '';
    return `Matte ${record.matType ?? ''} ${dims}${bent}`.trim();
  }
  if (record.format === 'BF3D') {
    return `räumlich, ${record.geometry3d.length} Schenkel`;
  }
  const legs = record.geometry.filter((g) => g.kind === 'leg').length;
  if (legs === 0) return 'gerade / Coil';
  const angles = checkRecord(record).map((c) => `${c.angle}°`);
  return angles.length === 0 ? `gerade (${legs} Schenkel)` : `${legs} Schenkel (${angles.join(', ')})`;
}

function diameterText(record: AbsRecord): string {
  if (record.format !== 'BFMA') return String(record.diameter);
  const ds = [...new Set(record.matBars.map((b) => `${b.diameter}${b.double ? 'd' : ''}`))];
  return ds.length > 0 ? ds.join('/') : '–';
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
        el('th', {}, ['Gewicht/Stück [kg]']),
        el('th', {}, ['Gesamtgewicht [kg]']),
        el('th', {}, ['Dorn ⌀ s [mm]']),
        el('th', {}, ['Geometrie']),
        el('th', {}, ['Status']),
        el('th', {}, ['Hinweise']),
      ]),
    ]),
  );

  const tbody = el('tbody');
  for (const r of sortByPosition(records)) {
    const checks = checkRecord(r);
    const legChecks = checkMinLegLengths(r);
    const weight = checkWeight(r);
    const hasFail = checks.some((c) => c.steelStatus === 'fail');

    const statusBadge = el('span', { class: `badge ${hasFail ? 'badge-fail' : 'badge-ok'}` }, [
      hasFail ? 'FAIL' : 'OK',
    ]);

    const hints = el('td', { class: 'hints-cell' });
    if (checks.some((c) => c.concreteStatus === 'fail')) {
      hints.appendChild(el('span', { class: 'badge badge-info', title: 'Biegerollen-⌀ < 15·Ø — nur massgebend bei Abbiegungen (d1)' }, ['15·Ø']));
    }
    if (checks.some((c) => c.nonStandardAngle)) {
      hints.appendChild(el('span', { class: 'badge badge-info', title: 'Nicht-Standard-Biegewinkel' }, ['∠']));
    }
    if (legChecks.some((c) => c.status === 'short')) {
      hints.appendChild(el('span', { class: 'badge badge-info', title: 'Schenkellänge unter Mindestmass (SSHV/SIA-Richtlinie 2025)' }, ['Schenkel']));
    }

    const weightCell = el('td', {}, [r.weightPerBar !== undefined ? fmt(r.weightPerBar, 3) : '–']);
    if (weight.status === 'fail') {
      weightCell.appendChild(
        el(
          'span',
          {
            class: 'badge badge-fail',
            title:
              `Gewicht unplausibel: erwartet ${fmt(weight.expectedKg, 3)} kg ` +
              `(Abweichung ${fmt(weight.deviationRel * 100, 1)} %)`,
          },
          ['⚖'],
        ),
      );
    }

    const row = el('tr', { class: 'clickable-row' }, [
      el('td', {}, [r.position]),
      el('td', {}, [diameterText(r)]),
      el('td', {}, [String(r.totalLength)]),
      el('td', {}, [String(r.quantity)]),
      weightCell,
      el('td', {}, [r.weightPerBar !== undefined ? fmt(r.weightPerBar * r.quantity) : '–']),
      el('td', {}, [r.mandrelDiameter ? String(r.mandrelDiameter) : '–']),
      el('td', {}, [geometrySummaryText(r)]),
      el('td', {}, [statusBadge]),
      hints,
    ]);
    row.addEventListener('click', () => onSelect(r));
    tbody.appendChild(row);
  }
  table.appendChild(tbody);
  container.appendChild(table);
}

/** Formats "1, 2, 4" or "1–4" for note aggregation. */
function listOrdinals(ordinals: number[]): string {
  if (ordinals.length > 2) {
    const isRange = ordinals.every((o, i) => i === 0 || o === ordinals[i - 1] + 1);
    if (isRange) return `${ordinals[0]}–${ordinals[ordinals.length - 1]}`;
  }
  return ordinals.join(', ');
}

function buildNotes(record: AbsRecord, checks: BendCheck[], legChecks: LegCheck[], weight: WeightCheck): string[] {
  const notes: string[] = [];

  // Steel-mandrel failures, grouped by identical (effectiveMandrel, minimum).
  const steelGroups = new Map<string, BendCheck[]>();
  for (const c of checks) {
    if (c.steelStatus !== 'fail') continue;
    const key = `${c.effectiveMandrel}|${c.minMandrelSteel}`;
    const group = steelGroups.get(key) ?? [];
    group.push(c);
    steelGroups.set(key, group);
  }
  for (const group of steelGroups.values()) {
    const c = group[0];
    notes.push(
      `Biegestelle(n) ${listOrdinals(group.map((g) => g.ordinal))}: wirksamer Biegerollen-⌀ ${c.effectiveMandrel} mm ` +
        `< erforderlich ${c.minMandrelSteel} mm (SIA 262:2025, Ziff. 5.2.4.1, d3 = 4·d bzw. 7·d).`,
    );
  }

  // 15·Ø concrete hint: one aggregated line.
  const concrete = checks.filter((c) => c.concreteStatus === 'fail');
  if (concrete.length > 0) {
    notes.push(
      `Hinweis: Biegerollen-⌀ < d1 = 15·Ø = ${concrete[0].minMandrelConcrete} mm an Biegestelle(n) ` +
        `${listOrdinals(concrete.map((c) => c.ordinal))} — nur massgebend, falls es sich um Abbiegungen handelt ` +
        `(SIA 262:2025, Betonversagen-Kriterium).`,
    );
  }

  // Non-standard angles: one aggregated line.
  const nonStd = checks.filter((c) => c.nonStandardAngle);
  if (nonStd.length > 0) {
    notes.push(
      `Nicht-Standard-Biegewinkel: ${nonStd.map((c) => `Biegestelle ${c.ordinal} (${c.angle}°)`).join(', ')}.`,
    );
  }

  // Minimum leg lengths: one aggregated line.
  const short = legChecks.filter((c) => c.status === 'short');
  if (short.length > 0) {
    notes.push(
      `Schenkellänge unter Mindestmass (SSHV/SIA-Richtlinie Betonstahlverarbeitung 2025, Ziff. 3.2): ` +
        short.map((c) => `${c.length} mm < ${c.minLength} mm (${c.place})`).join('; ') +
        '.',
    );
  }

  if (weight.status === 'fail') {
    notes.push(
      `Gewicht/Stück ${fmt(weight.declaredKg, 3)} kg weicht von der Nennmasse ${fmt(weight.expectedKg, 3)} kg ` +
        `(ρ = 7850 kg/m³) um ${fmt(weight.deviationRel * 100, 1)} % ab.`,
    );
  }

  if (record.format === 'BFMA' && record.geometry.length > 0) {
    notes.push(
      `Gebogene Matte (${record.bentDirection === 'Y' ? 'Y' : 'X'}-Stäbe gebogen) — die Biegeform wird nicht ` +
        `dargestellt, die Biegestellen-Prüfungen oben gelten für die gebogenen Stäbe.`,
    );
  }

  return notes;
}

function elementTable(record: AbsRecord, checks: BendCheck[], legChecks: LegCheck[]): HTMLElement | null {
  const checkByElement = new Map(checks.map((c) => [c.elementIndex, c]));
  const legByElement = new Map(legChecks.map((c) => [c.elementIndex, c]));

  interface Row {
    label: string;
    value: string;
    mandrel: string;
    steel?: BendCheck['steelStatus'];
    hint: string;
  }
  const rows: Row[] = [];
  let legNo = 0;

  const legRow = (elementIndex: number, length: number): Row => {
    legNo += 1;
    const lc = legByElement.get(elementIndex);
    return {
      label: `Schenkel ${legNo}`,
      value: `${length} mm`,
      mandrel: '–',
      hint: lc && lc.status === 'short' ? `unter Mindestmass ${lc.minLength} mm` : '',
    };
  };
  const bendRow = (check: BendCheck): Row => ({
    label: `Biegestelle ${check.ordinal} (${check.kind === 'arc' ? `Bogen, r=${check.effectiveRadius}` : 'Biegung'})`,
    value: `${check.angle}°${check.nonStandardAngle ? ' ⚠' : ''}`,
    mandrel: String(check.effectiveMandrel),
    steel: check.steelStatus,
    hint: check.concreteStatus === 'fail' ? '< 15·Ø' : '',
  });

  if (record.format === 'BF3D') {
    record.geometry3d.forEach((v, i) => {
      rows.push(legRow(i, Math.round(Math.hypot(v.x, v.y, v.z))));
      const check = checkByElement.get(i);
      if (check) rows.push(bendRow(check));
    });
  } else {
    record.geometry.forEach((elem, i) => {
      if (elem.kind === 'leg') {
        rows.push(legRow(i, elem.length));
      } else {
        const check = checkByElement.get(i);
        if (check) rows.push(bendRow(check));
      }
    });
  }
  if (rows.length === 0) return null;

  const table = el('table', { class: 'data-table' });
  table.appendChild(
    el('thead', {}, [
      el('tr', {}, [
        el('th', {}, ['Element']),
        el('th', {}, ['Mass']),
        el('th', {}, ['Biegerollen-⌀ wirksam [mm]']),
        el('th', {}, ['d3-Prüfung (Stahl)']),
        el('th', {}, ['Hinweis']),
      ]),
    ]),
  );
  const tbody = el('tbody');
  for (const row of rows) {
    tbody.appendChild(
      el('tr', {}, [
        el('td', {}, [row.label]),
        el('td', {}, [row.value]),
        el('td', {}, [row.mandrel]),
        el('td', {}, [row.steel ? badgeFor(row.steel) : '–']),
        el('td', { class: 'hint-col' }, [row.hint]),
      ]),
    );
  }
  table.appendChild(tbody);
  return table;
}

function matBlocksTable(record: AbsRecord): HTMLElement | null {
  if (record.matBars.length === 0) return null;
  const table = el('table', { class: 'data-table' });
  table.appendChild(
    el('thead', {}, [
      el('tr', {}, [
        el('th', {}, ['Richtung']),
        el('th', {}, ['⌀ [mm]']),
        el('th', {}, ['Anzahl']),
        el('th', {}, ['Länge [mm]']),
        el('th', {}, ['Abstände [mm]']),
      ]),
    ]),
  );
  const tbody = el('tbody');
  for (const b of record.matBars) {
    const units = 1 + b.spacings.length;
    const spacingText =
      b.spacings.length === 0
        ? '–'
        : [...new Set(b.spacings)].length === 1
          ? `${b.spacings.length} × ${b.spacings[0]}`
          : b.spacings.join(', ');
    tbody.appendChild(
      el('tr', {}, [
        el('td', {}, [b.direction + (b.angle !== undefined ? ` (${b.angle}°)` : '')]),
        el('td', {}, [`${b.diameter}${b.double ? ' (Doppelstab)' : ''}`]),
        el('td', {}, [String(units)]),
        el('td', {}, [b.length.join(' / ')]),
        el('td', {}, [spacingText]),
      ]),
    );
  }
  table.appendChild(tbody);
  return table;
}

export function renderDetail(record: AbsRecord, container: HTMLElement, titleEl: HTMLElement): void {
  container.innerHTML = '';
  titleEl.textContent = `Position ${record.position}`;

  const checks = checkRecord(record);
  const legChecks = checkMinLegLengths(record);
  const weight = checkWeight(record);

  const meta: string[] = [];
  if (record.format === 'BFMA') {
    meta.push(`Matte ${record.matType ?? ''}`.trim(), `${record.totalLength} × ${record.matWidth ?? '?'} mm`);
  } else {
    meta.push(`⌀ ${record.diameter} mm`, `Dorn s = ${record.mandrelDiameter} mm`, `Länge ${record.totalLength} mm`);
  }
  meta.push(`${record.quantity} Stück`);
  if (record.weightPerBar !== undefined) meta.push(`${fmt(record.weightPerBar, 3)} kg/Stück`);
  meta.push(record.format);
  container.appendChild(el('p', { class: 'detail-meta' }, [meta.join(' · ')]));

  const hasShape =
    record.format === 'BF3D'
      ? record.geometry3d.length > 0
      : record.geometry.length > 0 || (record.format === 'BFMA' && record.matBars.length > 0);

  if (!hasShape) {
    container.appendChild(
      el('p', { class: 'hint' }, [
        record.format === 'BFMA'
          ? 'Lagermatte ohne Stabblöcke — keine Geometrie zum Darstellen.'
          : `${(record.totalLength / 1000).toFixed(1)} m — gerade Stange / Coil (keine Biegegeometrie)`,
      ]),
    );
  } else {
    const host = el('div', { class: 'bar3d-host' });
    const loading = el('p', { class: 'hint' }, ['3D-Ansicht wird geladen…']);
    host.appendChild(loading);
    container.appendChild(host);
    loadBar3d()
      .then((m) => {
        if (!host.isConnected) return; // user already switched to another position
        loading.remove();
        if (!m.renderBar3D(host, record, checks)) {
          // WebGL not available: fall back to the schematic 2D sketch.
          host.appendChild(drawGeometrySvg(record, checks));
        }
      })
      .catch(() => {
        if (!host.isConnected) return;
        loading.remove();
        host.appendChild(drawGeometrySvg(record, checks));
      });
  }

  const elements = record.format === 'BFMA' && record.geometry.length === 0
    ? null
    : elementTable(record, checks, legChecks);
  if (elements) container.appendChild(elements);

  const matTable = record.format === 'BFMA' ? matBlocksTable(record) : null;
  if (matTable) {
    container.appendChild(el('h3', {}, ['Stabblöcke']));
    container.appendChild(matTable);
  }

  const notes = buildNotes(record, checks, legChecks, weight);
  if (notes.length > 0) {
    container.appendChild(el('h3', {}, ['Hinweise']));
    const list = el('ul', { class: 'note-list' });
    for (const n of notes) list.appendChild(el('li', {}, [n]));
    container.appendChild(list);
  }
}

function badgeFor(status: 'ok' | 'fail'): HTMLElement {
  if (status === 'ok') return el('span', { class: 'badge badge-ok' }, ['OK']);
  return el('span', { class: 'badge badge-fail' }, ['FAIL']);
}
