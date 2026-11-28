'use strict';

const byId = id => document.getElementById(id);
const levelText = { b: '기본', d: '심화' };
const paperLabel = key => levelText[key[0]] + ' ' + key.slice(1) + '회';
const older = JSON.parse(byId('older-question-data').textContent);
const archive = byId('archive');
const levelFilter = byId('level');
const roundFilter = byId('round');
const kindFilter = byId('question-kind');
const units = [...document.querySelectorAll('article[id^="era-"]')].map((article, index) => ({
  era: index + 1,
  article,
  title: article.querySelector('h2').textContent,
  period: article.querySelector('.period').textContent,
  practice: article.querySelector('.practice'),
  slots: [],
}));
const originals = new Map();
const nativeQuestions = window.nativeQuestions || {};
const officialAnswers = window.examAnswers || {};
const practiceBank = window.practiceBank || { b: [], d: [] };
const studyNotes = window.historyLessons || [];
let current = null;
let paperModule;
let paperLoading;
let routeVersion = 0;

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
function button(text, action, className = 'action') {
  const el = node('button', text, className);
  el.type = 'button';
  el.addEventListener('click', action);
  return el;
}
const lessonHref = era => '#lesson/' + era;
const practiceHref = (level, era, index = 0) => '#practice/' + level + '/' + era + '/' + index;
const examHref = (q, mode = 'exam') => '#' + mode + '/' + q.era + '/' + q.key + '/' + q.number;

for (const row of archive.querySelectorAll('tbody tr')) {
  const number = row.cells[0].textContent.match(/\d+/)[0];
  roundFilter.add(new Option('제' + number + '회', number));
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
  unit.routeHint = node('p', '', 'route-hint');
  unit.practice.append(unit.routeHint);
  unit.groups = node('div');
  unit.practice.append(unit.groups);
}
const controls = byId('controls');

function filtered(unit) {
  return unit.slots.filter(q => {
    const dateMatches = roundFilter.value === 'all' || q.key.slice(1) === roundFilter.value
      || (roundFilter.value === 'recent' && +q.key.slice(1) >= 77);
    return dateMatches && (!levelFilter.value || q.key[0] === levelFilter.value)
      && (kindFilter.value === 'exam' || Boolean(nativeQuestions[q.key]?.[q.number]));
  });
}

function renderQuestionIndex(unit) {
  const questions = filtered(unit);
  const originalMode = kindFilter.value === 'exam';
  unit.practice.querySelector('h3').textContent = originalMode ? '기출 원본' : '기출 주제 연습';
  unit.practice.querySelector('.count').textContent = questions.length + '문항';
  unit.routeHint.textContent = originalMode ? '문항 번호를 누르면 학습실에서 원본 시험지가 열립니다.' : '기출 주제로 직접 만든 지문과 보기입니다.';
  unit.groups.replaceChildren();
  if (!questions.length) unit.groups.append(node('p', '선택한 조건에 해당하는 문항이 없습니다.', 'note'));
  let key, items;
  for (const q of questions) {
    if (q.key !== key) {
      key = q.key;
      const set = node('div', '', 'set');
      const header = node('h4');
      header.textContent = paperLabel(key);
      items = node('div', '', 'items');
      set.append(header, items);
      unit.groups.append(set);
    }
    const a = link(q.number + '번', examHref(q, kindFilter.value), 'q');
    a.setAttribute('aria-label', paperLabel(key) + ' ' + q.number + '번 ' + (originalMode ? '원본 풀기' : '주제 연습'));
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
kindFilter.addEventListener('change', updateIndex);
byId('era').addEventListener('change', event => { location.hash = lessonHref(+event.target.value); });

function browsingLinks(previous, next, unit) {
  const navigation = byId('quiz-nav');
  navigation.replaceChildren(
    previous ? link('← 이전 문제', previous, 'action') : link('← 강의로', lessonHref(unit.era), 'action'),
    next ? link('다음 문제 →', next, 'action action-primary') : link('강의로 돌아가기', lessonHref(unit.era), 'action')
  );
}

function answerPanel({ id, prompt, passage, options, correct, note }) {
  const form = byId('answer-form');
  const saved = attempts[id];
  const graded = Number.isInteger(saved?.selected);
  const field = node('fieldset');
  field.append(node('legend', prompt));
  if (passage) field.append(node('p', passage, 'question-passage'));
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
    if (graded) {
      const accepted = index === correct || (correct < 0 && radio.checked);
      if (accepted) label.classList.add('correct-choice');
      if (radio.checked && !accepted) label.classList.add('wrong-choice');
    }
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
    const result = correct < 0 ? '공식 정답표에서 전원 정답으로 인정한 문항입니다.' :
      (right ? '정답입니다.' : '틀렸습니다.') + ' 정답 ' + symbols[correct];
    feedback.append(node('strong', result, 'result-line'));
    for (const paragraph of note) feedback.append(node('p', paragraph));
    actions.append(button('다시 풀기', () => {
      delete attempts[id];
      saveStorage('hanneung-attempts-v1', attempts);
      answerPanel({ id, prompt, passage, options, correct, note });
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
    answerPanel({ id, prompt, passage, options, correct, note });
    const result = form.querySelector('.feedback');
    if (!result.hidden) {
      result.tabIndex = -1;
      result.focus();
    }
  };
}

function resetQuiz(title, subtitle, era, withPaper = false) {
  byId('quiz-page').hidden = false;
  byId('quiz-title').textContent = title;
  byId('quiz-subtitle').textContent = subtitle;
  byId('quiz-back').href = lessonHref(era);
  byId('quiz-mode-action').replaceChildren();
  byId('paper-panel').hidden = !withPaper;
  byId('question-layout').classList.toggle('with-paper', withPaper);
  document.title = title + ' · 한능검 학습실';
  makeTitle(byId('quiz-title'));
}

function showPractice(level, era, index) {
  const unit = units[era - 1];
  const questions = practiceBank[level]?.filter(q => q.era === era);
  const q = questions?.[index];
  if (!unit || !q) return false;
  resetQuiz(levelText[level] + ' 연습문제', unit.title + ' · ' + (index + 1) + ' / ' + questions.length, era);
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

function openPaper(q) {
  const version = routeVersion;
  const status = byId('paper-status');
  const retry = byId('paper-retry');
  status.textContent = '원본 시험지를 불러오는 중입니다.';
  byId('paper-controls').hidden = true;
  byId('paper-stage').hidden = true;
  retry.hidden = true;
  paperLoading ??= import('./paper-viewer.mjs').then(module => {
    paperModule = module;
    return module;
  }).catch(error => {
    paperLoading = null;
    throw error;
  });
  paperLoading.then(module => {
    if (version === routeVersion) module.showPaper({ key: q.key, number: q.number, label: paperLabel(q.key) });
  }).catch(() => {
    if (version !== routeVersion) return;
    status.textContent = '시험지 보기 기능을 불러오지 못했습니다.';
    retry.hidden = false;
    retry.onclick = () => openPaper(q);
  });
}

function reviewNotes(q, authored) {
  const facts = window.historyConceptFacts?.[q.era - 1] || [];
  const review = facts.find(([terms]) => terms.some(term => q.topic.includes(term)));
  const explanation = review?.[1] || authored?.[3] || studyNotes[q.era - 1]?.map(([, text]) => text).join(' ');
  return ['출제 주제 · ' + q.topic, explanation].filter(Boolean);
}

function showExam(era, key, number, mode) {
  const q = originals.get(key + ':' + number);
  const unit = units[era - 1];
  if (!unit || q?.era !== era) return false;

  const item = nativeQuestions[key]?.[number];
  const original = mode === 'exam';
  if (!original && !item) return false;
  const title = paperLabel(key) + ' · ' + number + '번' + (original ? '' : ' 주제');
  const chronological = units.flatMap(entry => entry.slots.filter(candidate =>
    candidate.key === key && (original || nativeQuestions[key]?.[candidate.number])));
  const position = chronological.indexOf(q);
  const previous = chronological[position - 1];
  const next = chronological[position + 1];
  resetQuiz(title, unit.title + ' · ' + (original ? '실제 기출' : '자체 제작') + ' · ' + (position + 1) + ' / ' + chronological.length, era, original);
  if (item) {
    byId('quiz-mode-action').append(link(original ? '같은 주제 연습' : '기출 원본 보기',
      examHref(q, original ? 'topic' : 'exam'), 'action'));
  }

  if (original) {
    answerPanel({
      id: 'exam:' + key + ':' + number,
      prompt: '원본 시험지 답안 선택',
      options: Array(key[0] === 'b' ? 4 : 5).fill(''),
      correct: officialAnswers[key][number - 1] - 1,
      note: reviewNotes(q, item),
    });
    openPaper(q);
  } else {
    const [prompt, options, correct, explanation, passage] = item;
    answerPanel({
      id: 'topic-practice-v1:' + key + ':' + number,
      prompt, passage, options, correct, note: [explanation],
    });
  }
  browsingLinks(previous && examHref(previous, mode), next && examHref(next, mode), unit);
  return true;
}

function renderRoute(move = true) {
  routeVersion++;
  paperModule?.closePaper();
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
  } else if (!(mode === 'practice' && showPractice(a, +b, +c)) && !(['exam', 'topic'].includes(mode) && showExam(+a, b, +c, mode))) {
    current = { type: 'home' };
    byId('home-page').hidden = false;
    document.title = '한능검 학습실 · 시대별 강의와 문제 풀이';
    makeTitle(byId('home-title'));
  }
  const active = current.type === 'archive' ? 'archive' : current.type === 'lesson' ? 'lesson' :
    ['practice', 'exam', 'topic'].includes(current.type) ? 'practice' : 'home';
  for (const a of document.querySelectorAll('.site-nav a')) {
    if (a.dataset.section === active) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  if (move) window.scrollTo({ top: 0, behavior: 'instant' });
}
window.addEventListener('hashchange', () => renderRoute());
renderRoute();
