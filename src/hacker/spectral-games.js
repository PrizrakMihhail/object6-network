function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text != null) element.textContent = text;
  return element;
}

const random = length => Math.floor(Math.random() * length);
const compass = [
  { row: -1, col: 0, key: 'ArrowUp', label: 'n' },
  { row: 0, col: 1, key: 'ArrowRight', label: 'e' },
  { row: 1, col: 0, key: 'ArrowDown', label: 's' },
  { row: 0, col: -1, key: 'ArrowLeft', label: 'w' }
];

function addGridNavigation(board, buttons, side) {
  board.addEventListener('keydown', event => {
    const direction = compass.find(heading => heading.key === event.key);
    const button = event.target.closest('button[data-index]');
    if (!direction || !button) return;
    event.preventDefault();
    const index = Number(button.dataset.index);
    let row = Math.floor(index / side) + direction.row;
    let col = index % side + direction.col;
    while (row >= 0 && row < side && col >= 0 && col < side) {
      const next = buttons[row * side + col];
      if (next) {
        next.focus();
        return;
      }
      row += direction.row;
      col += direction.col;
    }
  });
}

const opticsLevels = [
  { side: 4, pairs: 1, decoys: 0 },
  { side: 5, pairs: 2, decoys: 2 },
  { side: 6, pairs: 3, decoys: 4 },
  { side: 7, pairs: 4, decoys: 7 },
  { side: 8, pairs: 5, decoys: 10 }
];

const reflections = {
  forward: [1, 0, 3, 2],
  backward: [3, 2, 1, 0]
};
const reverseMirror = mirror => mirror === 'forward' ? 'backward' : 'forward';

function traceBeam(mirrors, side, sourceRow, targetRow) {
  const beams = new Map();
  const states = new Set();
  let row = sourceRow;
  let col = 0;
  let direction = 1;

  while (row >= 0 && row < side && col >= 0 && col < side) {
    const index = row * side + col;
    const state = index * 4 + direction;
    if (states.has(state)) return { beams, outcome: 'loop' };
    states.add(state);

    const inbound = (direction + 2) % 4;
    direction = mirrors[index] ? reflections[mirrors[index]][direction] : direction;
    if (!beams.has(index)) beams.set(index, new Set());
    beams.get(index).add(inbound).add(direction);
    row += compass[direction].row;
    col += compass[direction].col;
  }

  return { beams, outcome: col === side && row === targetRow ? 'received' : 'lost' };
}

function makeOptics(settings) {
  const { side, pairs, decoys } = settings;
  const source = random(2) ? side - 1 : 0;
  const columns = Array.from({ length: side - 1 }, (_, index) => index + 1);
  const turns = [0];
  while (turns.length < pairs) turns.push(columns.splice(random(columns.length), 1)[0]);
  turns.sort((left, right) => left - right);
  const solution = Array(side * side).fill(null);
  let row = source;

  for (const [index, col] of turns.entries()) {
    const isLast = index === turns.length - 1;
    const allowed = Array.from({ length: side }, (_, value) => value)
      .filter(value => value !== row && (!isLast || value !== source));
    const nextRow = allowed[random(allowed.length)];
    const mirror = nextRow < row ? 'forward' : 'backward';
    solution[row * side + col] = mirror;
    solution[nextRow * side + col] = mirror;
    row = nextRow;
  }
  const target = row;
  const route = traceBeam(solution, side, source, target).beams;
  const slots = Array.from(solution.keys()).filter(index => !route.has(index));
  for (let count = 0; count < decoys && slots.length; count++) {
    solution[slots.splice(random(slots.length), 1)[0]] = random(2) ? 'forward' : 'backward';
  }

  const mirrors = solution.map(mirror => mirror && (random(2) ? mirror : reverseMirror(mirror)));
  if (traceBeam(mirrors, side, source, target).outcome === 'received') {
    // The first mirror is on the edge. Its opposite orientation sends the beam off the board.
    mirrors[source * side] = reverseMirror(solution[source * side]);
  }
  return { mirrors, source, target };
}

function startOptics({ mount, level, finish }) {
  const settings = opticsLevels[level - 1];
  const { side } = settings;
  const { mirrors, source, target } = makeOptics(settings);
  const game = node('div', 'hack-optics');
  const board = node('div', 'hack-optics-board');
  board.style.setProperty('--optics-size', side);
  board.setAttribute('role', 'group');
  board.setAttribute('aria-label', 'Оптическая матрица');
  const status = node('p', 'hack-optics-status');
  status.setAttribute('role', 'status');
  let solved = false;

  const cells = mirrors.map((mirror, index) => {
    const cell = node(mirror ? 'button' : 'span', 'hack-optics-cell');
    if (index === source * side) cell.dataset.source = '';
    if (index === target * side + side - 1) cell.dataset.target = '';
    if (mirror) {
      cell.type = 'button';
      cell.dataset.index = index;
      cell.addEventListener('click', () => {
        if (solved) return;
        mirrors[index] = reverseMirror(mirrors[index]);
        paint();
      });
    } else {
      cell.setAttribute('aria-hidden', 'true');
    }
    board.append(cell);
    return cell;
  });

  function paint() {
    const { beams, outcome } = traceBeam(mirrors, side, source, target);
    for (const [index, cell] of cells.entries()) {
      const beam = beams.get(index);
      cell.toggleAttribute('data-powered', Boolean(beam));
      const rays = [...(beam ?? [])].map(direction => {
        const ray = node('span', 'hack-optics-ray');
        ray.dataset.dir = compass[direction].label;
        ray.setAttribute('aria-hidden', 'true');
        return ray;
      });
      cell.replaceChildren(...rays);
      const mirror = mirrors[index];
      if (mirror) {
        cell.dataset.mirror = mirror;
        const symbol = node('span', 'hack-optics-mirror', mirror === 'forward' ? '/' : '\\');
        symbol.setAttribute('aria-hidden', 'true');
        cell.append(symbol);
        const position = `строка ${Math.floor(index / side) + 1}, столбец ${index % side + 1}`;
        const angle = mirror === 'forward' ? 'наклон вправо' : 'наклон влево';
        cell.setAttribute('aria-label', `Зеркало: ${position}, ${angle}`);
      }
      if ('source' in cell.dataset || 'target' in cell.dataset) {
        const label = node('span', 'hack-optics-label', 'source' in cell.dataset ? 'ВХ' : 'ЦЕЛЬ');
        label.setAttribute('aria-hidden', 'true');
        cell.append(label);
      }
    }
    const next = { received: 'Приёмник отвечает.', loop: 'Луч зациклился в отражениях.', lost: 'Луч уходит мимо приёмника.' }[outcome];
    if (status.textContent !== next) status.textContent = next;
    if (outcome === 'received') {
      solved = true;
      finish(true, 'Фотонный ключ принят. Шлюз открыт.');
    }
  }

  addGridNavigation(board, cells.map((cell, index) => mirrors[index] ? cell : null), side);
  game.append(board, status);
  mount.append(game);
  paint();
}

function lineClues(mask, side) {
  const groups = [];
  let run = 0;
  for (let bit = 0; bit <= side; bit++) {
    if (mask & (1 << bit)) {
      run++;
    } else if (run) {
      groups.push(run);
      run = 0;
    }
  }
  return groups;
}

function columnClues(rows, side) {
  return Array.from({ length: side }, (_, col) =>
    lineClues(rows.reduce((mask, row, index) => mask | (((row >> col) & 1) << index), 0), side)
  );
}

function rasterOptions(side) {
  const options = new Map();
  for (let mask = 0; mask < (1 << side); mask++) {
    const key = lineClues(mask, side).join(',');
    if (!options.has(key)) options.set(key, []);
    options.get(key).push(mask);
  }
  return options;
}

function hasUniqueRaster(rows, side, options) {
  const lines = rows.map(row => options.get(lineClues(row, side).join(',')));
  const columns = columnClues(rows, side).map(clues => options.get(clues.join(',')));
  let solutions = 0;
  function visit(index, allowed) {
    if (index === side) {
      solutions++;
      return;
    }
    for (const row of lines[index]) {
      const next = allowed.map((values, col) =>
        values.filter(mask => ((mask >> index) & 1) === ((row >> col) & 1))
      );
      if (next.every(values => values.length)) visit(index + 1, next);
      if (solutions > 1) return;
    }
  }
  visit(0, columns);
  return solutions === 1;
}

function makeRaster(side) {
  const options = rasterOptions(side);
  for (let trial = 0; trial < 80; trial++) {
    const rows = Array.from({ length: side }, () => {
      let mask = 0;
      for (let bit = 0; bit < side; bit++) {
        if (Math.random() < .5) mask |= 1 << bit;
      }
      return mask;
    });
    const distinct = new Set(rows).size;
    if (distinct > side / 2 && hasUniqueRaster(rows, side, options)) return rows;
  }
  // A full column anchors every line of this staircase, giving exactly one solution.
  return Array.from({ length: side }, (_, row) => (1 << (row + 1)) - 1);
}

function rasterClue(groups, axis, index) {
  const clue = node('div', 'hack-raster-clue');
  clue.dataset.axis = axis;
  clue.setAttribute('aria-label', `${axis === 'row' ? 'Строка' : 'Столбец'} ${index + 1}: ${groups.join(', ') || 'пусто'}`);
  clue.append(...(groups.length ? groups : [0]).map(value => node('span', '', value)));
  return clue;
}

function startRaster({ mount, level, finish }) {
  const side = level + 3;
  const target = makeRaster(side);
  const marks = Array(side * side).fill(0);
  const game = node('div', 'hack-raster');
  const board = node('div', 'hack-raster-board');
  board.style.setProperty('--raster-size', side);
  board.setAttribute('role', 'group');
  board.setAttribute('aria-label', 'Растровая матрица');
  const status = node('p', 'hack-raster-status', 'Восстанови слепок по числам.');
  status.setAttribute('role', 'status');
  const buttons = [];
  let solved = false;
  board.append(node('span', 'hack-raster-corner'));
  board.append(...columnClues(target, side).map((groups, index) => rasterClue(groups, 'column', index)));

  function update(button, index) {
    const mark = marks[index];
    button.dataset.mark = ['empty', 'filled', 'crossed'][mark];
    button.textContent = ['', '■', '×'][mark];
    const position = `строка ${Math.floor(index / side) + 1}, столбец ${index % side + 1}`;
    button.setAttribute('aria-label', `${position}: ${['не отмечено', 'заполнено', 'помечено пустым'][mark]}`);
  }

  for (const [row, line] of target.entries()) {
    board.append(rasterClue(lineClues(line, side), 'row', row));
    for (let col = 0; col < side; col++) {
      const index = row * side + col;
      const button = node('button', 'hack-raster-cell');
      button.type = 'button';
      button.dataset.index = index;
      update(button, index);
      button.addEventListener('click', () => {
        if (solved) return;
        marks[index] = (marks[index] + 1) % 3;
        update(button, index);
        if (marks.every((mark, cell) => (mark === 1) === Boolean(target[Math.floor(cell / side)] & (1 << (cell % side))))) {
          solved = true;
          status.textContent = 'Слепок восстановлен. Помех больше нет.';
          finish(true, 'Призрачный растр восстановлен.');
        }
      });
      buttons.push(button);
      board.append(button);
    }
  }
  addGridNavigation(board, buttons, side);
  game.append(board, status);
  mount.append(game);
}

export const spectralGames = [
  {
    id: 'photon-gate',
    title: 'Фотонный шлюз',
    category: 'Оптический ключ',
    summary: 'Ключ передаётся лучом через зал зеркал.',
    instructions: 'Переворачивай зеркала, чтобы направить луч от входа «ВХ» слева к правому краю отмеченной клетки «ЦЕЛЬ». Луч проходит пустые клетки прямо. Стрелки переводят фокус между зеркалами, Enter меняет наклон.',
    start: startOptics
  },
  {
    id: 'ghost-raster',
    title: 'Призрачный растр',
    category: 'Восстановление изображения',
    summary: 'На погасшем экране остались только числовые следы.',
    instructions: 'Числа у строки или столбца задают длины заполненных участков по порядку. Между соседними участками нужна хотя бы одна пустая клетка. Нажатие меняет клетку по кругу: пусто, заполнено, пометка пустой. Для победы достаточно заполнить контур.',
    start: startRaster
  }
];
