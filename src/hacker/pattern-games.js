const node = (tag, className, content) => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (content != null) element.textContent = content;
  return element;
};

const randomIndex = size => Math.floor(Math.random() * size);

const directions = [
  { code: 'n', label: 'север', row: -1, col: 0, key: 'ArrowUp' },
  { code: 'e', label: 'восток', row: 0, col: 1, key: 'ArrowRight' },
  { code: 's', label: 'юг', row: 1, col: 0, key: 'ArrowDown' },
  { code: 'w', label: 'запад', row: 0, col: -1, key: 'ArrowLeft' }
];

const routeLevels = [
  { side: 4, bends: 2, decoys: .08 },
  { side: 5, bends: 3, decoys: .23 },
  { side: 5, bends: 4, decoys: .50 },
  { side: 6, bends: 5, decoys: .75 },
  { side: 7, bends: 6, decoys: 1 }
];

function makeRoute({ side, bends, decoys }) {
  const bendColumns = Array.from({ length: side }, (_, col) => col);
  for (let i = 0; i < bends; i++) {
    const index = i + randomIndex(side - i);
    [bendColumns[i], bendColumns[index]] = [bendColumns[index], bendColumns[i]];
  }
  const turns = new Set(bendColumns.slice(0, bends));
  let row = randomIndex(side);
  const route = [row * side];
  for (let col = 0; col < side; col++) {
    if (col > 0) route.push(row * side + col);
    if (!turns.has(col)) continue;
    const destinations = [row - 2, row - 1, row + 1, row + 2].filter(next => next >= 0 && next < side);
    const destination = destinations[randomIndex(destinations.length)];
    while (row !== destination) {
      row += Math.sign(destination - row);
      route.push(row * side + col);
    }
  }

  const tiles = Array(side * side).fill(null);
  const directionTo = (tile, next) => directions.findIndex(dir => tile + dir.row * side + dir.col === next);
  for (const [index, tile] of route.entries()) {
    const input = index === 0 ? 3 : directionTo(tile, route[index - 1]);
    const output = index === route.length - 1 ? 1 : directionTo(tile, route[index + 1]);
    tiles[tile] = [input, output];
  }

  for (let index = 0; index < tiles.length; index++) {
    if (!tiles[index] && Math.random() < decoys) tiles[index] = randomIndex(2) ? [0, 1] : [0, 2];
    if (!tiles[index]) continue;
    const rotation = randomIndex(4);
    tiles[index] = tiles[index].map(port => (port + rotation) % 4);
  }

  return { tiles, source: route[0], target: route.at(-1) };
}

function activeRoute(tiles, side, source) {
  const live = new Set();
  let index = source;
  let entry = 3;
  while (tiles[index]?.includes(entry) && !live.has(index)) {
    live.add(index);
    const exit = tiles[index].find(port => port !== entry);
    const { row, col } = directions[exit];
    const nextRow = Math.floor(index / side) + row;
    const nextCol = index % side + col;
    if (nextRow < 0 || nextRow >= side || nextCol < 0 || nextCol >= side) break;
    index = nextRow * side + nextCol;
    entry = (exit + 2) % 4;
  }
  return live;
}

function startRoute({ mount, level, finish }) {
  const settings = routeLevels[level - 1];
  const { side } = settings;
  const { tiles, source, target } = makeRoute(settings);
  // A fully connected shuffle is already a solution. Disconnect the input for a fresh session.
  if (activeRoute(tiles, side, source).has(target) && tiles[target].includes(1)) {
    do {
      tiles[source] = tiles[source].map(port => (port + 1) % 4);
    } while (tiles[source].includes(3));
  }

  const game = node('div', 'hack-route');
  const caption = node('p', 'hack-route-caption', 'ВХ — вход сигнала · ВЫХ — приёмник');
  const board = node('div', 'hack-route-board');
  board.style.setProperty('--route-size', side);
  let solved = false;

  const buttons = tiles.map((ports, index) => {
    if (!ports) {
      const empty = node('span', 'hack-route-tile');
      empty.dataset.empty = '';
      empty.setAttribute('aria-hidden', 'true');
      board.append(empty);
      return null;
    }
    const button = node('button', 'hack-route-tile');
    button.type = 'button';
    button.dataset.index = index;
    if (index === source || index === target) button.dataset.endpoint = index === source ? 'source' : 'target';
    button.addEventListener('click', () => {
      if (solved) return;
      tiles[index] = tiles[index].map(port => (port + 1) % 4);
      paint();
    });
    board.append(button);
    return button;
  });

  function paint() {
    const live = activeRoute(tiles, side, source);
    for (const [index, button] of buttons.entries()) {
      if (!button) continue;
      button.dataset.live = String(live.has(index));
      const ports = tiles[index].map(port => {
        const arm = node('span', 'hack-route-arm');
        arm.dataset.dir = directions[port].code;
        return arm;
      });
      button.replaceChildren(...ports, node('span', 'hack-route-joint'));
      const endpoint = button.dataset.endpoint;
      if (endpoint) button.append(node('span', 'hack-route-port-label', endpoint === 'source' ? 'ВХ' : 'ВЫХ'));
      const labels = tiles[index].map(port => directions[port].label).join(', ');
      const coordinates = `строка ${Math.floor(index / side) + 1}, столбец ${index % side + 1}`;
      const connector = endpoint === 'source' ? 'Вход, ' : endpoint === 'target' ? 'Приёмник, ' : '';
      button.setAttribute('aria-label', `${connector}${coordinates}, жилы: ${labels}`);
    }
    if (live.has(target) && tiles[target].includes(1)) {
      solved = true;
      finish(true, 'Сигнал принят. Трасса замкнута.');
    }
  }

  board.addEventListener('keydown', event => {
    const direction = directions.find(dir => dir.key === event.key);
    const tile = event.target.closest('button[data-index]');
    if (!direction || !tile) return;
    event.preventDefault();
    const index = Number(tile.dataset.index);
    let row = Math.floor(index / side) + direction.row;
    let col = index % side + direction.col;
    while (row >= 0 && row < side && col >= 0 && col < side) {
      const next = buttons[row * side + col];
      if (next) {
        next.focus();
        break;
      }
      row += direction.row;
      col += direction.col;
    }
  });

  game.append(caption, board);
  mount.append(game);
  paint();
}

const waveLevels = [
  { maxCycles: 2, maxGain: 3, phaseSteps: 4, checks: Infinity },
  { maxCycles: 3, maxGain: 4, phaseSteps: 6, checks: 10 },
  { maxCycles: 3, maxGain: 5, phaseSteps: 8, checks: 8 },
  { maxCycles: 4, maxGain: 6, phaseSteps: 12, checks: 6 },
  { maxCycles: 5, maxGain: 8, phaseSteps: 16, checks: 5 }
];
const waveWidth = 600;
const waveHeight = 192;
const samples = 120;
const circle = 2 * Math.PI;

function waveSamples(values, maxGain, phaseSteps) {
  return Array.from({ length: samples + 1 }, (_, index) => {
    const angle = (values.cycles * index / samples + values.phase / phaseSteps) * circle;
    const amplitude = 24 + 48 * (values.gain - 1) / (maxGain - 1);
    return amplitude * Math.sin(angle);
  });
}

const signalPoints = samplesY => samplesY.map((y, index) => (
  `${index * waveWidth / samples},${(waveHeight / 2 - y).toFixed(1)}`
)).join(' ');

function graphElement(tag, attributes = {}) {
  const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  return element;
}

function startWave({ mount, level, finish }) {
  const { maxCycles, maxGain, phaseSteps, checks } = waveLevels[level - 1];
  const target = { cycles: randomIndex(maxCycles) + 1, gain: randomIndex(maxGain) + 1, phase: randomIndex(phaseSteps) };
  const values = { cycles: 1, gain: 1, phase: 0 };
  if (target.cycles === 1 && target.gain === 1 && target.phase === 0) values.phase = Math.floor(phaseSteps / 2);
  const game = node('div', 'hack-wave');
  const legend = node('div', 'hack-wave-legend');
  for (const [trace, name] of [['target', 'Эталон'], ['current', 'Ваш сигнал']]) {
    const key = node('span', '', name);
    key.dataset.trace = trace;
    legend.append(key);
  }
  const screen = node('div', 'hack-wave-screen');
  const graph = graphElement('svg', {
    viewBox: `0 0 ${waveWidth} ${waveHeight}`,
    role: 'img',
    'aria-label': 'Осциллограмма эталонного и текущего сигналов'
  });
  for (let x = 0; x <= waveWidth; x += 50) {
    graph.append(graphElement('line', { class: 'hack-wave-grid-line', x1: x, y1: 0, x2: x, y2: waveHeight }));
  }
  for (let y = 0; y <= waveHeight; y += 24) {
    graph.append(graphElement('line', { class: 'hack-wave-grid-line', x1: 0, y1: y, x2: waveWidth, y2: y }));
  }
  const targetSignal = waveSamples(target, maxGain, phaseSteps);
  const current = graphElement('polyline', { class: 'hack-wave-current', fill: 'none' });
  graph.append(graphElement('polyline', { class: 'hack-wave-target', points: signalPoints(targetSignal), fill: 'none' }), current);
  screen.append(graph);

  const controls = node('div', 'hack-wave-controls');
  const comparison = node('p', 'hack-wave-readout');
  const feedback = node('p', 'hack-wave-feedback');
  feedback.setAttribute('role', 'status');
  const submit = node('button', 'hack-wave-check', 'Проверить синхронизацию');
  submit.type = 'button';
  let remaining = checks;
  let ended = false;

  const sliders = [
    { key: 'cycles', title: 'Частота', min: 1, max: maxCycles, description: num => `${num} цикл/кадр` },
    { key: 'gain', title: 'Амплитуда', min: 1, max: maxGain, description: num => `${num} дел.` },
    { key: 'phase', title: 'Фаза', min: 0, max: phaseSteps - 1, description: num => `${Number((num * 360 / phaseSteps).toFixed(1))}°` }
  ];
  for (const { key, title, min, max, description } of sliders) {
    const label = node('label', 'hack-wave-control');
    const input = node('input');
    input.type = 'range';
    input.min = min;
    input.max = max;
    input.value = values[key];
    input.setAttribute('aria-label', title);
    const output = node('span', 'hack-wave-control-value', description(values[key]));
    input.setAttribute('aria-valuetext', output.textContent);
    input.addEventListener('input', () => {
      if (ended) return;
      values[key] = Number(input.value);
      output.textContent = description(values[key]);
      input.setAttribute('aria-valuetext', output.textContent);
      feedback.textContent = '';
      paint();
    });
    label.append(node('span', '', title), output, input);
    controls.append(label);
  }

  const matches = () => sliders.every(({ key }) => values[key] === target[key]);
  function paint() {
    const signal = waveSamples(values, maxGain, phaseSteps);
    current.setAttribute('points', signalPoints(signal));
    const total = signal.reduce((difference, sample, index) => difference + Math.abs(sample - targetSignal[index]), 0);
    const similarity = matches() ? 100 : Math.max(0, Math.min(99, Math.round(100 - total / signal.length)));
    screen.dataset.matched = String(matches());
    const limit = Number.isFinite(remaining) ? ` · Осталось проверок: ${remaining}` : '';
    comparison.textContent = `Совпадение формы: ${similarity}%${limit}`;
  }

  submit.addEventListener('click', () => {
    if (ended) return;
    if (matches()) {
      ended = true;
      finish(true, 'Эталон и ваш сигнал совпали. Канал синхронизирован.');
      return;
    }
    remaining--;
    paint();
    if (remaining === 0) {
      ended = true;
      finish(false, 'Лимит проверок исчерпан.');
    } else {
      feedback.textContent = 'Сигналы ещё расходятся.';
    }
  });

  game.append(legend, screen, comparison, controls, submit, feedback);
  mount.append(game);
  paint();
}

export const patternGames = [
  {
    id: 'circuit',
    title: 'Перехват трассы',
    category: 'Коммутационная панель',
    summary: 'Соберите линию связи из разрозненных проводящих плиток.',
    instructions: 'Поворачивайте плитки по часовой стрелке, пока подсвеченная трасса не соединит вход слева с приёмником справа. Стрелки переводят фокус, Enter поворачивает плитку. На сложных уровнях больше поле и число лишних сегментов.',
    start: startRoute
  },
  {
    id: 'wave',
    title: 'Синхронизация сигнала',
    category: 'Осциллограф',
    summary: 'Подгоните свой сигнал под форму эталона на двухканальном экране.',
    instructions: 'Совместите линии, меняя число циклов, амплитуду и фазу, затем проверьте результат кнопкой. На сложных уровнях настроек больше, а число проверок ограничено.',
    start: startWave
  }
];
