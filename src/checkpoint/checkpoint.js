import { getNetworkSession } from '../shared/network-session.js';
import { portalRpc } from '../network/portal-access.js';

const byId = id => document.getElementById(id);
const access = byId('checkpointAccess');
const retry = byId('checkpointRetry');
const workspace = byId('checkpointWorkspace');
const search = byId('checkpointSearch');
const outsideOnly = byId('checkpointOutsideOnly');
const roster = byId('checkpointRoster');
const rowTemplate = byId('checkpointRow');
const refreshButton = byId('checkpointRefresh');
const sync = byId('checkpointSync');
const notice = byId('checkpointNotice');
const empty = byId('checkpointEmpty');
const dialog = byId('checkpointResetDialog');
const resetForm = byId('checkpointResetForm');
const resetReason = resetForm.elements.namedItem('reason');
const resetSafe = resetForm.elements.namedItem('confirm_safe');
const resetNotice = byId('checkpointResetNotice');
const resetConfirm = resetForm.querySelector('[type="submit"]');
const resetCancel = byId('checkpointResetCancel');

const errors = {
  session_expired: 'Сеанс истёк. Войдите в Сеть и снова откройте КПП.',
  character_inactive: 'Ваш персонаж неактивен. Для доступа к КПП обратитесь к администратору.',
  checkpoint_forbidden: 'Для работы на КПП нужна роль CHECKPOINT или ADMIN.',
  checkpoint_event_unavailable: 'Сейчас нет активного мероприятия для КПП.',
  checkpoint_player_not_found: 'Игрок больше недоступен. Обновите список.',
  checkpoint_invalid_pass: 'Проверьте выбранное направление прохода.',
  checkpoint_scan_conflict: 'Идентификатор прохода уже используется. Повторите действие.',
  checkpoint_invalid_reset: 'Укажите причину сброса.',
  checkpoint_reset_requires_safe: 'Подтвердите, что игрок вернулся в Безопасную зону.',
  checkpoint_state_changed: 'Показания игрока изменились. Проверьте обновлённую строку и заново откройте сброс.'
};
const accessErrors = new Set(['session_expired', 'character_inactive', 'checkpoint_forbidden']);
const statusNames = {
  safe: 'В безопасной зоне',
  outside: 'В стрелковой зоне',
  unexamined: 'Не обследован',
  unwell: 'Нездоров'
};
const players = new Map();
const unsettledPasses = new Map();
let reading = false;
let stopped = false;
let actionInProgress = false;
let version = 0;
let resetSelection = null;
let lastSync = null;
let serverTime = 0;
let timeZone;
let timeFormat;

function useTimeZone(zone) {
  if (timeFormat && zone === timeZone) return;
  timeZone = zone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  timeFormat = new Intl.DateTimeFormat('ru', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone });
}

function showNotice(node, message = '', kind = '') {
  node.textContent = message;
  node.dataset.kind = kind;
}

function playerLabel(player) {
  return [player.character_name || 'Персонаж не назначен', player.document_number].filter(Boolean).join(' · ');
}

function updateTime(node, value) {
  if (value) {
    node.dateTime = value;
    node.textContent = timeFormat.format(new Date(value));
  } else {
    node.removeAttribute('datetime');
    node.textContent = '—';
  }
}

function renderRoster() {
  const query = search.value.trim().toLocaleLowerCase('ru');
  let visibleCount = 0;
  let outsideCount = 0;
  let lateCount = 0;

  for (const [id, { player, row }] of players) {
    const outside = player.status === 'outside';
    const exitBlocked = player.status === 'unexamined' || player.status === 'unwell';
    const deadline = outside && player.deadline_at ? new Date(player.deadline_at) : null;
    const late = deadline && deadline.getTime() < serverTime;
    const pending = unsettledPasses.get(id);
    if (outside) outsideCount += 1;
    if (late) lateCount += 1;

    row.hidden = (outsideOnly.checked && !outside) || !playerLabel(player).toLocaleLowerCase('ru').includes(query);
    if (row.hidden) continue;
    visibleCount += 1;

    row.querySelector('th').textContent = player.character_name || 'Персонаж не назначен';
    row.querySelector('[data-document]').textContent = player.document_number || '—';
    row.querySelector('[data-limit]').textContent = `${player.max_time} мин`;
    updateTime(row.querySelector('[data-out]'), player.player_out);
    updateTime(row.querySelector('[data-in]'), player.player_in);

    const zone = row.querySelector('[data-zone]');
    zone.textContent = statusNames[player.status] ?? '—';
    zone.dataset.status = player.status;
    const deadlineLabel = row.querySelector('[data-deadline]');
    deadlineLabel.hidden = !deadline;
    deadlineLabel.toggleAttribute('data-overdue', Boolean(late));
    if (deadline) deadlineLabel.textContent = `${late ? 'Просрочено с' : 'Вернуться до'} ${timeFormat.format(deadline)}`;

    for (const button of row.querySelectorAll('button[data-action]')) {
      const direction = button.dataset.action;
      const repeating = pending?.direction === direction;
      button.disabled = actionInProgress || Boolean(pending && !repeating) || (direction === 'out' && exitBlocked && !repeating);
      if (direction === 'in') button.textContent = repeating ? 'Повторить вход' : 'Вход';
      if (direction === 'out') button.textContent = repeating ? 'Повторить выход' : 'Выход';
      button.setAttribute('aria-label', `${button.textContent} — ${playerLabel(player)}`);
    }
  }

  byId('checkpointTotal').textContent = players.size;
  byId('checkpointOutside').textContent = outsideCount;
  byId('checkpointLate').textContent = lateCount;
  empty.hidden = visibleCount > 0;
  empty.textContent = players.size ? 'Подходящих игроков нет.' : 'В мероприятии пока нет зарегистрированных игроков.';
}

function applyRoster(result) {
  useTimeZone(result.time_zone);
  serverTime = Date.parse(result.server_time);
  lastSync = new Date(serverTime);
  const currentIds = new Set(result.players.map(player => player.player_id));
  for (const [id, { row }] of players) {
    if (currentIds.has(id)) continue;
    row.remove();
    players.delete(id);
    unsettledPasses.delete(id);
  }
  for (const player of result.players) {
    const id = player.player_id;
    const existing = players.get(id);
    if (existing) {
      existing.player = player;
    } else {
      const row = rowTemplate.content.firstElementChild.cloneNode(true);
      row.dataset.playerId = id;
      players.set(id, { player, row });
      roster.append(row);
    }
  }

  if (dialog.open) {
    const target = players.get(resetSelection.playerId)?.player;
    if (!target || target.player_out !== resetSelection.playerOut || target.player_in !== resetSelection.playerIn) {
      dialog.close();
      showNotice(notice, errors[target ? 'checkpoint_state_changed' : 'checkpoint_player_not_found'], 'error');
    }
  }
  renderRoster();
  sync.removeAttribute('data-stale');
  sync.textContent = `Обновлено в ${timeFormat.format(lastSync)} · ${timeZone}`;
}

function endAccess(message) {
  stopped = true;
  workspace.hidden = true;
  if (dialog.open) dialog.close();
  roster.replaceChildren();
  players.clear();
  unsettledPasses.clear();
  access.hidden = false;
  access.textContent = message;
  retry.hidden = true;
}

async function loadRoster() {
  if (reading || stopped || actionInProgress) return;
  if (!getNetworkSession()) {
    endAccess('Войдите в Сеть и откройте КПП из меню.');
    return;
  }

  reading = true;
  refreshButton.disabled = retry.disabled = true;
  const requestVersion = version;
  try {
    const result = await portalRpc('checkpoint_roster', {});
    if (requestVersion !== version) return;
    applyRoster(result);
    access.hidden = retry.hidden = true;
    workspace.hidden = false;
  } catch (error) {
    if (requestVersion !== version) return;
    if (accessErrors.has(error.message)) {
      endAccess(errors[error.message]);
    } else if (workspace.hidden) {
      access.textContent = errors[error.message] || 'Реестр КПП недоступен. Попробуйте обновить его.';
      retry.hidden = false;
    } else {
      sync.setAttribute('data-stale', '');
      const message = errors[error.message] || 'Не удалось обновить реестр.';
      sync.textContent = `${message} Последние полученные данные — ${timeFormat.format(lastSync)}.`;
    }
  } finally {
    reading = false;
    refreshButton.disabled = retry.disabled = false;
    if (requestVersion !== version) void loadRoster();
  }
}

function applyAction(result) {
  const actionTime = Date.parse(result.server_time);
  if (actionTime < serverTime) return;
  const target = players.get(result.player_id);
  if (target) Object.assign(target.player, result);
  serverTime = actionTime;
}

function beginAction() {
  actionInProgress = true;
  version += 1;
  renderRoster();
}

function finishAction(button) {
  actionInProgress = false;
  renderRoster();
  if (document.activeElement === document.body && button?.isConnected && !button.closest('tr').hidden) button.focus();
  void loadRoster();
}

async function registerPass(player, direction, button) {
  const id = player.player_id;
  try {
    const scanId = unsettledPasses.get(id)?.scanId || crypto.randomUUID();
    unsettledPasses.set(id, { scanId, direction });
    beginAction();
    showNotice(notice);
    const result = await portalRpc('checkpoint_pass', { p_player_id: id, p_direction: direction, p_scan_id: scanId });
    applyAction(result);
    unsettledPasses.delete(id);
    const messages = {
      exit_allowed: 'Выход разрешён',
      exit_denied_unexamined: 'Выход запрещён до осмотра в лазарете',
      exit_denied_unwell: 'Выход запрещён, пока активна болезнь',
      entry_allowed: 'Вход разрешён',
      entry_late: 'Вход разрешён. Игроку нужно обратиться в лазарет',
      already_outside: 'Игрок уже в стрелковой зоне',
      already_inside: 'Игрок уже в безопасной зоне'
    };
    const kind = result.result.startsWith('exit_denied_') ? 'error' : result.result === 'entry_late' ? 'warning' : 'success';
    showNotice(notice, `${playerLabel(player)} — ${messages[result.result]}.`, kind);
  } catch (error) {
    if (accessErrors.has(error.message)) {
      endAccess(errors[error.message]);
    } else if (errors[error.message]) {
      unsettledPasses.delete(id);
      showNotice(notice, `${playerLabel(player)} — ${errors[error.message]}`, 'error');
    } else if (unsettledPasses.has(id)) {
      showNotice(notice, `${playerLabel(player)} — подтверждение не получено. Повторите то же действие.`, 'error');
    } else {
      showNotice(notice, 'Откройте КПП по HTTPS для регистрации проходов.', 'error');
    }
  } finally {
    finishAction(button);
  }
}

function updateResetSafe(required) {
  byId('checkpointResetSafe').hidden = !required;
  resetSafe.required = required;
  if (!required) resetSafe.checked = false;
}

roster.addEventListener('click', event => {
  const button = event.target.closest('button[data-action]');
  if (!button || actionInProgress) return;
  const id = button.closest('tr').dataset.playerId;
  const { player } = players.get(id);
  const direction = button.dataset.action;
  if (unsettledPasses.has(id) && unsettledPasses.get(id).direction !== direction) return;
  if (direction !== 'reset') {
    void registerPass(player, direction, button);
    return;
  }

  resetSelection = { playerId: id, playerOut: player.player_out, playerIn: player.player_in };
  resetForm.reset();
  showNotice(resetNotice);
  byId('checkpointResetPlayer').textContent = playerLabel(player);
  updateResetSafe(player.status === 'outside');
  dialog.showModal();
  resetReason.focus();
});

resetForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (actionInProgress || !resetSelection) return;
  const reason = resetReason.value.trim();
  if (!reason) {
    showNotice(resetNotice, errors.checkpoint_invalid_reset, 'error');
    resetReason.focus();
    return;
  }

  const { playerId, playerOut, playerIn } = resetSelection;
  const { player } = players.get(playerId);
  beginAction();
  resetConfirm.disabled = resetCancel.disabled = true;
  showNotice(resetNotice);
  try {
    const result = await portalRpc('checkpoint_reset', {
      p_player_id: playerId,
      p_reason: reason,
      p_confirm_safe: resetSafe.checked,
      p_expected_player_out: playerOut,
      p_expected_player_in: playerIn
    });
    applyAction(result);
    dialog.close();
    showNotice(notice, `${playerLabel(player)} — сканы сброшены.`, 'success');
  } catch (error) {
    if (accessErrors.has(error.message)) {
      endAccess(errors[error.message]);
    } else if (error.message === 'checkpoint_state_changed') {
      dialog.close();
      showNotice(notice, errors.checkpoint_state_changed, 'error');
    } else {
      if (error.message === 'checkpoint_reset_requires_safe') updateResetSafe(true);
      showNotice(resetNotice, errors[error.message] || 'Подтверждение сброса не получено. Проверьте показания игрока.', 'error');
    }
  } finally {
    resetConfirm.disabled = resetCancel.disabled = false;
    finishAction();
  }
});

dialog.addEventListener('cancel', event => { if (actionInProgress) event.preventDefault(); });
resetCancel.addEventListener('click', () => dialog.close());
search.addEventListener('input', renderRoster);
outsideOnly.addEventListener('change', renderRoster);
retry.addEventListener('click', loadRoster);
refreshButton.addEventListener('click', loadRoster);
document.addEventListener('visibilitychange', () => { if (!document.hidden) void loadRoster(); });
setInterval(() => { if (!workspace.hidden && !document.hidden) void loadRoster(); }, 6000);
void loadRoster();
