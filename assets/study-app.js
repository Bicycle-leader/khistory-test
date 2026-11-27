'use strict';

const byId = id => document.getElementById(id);
const levelText = { b: '기본', d: '심화' };
const paperLabel = key => levelText[key[0]] + ' ' + key.slice(1) + '회';
const older = JSON.parse(byId('older-question-data').textContent);
const archive = byId('archive');
const levelFilter = byId('level');
const roundFilter = byId('round');
const units = [...document.querySelectorAll('article[id^="era-"]')].map((article, index) => ({
  era: index + 1,
  article,
  title: article.querySelector('h2').textContent,
  period: article.querySelector('.period').textContent,
  practice: article.querySelector('.practice'),
  slots: [],
}));
const papers = new Map();
const originals = new Map();
const pdfs = new Map();
const officialKeys = window.examAnswers || {};
const pdfLinks = window.examPdfLinks || {};
const practiceBank = window.practiceBank || { b: [], d: [] };
const studyNotes = window.historyLessons || [];
let current = null;
let generation = 0;
let renderTask = null;
let pdfRuntime;

function readStorage(key) {
  try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; }
}
function saveStorage(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* This tab still keeps in-memory progress. */ }
}
const attempts = readStorage('hanneung-attempts-v1');

function node(tag, text, className) {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  if (className) el.className = className;
  return el;
}
function link(text, href, className) {
  const a = node('a', text, className);
  a.href = href;
  return a;
}
function sourceLink(text, href, className) {
  const a = link(text, href, className);
  a.target = '_blank';
  a.rel = 'noopener';
  return a;
}
function button(text, action, className = 'action') {
  const el = node('button', text, className);
  el.type = 'button';
  el.addEventListener('click', action);
  return el;
}
const lessonHref = era => '#lesson/' + era;
const practiceHref = (level, era, index = 0) => '#practice/' + level + '/' + era + '/' + index;
const examHref = q => '#exam/' + q.era + '/' + q.key + '/' + q.number;

for (const row of archive.querySelectorAll('tbody tr')) {
  const number = row.cells[0].textContent.match(/\d+/)[0];
  for (const [column, code] of [[2, 'b'], [3, 'd']]) {
    const a = row.cells[column].querySelector('a');
    if (a) papers.set(code + number, a.href);
  }
  roundFilter.add(new Option('제' + number + '회 · ' + row.cells[1].textContent, number));
}

function addOriginal(unit, key, number, topic) {
  const q = { key, number, topic, era: unit.era };
  originals.set(key + ':' + number, q);
  unit.slots.push(q);
}
for (const unit of units) {
  for (const group of unit.practice.querySelectorAll('.set')) {
    for (const a of group.querySelectorAll('.q')) {
      addOriginal(unit, group.dataset.set, +a.dataset.number, a.querySelector('.topic').textContent);
    }
    group.remove();
  }
}
for (const [key, exam] of Object.entries(older)) {
  exam.eras.forEach((era, index) => addOriginal(units[era - 1], key, index + 1, exam.topics[index]));
}
for (const unit of units) {
  unit.slots.sort((a, b) => +b.key.slice(1) - +a.key.slice(1) || a.key.localeCompare(b.key) || a.number - b.number);
  const card = link('', lessonHref(unit.era), 'era-card');
  card.append(node('strong', unit.title), node('span', unit.period));
  byId('era-list').append(card);
  byId('era').add(new Option(unit.title, unit.era));
  unit.article.querySelector('.top-link').remove();
  const concepts = node('div', '', 'concepts');
  for (const [title, text] of studyNotes[unit.era - 1] || []) {
    const concept = node('section', '', 'concept');
    concept.append(node('h3', title), node('p', text));
    concepts.append(concept);
  }
  unit.article.querySelector('.lesson').after(concepts);
  const actions = node('div', '', 'actions lesson-actions');
  actions.append(
    link('기본 연습', practiceHref('b', unit.era), 'action action-primary'),
    link('심화 연습', practiceHref('d', unit.era), 'action')
  );
  unit.practice.before(actions);
  unit.practice.querySelector('h3').textContent = '기출문제';
  unit.practice.append(node('p', '회차를 골라 문항을 여세요. PDF로 원본을 보고 이 화면에서 답을 기록할 수 있습니다.', 'route-hint'));
  unit.groups = node('div');
  unit.practice.append(unit.groups);
}
const controls = byId('controls');

function filtered(unit) {
  return unit.slots.filter(q => {
    const dateMatches = roundFilter.value === 'all' || q.key.slice(1) === roundFilter.value
      || (roundFilter.value === 'recent' && +q.key.slice(1) >= 77);
    return dateMatches && (!levelFilter.value || q.key[0] === levelFilter.value);
  });
}

function renderQuestionIndex(unit) {
  const questions = filtered(unit);
  unit.practice.querySelector('.count').textContent = questions.length + '문항';
  unit.groups.replaceChildren();
  if (!questions.length) unit.groups.append(node('p', '선택한 조건에 해당하는 문항이 없습니다.', 'note'));
  let key, items;
  for (const q of questions) {
    if (q.key !== key) {
      key = q.key;
      const set = node('div', '', 'set');
      const header = node('h4');
      header.append(sourceLink(paperLabel(key), papers.get(key)));
      items = node('div', '', 'items');
      set.append(header, items);
      unit.groups.append(set);
    }
    const a = link(q.number + '번', examHref(q), 'q');
    a.setAttribute('aria-label', paperLabel(key) + ' ' + q.number + '번 풀기');
    items.append(a);
  }
}

function renderLesson(era) {
  const unit = units[era - 1];
  if (!unit) return;
  byId('lesson-page').hidden = false;
  byId('era').value = era;
  const nav = byId('lesson-nav');
  const previous = units[era - 2];
  const next = units[era];
  nav.replaceChildren(
    previous ? link('← ' + previous.title, lessonHref(previous.era), 'action') : link('← 시대 목록', '#home', 'action'),
    next ? link(next.title + ' →', lessonHref(next.era), 'action') : link('시대 목록 →', '#home', 'action')
  );
  unit.article.hidden = false;
  unit.practice.before(controls);
  renderQuestionIndex(unit);
  document.title = unit.title + ' · 한능검 학습실';
  makeTitle(unit.article.querySelector('h2'));
}

function makeTitle(element) {
  element.tabIndex = -1;
  element.classList.add('route-title');
  if (location.hash) element.focus({ preventScroll: true });
}

function updateIndex() {
  if (current?.type === 'lesson') renderQuestionIndex(units[current.era - 1]);
}
roundFilter.addEventListener('change', updateIndex);
levelFilter.addEventListener('change', updateIndex);
byId('era').addEventListener('change', event => { location.hash = lessonHref(+event.target.value); });

function browsingLinks(previous, next, unit) {
  const navigation = byId('quiz-nav');
  navigation.replaceChildren(
    previous ? link('← 이전 문제', previous, 'action') : link('← 강의로', lessonHref(unit.era), 'action'),
    next ? link('다음 문제 →', next, 'action action-primary') : link('강의로 돌아가기', lessonHref(unit.era), 'action')
  );
}

function examCorrect(key, number) {
  return officialKeys[key][number - 1] - 1;
}

function answerPanel({ id, prompt, options, correct, note }) {
  const form = byId('answer-form');
  const saved = attempts[id];
  const graded = Number.isInteger(saved?.selected);
  const field = node('fieldset');
  field.append(node('legend', prompt));
  const choices = node('div', '', 'answers');
  const symbols = ['①', '②', '③', '④', '⑤'];
  options.forEach((option, index) => {
    const label = node('label', '', 'answer-choice');
    const radio = node('input');
    radio.type = 'radio';
    radio.name = 'answer';
    radio.value = index;
    radio.checked = saved?.selected === index;
    radio.disabled = Boolean(graded);
    if (graded && index === correct) label.classList.add('correct-choice');
    if (graded && saved.selected === index && index !== correct) label.classList.add('wrong-choice');
    label.append(radio, node('span', option ? symbols[index] + ' ' + option : symbols[index] + '번'));
    choices.append(label);
  });
  field.append(choices);
  const actions = node('div', '', 'actions lesson-actions');
  const feedback = node('div', '', 'feedback');
  feedback.setAttribute('role', 'status');
  feedback.hidden = !graded;
  if (graded) {
    const right = correct < 0 || saved.selected === correct;
    feedback.classList.toggle('is-wrong', !right);
    const result = correct < 0 ? '공식 정답표에 정답 없음으로 표시된 전원 정답 문항입니다.' :
      (right ? '정답입니다.' : '틀렸습니다.') + ' 정답 ' + symbols[correct];
    feedback.append(node('strong', result, 'result-line'));
    for (const paragraph of note) feedback.append(node('p', paragraph));
    actions.append(button('다시 풀기', () => {
      delete attempts[id];
      saveStorage('hanneung-attempts-v1', attempts);
      renderRoute(false);
      form.querySelector('input')?.focus();
    }));
  } else {
    const submit = node('button', '채점하기', 'action action-primary');
    submit.type = 'submit';
    submit.disabled = saved?.selected === undefined;
    actions.append(submit);
    field.addEventListener('change', () => { submit.disabled = false; });
  }
  form.replaceChildren(field, actions, feedback);
  form.onsubmit = event => {
    event.preventDefault();
    const selected = new FormData(form).get('answer');
    if (selected === null) return;
    attempts[id] = { selected: +selected };
    saveStorage('hanneung-attempts-v1', attempts);
    answerPanel({ id, prompt, options, correct, note });
    const result = form.querySelector('.feedback');
    if (!result.hidden) {
      result.tabIndex = -1;
      result.focus();
    }
  };
}

function resetQuiz(title, subtitle, era, isExam) {
  byId('quiz-page').hidden = false;
  byId('quiz-title').textContent = title;
  byId('quiz-subtitle').textContent = subtitle;
  byId('quiz-back').href = lessonHref(era);
  byId('quiz-grid').classList.toggle('quiz-grid', isExam);
  byId('paper-panel').hidden = !isExam;
  document.title = title + ' · 한능검 학습실';
  makeTitle(byId('quiz-title'));
}

function showPractice(level, era, index) {
  const unit = units[era - 1];
  const questions = practiceBank[level]?.filter(q => q.era === era);
  const q = questions?.[index];
  if (!unit || !q) return false;
  resetQuiz(levelText[level] + ' 연습문제', unit.title + ' · ' + (index + 1) + ' / ' + questions.length, era, false);
  answerPanel({
    id: 'practice:' + level + ':' + era + ':' + index,
    prompt: q.stem, options: q.options, correct: q.answer, note: [q.explanation],
  });
  const previousCount = practiceBank[level].filter(item => item.era === era - 1).length;
  const previous = index ? practiceHref(level, era, index - 1) :
    previousCount ? practiceHref(level, era - 1, previousCount - 1) : null;
  const next = index + 1 < questions.length ? practiceHref(level, era, index + 1) :
    practiceBank[level].some(item => item.era === era + 1) ? practiceHref(level, era + 1) : null;
  browsingLinks(previous, next, unit);
  return true;
}

function originalReview(q, lecture) {
  const facts = window.historyConceptFacts?.[q.era - 1] || [];
  const matches = facts.filter(([terms]) => terms.some(term => q.topic.includes(term)));
  return matches.length ? matches.map(([, explanation]) => explanation) : lecture;
}

function showExam(era, key, number) {
  const q = originals.get(key + ':' + number);
  const unit = units[era - 1];
  if (!unit || q?.era !== era) return false;
  const queue = unit.slots.filter(item => item.key === key);
  const index = queue.indexOf(q);
  resetQuiz(paperLabel(key) + ' · ' + number + '번', unit.title + ' · 이 회차의 시대별 문항 ' + (index + 1) + ' / ' + queue.length, era, true);
  const options = Array(key[0] === 'b' ? 4 : 5).fill('');
  const lecture = studyNotes[era - 1]?.map(([heading, text]) => heading + ' · ' + text) || [];
  answerPanel({
    id: 'exam:' + key + ':' + number, prompt: '답안 선택', options,
    correct: examCorrect(key, number),
    note: ['문항 주제 · ' + q.topic, ...originalReview(q, lecture)],
  });
  showPaper(q);
  const chronological = units.flatMap(item => item.slots.filter(candidate => candidate.key === key));
  const position = chronological.indexOf(q);
  const previous = chronological[position - 1];
  const next = chronological[position + 1];
  browsingLinks(previous && examHref(previous), next && examHref(next), unit);
  return true;
}

const pdfCdn = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@5.6.205/';
function loadPdfRuntime() {
  pdfRuntime ??= import(pdfCdn + 'build/pdf.min.mjs').then(runtime => {
    runtime.GlobalWorkerOptions.workerSrc = pdfCdn + 'build/pdf.worker.min.mjs';
    return runtime;
  }).catch(error => {
    pdfRuntime = null;
    throw error;
  });
  return pdfRuntime;
}

function stopCanvasRender() {
  renderTask?.cancel();
  renderTask = null;
}

async function pdfPageFor(file, number) {
  if (!file.numberMap) {
    file.numberMap = Promise.all(Array.from({ length: file.document.numPages }, async (_, index) => {
      const page = await file.document.getPage(index + 1);
      const content = await page.getTextContent();
      let line = '';
      const found = [];
      for (const item of content.items) {
        if (typeof item.str !== 'string') continue;
        line += item.str;
        if (item.hasEOL) {
          const match = line.match(/^\s*([1-9]|[1-4]\d|50)\s*\./);
          if (match) found.push(+match[1]);
          line = '';
        }
      }
      const match = line.match(/^\s*([1-9]|[1-4]\d|50)\s*\./);
      if (match) found.push(+match[1]);
      return found;
    })).catch(() => []);
  }
  const pages = await file.numberMap;
  const matches = pages.flatMap((numbers, index) => numbers.includes(number) ? [index + 1] : []);
  return matches.length === 1 ? matches[0] : 0;
}

async function paintPage(file, pageNumber, version) {
  const page = await file.document.getPage(pageNumber);
  if (version !== generation) return;
  stopCanvasRender();
  file.page = pageNumber;
  const canvas = byId('pdf-canvas');
  const base = page.getViewport({ scale: 1 });
  const available = byId('pdf-canvas-box').clientWidth || 650;
  const viewport = page.getViewport({ scale: Math.min(2.3, available * (window.devicePixelRatio || 1) / base.width) });
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  canvas.style.width = Math.min(available, base.width * 1.25) + 'px';
  const task = page.render({ canvas, viewport });
  renderTask = task;
  byId('pdf-page-label').textContent = pageNumber + ' / ' + file.document.numPages + '쪽';
  byId('pdf-previous').disabled = pageNumber <= 1;
  byId('pdf-next').disabled = pageNumber >= file.document.numPages;
  byId('pdf-previous').onclick = () => paintPage(file, file.page - 1, version).catch(() => nativePdf(file, version));
  byId('pdf-next').onclick = () => paintPage(file, file.page + 1, version).catch(() => nativePdf(file, version));
  try { await task.promise; } catch (error) {
    if (error.name !== 'RenderingCancelledException') throw error;
  }
}

function nativePdf(file, version) {
  if (version !== generation) return;
  byId('pdf-canvas-box').hidden = true;
  byId('pdf-tools').hidden = true;
  const frame = byId('pdf-frame');
  frame.hidden = false;
  frame.src = file.url + '#page=' + file.page;
  byId('pdf-status').textContent = 'PDF에서 현재 문항 번호를 찾아 보세요.';
}

async function showAttachedPaper(q, file, version) {
  byId('pdf-empty').hidden = true;
  byId('pdf-status').textContent = '문제지를 여는 중입니다.';
  byId('pdf-open').hidden = false;
  byId('pdf-open').href = file.url;
  try {
    file.loading ??= Promise.all([loadPdfRuntime(), file.blob.arrayBuffer()]).then(([runtime, data]) =>
      runtime.getDocument({
        data,
        cMapUrl: pdfCdn + 'cmaps/',
        cMapPacked: true,
        standardFontDataUrl: pdfCdn + 'standard_fonts/',
        wasmUrl: pdfCdn + 'wasm/',
      }).promise
    );
    file.document = await file.loading;
    const found = await pdfPageFor(file, q.number);
    if (version !== generation) return;
    byId('pdf-status').textContent = found ? '문항 번호가 있는 쪽을 열었습니다.' : 'PDF에서 현재 문항 번호를 찾아 보세요.';
    byId('pdf-canvas-box').hidden = false;
    byId('pdf-tools').hidden = false;
    await paintPage(file, found || file.page, version);
  } catch {
    nativePdf(file, version);
  }
}

function showPaper(q) {
  const version = generation;
  const download = byId('download-paper');
  download.href = pdfLinks[q.key] || papers.get(q.key);
  download.textContent = pdfLinks[q.key] ? '공식 문제지 PDF 받기 ↗' : 'COMCBT 문제지 받기 ↗';
  byId('paper-origin').href = papers.get(q.key);
  byId('pdf-frame').hidden = true;
  byId('pdf-frame').removeAttribute('src');
  byId('pdf-canvas-box').hidden = true;
  byId('pdf-tools').hidden = true;
  byId('pdf-open').hidden = true;
  byId('pdf-empty').hidden = false;
  const file = pdfs.get(q.key);
  byId('pdf-status').textContent = '';
  if (file) showAttachedPaper(q, file, version);
  const input = byId('paper-input');
  input.value = '';
  input.onchange = () => {
    const blob = input.files[0];
    if (!blob) return;
    if (!blob.name.toLowerCase().endsWith('.pdf') && blob.type !== 'application/pdf') {
      byId('pdf-status').textContent = 'PDF 문제지를 선택하세요.';
      return;
    }
    if (file) {
      URL.revokeObjectURL(file.url);
      file.document?.destroy();
    }
    const attached = { blob, url: URL.createObjectURL(blob), page: 1 };
    pdfs.set(q.key, attached);
    renderRoute(false);
  };
}

function renderRoute(move = true) {
  generation++;
  stopCanvasRender();
  const [mode, a, b, c] = location.hash.slice(1).split('/');
  for (const id of ['home-page', 'lesson-page', 'quiz-page', 'archive']) byId(id).hidden = true;
  for (const unit of units) unit.article.hidden = true;
  current = { type: mode };
  if (mode === 'archive') {
    archive.hidden = false;
    makeTitle(archive.querySelector('h2'));
    document.title = '회차별 자료 · 한능검 학습실';
  } else if ((mode === 'lesson' && units[+a - 1]) || /^era-\d+$/.test(mode) || mode === 'controls') {
    current = { type: 'lesson', era: units[+a - 1] ? +a : (+mode.slice(4) || 1) };
    if (!units[current.era - 1]) current.era = 1;
    renderLesson(current.era);
  } else if (!(mode === 'practice' && showPractice(a, +b, +c)) && !(mode === 'exam' && showExam(+a, b, +c))) {
    current = { type: 'home' };
    byId('home-page').hidden = false;
    document.title = '한능검 학습실 · 시대별 강의와 문제 풀이';
    makeTitle(byId('home-title'));
  }
  const active = current.type === 'archive' ? 'archive' : current.type === 'lesson' ? 'lesson' :
    ['practice', 'exam'].includes(current.type) ? 'practice' : 'home';
  for (const a of document.querySelectorAll('.site-nav a')) {
    if (a.dataset.section === active) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  if (move) window.scrollTo({ top: 0, behavior: 'instant' });
}
window.addEventListener('hashchange', () => renderRoute());
renderRoute();
