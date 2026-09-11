import './styles.css';
import { parseAbsFile } from './parser';
import { buildSummary } from './summary';
import { renderErrors, renderSummary, renderPositionsTable, renderDetail } from './render';
import type { AbsRecord } from './types';

const fileInput = document.querySelector<HTMLInputElement>('#file-input')!;
const fileMeta = document.querySelector<HTMLElement>('#file-meta')!;
const errorsSection = document.querySelector<HTMLElement>('#errors-section')!;
const summarySection = document.querySelector<HTMLElement>('#summary-section')!;
const overallSummary = document.querySelector<HTMLElement>('#overall-summary')!;
const positionsSection = document.querySelector<HTMLElement>('#positions-section')!;
const positionsContainer = document.querySelector<HTMLElement>('#positions-table')!;
const detailDialog = document.querySelector<HTMLDialogElement>('#detail-dialog')!;
const detailTitle = document.querySelector<HTMLElement>('#detail-title')!;
const detailContent = document.querySelector<HTMLElement>('#detail-content')!;
const detailClose = document.querySelector<HTMLButtonElement>('#detail-close')!;

let records: AbsRecord[] = [];

function showDetail(record: AbsRecord): void {
  renderDetail(record, detailContent, detailTitle);
  detailDialog.showModal();
}

detailClose.addEventListener('click', () => detailDialog.close());
// Click on the backdrop (outside the dialog box) closes the modal.
detailDialog.addEventListener('click', (ev) => {
  if (ev.target === detailDialog) detailDialog.close();
});

fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = () => {
    const text = String(reader.result ?? '');
    const result = parseAbsFile(text);
    records = result.records;

    fileMeta.textContent = `${file.name} — ${result.records.length} Position(en) gelesen` +
      (result.errors.length > 0 ? `, ${result.errors.length} Fehler` : '');

    renderErrors(result.errors, errorsSection);

    if (records.length > 0) {
      const summary = buildSummary(records);
      renderSummary(summary, overallSummary);
      summarySection.hidden = false;
      renderPositionsTable(records, positionsContainer, showDetail);
      positionsSection.hidden = false;
    } else {
      summarySection.hidden = true;
      positionsSection.hidden = true;
    }
    detailDialog.close();
  };
  reader.readAsText(file);
});
