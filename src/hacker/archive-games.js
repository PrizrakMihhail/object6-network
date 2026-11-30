const tapeSizes = [4, 5, 6, 7, 8];
const tapeMarkers = ['АВ', 'ЗТ', 'МФ', 'КГ', 'УН', 'ДС', 'ЧП'];
const tapeLabels = ['Янтарь', 'Блик', 'Клин', 'Дым', 'Ртуть', 'Ноль', 'Спектр', 'Тень'];
const punchLevels = [
  { rows: 3, columns: 3, strikes: 3 },
  { rows: 3, columns: 4, strikes: 5 },
  { rows: 4, columns: 4, strikes: 7 },
  { rows: 4, columns: 5, strikes: 9 },
  { rows: 5, columns: 5, strikes: 12 }
];

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function button(text) {
  const node = element('button', 'hack-button', text);
  node.type = 'button';
  return node;
}

function shuffle(source) {
  const result = [...source];
  for (let index = result.length - 1; index > 0; index--) {
    const exchange = Math.floor(Math.random() * (index + 1));
    [result[index], result[exchange]] = [result[exchange], result[index]];
  }
  return result;
}

function tapePuzzle(level) {
  const size = tapeSizes[level - 1];
  const markers = ['НАЧАЛО', ...shuffle(tapeMarkers).slice(0, size - 1), 'КОНЕЦ'];
  const labels = shuffle(tapeLabels);
  const pieces = shuffle(Array.from({ length: size }, (_, index) => ({
    id: index,
    label: labels[index],
    left: markers[index],
    right: markers[index + 1],
    reversed: level >= 3 && Math.random() < .42
  })));
  if (pieces.every((piece, index) => piece.id === index && !piece.reversed)) {
    [pieces[0], pieces[1]] = [pieces[1], pieces[0]];
  }
  if (level >= 3 && pieces.every(piece => !piece.reversed)) pieces[0].reversed = true;
  return pieces;
}

function tapeEdges(piece) {
  return piece.reversed ? [piece.right, piece.left] : [piece.left, piece.right];
}

function startTape({ mount, level, finish }) {
  const view = element('div', 'hack-tape');
  const order = element('ol', 'hack-tape-deck');
  order.setAttribute('aria-label', 'Порядок фрагментов ленты');
  const endpoints = element('p', 'hack-tape-endpoints', 'Подача ленты: НАЧАЛО → КОНЕЦ');
  const feedback = element('p', 'hack-tape-feedback');
  feedback.setAttribute('role', 'status');
  const pieces = tapePuzzle(level);
  let done = false;

  for (const piece of pieces) {
    const row = element('li', 'hack-tape-block');
    row.tabIndex = -1;
    const left = element('span', 'hack-tape-mark');
    left.dataset.edge = 'left';
    const right = element('span', 'hack-tape-mark');
    right.dataset.edge = 'right';
    const label = element('strong', 'hack-tape-label', piece.label);
    const marks = element('div', 'hack-tape-marks');
    marks.append(left, label, right);
    const controls = element('div', 'hack-tape-controls');
    const up = button('↑');
    const down = button('↓');
    up.setAttribute('aria-label', `Поднять фрагмент «${piece.label}»`);
    down.setAttribute('aria-label', `Опустить фрагмент «${piece.label}»`);
    up.addEventListener('click', () => move(piece, -1, up));
    down.addEventListener('click', () => move(piece, 1, down));
    controls.append(up, down);
    let reverse;
    if (level >= 3) {
      reverse = button('↔');
      reverse.setAttribute('aria-label', `Развернуть фрагмент «${piece.label}»`);
      reverse.addEventListener('click', () => {
        piece.reversed = !piece.reversed;
        render();
      });
      controls.append(reverse);
    }
    row.append(marks, controls);
    Object.assign(piece, { row, leftMark: left, rightMark: right, up, down, reverse });
  }
  view.append(endpoints, order, feedback);
  mount.append(view);

  function move(piece, delta, control) {
    const index = pieces.indexOf(piece);
    const next = index + delta;
    if (done || next < 0 || next >= pieces.length) return;
    [pieces[index], pieces[next]] = [pieces[next], pieces[index]];
    render();
    (control.disabled ? piece.row : control).focus({ preventScroll: true });
  }

  function render() {
    const edges = pieces.map(tapeEdges);
    const fits = ['НАЧАЛО' === edges[0][0]];
    for (let index = 1; index < edges.length; index++) {
      fits.push(edges[index - 1][1] === edges[index][0]);
    }
    fits.push(edges.at(-1)[1] === 'КОНЕЦ');
    done = fits.every(Boolean);

    pieces.forEach((piece, index) => {
      const [left, right] = edges[index];
      piece.leftMark.textContent = left;
      piece.leftMark.setAttribute('aria-label', `Входной стык ${left}`);
      piece.rightMark.textContent = right;
      piece.rightMark.setAttribute('aria-label', `Выходной стык ${right}`);
      piece.row.toggleAttribute('data-fit-left', fits[index]);
      piece.row.toggleAttribute('data-fit-right', fits[index + 1]);
      piece.up.disabled = done || index === 0;
      piece.down.disabled = done || index === pieces.length - 1;
      if (piece.reverse) piece.reverse.disabled = done;
      if (order.children[index] !== piece.row) order.insertBefore(piece.row, order.children[index] ?? null);
    });

    feedback.textContent = `Совпавшие стыки: ${fits.filter(Boolean).length} / ${fits.length}`;
    if (done) finish(true, 'Лента сшита. Архивная запись восстановлена.');
  }

  render();
}

function punchStencil(index, rows, columns) {
  const row = Math.floor(index / columns);
  const column = index % columns;
  const crossed = [index];
  if (row > 0) crossed.push(index - columns);
  if (row < rows - 1) crossed.push(index + columns);
  if (column > 0) crossed.push(index - 1);
  if (column < columns - 1) crossed.push(index + 1);
  return crossed;
}

function punchPuzzle({ rows, columns, strikes }) {
  const count = rows * columns;
  const template = Array.from({ length: count }, () => Math.random() < .44);
  if (template.every(value => value === template[0])) template[0] = !template[0];

  const stencils = Array.from({ length: count }, (_, index) => punchStencil(index, rows, columns));
  const initial = [...template];
  const moves = shuffle(stencils.map((_, index) => index)).slice(0, strikes);
  for (const index of moves) {
    for (const cell of stencils[index]) initial[cell] = !initial[cell];
  }
  if (initial.every((value, index) => value === template[index])) {
    const last = moves.pop();
    for (const cell of stencils[last]) initial[cell] = !initial[cell];
  }
  return { template, initial, stencils, moves };
}

function startPunch({ mount, level, finish }) {
  const configuration = punchLevels[level - 1];
  const { columns } = configuration;
  const { template, initial, stencils } = punchPuzzle(configuration);
  const view = element('div', 'hack-punch');
  const panels = element('div', 'hack-punch-pair');
  const target = element('section', 'hack-punch-panel');
  const working = element('section', 'hack-punch-panel');
  const reference = element('div', 'hack-punch-board hack-punch-reference');
  reference.setAttribute('aria-hidden', 'true');
  const board = element('div', 'hack-punch-board');
  board.setAttribute('role', 'group');
  board.setAttribute('aria-label', 'Рабочая перфокарта');
  for (const grid of [reference, board]) grid.style.setProperty('--punch-cols', columns);
  const legend = element('p', 'hack-punch-legend', '● — отверстие · ◦ — целая ячейка');
  const status = element('p', 'hack-punch-status');
  status.setAttribute('role', 'status');
  const actions = element('div', 'hack-punch-actions');
  const reset = button('Сбросить карту');
  let card = [...initial];
  let strokes = 0;
  let done = false;

  reference.append(...template.map(hole => {
    const cell = element('span', 'hack-punch-cell', hole ? '●' : '◦');
    cell.dataset.fixed = '';
    cell.toggleAttribute('data-hole', hole);
    return cell;
  }));
  const keys = template.map((_, index) => {
    const key = button('');
    key.classList.add('hack-punch-cell');
    key.addEventListener('click', () => {
      if (done) return;
      for (const cell of stencils[index]) card[cell] = !card[cell];
      strokes++;
      update();
    });
    key.addEventListener('keydown', event => {
      const delta = { ArrowUp: -columns, ArrowDown: columns, ArrowLeft: -1, ArrowRight: 1 }[event.key];
      if (!delta) return;
      const next = index + delta;
      const wraps = Math.abs(delta) === 1 && Math.floor(index / columns) !== Math.floor(next / columns);
      if (wraps || !keys[next]) return;
      event.preventDefault();
      keys[next].focus();
    });
    return key;
  });
  board.append(...keys);
  target.append(element('h4', null, 'Образец'), reference);
  working.append(element('h4', null, 'Рабочая карта'), board);
  panels.append(target, working);
  actions.append(reset);
  view.append(legend, panels, status, actions);
  mount.append(view);

  reset.addEventListener('click', () => {
    card = [...initial];
    strokes = 0;
    update();
  });

  function update() {
    const differences = card.reduce((count, hole, index) => count + Number(hole !== template[index]), 0);
    done = differences === 0;
    keys.forEach((key, index) => {
      const hole = card[index];
      const row = Math.floor(index / columns) + 1;
      const column = index % columns + 1;
      key.textContent = hole ? '●' : '◦';
      key.setAttribute('aria-pressed', String(hole));
      key.setAttribute('aria-label', `Строка ${row}, столбец ${column}. По образцу ${template[index] ? 'отверстие' : 'целая ячейка'}`);
      key.toggleAttribute('data-hole', hole);
      key.toggleAttribute('data-matched', hole === template[index]);
      key.disabled = done;
    });
    status.textContent = `Отличий от образца: ${differences}. Ударов: ${strokes}.`;
    reset.disabled = done || !strokes;
    if (done) finish(true, 'Перфокарта совпала с образцом. Считывание завершено.');
  }

  update();
}

export const archiveGames = [
  {
    id: 'tape-splice',
    title: 'Сшивка ленты',
    category: 'Магнитный архив',
    summary: 'Восстановите запись из перепутанных фрагментов магнитной ленты.',
    instructions: 'Перемещайте фрагменты стрелками ↑ и ↓. Правый стык каждого фрагмента должен совпасть с левым стыком следующего. Начните меткой «НАЧАЛО», закончите меткой «КОНЕЦ». С третьего уровня кнопка ↔ переворачивает фрагмент.',
    start: startTape
  },
  {
    id: 'punch-reader',
    title: 'Считыватель перфокарт',
    category: 'Механический ввод',
    summary: 'Ударным трафаретом восстановите рисунок отверстий на перфокарте.',
    instructions: 'Повторите образец на рабочей карте. Нажатие пробивает целые ячейки и закрывает отверстия в выбранной позиции и у её четырёх соседей. Стрелки на клавиатуре перемещают фокус. Число отличий обновляется после каждого удара.',
    start: startPunch
  }
];
