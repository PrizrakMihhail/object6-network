import { requestData } from '../shared/supabase-api.js';

const byId = id => document.getElementById(id);
const workspace = byId('adminWorkspace');
const pageStatus = byId('adminStatus');
const saveStatus = byId('adminSaveStatus');
const retry = byId('adminRetry');
const directory = byId('adminCharacters');
const empty = byId('adminEmpty');
const search = byId('adminSearch');
const editor = byId('adminForm');
const selection = byId('adminSelection');
const identity = byId('adminIdentity');
const characterFields = byId('adminCharacterFields');
const statusFields = byId('adminStatusFields');
const assignment = byId('adminAssignment');
const playerSelect = byId('adminPlayer');
const assignmentContext = byId('adminPlayerAssignment');
const assignmentStatus = byId('adminAssignmentStatus');
const tabs = document.querySelectorAll('[data-admin-view]');
const saveButton = editor.querySelector('[type="submit"]');
const assignButton = assignment.querySelector('[type="submit"]');
const dateFormat = new Intl.DateTimeFormat('ru', { dateStyle: 'medium', timeStyle: 'short' });
const names = new Intl.Collator('ru', { sensitivity: 'base' });
const errors = {
  admin_access_denied: 'Для панели нужен активный персонаж с ролью ADMIN.',
  session_expired: 'Войдите в сеть, чтобы открыть панель.',
  admin_invalid_character: 'Проверьте имя и фракцию персонажа.',
  admin_invalid_status: 'Проверьте статус, сложность и уровень хакера.',
  admin_character_missing: 'Персонаж больше недоступен.',
  admin_player_missing: 'Игрок больше недоступен.',
  admin_character_assigned: 'Персонаж уже назначен другому игроку.',
  admin_character_inactive: 'Для назначения персонаж должен быть активен.',
  admin_own_character: 'Свой текущий персонаж должен оставаться назначенным и активным.',
  character_inactive: 'Текущий персонаж неактивен. Обратитесь к мастеру.',
  service_unavailable: 'Сервис администрирования пока недоступен.'
};

let token;
let characters = [];
let players = [];
let selected = null;
let view = 'characters';
let assigning = false;

function setStatus(node, message = '', failed = false) {
  node.textContent = message;
  node.toggleAttribute('data-error', failed);
}

function statusError(error) {
  return errors[error.message] || 'Ошибка связи. Попробуйте ещё раз.';
}

function lostAccess(error) {
  return ['admin_access_denied', 'session_expired', 'character_inactive'].includes(error.message);
}

async function rpc(name, params = {}) {
  const response = await requestData(`rpc/object6_admin_${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_token: token, ...params }),
    timeout: 10000
  });
  if (response.status === 204) return;
  const result = await response.json();
  if (!response.ok) {
    throw new Error(result?.code === 'PGRST202' ? 'service_unavailable' : result?.message);
  }
  return result;
}

function displayName(character) {
  return character.name || character.username || 'Без имени';
}

function updateSelectionButtons() {
  for (const button of directory.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.uuid === selected?.uuid));
  }
}

function renderDirectory() {
  const term = search.value.trim().toLowerCase();
  const rows = characters
    .filter(character => [character.name, character.username, character.faction]
      .some(value => value?.toLowerCase().includes(term) || !term))
    .sort((left, right) => names.compare(displayName(left), displayName(right)))
    .map(character => {
      const item = document.createElement('li');
      const button = document.createElement('button');
      const subtitle = document.createElement('small');
      button.type = 'button';
      button.dataset.uuid = character.uuid;
      button.textContent = displayName(character);
      subtitle.textContent = [character.username, character.faction].filter(Boolean).join(' · ');
      if (subtitle.textContent) button.append(subtitle);
      button.addEventListener('click', () => {
        showCharacter(character);
        updateSelectionButtons();
      });
      item.append(button);
      return item;
    });
  directory.replaceChildren(...rows);
  empty.hidden = rows.length > 0;
  updateSelectionButtons();
}

function showCharacter(character) {
  selected = character;
  selection.textContent = displayName(character);
  identity.textContent = [character.username, character.roles].filter(Boolean).join(' · ');
  identity.hidden = !identity.textContent;
  editor.elements.character_name.value = character.name || '';
  editor.elements.faction.value = character.faction || '';
  editor.elements.character_status.value = character.status;
  editor.elements.hack_difficulty.value = character.hack_difficulty;
  editor.elements.hacker_level.value = character.hacker_level;
  editor.elements.reset_attempts.checked = false;
  byId('adminAttempts').textContent = `${character.hack_attempts_used} / ${character.hack_attempts}`;
  byId('adminFirstAttempt').textContent = character.hack_first_attempt_at
    ? dateFormat.format(new Date(character.hack_first_attempt_at)) : '—';
  setStatus(saveStatus);
  editor.hidden = false;
  renderAssignment();
}

function playerLabel(player) {
  const status = ['confirmed', 'approved'].includes(player.registration_status)
    ? 'Подтверждена' : 'Ожидает подтверждения';
  return [player.requested_character_name, player.requested_faction, status, player.uuid.slice(0, 8)]
    .filter(Boolean).join(' · ');
}

function describeAssignment() {
  const attached = players.find(player => player.character_uuid === selected?.uuid);
  assignButton.disabled = assigning || playerSelect.value === (attached?.uuid || '');
  const player = players.find(candidate => candidate.uuid === playerSelect.value);
  const current = characters.find(character => character.uuid === player?.character_uuid);
  if (!player && attached) {
    assignmentContext.textContent = 'Назначение будет снято, заявка игрока вернётся к подтверждению.';
  } else if (current && current.uuid !== selected.uuid) {
    assignmentContext.textContent = `Текущий персонаж игрока — ${displayName(current)}.`;
  } else {
    assignmentContext.textContent = '';
  }
}

function renderAssignment() {
  assignment.hidden = view !== 'characters' || !selected;
  if (assignment.hidden) return;
  const attached = players.find(player => player.character_uuid === selected.uuid);
  const available = attached ? [attached] : players;
  playerSelect.replaceChildren(
    new Option('Без игрока', ''),
    ...available.map(player => new Option(playerLabel(player), player.uuid))
  );
  playerSelect.value = attached?.uuid || '';
  setStatus(assignmentStatus);
  describeAssignment();
}

function selectView(next) {
  view = next;
  for (const tab of tabs) tab.setAttribute('aria-pressed', String(tab.dataset.adminView === view));
  characterFields.disabled = characterFields.hidden = view !== 'characters';
  statusFields.disabled = statusFields.hidden = view !== 'statuses';
  setStatus(saveStatus);
  renderAssignment();
}

async function loadCharacters() {
  retry.hidden = true;
  setStatus(pageStatus, 'Проверка допуска…');
  try {
    try { token = sessionStorage.getItem('object6-session'); } catch { token = null; }
    if (!token) throw new Error('session_expired');
    [characters, players] = await Promise.all([rpc('characters'), rpc('players')]);
    renderDirectory();
    setStatus(pageStatus);
    workspace.hidden = false;
  } catch (error) {
    workspace.hidden = true;
    retry.hidden = lostAccess(error);
    setStatus(pageStatus, statusError(error), true);
  }
}

editor.addEventListener('submit', async event => {
  event.preventDefault();
  if (!selected || saveButton.disabled) return;
  const uuid = selected.uuid;
  const submittedView = view;
  const form = new FormData(editor);
  const params = submittedView === 'characters'
    ? { p_name: form.get('character_name'), p_faction: form.get('faction') }
    : {
        p_status: form.get('character_status'),
        p_hack_difficulty: Number(form.get('hack_difficulty')),
        p_hacker_level: Number(form.get('hacker_level')),
        p_reset_attempts: form.has('reset_attempts')
      };
  saveButton.disabled = true;
  setStatus(saveStatus, 'Сохранение…');
  try {
    const action = submittedView === 'characters' ? 'update_character' : 'update_character_status';
    const updated = await rpc(action, { p_uuid: uuid, ...params });
    characters = characters.map(character => character.uuid === updated.uuid ? updated : character);
    renderDirectory();
    if (selected?.uuid === uuid && view === submittedView) {
      showCharacter(updated);
      setStatus(saveStatus, 'Сохранено.');
    }
  } catch (error) {
    if (lostAccess(error)) {
      workspace.hidden = true;
      setStatus(pageStatus, statusError(error), true);
    } else if (selected?.uuid === uuid && view === submittedView) {
      setStatus(saveStatus, statusError(error), true);
    }
  } finally {
    saveButton.disabled = false;
  }
});

assignment.addEventListener('submit', async event => {
  event.preventDefault();
  if (!selected || assignButton.disabled || assigning) return;
  const uuid = selected.uuid;
  assigning = true;
  assignButton.disabled = true;
  setStatus(assignmentStatus, 'Сохранение…');
  try {
    await rpc('assign_player', { p_character_uuid: uuid, p_player_uuid: playerSelect.value || null });
    players = await rpc('players');
    renderAssignment();
    if (selected?.uuid === uuid) setStatus(assignmentStatus, 'Назначение сохранено.');
  } catch (error) {
    if (lostAccess(error)) {
      workspace.hidden = true;
      setStatus(pageStatus, statusError(error), true);
    } else if (selected?.uuid === uuid) {
      setStatus(assignmentStatus, statusError(error), true);
    }
  } finally {
    assigning = false;
    describeAssignment();
  }
});

for (const tab of tabs) tab.addEventListener('click', () => selectView(tab.dataset.adminView));
search.addEventListener('input', renderDirectory);
playerSelect.addEventListener('change', describeAssignment);
retry.addEventListener('click', loadCharacters);
loadCharacters();
