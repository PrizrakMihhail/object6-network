const difficulties = {
  1: { wordLength: 4, maxAttempts: 3, candidateCount: 4, reveal: true, eliminate: 1 },
  2: { wordLength: 5, maxAttempts: 3, candidateCount: 6, reveal: true, eliminate: 0 },
  3: { wordLength: 6, maxAttempts: 4, candidateCount: 8, reveal: false, eliminate: 2 },
  4: { wordLength: 6, maxAttempts: 3, candidateCount: 10, reveal: false, eliminate: 1 },
  5: { wordLength: 7, maxAttempts: 4, candidateCount: 12, reveal: false, eliminate: 0 }
};

export const puzzles = { history: 5, dispatch: 2 };

const words = {
  4: ['NODE', 'LINK', 'PORT', 'CORE', 'BEAM', 'DUST', 'GATE', 'PUMP', 'DATA', 'FLUX'],
  5: ['ARRAY', 'CABLE', 'CLOCK', 'DRIVE', 'FIELD', 'FLASH', 'FRAME', 'GAUGE', 'LASER', 'POWER',
    'PULSE', 'RECON', 'RELAY', 'SHIFT', 'VALVE'],
  6: ['BACKUP', 'BEACON', 'BUFFER', 'CIPHER', 'DECODE', 'FILTER', 'FUSION', 'JUMPER',
    'KERNEL', 'MATRIX', 'MODULE', 'OUTPUT', 'ROUTER', 'SIGNAL', 'SWITCH', 'SYSTEM'],
  7: ['ARCHIVE', 'ASSAULT', 'BARRIER', 'BATTERY', 'CHANNEL', 'COMPACT', 'CONSOLE', 'CONTROL',
    'CRYSTAL', 'DECRYPT', 'DEFENSE', 'DEPOSIT', 'DISPLAY', 'ELEMENT', 'EXTRACT', 'FACTORY',
    'GATEWAY', 'JOURNAL', 'MONITOR', 'NETWORK', 'OUTPOST', 'PACKAGE', 'PAYLOAD', 'REACTOR']
};

export function getPuzzle(name) {
  const difficulty = puzzles[name];
  return { difficulty, ...difficulties[difficulty] };
}

export function shuffle(list) {
  for (let index = list.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1));
    [list[index], list[other]] = [list[other], list[index]];
  }
  return list;
}

export function generateDump({ wordLength, candidateCount }) {
  const candidates = shuffle([...words[wordLength]]).slice(0, candidateCount);
  return { candidates, solution: candidates[Math.floor(Math.random() * candidates.length)] };
}
