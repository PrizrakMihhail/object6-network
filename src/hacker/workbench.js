import { requestData } from '../shared/supabase-api.js';
import { getNetworkSession } from '../shared/network-session.js';

const byId = id => document.getElementById(id);
const workspace = byId('sandboxWorkspace');
const gate = byId('sandboxGate');
const retry = byId('sandboxRetry');
const login = byId('sandboxLogin');
const list = byId('programList');
const bankButtons = [...document.querySelectorAll('[data-program-bank]')];
const setup = byId('programSetup');
const start = byId('programStart');
const stage = byId('programStage');
const result = byId('programResult');
const state = byId('programState');
const difficultyNames = ['Учебный', 'Базовый', 'Сложный', 'Экспертный', 'Предельный'];
const accessErrors = {
  session_expired: 'Войди в Сеть, чтобы открыть песочницу.',
  character_unassigned: 'Для входа нужен назначенный персонаж с ролью ADMIN.',
  character_inactive: 'Текущий персонаж неактивен.',
  access_denied: 'Для доступа к песочнице нужна роль ADMIN.',
};

let banks;
let bank = 'classic';
let selected;
let cleanup;
let generation = 0;
let active = false;

async function requireAdmin() {
  const token = getNetworkSession();
  if (!token) throw new Error('session_expired');
  const response = await requestData('rpc/object6_profile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_token: token }),
    timeout: 8000
  });
  const profile = await response.json();
  if (!response.ok) throw new Error(profile?.message);
  if (profile?.can_administer !== true) throw new Error('access_denied');
}

function stopProgram() {
  generation++;
  active = false;
  cleanup?.();
  cleanup = undefined;
  stage.replaceChildren();
  start.disabled = false;
}

function accessFailed(error) {
  stopProgram();
  workspace.hidden = true;
  gate.hidden = false;
  const known = Object.hasOwn(accessErrors, error.message);
  byId('sandboxAccessLabel').textContent = known ? 'Доступ закрыт' : 'Связь прервана';
  byId('sandboxAccessLabel').dataset.access = 'closed';
  byId('sandboxAccess').textContent = known ? accessErrors[error.message] : 'Не удалось подтвердить доступ. Попробуй ещё раз.';
  retry.hidden = known;
  login.hidden = !known;
}

function setState(label, tone = '') {
  state.textContent = label;
  state.dataset.tone = tone;
}

function showDifficulty() {
  const level = Number(setup.elements.level.value);
  byId('programDifficulty').textContent = difficultyNames[level - 1];
}

function showBrief(game, focus = false) {
  stopProgram();
  selected = game;
  byId('programCategory').textContent = game.category;
  byId('programTitle').textContent = game.title;
  byId('programSummary').textContent = game.summary;
  byId('programInstructions').textContent = game.instructions;
  byId('programBrief').hidden = false;
  byId('programControls').hidden = true;
  stage.hidden = result.hidden = true;
  setState('Готовность');
  for (const button of list.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.program === game.id));
  }
  if (focus) byId('programTitle').focus({ preventScroll: true });
}

function makeProgramLink(game) {
  const row = document.createElement('li');
  const button = document.createElement('button');
  const title = document.createElement('strong');
  const caption = document.createElement('small');
  button.type = 'button';
  button.dataset.program = game.id;
  title.textContent = game.title;
  caption.textContent = game.category;
  button.append(title, caption);
  button.addEventListener('click', () => showBrief(game, true));
  row.append(button);
  return row;
}

function showBank(name) {
  bank = name;
  for (const button of bankButtons) {
    button.setAttribute('aria-pressed', String(button.dataset.programBank === bank));
  }
  list.replaceChildren(...banks[bank].map(makeProgramLink));
  showBrief(banks[bank][0]);
}

async function openSandbox() {
  retry.hidden = true;
  login.hidden = true;
  byId('sandboxAccess').textContent = 'Проверяю игровую сессию…';
  try {
    await requireAdmin();
    if (!banks) {
      const [{ patternGames }, { logicGames }, { interceptGame }, { archiveGames }, { spectralGames }, { magneticGame }] = await Promise.all([
        import('./pattern-games.js'),
        import('./logic-games.js'),
        import('./intercept-game.js'),
        import('./archive-games.js'),
        import('./spectral-games.js'),
        import('./magnetic-game.js')
      ]);
      banks = {
        classic: [patternGames[0], interceptGame, logicGames[0], patternGames[1], logicGames[1]],
        archive: [...archiveGames, ...spectralGames, magneticGame]
      };
    }
    gate.hidden = true;
    workspace.hidden = false;
    byId('sandboxAccessLabel').textContent = 'Доступ ADMIN';
    byId('sandboxAccessLabel').dataset.access = 'open';
    showBank(bank);
  } catch (error) {
    accessFailed(error);
  }
}

setup.addEventListener('change', showDifficulty);
for (const button of bankButtons) {
  button.addEventListener('click', () => {
    const next = button.dataset.programBank;
    if (banks && next !== bank) showBank(next);
  });
}
setup.addEventListener('submit', async event => {
  event.preventDefault();
  if (active || start.disabled || !selected) return;
  const attempt = ++generation;
  const level = Number(setup.elements.level.value);
  const game = selected;
  start.disabled = true;
  setState('Проверка доступа');

  try {
    await requireAdmin();
  } catch (error) {
    if (generation === attempt) accessFailed(error);
    return;
  }
  if (generation !== attempt) return;

  active = true;
  byId('programBrief').hidden = true;
  byId('programControls').hidden = false;
  stage.hidden = false;
  result.hidden = true;
  setState(`Сеанс · уровень ${level}`, 'ok');
  stage.focus({ preventScroll: true });
  function finish(success, message) {
    if (!active || generation !== attempt) return;
    active = false;
    setState(success ? 'Задача выполнена' : 'Сеанс завершён', success ? 'ok' : 'error');
    result.textContent = message;
    result.dataset.tone = success ? 'ok' : 'error';
    result.hidden = false;
  }
  try {
    cleanup = game.start({ mount: stage, level, finish });
  } catch {
    finish(false, 'Сеанс не запустился. Вернись к настройкам и повтори.');
  }
});

byId('programLeave').addEventListener('click', () => {
  showBrief(selected);
  start.focus();
});
retry.addEventListener('click', openSandbox);
window.addEventListener('pagehide', () => {
  if (selected) showBrief(selected);
});
window.addEventListener('pageshow', event => {
  if (event.persisted) openSandbox();
});
showDifficulty();
openSandbox();
