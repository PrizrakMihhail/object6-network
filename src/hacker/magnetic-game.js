const glyphs = ['·', '◇', '⊕', '▣', '△', '✦'];
const signalNames = ['Пустая ячейка', 'Ромб', 'Крест', 'Квадрат', 'Треугольник', 'Звезда'];
const levels = [
  { moves: 3, minimum: 4, stamp: ['010', '121', '012'] },
  { moves: 5, minimum: 5, stamp: ['130', '223', '012'] },
  { moves: 7, minimum: 8, stamp: ['0120', '1231', '3402', '2034'] },
  { moves: 9, minimum: 10, stamp: ['3401', '1452', '5230', '0415'] },
  { moves: 12, minimum: 15, stamp: ['01320', '15143', '42501', '23154', '50432'] },
];

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

function randomIndex(length) {
  return Math.floor(Math.random() * length);
}

function rotateLine(board, { axis, index, direction }) {
  const size = board.length;
  const row = axis === 'row';
  const line = row ? [...board[index]] : board.map(cells => cells[index]);
  for (let position = 0; position < size; position++) {
    const destination = (position + direction + size) % size;
    if (row) board[index][destination] = line[position];
    else board[destination][index] = line[position];
  }
}

function difference(board, target) {
  return board.flat().filter((value, index) => value !== target[Math.floor(index / board.length)][index % board.length]).length;
}

function createPuzzle(spec) {
  const size = spec.stamp.length;
  const yFlip = randomIndex(2) === 1;
  const xFlip = randomIndex(2) === 1;
  const transpose = randomIndex(2) === 1;
  const target = Array.from({ length: size }, (_, row) => Array.from({ length: size }, (_, col) => {
    const y = yFlip ? size - 1 - row : row;
    const x = xFlip ? size - 1 - col : col;
    return Number(transpose ? spec.stamp[x][y] : spec.stamp[y][x]);
  }));
  const firstAxis = randomIndex(2);
  let best;
  let bestScore = 0;
  for (let attempt = 0; attempt < 36; attempt++) {
    const board = target.map(line => [...line]);
    const scramble = Array.from({ length: spec.moves }, (_, step) => ({
      axis: (step + firstAxis) % 2 === 0 ? 'row' : 'col',
      index: randomIndex(size),
      direction: randomIndex(2) === 0 ? -1 : 1,
    }));
    for (const move of scramble) rotateLine(board, move);
    const score = difference(board, target);
    if (score > bestScore) {
      best = { target, board, scramble };
      bestScore = score;
    }
    if (score >= spec.minimum) return best;
  }
  if (best) return best;

  // Each stamp has a non-uniform first row. Even a degenerate random source leaves a solvable board.
  const board = target.map(line => [...line]);
  const scramble = [{ axis: 'row', index: 0, direction: 1 }];
  rotateLine(board, scramble[0]);
  return { target, board, scramble };
}

function finalInverse(scramble, moves, size) {
  const reduced = [];
  for (const move of [...scramble, ...moves]) {
    const last = reduced.at(-1);
    if (last?.axis === move.axis && last.index === move.index) {
      last.direction = (last.direction + move.direction + size) % size;
      if (last.direction === 0) reduced.pop();
    } else {
      reduced.push({ ...move, direction: (move.direction + size) % size });
    }
  }
  const mark = reduced.at(-1);
  if (!mark) return null;
  return { ...mark, direction: mark.direction <= size / 2 ? -1 : 1 };
}

function shiftDescription({ axis, index, direction }) {
  if (axis === 'row') return `Сдвинуть строку ${index + 1} ${direction === 1 ? 'вправо' : 'влево'}`;
  return `Сдвинуть столбец ${index + 1} ${direction === 1 ? 'вниз' : 'вверх'}`;
}

function fillCell(cell, value, row, col, matched = false) {
  cell.dataset.signal = String(value);
  cell.toggleAttribute('data-matched', matched);
  cell.textContent = glyphs[value];
  cell.setAttribute('aria-label', `Строка ${row + 1}, столбец ${col + 1}. ${signalNames[value]}${matched ? '. Совпадает' : ''}`);
}

function button(label, extraClass) {
  const element = node('button', extraClass ? `hack-button ${extraClass}` : 'hack-button', label);
  element.type = 'button';
  return element;
}

function start({ mount, level, finish }) {
  const spec = levels[level - 1];
  const { target, board, scramble } = createPuzzle(spec);
  const size = target.length;
  const initial = board.map(line => [...line]);
  const game = node('div', 'hack-magnetic');
  const status = node('p', 'hack-magnetic-status');
  status.setAttribute('role', 'status');
  const panels = node('div', 'hack-magnetic-boards');
  const samplePanel = node('figure', 'hack-magnetic-board');
  const sample = node('div', 'hack-magnetic-target');
  const activePanel = node('figure', 'hack-magnetic-board');
  const active = node('div', 'hack-magnetic-grid');
  const controls = node('div', 'hack-magnetic-actions');
  panels.style.setProperty('--magnetic-size', size);
  samplePanel.append(node('figcaption', 'hack-magnetic-caption', 'Контрольный слепок'), sample);
  activePanel.append(node('figcaption', 'hack-magnetic-caption', 'Магнитная матрица'), active);
  panels.append(samplePanel, activePanel);
  const shiftButtons = [];
  const cells = [];
  const moves = [];
  let solved = false;
  const undo = button('Отменить ход');
  const reset = button('На начало');
  const hint = button('Подсказка');
  controls.append(undo, reset, hint);
  game.append(status, panels, controls);
  mount.append(game);

  function render(caption = '') {
    for (const { cell, row, col } of cells) {
      fillCell(cell, board[row][col], row, col, board[row][col] === target[row][col]);
    }
    for (const { control } of shiftButtons) control.removeAttribute('data-hint');
    const mismatched = difference(board, target);
    status.textContent = `Совпадает ${size ** 2 - mismatched} из ${size ** 2} ячеек. Ходов: ${moves.length}.${caption ? ` ${caption}` : ''}`;
    if (!mismatched) {
      solved = true;
      for (const { control } of shiftButtons) control.disabled = true;
      finish(true, `Слепок магнитной памяти восстановлен. Ходов: ${moves.length}.`);
    }
    undo.disabled = reset.disabled = solved || moves.length === 0;
    hint.disabled = solved;
  }

  function makeShift(axis, index, direction, glyph) {
    const control = button(glyph, 'hack-magnetic-shift');
    const move = { axis, index, direction };
    control.setAttribute('aria-label', shiftDescription(move));
    control.dataset.axis = axis;
    control.dataset.index = String(index);
    control.dataset.direction = String(direction);
    control.addEventListener('click', () => {
      if (solved) return;
      rotateLine(board, move);
      moves.push(move);
      render();
    });
    shiftButtons.push({ control, move });
    return control;
  }

  function cellAt(row, col, sampleCell) {
    const cell = node('span', 'hack-magnetic-cell');
    cell.setAttribute('role', 'img');
    if (sampleCell) fillCell(cell, target[row][col], row, col);
    else cells.push({ cell, row, col });
    return cell;
  }

  function makeColumnControls(direction, glyph) {
    active.append(node('span', 'hack-magnetic-corner'));
    for (let col = 0; col < size; col++) active.append(makeShift('col', col, direction, glyph));
    active.append(node('span', 'hack-magnetic-corner'));
  }

  makeColumnControls(-1, '↑');
  for (let row = 0; row < size; row++) {
    active.append(makeShift('row', row, -1, '←'));
    for (let col = 0; col < size; col++) {
      sample.append(cellAt(row, col, true));
      active.append(cellAt(row, col, false));
    }
    active.append(makeShift('row', row, 1, '→'));
  }
  makeColumnControls(1, '↓');

  undo.addEventListener('click', () => {
    const last = moves.pop();
    if (!last || solved) return;
    rotateLine(board, { ...last, direction: -last.direction });
    render();
  });
  reset.addEventListener('click', () => {
    if (solved) return;
    moves.length = 0;
    for (let row = 0; row < size; row++) board[row] = [...initial[row]];
    render('Матрица возвращена к началу сеанса.');
  });
  hint.addEventListener('click', () => {
    if (solved) return;
    const next = finalInverse(scramble, moves, size);
    if (!next) return;
    const suggested = shiftButtons.find(({ move }) => move.axis === next.axis
      && move.index === next.index && move.direction === next.direction);
    render(`Подсказка. ${shiftDescription(next)}.`);
    suggested.control.setAttribute('data-hint', '');
    suggested.control.focus({ preventScroll: true });
  });
  render();
}

export const magneticGame = {
  id: 'magnetic-shift',
  title: 'Магнитный сдвиг',
  category: 'Память на сердечниках',
  summary: 'Сдвиг магнитных строк исказил контрольный слепок. Восстанови его на матрице.',
  instructions: 'Сравни матрицу с контрольным слепком. Стрелки по краям сдвигают всю строку или столбец на одну ячейку. Символ с края переходит на другую сторону. «Подсказка» показывает один допустимый шаг к решению.',
  start,
};
