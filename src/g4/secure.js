import { generateDump, getPuzzle, shuffle } from './puzzles.js';

const puzzle = getPuzzle(document.body.dataset.puzzle);
const { maxAttempts: MAX_ATTEMPTS } = puzzle;
let solution;
let candidates;
const ARCHIVE_PASSWORD = 'baron';
const ROW_WIDTH = 12;

const junk=['!','@','#','$','%','^','&','*','-','+','=','?','/','\\',';',':','.'];
let attempts=MAX_ATTEMPTS,used=new Set(),duds=new Set(),revealed=new Set(),hintUses={remove:0,reveal:0},dumpRefreshed=false,accessGranted=false;
const dump=document.getElementById('memoryDump'),log=document.getElementById('hackLog'),blocks=document.getElementById('attemptBlocks');
const hints = [
  ...(puzzle.eliminate ? [{ text: '(^-)', type: 'remove' }] : []),
  ...(puzzle.reveal ? [{ text: '(.#)', type: 'reveal' }] : [])
];
function similarity(word) { return [...word].filter((letter, index) => letter === solution[index]).length; }
function addLog(text, cls = '') {
  const entry = document.createElement('p');
  entry.className = cls;
  entry.textContent = '> ' + text;
  log.appendChild(entry);
  log.scrollTop = log.scrollHeight;
}
function junkStream(count){return Array.from({length:count},()=>`<span class="token">${junk[Math.floor(Math.random()*junk.length)]}</span>`).join('')}
function wordToken(word){return `<button class="token word${used.has(word)||duds.has(word)?' used':''}" data-word="${word}"${used.has(word)||duds.has(word)?' disabled':''}>${word}</button>`}
function build() {
  const rowCount = 24;
  const slots = shuffle(Array.from({ length: rowCount }, (_, index) => index));
  const words = new Map(candidates.map(word => [slots.pop(), word]));
  const hintRows = new Map(hints.map(hint => [slots.pop(), hint]));
  dump.innerHTML = '';
  for (let index = 0; index < rowCount; index++) {
    const address = (0xF400 + index * ROW_WIDTH).toString(16).toUpperCase();
    const word = words.get(index);
    const hint = hintRows.get(index);
    const token = word || hint?.text;
    let stream = junkStream(ROW_WIDTH);
    if (token) {
      const room = ROW_WIDTH - token.length;
      const offset = Math.floor(Math.random() * (room + 1));
      const hintLabel = hint?.type === 'reveal' ? 'Открыть букву' : 'Исключить неверные слова';
      const spent = hint && hintUses[hint.type] > 0;
      const button = word ? wordToken(word) :
        `<button class="token bracket${spent ? ' used' : ''}" data-hint="${hint.type}" aria-label="${hintLabel}"${spent ? ' disabled' : ''}>${token}</button>`;
      stream = junkStream(offset) + button + junkStream(room - offset);
    }
    dump.insertAdjacentHTML('beforeend', `<div class="dump-line"><span class="addr">0x${address}</span><span>${stream}</span></div>`);
  }
}
function updateAttempts(){blocks.textContent=Array.from({length:MAX_ATTEMPTS},(_,i)=>i<attempts?'■':'□').join(' ')}
function lockIfEmpty(){if(attempts>0)return false;addLog('ТЕРМИНАЛ ЗАБЛОКИРОВАН','fail');document.querySelectorAll('.word,.bracket').forEach(x=>x.classList.add('used'));return true}
function choose(word,button){if(used.has(word)||duds.has(word)||attempts<=0||accessGranted)return;used.add(word);button.classList.add('used');button.disabled=true;addLog(word);if(word===solution){window.TerminalAudio?.success();accessGranted=true;document.querySelectorAll('.word,.bracket').forEach(x=>x.classList.add('used'));addLog('ТОЧНОЕ СОВПАДЕНИЕ','success');addLog(`ПАРОЛЬ СТРАНИЦЫ: ${ARCHIVE_PASSWORD}`,'success');addLog('ДОСТУП РАЗРЕШЁН','success');restartButton.disabled=false;restartButton.textContent='ОТКРЫТЬ ДОСТУП';restartButton.focus();return}window.TerminalAudio?.wrong();attempts--;addLog(`СОВПАДЕНИЕ: ${similarity(word)}/${solution.length}`,'fail');updateAttempts();lockIfEmpty()}
function bonus(button, type) {
  if (hintUses[type] || attempts <= 0 || accessGranted) return;
  hintUses[type]++;
  button.classList.add('used');
  button.disabled = true;
  window.TerminalAudio?.hint();
  if (type === 'remove') {
    const excluded = shuffle(candidates.filter(word => word !== solution && !used.has(word) && !duds.has(word)))
      .slice(0, puzzle.eliminate);
    for (const word of excluded) {
      duds.add(word);
      const token = dump.querySelector(`[data-word="${word}"]`);
      token.classList.add('used');
      token.disabled = true;
    }
    addLog(excluded.length ? `ИСКЛЮЧЕНЫ: ${excluded.join(', ')}` : 'НЕТ ДОСТУПНЫХ ЛОЖНЫХ СЛОВ', 'success');
    return;
  }
  revealed.add(Math.floor(Math.random() * solution.length));
  addLog(`ФРАГМЕНТ КОДОВОГО СЛОВА: ${passwordMask()}`, 'success');
}
function bind(){dump.querySelectorAll('.word').forEach(b=>b.addEventListener('click',()=>choose(b.dataset.word,b)));dump.querySelectorAll('.bracket').forEach(b=>b.addEventListener('click',()=>bonus(b,b.dataset.hint)))}
function passwordMask(){return [...solution].map((c,i)=>revealed.has(i)?c:'#').join('')}
const restartButton=document.getElementById('restartHack');
function startHack(){({ candidates, solution } = generateDump(puzzle));attempts=MAX_ATTEMPTS;used.clear();duds.clear();revealed.clear();hintUses={remove:0,reveal:0};dumpRefreshed=false;accessGranted=false;restartButton.disabled=false;restartButton.textContent='НОВЫЙ ДАМП';log.innerHTML='<p>&gt; НОВЫЙ СЕАНС ВЗЛОМА</p>';updateAttempts();build();bind()}
function refreshDump(){if(dumpRefreshed)return;dumpRefreshed=true;restartButton.disabled=true;const restored=Math.min(2,MAX_ATTEMPTS-attempts);attempts+=restored;updateAttempts();const hintCount=Object.values(hintUses).reduce((sum,n)=>sum+n,0);log.innerHTML='<p>&gt; ДАМП ПАМЯТИ ОБНОВЛЁН</p>';addLog(`ВОССТАНОВЛЕНО ПОПЫТОК: ${restored}`,'success');addLog(`ПОТРАЧЕНО СЛОВ: ${used.size}`);addLog(`ИСПОЛЬЗОВАНО ПОДСКАЗОК: ${hintCount}`);if(revealed.size)addLog(`СОХРАНЁННЫЙ ФРАГМЕНТ: ${passwordMask()}`,'success');build();bind()}
function showVault(){document.getElementById('hackView').classList.add('hidden');document.getElementById('vaultView').classList.remove('hidden');window.scrollTo(0,0)}
const accessDialog=document.getElementById('accessDialog'),choicePanel=document.getElementById('choicePanel'),passwordPanel=document.getElementById('passwordPanel'),passwordInput=document.getElementById('passwordInput'),passwordError=document.getElementById('passwordError');
function openGateway(){document.getElementById('hackView').classList.add('hidden');document.getElementById('vaultView').classList.add('hidden');choicePanel.classList.remove('hidden');passwordPanel.classList.add('hidden');passwordInput.value='';passwordError.textContent='';if(!accessDialog.open)accessDialog.showModal()}
document.getElementById('passwordChoice').addEventListener('click',()=>{choicePanel.classList.add('hidden');passwordPanel.classList.remove('hidden');passwordInput.focus()});
document.getElementById('backChoice').addEventListener('click',()=>{passwordPanel.classList.add('hidden');choicePanel.classList.remove('hidden');passwordError.textContent=''});
document.getElementById('hackChoice').addEventListener('click',()=>{accessDialog.close();document.getElementById('hackView').classList.remove('hidden');startHack()});
passwordPanel.addEventListener('submit',e=>{e.preventDefault();if(passwordInput.value.trim().toLowerCase()===ARCHIVE_PASSWORD){accessDialog.close();showVault()}else{passwordError.textContent='ОТКАЗ: НЕВЕРНЫЙ ПАРОЛЬ';passwordInput.select()}});
accessDialog.addEventListener('cancel',e=>{e.preventDefault();location.href='fourth.html'});
restartButton.addEventListener('click',()=>accessGranted?showVault():refreshDump());
window.addEventListener('pageshow',openGateway);
