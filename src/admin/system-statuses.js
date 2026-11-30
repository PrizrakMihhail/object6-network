function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

const conditions = [
  ['ok', 'Работает'],
  ['warn', 'Работает с перебоями'],
  ['critical', 'Критическое состояние']
];

function field(label, input) {
  const result = element('label', label);
  result.append(input);
  return result;
}

export function connectSystemStatuses({ rpc, setStatus, onError }) {
  const list = document.getElementById('adminSystemsList');
  const status = document.getElementById('adminSystemsStatus');
  const retry = document.getElementById('adminSystemsRetry');
  let loading = false;
  let loaded = false;

  function makeEditor(record) {
    const form = element('form', null, 'admin-system-form admin-fields');
    const name = element('h4', record.name);
    const level = element('select');
    const caption = element('input');
    const description = element('textarea');
    const save = element('button', 'Сохранить', 'admin-button');
    const feedback = element('p', null, 'admin-status');
    feedback.setAttribute('role', 'status');
    const reactor = record.slug === 'electric-power';
    if (reactor) level.append(new Option('Автоматически · по игре реактора', 'auto'));
    for (const [value, label] of conditions) level.append(new Option(label, value));
    level.value = reactor && !record.manual_override ? 'auto' : record.condition;
    caption.value = record.status ?? '';
    caption.maxLength = 120;
    caption.required = true;
    description.value = record.description ?? '';
    description.maxLength = 1000;
    description.rows = 2;
    const toggleAuto = () => { caption.disabled = description.disabled = level.value === 'auto'; };
    level.addEventListener('change', toggleAuto);
    toggleAuto();
    form.append(name, field('Состояние', level), field('Текст статуса на карте', caption),
      field('Описание', description), save, feedback);
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (save.disabled) return;
      save.disabled = true;
      setStatus(feedback, 'Сохранение…');
      try {
        await rpc('update_system_status', {
          p_slug: record.slug, p_status: caption.value, p_condition: level.value, p_description: description.value
        });
        setStatus(feedback, 'Сохранено.');
      } catch (error) {
        onError(error, feedback);
      } finally {
        save.disabled = false;
      }
    });
    return form;
  }

  async function load() {
    if (loaded || loading) return;
    loading = true;
    retry.hidden = true;
    setStatus(status, 'Загрузка узлов…');
    try {
      const rows = await rpc('system_statuses');
      list.replaceChildren();
      for (const [kind, label] of [['system', 'Системы'], ['structure', 'Структуры']]) {
        const section = element('section');
        const cards = element('div', null, 'admin-system-cards');
        const records = rows.filter(row => row.kind === kind);
        cards.append(...records.map(makeEditor));
        section.append(element('h3', label), cards);
        list.append(section);
      }
      loaded = true;
      setStatus(status, rows.length ? '' : 'В базе нет узлов.');
    } catch (error) {
      retry.hidden = false;
      onError(error, status);
    } finally {
      loading = false;
    }
  }

  retry.addEventListener('click', load);
  return load;
}
