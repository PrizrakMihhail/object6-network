import { portalElement, portalRoles, portalRpc } from './portal-access.js';
import { getNetworkSession } from '../shared/network-session.js';

const routingModes = document.querySelectorAll('.routing-switch button');
routingModes.forEach(button => button.addEventListener('click', () => {
  for (const mode of routingModes) {
    const selected = mode === button;
    mode.classList.toggle('active', selected);
    mode.setAttribute('aria-pressed', String(selected));
    document.getElementById(mode.getAttribute('aria-controls')).hidden = !selected;
  }
}));
const routingAccess = document.getElementById('routingAccessDialog');
const rndPage = document.getElementById('rnd');
const cardDialog = document.getElementById('rndCardDialog');
const plazaDialog = document.getElementById('plazaDialog');
const reactorDialog = document.getElementById('reactorDialog');
const conditions = [
  ['ok', 'Работает'],
  ['warn', 'Работает с перебоями'],
  ['critical', 'Критическое состояние']
];

function field(label, input) {
  const wrapper = portalElement('label', label);
  wrapper.append(input);
  return wrapper;
}

function renderCard(dialog, node, token) {
  const controls = dialog.querySelector('.rnd-controls');
  const slug = node.dataset.structureSlug;
  const status = node.querySelector('.routing-status').textContent;
  const description = node.querySelector('.routing-description')?.textContent ?? '';
  controls.replaceChildren();
  if (dialog === cardDialog) {
    cardDialog.querySelector('h2').textContent = node.querySelector('.routing-name').textContent;
    const state = portalElement('p', status, 'rnd-state');
    state.dataset.condition = node.dataset.condition;
    controls.append(state);
    if (description) controls.append(portalElement('p', description, 'rnd-description'));
    if (slug === 'medical-block') {
      const link = portalElement('a', 'Открыть Медблок', 'portal-button');
      link.href = 'medicine.html';
      controls.append(link);
    }
  }

  const editor = portalElement('details', null, 'rnd-editor');
  const form = portalElement('form', null, 'portal-form');
  const level = portalElement('select');
  const caption = portalElement('input');
  const notes = portalElement('textarea');
  const save = portalElement('button', 'Сохранить', 'portal-button');
  const feedback = portalElement('p', null, 'portal-feedback');
  feedback.setAttribute('role', 'status');
  if (slug === 'electric-power') level.append(new Option('Автоматически · по игре реактора', 'auto'));
  for (const [value, label] of conditions) level.append(new Option(label, value));
  level.value = slug === 'electric-power' && node.dataset.manualOverride !== 'true' ? 'auto' : node.dataset.condition;
  caption.value = status;
  caption.maxLength = 120;
  caption.required = true;
  notes.value = description;
  notes.maxLength = 1000;
  notes.rows = 3;
  const toggleAuto = () => { caption.disabled = notes.disabled = level.value === 'auto'; };
  level.addEventListener('change', toggleAuto);
  toggleAuto();
  form.append(field('Состояние', level), field('Текст статуса на карте', caption),
    field('Описание', notes), save, feedback);
  editor.append(portalElement('summary', 'Изменить статус'), form);
  controls.append(editor);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (save.disabled || getNetworkSession() !== token) return;
    const changes = {
      p_slug: slug, p_condition: level.value, p_status: caption.value, p_description: notes.value
    };
    save.disabled = true;
    feedback.textContent = 'Сохранение…';
    try {
      await portalRpc('rnd_update_system_status', changes, token);
      const state = controls.querySelector('.rnd-state');
      if (state && controls.contains(form)) {
        state.dataset.condition = changes.p_condition;
        state.textContent = changes.p_status.trim();
        const prior = controls.querySelector('.rnd-description');
        if (prior) prior.remove();
        if (changes.p_description.trim()) state.after(portalElement('p', changes.p_description.trim(), 'rnd-description'));
      }
      document.dispatchEvent(new Event('structures-changed'));
      feedback.textContent = 'Сохранено.';
    } catch (error) {
      feedback.textContent = {
        rnd_forbidden: 'Нет доступа. Для изменения статуса нужна роль ENGINEER.',
        session_expired: 'Сессия истекла. Войдите в Сеть снова.',
        admin_invalid_system_status: 'Проверьте текст статуса и описание.'
      }[error.message] || 'Сохранить статус не удалось. Повторите попытку.';
    } finally {
      save.disabled = false;
    }
  });
}

let opening = false;
for (const node of document.querySelectorAll('button.routing-node')) {
  node.addEventListener('click', async () => {
    if (opening) return;
    opening = true;
    const token = getNetworkSession();
    let roles = [];
    try {
      roles = await portalRoles();
    } catch {
      // A failed authorization check grants no access.
    } finally {
      opening = false;
    }
    if (rndPage.hidden || token !== getNetworkSession() || (plazaDialog.contains(node) && !plazaDialog.open)) return;
    if (!roles.includes('ENGINEER')) {
      if (!routingAccess.open) routingAccess.showModal();
      return;
    }
    const dialog = node.id === 'reactorNode' ? reactorDialog : node.id === 'plazaNode' ? plazaDialog : cardDialog;
    renderCard(dialog, node, token);
    if (dialog === reactorDialog) node.dispatchEvent(new Event('reactor-open'));
    else dialog.showModal();
  });
}

window.addEventListener('network-session-change', () => {
  for (const dialog of [cardDialog, plazaDialog, reactorDialog]) {
    if (dialog.open) dialog.close();
  }
});
function drawLines(graph) {
  if (!graph.clientWidth) return;
  const hub = graph.querySelector('.routing-hub');
  const svg = graph.querySelector('.routing-lines');
  const center = node => ({
    x: node.offsetLeft + node.offsetWidth / 2,
    y: node.offsetTop + node.offsetHeight / 2
  });
  const origin = center(hub);
  const lines = Array.from(graph.querySelectorAll('.routing-node:not(.routing-hub)'), node => {
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    const destination = center(node);
    line.setAttribute('x1', origin.x);
    line.setAttribute('y1', origin.y);
    line.setAttribute('x2', destination.x);
    line.setAttribute('y2', destination.y);
    line.classList.toggle('routing-line-warning', node.dataset.condition === 'warn');
    if (node.id === 'reactorNode') line.classList.add('routing-line-reactor');
    return line;
  });
  svg.replaceChildren(...lines);
}

const routingObserver = new ResizeObserver(entries => {
  for (const { target } of entries) drawLines(target);
});
const conditionObserver = new MutationObserver(records => {
  const changedGraphs = new Set(records.map(({ target }) => target.closest('.routing-graph')));
  for (const graph of changedGraphs) drawLines(graph);
});
for (const graph of document.querySelectorAll('.routing-graph')) {
  routingObserver.observe(graph);
  conditionObserver.observe(graph, { subtree: true, attributeFilter: ['data-condition'] });
}
