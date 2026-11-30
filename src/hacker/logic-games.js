const signalPads = [
  ['◇', 'Альфа'],
  ['⊕', 'Бета'],
  ['△', 'Гамма'],
  ['□', 'Дельта'],
  ['∥', 'Эпсилон'],
  ['∿', 'Дзета']
];

const memoryLevels = [
  { pads: 4, rounds: 3, firstLength: 2, pulse: 700, gap: 250, strikes: 3, replays: 3 },
  { pads: 4, rounds: 4, firstLength: 3, pulse: 640, gap: 230, strikes: 3, replays: 3 },
  { pads: 5, rounds: 4, firstLength: 3, pulse: 580, gap: 210, strikes: 3, replays: 2 },
  { pads: 6, rounds: 5, firstLength: 4, pulse: 510, gap: 180, strikes: 2, replays: 2 },
  { pads: 6, rounds: 5, firstLength: 5, pulse: 450, gap: 160, strikes: 2, replays: 1 }
];

const registerLevels = [
  { length: 3, maximum: 4, attempts: 5 },
  { length: 4, maximum: 5, attempts: 5 },
  { length: 5, maximum: 7, attempts: 4 },
  { length: 6, maximum: 8, attempts: 4 },
  { length: 7, maximum: 9, attempts: 3 }
];

function randomValue(count) {
  return Math.floor(Math.random() * count);
}

function make(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text != null) element.textContent = text;
  return element;
}

function action(label) {
  const button = make('button', 'hack-button', label);
  button.type = 'button';
  return button;
}

function startSignalEcho({ mount, level, finish }) {
  const config = memoryLevels[level - 1];
  const view = make('div', 'hack-memory');
  view.tabIndex = 0;
  view.setAttribute('aria-label', 'Панель воспроизведения сигнала');

  const status = make('p', 'hack-memory-status');
  status.setAttribute('role', 'status');
  const progress = make('p', 'hack-memory-progress');
  const pads = make('div', 'hack-memory-pads');
  pads.style.setProperty('--pad-count', String(config.pads));
  const history = make('p', 'hack-memory-history');
  history.setAttribute('aria-label', 'Введённая последовательность');
  const controls = make('div', 'hack-memory-actions');
  const replay = action('Повторить сигнал');
  controls.append(replay);
  view.append(status, progress, pads, history, controls);
  mount.append(view);

  let round = 1;
  let strikes = config.strikes;
  let replays = config.replays;
  let phase = 'ready';
  let entered = [];
  let timer;
  const sequence = Array.from({ length: config.firstLength }, () => randomValue(config.pads));

  const buttons = signalPads.slice(0, config.pads).map(([symbol, name], index) => {
    const button = action('');
    button.classList.add('hack-memory-pad');
    const glyph = make('strong', '', symbol);
    glyph.setAttribute('aria-hidden', 'true');
    button.append(glyph, make('small', '', `${index + 1} · ${name}`));
    button.addEventListener('click', () => accept(index));
    return button;
  });
  pads.append(...buttons);

  function setState(state, message) {
    phase = state;
    status.textContent = message;
    status.dataset.state = state;
    progress.textContent = `Раунд ${round} из ${config.rounds} · Сигналов: ${sequence.length} · Попыток: ${strikes}`;
    history.textContent = entered.length
      ? entered.map(index => signalPads[index][0]).join('  ')
      : 'Ввод пока пуст';
    for (const button of buttons) button.disabled = state !== 'input';
    replay.disabled = state !== 'retry' && (state !== 'input' || !replays);
    replay.textContent = state === 'retry' ? 'Повторить раунд' : `Повторить сигнал (${replays})`;
  }

  function end(success, message) {
    clearTimeout(timer);
    setState('done', message);
    finish(success, message);
  }

  function play() {
    entered = [];
    setState('playback', 'Запомните порядок сигналов.');
    let pulseIndex = 0;

    function nextPulse() {
      if (pulseIndex === sequence.length) {
        setState('input', 'Воспроизведите последовательность.');
        return;
      }
      const button = buttons[sequence[pulseIndex++]];
      button.setAttribute('data-lit', '');
      timer = setTimeout(() => {
        button.removeAttribute('data-lit');
        timer = setTimeout(nextPulse, config.gap);
      }, config.pulse);
    }

    timer = setTimeout(nextPulse, 550);
  }

  function accept(index) {
    if (phase !== 'input') return;
    if (index !== sequence[entered.length]) {
      strikes--;
      if (!strikes) return end(false, 'Последовательность потеряна. Попытки исчерпаны.');
      setState('retry', 'Сигнал не совпал. Повторите раунд.');
      replay.focus({ preventScroll: true });
      return;
    }
    entered.push(index);
    if (entered.length < sequence.length) {
      setState('input', 'Воспроизведите последовательность.');
      return;
    }
    if (round === config.rounds) return end(true, 'Эхо восстановлено. Канал синхронизирован.');

    setState('advance', 'Раунд принят. Готовится следующая передача.');
    view.focus({ preventScroll: true });
    timer = setTimeout(() => {
      round++;
      sequence.push(randomValue(config.pads));
      play();
    }, 900);
  }

  replay.addEventListener('click', () => {
    if (phase !== 'retry' && (phase !== 'input' || !replays)) return;
    if (phase === 'input') replays--;
    view.focus({ preventScroll: true });
    play();
  });
  view.addEventListener('keydown', event => {
    if (phase !== 'input' || event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
    const index = Number(event.key) - 1;
    if (!Number.isInteger(index) || index < 0 || index >= buttons.length) return;
    event.preventDefault();
    accept(index);
  });

  view.focus({ preventScroll: true });
  play();
  return () => clearTimeout(timer);
}

function makeRegister(level, config) {
  const code = Array.from({ length: config.length }, () => randomValue(config.maximum + 1));
  const clues = [];
  const signs = [1];

  for (let index = 0; index < code.length - 1; index++) {
    // A difference preserves the previous sign; a sum flips it.
    const difference = level > 1 && (index === 0 || randomValue(2) === 0);
    const result = difference ? code[index] - code[index + 1] : code[index] + code[index + 1];
    clues.push(`Ячейка ${index + 1} ${difference ? '−' : '+'} ячейка ${index + 2} = ${result}`);
    signs.push(difference ? signs[index] : -signs[index]);
  }

  if (level === 1) {
    clues.push(`Ячейка 1 = ${code[0]}`);
  } else {
    // Every selected cell has the same dependence on cell 1, so the checksum is unique.
    const indices = signs.flatMap((sign, index) => sign === 1 ? [index] : []);
    const checksum = indices.reduce((total, index) => total + code[index], 0);
    clues.push(`Сумма ячеек ${indices.map(index => index + 1).join(', ')} = ${checksum}`);
  }
  return { code, clues };
}

function startAccessRegister({ mount, level, finish }) {
  const config = registerLevels[level - 1];
  const { code, clues } = makeRegister(level, config);
  const view = make('div', 'hack-code');
  const log = make('ul', 'hack-code-clues');
  log.setAttribute('aria-label', 'Уцелевшие контрольные записи');
  for (const clue of clues) log.append(make('li', '', clue));

  const form = make('form');
  const slots = make('div', 'hack-code-slots');
  const actions = make('div', 'hack-code-actions');
  const message = make('p', 'hack-code-message');
  message.setAttribute('role', 'status');
  const submit = action('Проверить код');
  submit.type = 'submit';
  actions.append(submit);
  form.append(slots, actions, message);
  view.append(log, form);
  mount.append(view);

  const fields = code.map((_, index) => {
    const label = make('label', 'hack-code-slot');
    const field = make('select');
    const placeholder = make('option', '', '—');
    placeholder.value = '';
    field.append(placeholder);
    field.required = true;
    for (let digit = 0; digit <= config.maximum; digit++) {
      const option = make('option', '', String(digit));
      option.value = String(digit);
      field.append(option);
    }
    label.append(make('span', '', `Ячейка ${index + 1}`), field);
    slots.append(label);
    return field;
  });

  let attempts = config.attempts;
  let done = false;
  message.textContent = `Допустимые цифры: 0–${config.maximum}. Попыток: ${attempts}.`;

  function complete(success, text) {
    done = true;
    for (const field of fields) field.disabled = true;
    submit.disabled = true;
    message.dataset.state = success ? 'success' : 'failure';
    message.textContent = text;
    finish(success, text);
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    if (done || fields.some(field => field.value === '')) return;
    const matches = fields.filter((field, index) => Number(field.value) === code[index]).length;
    if (matches === code.length) return complete(true, 'Код восстановлен. Регистр открыт.');

    attempts--;
    if (!attempts) {
      return complete(false, `Регистр заблокирован. Контрольный код: ${code.join(' ')}.`);
    }
    message.dataset.state = 'retry';
    message.textContent = `Совпало позиций: ${matches} из ${code.length}. Осталось попыток: ${attempts}.`;
  });
}

export const logicGames = [
  {
    id: 'signal-echo',
    title: 'Эхо терминала',
    category: 'Память',
    summary: 'Повтори импульсы релейной панели, чтобы восстановить связь.',
    instructions: 'Запомни порядок подсвеченных ячеек и воспроизведи его кнопками или клавишами с их номерами. В каждом раунде к сигналу добавляется один импульс. Кнопка повтора показывает текущую последовательность заново.',
    start: startSignalEcho
  },
  {
    id: 'access-register',
    title: 'Ключевой регистр',
    category: 'Дедукция',
    summary: 'Собери цифровой код из контрольных записей старого регистра.',
    instructions: 'По суммам, разностям и контрольной записи выведи по одной цифре для каждой ячейки. Числа в подсказках — результаты обычных вычислений. После проверки регистр показывает только число цифр на правильных местах.',
    start: startAccessRegister
  }
];
