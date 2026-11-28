import { getDocument, GlobalWorkerOptions } from './pdf/pdf.min.mjs';
import { findIndexedQuestionLocation, findQuestionLocation } from './paper-index.mjs';

const pdfAssets = new URL('pdf/', import.meta.url);
GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs', pdfAssets).href;

const documents = new Map();
const maxOpenPapers = 2;
let renderJob = null;
let active = null;
let displayRevision = 0;

const byId = id => document.getElementById(id);

function getPaper(key) {
  const cached = documents.get(key);
  if (cached) {
    documents.delete(key);
    documents.set(key, cached);
    return cached.promise;
  }

  const endpoint = new URL('/api/paper', location.href);
  endpoint.searchParams.set('exam', key);
  const task = getDocument({
    url: endpoint.href,
    cMapUrl: new URL('cmaps/', pdfAssets).href,
    cMapPacked: true,
    iccUrl: new URL('iccs/', pdfAssets).href,
    standardFontDataUrl: new URL('standard_fonts/', pdfAssets).href,
    wasmUrl: new URL('wasm/', pdfAssets).href,
    isEvalSupported: false,
    rangeChunkSize: 256 * 1024,
  });
  documents.set(key, task);
  task.promise.catch(() => {
    if (documents.get(key) === task) documents.delete(key);
  });
  if (documents.size > maxOpenPapers) {
    const oldest = documents.keys().next().value;
    documents.get(oldest).destroy().catch(() => {});
    documents.delete(oldest);
  }
  return task.promise;
}

function stopDrawing() {
  renderJob?.cancel();
  renderJob = null;
}

function setStatus(text) {
  byId('paper-status').textContent = text;
}

function setControls(state) {
  const { pdf, page, scale } = state;
  byId('paper-page-count').textContent = '/ ' + pdf.numPages + '쪽';
  byId('paper-page-input').max = pdf.numPages;
  byId('paper-page-input').value = page;
  byId('paper-prev').disabled = page <= 1;
  byId('paper-next').disabled = page >= pdf.numPages;
  byId('paper-zoom-out').disabled = scale <= 1;
  byId('paper-zoom-in').disabled = scale >= 2.5;
  byId('paper-zoom-label').textContent = Math.round(scale * 100) + '%';
}

function moveStage(state) {
  const stage = byId('paper-stage');
  const canvas = byId('paper-canvas');
  stage.scrollTo({
    top: state.focus?.y == null ? 0 : Math.max(0, (state.focus.y - .06) * canvas.clientHeight),
    left: state.focus?.x == null ? 0 : Math.max(0, state.focus.x * canvas.clientWidth - 10),
    behavior: 'instant',
  });
}

async function paint(state) {
  const revision = ++displayRevision;
  stopDrawing();
  const page = await state.pdf.getPage(state.page);
  if (active !== state || revision !== displayRevision) return;
  const canvas = byId('paper-canvas');
  const stage = byId('paper-stage');
  stage.hidden = false;
  const cssWidth = Math.max(270, stage.clientWidth) * state.scale;
  const unitWidth = page.getViewport({scale: 1}).width;
  const density = Math.min(window.devicePixelRatio || 1, 1.85);
  const viewport = page.getViewport({scale: cssWidth * density / unitWidth});
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  canvas.style.width = Math.ceil(cssWidth) + 'px';
  canvas.setAttribute('aria-label', state.label + ' 원본 시험지 ' + state.page + '쪽');
  setControls(state);
  const drawing = page.render({ canvas, viewport });
  renderJob = drawing;
  try {
    await drawing.promise;
  } catch (error) {
    if (error.name !== 'RenderingCancelledException') throw error;
  } finally {
    if (renderJob === drawing) renderJob = null;
  }
  if (active === state && revision === displayRevision) moveStage(state);
}

function reportError(state) {
  if (active !== state) return;
  byId('paper-controls').hidden = true;
  byId('paper-stage').hidden = true;
  byId('paper-retry').hidden = false;
  setStatus('원본 시험지를 열지 못했습니다. 다시 시도할 수 있습니다.');
}

function controlsFor(state) {
  const changePage = number => {
    if (!Number.isInteger(number) || number < 1 || number > state.pdf.numPages) {
      setControls(state);
      return;
    }
    state.page = number;
    state.focus = null;
    state.manual = true;
    setStatus('시험지에서 ' + state.number + '번을 확인하세요.');
    paint(state).catch(() => reportError(state));
  };
  const zoom = delta => {
    state.scale = Math.min(2.5, Math.max(1, state.scale + delta));
    paint(state).catch(() => reportError(state));
  };
  byId('paper-prev').onclick = () => changePage(state.page - 1);
  byId('paper-next').onclick = () => changePage(state.page + 1);
  byId('paper-page-input').onchange = event => changePage(Number(event.target.value));
  byId('paper-page-input').onkeydown = event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      changePage(Number(event.target.value));
    }
  };
  byId('paper-zoom-in').onclick = () => zoom(.5);
  byId('paper-zoom-out').onclick = () => zoom(-.5);
}

export function closePaper() {
  active = null;
  stopDrawing();
}

export async function showPaper({ key, label, number }) {
  closePaper();
  const state = { key, label, number, page: 1, scale: 1, manual: false };
  active = state;
  byId('paper-controls').hidden = true;
  byId('paper-stage').hidden = true;
  byId('paper-retry').hidden = true;
  byId('paper-retry').onclick = () => showPaper({key, label, number});
  byId('paper-source-note').textContent = Number(key.slice(1)) < 55
    ? '국사편찬위원회 출제 · 공개 시험지 배포본 제공 고니 블로그'
    : '국사편찬위원회 시험자료실 · 공개 시험지 배포본';
  setStatus('원본 시험지를 불러오는 중입니다.');

  try {
    state.pdf = await getPaper(key);
    if (active !== state) return;
    const indexed = findIndexedQuestionLocation(key, number, state.pdf.numPages);
    state.page = indexed?.pageNumber ?? 1 + Math.floor((number - 1) * state.pdf.numPages / 50);
    state.focus = indexed;
    controlsFor(state);
    byId('paper-controls').hidden = false;
    if (indexed) {
      await paint(state);
      if (active === state && !state.manual) setStatus(number + '번이 있는 ' + indexed.pageNumber + '쪽입니다.');
      return;
    }
    setStatus('문항 위치를 찾는 중입니다. 쪽 번호로도 이동할 수 있습니다.');
    // Show a usable page immediately even when a scanned paper has no text layer.
    await paint(state);
    const match = await findQuestionLocation(state.pdf, number, key).catch(() => null);
    if (active !== state || state.manual) return;
    if (match && match.pageNumber >= 1 && match.pageNumber <= state.pdf.numPages) {
      state.page = match.pageNumber;
      state.focus = match;
      await paint(state);
      if (active === state && !state.manual) setStatus(number + '번이 있는 ' + match.pageNumber + '쪽입니다.');
    } else {
      setStatus('문항 위치를 자동 확인하기 어려워 예상 쪽을 열었습니다. 쪽 번호로 조정할 수 있습니다.');
    }
  } catch {
    reportError(state);
  }
}
