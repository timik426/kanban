const DEFAULT_ROWS = [
  { id: 'deputy', name: 'Заместитель', tag: 'Сортировка и рутина', desc: 'Сюда падает хаос. Заместитель разбирает поток и отсекает мусор.' },
  { id: 'director', name: 'Руководитель', tag: 'Стратегия и проекты', desc: 'Личная зона фокуса. Только задачи, требующие контроля.' },
  { id: 'team', name: 'Команда', tag: 'Делегировано', desc: 'Задачи, переданные остальной команде.' }
];

const DEFAULT_COLS = [
  { id: 'inbox', name: 'Входящие', sub: 'Общая корзина' },
  { id: 'analysis', name: 'Анализ / Приоритет', sub: 'Летучка с замом' },
  { id: 'progress', name: 'В работе', sub: 'Делается сейчас' },
  { id: 'done', name: 'Готово', sub: 'Архив' }
];

const PRIORITIES = {
  low: 'Низкий',
  normal: 'Обычный',
  high: 'Высокий',
  critical: 'Критичный'
};

const AVATAR_COLORS = {
  'ИВ': '#735bb8',
  'ПТ': '#39845d',
  'МК': '#c87f25',
  'ОС': '#3f7fb2',
  'АН': '#b65f87'
};

const COLOR_PRESETS = [
  '#eceee8',
  '#e9e1fb',
  '#ffe4df',
  '#fff0bf',
  '#dff2e7',
  '#dceeff',
  '#ffdff0',
  '#e4f6f4',
  '#f1e6d6',
  '#e6e8ff'
];

const LEGACY_COLORS = {
  gray: '#eceee8',
  violet: '#e9e1fb',
  red: '#ffe4df',
  green: '#dff2e7',
  yellow: '#fff0bf'
};

let state = { ritualDone: false, rows: DEFAULT_ROWS, cols: DEFAULT_COLS, cellLimits: {}, stickers: [], frozen: [] };
let boards = [];
let currentBoardId = localStorage.getItem('kanban_board_id') || '';
let authToken = localStorage.getItem('kanban_auth_token') || '';
let events = null;
let pollTimer = 0;
let selectedColor = COLOR_PRESETS[0];
let editingId = '';
let editingLabel = null;
let editingLimit = null;
let saveTimer = 0;
let skipNextClick = false;

const board = document.getElementById('board');
const freezerBody = document.getElementById('freezer-body');
const syncStatus = document.getElementById('sync-status');
const ritualBtn = document.getElementById('ritual-btn');
const searchInput = document.getElementById('search-input');
const editor = document.getElementById('editor');
const labelEditor = document.getElementById('label-editor');
const limitEditor = document.getElementById('limit-editor');
const authScreen = document.getElementById('auth-screen');
const boardScreen = document.getElementById('board-screen');
const boardList = document.getElementById('board-list');
const boardSelect = document.getElementById('board-select');
const boardMenu = document.getElementById('board-menu');
const toast = document.getElementById('toast');

init();

async function init() {
  initTelegram();
  renderColorPicker();
  bindControls();
  if (!authToken) {
    showAuth();
    return;
  }
  await bootApp();
}

function bindControls() {
  document.getElementById('auth-form').addEventListener('submit', async event => {
    event.preventDefault();
    await login();
  });

  boardSelect.addEventListener('change', async () => {
    await openBoard(boardSelect.value);
  });

  document.getElementById('board-menu-btn').addEventListener('click', event => {
    event.stopPropagation();
    boardMenu.classList.toggle('hidden');
  });

  document.addEventListener('click', () => {
    boardMenu.classList.add('hidden');
  });

  boardMenu.addEventListener('click', event => {
    event.stopPropagation();
  });

  document.getElementById('choose-board-btn').addEventListener('click', async () => {
    closeBoardMenu();
    await showBoardPicker();
  });

  document.getElementById('board-create-form').addEventListener('submit', async event => {
    event.preventDefault();
    const input = document.getElementById('board-name-input');
    const name = input.value.trim();
    if (!name) return;
    const board = await createBoard(name);
    input.value = '';
    await openBoard(board.id);
  });

  document.getElementById('logout-btn').addEventListener('click', () => {
    authToken = '';
    currentBoardId = '';
    localStorage.removeItem('kanban_auth_token');
    localStorage.removeItem('kanban_board_id');
    if (events) events.close();
    showAuth();
  });

  document.getElementById('add-row-btn').addEventListener('click', () => {
    closeBoardMenu();
    addBoardRow();
  });

  document.getElementById('add-col-btn').addEventListener('click', () => {
    closeBoardMenu();
    addBoardCol();
  });

  document.getElementById('delete-board-btn').addEventListener('click', async () => {
    closeBoardMenu();
    await deleteCurrentBoard();
  });

  ritualBtn.addEventListener('click', () => {
    state.ritualDone = !state.ritualDone;
    render();
    persist();
  });

  document.getElementById('new-color').addEventListener('input', event => {
    selectedColor = event.target.value;
    document.querySelectorAll('.color-dot').forEach(item => item.classList.remove('selected'));
  });

  document.getElementById('add-btn').addEventListener('click', addSticker);
  document.getElementById('new-title').addEventListener('keydown', event => {
    if (event.key === 'Enter') addSticker();
  });
  searchInput.addEventListener('input', render);

  document.getElementById('editor-close').addEventListener('click', () => editor.close());
  document.getElementById('editor-form').addEventListener('submit', event => {
    event.preventDefault();
    saveEditor();
  });
  document.getElementById('delete-btn').addEventListener('click', () => {
    removeSticker(editingId);
    editor.close();
  });

  document.getElementById('label-editor-close').addEventListener('click', () => labelEditor.close());
  document.getElementById('label-editor-form').addEventListener('submit', event => {
    event.preventDefault();
    saveLabelEditor();
  });

  document.getElementById('limit-editor-close').addEventListener('click', () => limitEditor.close());
  document.getElementById('limit-editor-form').addEventListener('submit', event => {
    event.preventDefault();
    saveLimitEditor();
  });
  document.getElementById('limit-clear-btn').addEventListener('click', () => {
    clearLimitEditor();
  });
}

function closeBoardMenu() {
  boardMenu.classList.add('hidden');
}

function initTelegram() {
  const tg = window.Telegram?.WebApp;
  if (!tg) return;
  tg.ready();
  tg.expand();
}

function showAuth(message = '') {
  authScreen.classList.remove('hidden');
  boardScreen.classList.add('hidden');
  document.querySelector('.app').classList.add('locked');
  document.getElementById('auth-error').textContent = message;
}

function hideAuth() {
  authScreen.classList.add('hidden');
  document.querySelector('.app').classList.remove('locked');
}

async function login() {
  const password = document.getElementById('auth-password').value;
  try {
    const response = await fetch('/api/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password })
    });
    if (!response.ok) throw new Error('wrong password');
    const data = await response.json();
    authToken = data.token;
    localStorage.setItem('kanban_auth_token', authToken);
    hideAuth();
    await bootApp();
  } catch {
    showAuth('Неверный пароль');
  }
}

async function bootApp() {
  try {
    hideAuth();
    await loadBoards();
    showBoardPicker();
  } catch {
    authToken = '';
    localStorage.removeItem('kanban_auth_token');
    showAuth('Сессия истекла, войдите заново');
  }
}

async function apiFetch(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${authToken}`,
      ...(options.headers || {})
    },
    cache: 'no-store'
  });
  if (response.status === 401) {
    authToken = '';
    localStorage.removeItem('kanban_auth_token');
    showAuth('Сессия истекла, войдите заново');
    throw new Error('unauthorized');
  }
  if (!response.ok) throw new Error('request failed');
  return response.json();
}

async function loadBoards() {
  const data = await apiFetch('/api/boards');
  boards = data.boards || [];
  if (!boards.length) throw new Error('no boards');
  if (!boards.some(board => board.id === currentBoardId)) currentBoardId = boards[0].id;
  localStorage.setItem('kanban_board_id', currentBoardId);
  boardSelect.innerHTML = boards.map(board => `<option value="${board.id}">${escapeHtml(board.name)}</option>`).join('');
  boardSelect.value = currentBoardId;
  renderBoardList();
}

function renderBoardList() {
  boardList.innerHTML = boards.map(board => `
    <button class="board-list-item" type="button" data-board-id="${board.id}">
      <strong>${escapeHtml(board.name)}</strong>
      <span>Обновлена ${formatDate(board.updatedAt)}</span>
    </button>
  `).join('');
  boardList.querySelectorAll('.board-list-item').forEach(button => {
    button.addEventListener('click', () => openBoard(button.dataset.boardId));
  });
}

async function showBoardPicker() {
  await loadBoards();
  boardScreen.classList.remove('hidden');
  document.querySelector('.app').classList.add('locked');
}

function hideBoardPicker() {
  boardScreen.classList.add('hidden');
  document.querySelector('.app').classList.remove('locked');
}

async function createBoard(name) {
  const board = await apiFetch('/api/boards', {
    method: 'POST',
    body: JSON.stringify({ name })
  });
  await loadBoards();
  return board;
}

async function openBoard(boardId) {
  currentBoardId = boardId;
  localStorage.setItem('kanban_board_id', currentBoardId);
  await loadBoards();
  await loadState();
  connectEvents();
  hideBoardPicker();
}

async function deleteCurrentBoard() {
  const current = boards.find(board => board.id === currentBoardId);
  if (!current) return;
  if (boards.length <= 1) {
    showToast('Последнюю доску удалить нельзя');
    return;
  }
  if (!confirm(`Удалить доску "${current.name}"?`)) return;
  const result = await apiFetch(`/api/boards/${currentBoardId}`, { method: 'DELETE' });
  currentBoardId = result.nextBoardId || '';
  localStorage.setItem('kanban_board_id', currentBoardId);
  await loadBoards();
  await showBoardPicker();
  showToast('Доска удалена');
}

function renderColorPicker() {
  const picker = document.getElementById('color-pick');
  picker.innerHTML = COLOR_PRESETS.map(color => (
    `<button class="color-dot" data-color="${color}" style="background:${color}" type="button" title="${color}"></button>`
  )).join('');
  picker.querySelectorAll('.color-dot').forEach(dot => {
    dot.addEventListener('click', () => {
      picker.querySelectorAll('.color-dot').forEach(item => item.classList.remove('selected'));
      dot.classList.add('selected');
      selectedColor = dot.dataset.color;
      document.getElementById('new-color').value = selectedColor;
    });
  });
  picker.querySelector('.color-dot')?.classList.add('selected');
}

async function loadState() {
  try {
    if (!currentBoardId) await loadBoards();
    state = normalizeClientState(await apiFetch(`/api/boards/${currentBoardId}/state`));
    setSync(true, 'Синхронизировано');
  } catch {
    setSync(false, 'Нет связи');
  }
  render();
}

function connectEvents() {
  if (!currentBoardId || !authToken) return;
  if (events) events.close();
  clearInterval(pollTimer);
  events = new EventSource(`/api/boards/${currentBoardId}/events?token=${encodeURIComponent(authToken)}`);
  events.addEventListener('open', () => setSync(true, 'Онлайн'));
  events.addEventListener('state', event => {
    state = normalizeClientState(JSON.parse(event.data));
    setSync(true, 'Онлайн');
    render();
  });
  events.addEventListener('error', () => {
    setSync(false, 'Переподключение...');
    startPollingFallback();
  });
}

function startPollingFallback() {
  if (pollTimer) return;
  pollTimer = setInterval(async () => {
    if (!currentBoardId || !authToken) return;
    try {
      state = normalizeClientState(await apiFetch(`/api/boards/${currentBoardId}/state`));
      setSync(true, 'Синхронизировано');
      render();
    } catch {
      setSync(false, 'Нет связи');
    }
  }, 5000);
}

function normalizeClientState(nextState) {
  const rows = mergeLabels(nextState?.rows, DEFAULT_ROWS);
  const cols = mergeLabels(nextState?.cols, DEFAULT_COLS);
  return {
    ritualDone: Boolean(nextState?.ritualDone),
    rows,
    cols,
    cellLimits: normalizeCellLimits(nextState?.cellLimits),
    stickers: Array.isArray(nextState?.stickers) ? nextState.stickers.map(normalizeSticker) : [],
    frozen: Array.isArray(nextState?.frozen) ? nextState.frozen.map(normalizeSticker) : []
  };
}

function normalizeCellLimits(limits) {
  const normalized = {};
  if (!limits || typeof limits !== 'object') return normalized;
  for (const [key, value] of Object.entries(limits)) {
    const limit = Number(value);
    if (Number.isInteger(limit) && limit > 0 && limit <= 99) normalized[key] = limit;
  }
  return normalized;
}

function mergeLabels(labels, defaults) {
  const source = Array.isArray(labels) && labels.length ? labels : defaults;
  return source.map((item, index) => ({ ...(defaults[index] || {}), ...item }));
}

function normalizeSticker(sticker) {
  return {
    ...sticker,
    items: Array.isArray(sticker.items) ? sticker.items.map(normalizeItem).filter(item => item.text) : []
  };
}

function normalizeItem(item) {
  const rawLevel = Number(item.level);
  const level = Number.isInteger(rawLevel) ? Math.min(Math.max(rawLevel, 0), 2) : (item.isSubtask ? 1 : 0);
  return {
    id: item.id || createId(),
    text: String(item.text || '').slice(0, 180),
    level,
    isSubtask: level > 0
  };
}

function setSync(online, text) {
  syncStatus.textContent = text;
  syncStatus.classList.toggle('online', online);
  syncStatus.classList.toggle('offline', !online);
}

function render() {
  renderComposerSelects();
  board.innerHTML = '';
  board.style.setProperty('--board-cols', String(state.cols.length));
  board.appendChild(makeHeaderCell('', true));
  state.cols.forEach(col => board.appendChild(makeColHeader(col)));
  state.rows.forEach(row => {
    board.appendChild(makeRowLabel(row));
    state.cols.forEach(col => board.appendChild(makeCell(row, col)));
  });
  renderFreezer();
  ritualBtn.textContent = state.ritualDone ? 'Фильтр пройден' : 'Отметить фильтр';
  ritualBtn.classList.toggle('done', state.ritualDone);
}

function addBoardRow() {
  const name = prompt('Название новой строки');
  if (!name) return;
  const color = prompt('Цвет строки в формате HEX', '#eef6f1') || '#eef6f1';
  state.rows.push({
    id: createId('row'),
    name: name.trim().slice(0, 48),
    tag: 'Новая зона',
    desc: '',
    sub: '',
    color: stickerColor(color)
  });
  render();
  persist();
}

function addBoardCol() {
  const name = prompt('Название нового столбца');
  if (!name) return;
  const color = prompt('Цвет столбца в формате HEX', '#ffffff') || '#ffffff';
  state.cols.push({
    id: createId('col'),
    name: name.trim().slice(0, 48),
    tag: '',
    desc: '',
    sub: '',
    color: stickerColor(color)
  });
  render();
  persist();
}

function renderComposerSelects() {
  const rowSelect = document.getElementById('new-row');
  const colSelect = document.getElementById('new-col');
  const selectedRow = rowSelect.value || state.rows[0]?.id;
  const selectedCol = colSelect.value || state.cols[0]?.id;
  rowSelect.innerHTML = state.rows.map(row => `<option value="${row.id}">${escapeHtml(row.name)}</option>`).join('');
  colSelect.innerHTML = state.cols.map(col => `<option value="${col.id}">${escapeHtml(col.name)}</option>`).join('');
  rowSelect.value = state.rows.some(row => row.id === selectedRow) ? selectedRow : state.rows[0]?.id;
  colSelect.value = state.cols.some(col => col.id === selectedCol) ? selectedCol : state.cols[0]?.id;
}

function makeHeaderCell(text, corner = false) {
  const div = document.createElement('div');
  div.className = `col-header ${corner ? 'corner' : ''}`;
  div.textContent = text;
  return div;
}

function makeColHeader(col) {
  const div = document.createElement('div');
  div.className = 'col-header editable-label';
  div.style.setProperty('--label-bg', stickerColor(col.color || '#ffffff'));
  div.innerHTML = `
    <button class="label-edit-btn" type="button" aria-label="Переименовать колонку">✎</button>
    <span class="label-main">${escapeHtml(col.name)}</span>
    <span class="col-sub">${escapeHtml(col.sub)}</span>
  `;
  div.querySelector('.label-edit-btn').addEventListener('click', event => {
    event.stopPropagation();
    openLabelEditor('col', col.id);
  });
  div.addEventListener('dblclick', () => openLabelEditor('col', col.id));
  return div;
}

function makeRowLabel(row) {
  const div = document.createElement('div');
  div.className = `row-label ${row.id} editable-label`;
  div.style.setProperty('--label-bg', stickerColor(row.color || '#ffffff'));
  div.innerHTML = `
    <button class="label-edit-btn" type="button" aria-label="Переименовать строку">✎</button>
    <span class="row-tag">${escapeHtml(row.name)}</span>
    <span class="row-name">${escapeHtml(row.tag)}</span>
    <span class="row-desc">${escapeHtml(row.desc)}</span>
  `;
  div.querySelector('.label-edit-btn').addEventListener('click', event => {
    event.stopPropagation();
    openLabelEditor('row', row.id);
  });
  div.addEventListener('dblclick', () => openLabelEditor('row', row.id));
  return div;
}

function makeCell(row, col) {
  const div = document.createElement('div');
  div.className = `cell ${row.id}`;
  div.dataset.row = row.id;
  div.dataset.col = col.id;
  div.style.setProperty('--row-bg', stickerColor(row.color || '#ffffff'));
  div.style.setProperty('--col-bg', stickerColor(col.color || '#ffffff'));

  const items = filtered(state.stickers.filter(sticker => sticker.row === row.id && sticker.col === col.id));
  const limit = getCellLimit(row.id, col.id);
  const limitButton = document.createElement('button');
  limitButton.className = `cell-limit-btn ${limit ? 'has-limit' : ''} ${limit && items.length > limit ? 'over' : ''}`;
  limitButton.type = 'button';
  limitButton.textContent = limit ? `${items.length} / ${limit}` : '∞';
  limitButton.title = limit ? 'Изменить лимит ячейки' : 'Поставить лимит ячейки';
  limitButton.addEventListener('click', event => {
    event.stopPropagation();
    openLimitEditor(row.id, col.id);
  });
  div.appendChild(limitButton);

  if (!items.length) {
    const empty = document.createElement('div');
    empty.className = 'cell-empty';
    empty.textContent = '-';
    div.appendChild(empty);
  } else {
    items.forEach(sticker => div.appendChild(makeSticker(sticker)));
  }

  attachDropZone(div, row.id, col.id);
  return div;
}

function renderFreezer() {
  freezerBody.innerHTML = '';
  const items = filtered(state.frozen);
  if (!items.length) {
    const empty = document.createElement('div');
    empty.className = 'cell-empty';
    empty.textContent = 'Перетащите сюда задачу, которую надо заморозить';
    freezerBody.appendChild(empty);
  } else {
    items.forEach(sticker => freezerBody.appendChild(makeSticker(sticker)));
  }
  attachDropZone(freezerBody, 'freezer', 'frozen');
}

function filtered(items) {
  const query = searchInput.value.trim().toLowerCase();
  if (!query) return items;
  return items.filter(sticker => {
    const haystack = [
      sticker.text,
      sticker.avatar,
      PRIORITIES[sticker.priority],
      sticker.isSubtask ? 'подзадача' : '',
      ...(sticker.items || []).map(item => `${item.text} ${item.isSubtask ? 'подзадача' : ''}`)
    ].join(' ').toLowerCase();
    return haystack.includes(query);
  });
}

function makeSticker(sticker) {
  const div = document.createElement('article');
  div.className = `sticker size-${sticker.size || 'm'} ${sticker.isSubtask ? 'subtask' : ''}`;
  div.dataset.id = sticker.id;
  div.dataset.priority = sticker.priority || 'normal';
  div.style.setProperty('--sticker-bg', stickerColor(sticker.color));
  div.style.setProperty('--sticker-text', readableTextColor(stickerColor(sticker.color)));
  div.draggable = true;

  const list = sticker.items?.length ? `
    <ul class="sticker-list">
      ${sticker.items.map(item => `
        <li class="sticker-item item-level-${item.level || 0}" data-item-id="${item.id}">
          <button class="item-shift-btn" type="button" aria-label="Сдвинуть пункт">›</button>
          <span class="item-text">${escapeHtml(item.text)}</span>
        </li>
      `).join('')}
    </ul>
  ` : '';

  div.innerHTML = `
    <span class="sticker-title">${escapeHtml(sticker.text)}</span>
    ${list}
    <div class="sticker-meta">
      <span class="badge">${escapeHtml(PRIORITIES[sticker.priority] || 'Обычный')}</span>
      ${sticker.isSubtask ? '<span class="badge">Подзадача</span>' : ''}
      ${sticker.avatar ? `<span class="avatar" style="background:${avatarColor(sticker.avatar)}">${escapeHtml(sticker.avatar)}</span>` : ''}
    </div>
    <button class="remove-btn" type="button" aria-label="Удалить">x</button>
  `;

  div.addEventListener('dragstart', event => {
    div.classList.add('dragging');
    event.dataTransfer.setData('text/plain', sticker.id);
    event.dataTransfer.effectAllowed = 'move';
  });
  div.addEventListener('dragend', () => div.classList.remove('dragging'));
  div.addEventListener('click', () => {
    if (skipNextClick) {
      skipNextClick = false;
      return;
    }
    openEditor(sticker.id);
  });
  div.querySelector('.remove-btn').addEventListener('click', event => {
    event.stopPropagation();
    removeSticker(sticker.id);
  });
  div.querySelectorAll('.sticker-item').forEach(itemEl => {
    itemEl.querySelector('.item-shift-btn').addEventListener('click', event => {
      event.stopPropagation();
      toggleListItemSubtask(sticker.id, itemEl.dataset.itemId);
    });
    attachItemSwipe(itemEl, sticker.id, itemEl.dataset.itemId);
  });
  return div;
}

function attachDropZone(element, rowId, colId) {
  element.addEventListener('dragover', event => {
    event.preventDefault();
    element.classList.add('dragover');
  });
  element.addEventListener('dragleave', () => element.classList.remove('dragover'));
  element.addEventListener('drop', event => {
    event.preventDefault();
    element.classList.remove('dragover');
    moveSticker(event.dataTransfer.getData('text/plain'), rowId, colId);
  });
}

function attachItemSwipe(element, stickerId, itemId) {
  let startX = 0;
  let startY = 0;
  let active = false;

  element.addEventListener('pointerdown', event => {
    if (event.pointerType === 'mouse') return;
    active = true;
    startX = event.clientX;
    startY = event.clientY;
  });

  element.addEventListener('pointermove', event => {
    if (!active) return;
    const dx = event.clientX - startX;
    const dy = Math.abs(event.clientY - startY);
    if (dx > 8 && dy < 35) {
      element.classList.add('swiping');
      element.style.transform = `translateX(${Math.min(dx, 76)}px)`;
    }
  });

  element.addEventListener('pointerup', event => {
    if (!active) return;
    const dx = event.clientX - startX;
    const dy = Math.abs(event.clientY - startY);
    active = false;
    element.classList.remove('swiping');
    element.style.transform = '';
    if (dx > 64 && dy < 45) {
      toggleListItemSubtask(stickerId, itemId);
      skipNextClick = true;
    }
  });

  element.addEventListener('pointercancel', () => {
    active = false;
    element.classList.remove('swiping');
    element.style.transform = '';
  });
}

function moveSticker(stickerId, row, col) {
  if (!stickerId) return;
  if (col === 'frozen') {
    const index = state.stickers.findIndex(sticker => sticker.id === stickerId);
    if (index === -1) return;
    const [item] = state.stickers.splice(index, 1);
    item.row = 'freezer';
    item.col = 'frozen';
    state.frozen.push(item);
  } else {
    let item = state.stickers.find(sticker => sticker.id === stickerId);
    if (!item) {
      const frozenIndex = state.frozen.findIndex(sticker => sticker.id === stickerId);
      if (frozenIndex === -1) return;
      [item] = state.frozen.splice(frozenIndex, 1);
      state.stickers.push(item);
    }
    item.row = row;
    item.col = col;
  }
  render();
  persist();
}

function addSticker() {
  const title = document.getElementById('new-title');
  const text = title.value.trim();
  if (!text) return;
  const priority = document.getElementById('new-priority').value;
  const row = document.getElementById('new-row').value;
  const col = document.getElementById('new-col').value;
  state.stickers.push({
    id: createId(),
    text,
    color: selectedColor,
    priority,
    row,
    col,
    size: selectedColor === 'red' || selectedColor === 'violet' || priority === 'critical' ? 'l' : 'm',
    avatar: '',
    isSubtask: false,
    parentId: '',
    items: []
  });
  title.value = '';
  render();
  persist();
}

function openEditor(stickerId) {
  const sticker = findSticker(stickerId);
  if (!sticker) return;
  editingId = stickerId;
  document.getElementById('edit-text').value = sticker.text;
  document.getElementById('edit-items').value = (sticker.items || []).map(item => item.text).join('\n');
  document.getElementById('edit-priority').value = sticker.priority || 'normal';
  document.getElementById('edit-avatar').value = sticker.avatar || '';
  document.getElementById('edit-color').value = stickerColor(sticker.color);
  document.getElementById('edit-size').value = sticker.size || 'm';
  document.getElementById('edit-subtask').checked = Boolean(sticker.isSubtask);
  editor.showModal();
}

function saveEditor() {
  const sticker = findSticker(editingId);
  if (!sticker) return;
  const text = document.getElementById('edit-text').value.trim();
  if (!text) return;
  sticker.text = text;
  sticker.priority = document.getElementById('edit-priority').value;
  sticker.avatar = document.getElementById('edit-avatar').value.trim().slice(0, 40);
  sticker.color = document.getElementById('edit-color').value;
  sticker.size = document.getElementById('edit-size').value;
  sticker.isSubtask = document.getElementById('edit-subtask').checked;
  sticker.items = parseItemLines(document.getElementById('edit-items').value, sticker.items || []);
  editor.close();
  render();
  persist();
}

function cellKey(rowId, colId) {
  return `${rowId}:${colId}`;
}

function getCellLimit(rowId, colId) {
  return state.cellLimits?.[cellKey(rowId, colId)] || 0;
}

function openLimitEditor(rowId, colId) {
  const row = state.rows.find(item => item.id === rowId);
  const col = state.cols.find(item => item.id === colId);
  editingLimit = { rowId, colId };
  document.getElementById('limit-editor-title').textContent = `${row?.name || rowId} / ${col?.name || colId}`;
  document.getElementById('limit-value').value = getCellLimit(rowId, colId) || '';
  limitEditor.showModal();
}

function saveLimitEditor() {
  if (!editingLimit) return;
  const value = Number(document.getElementById('limit-value').value);
  const key = cellKey(editingLimit.rowId, editingLimit.colId);
  if (!state.cellLimits) state.cellLimits = {};
  if (Number.isInteger(value) && value > 0 && value <= 99) {
    state.cellLimits[key] = value;
  } else {
    delete state.cellLimits[key];
  }
  limitEditor.close();
  render();
  persist();
}

function clearLimitEditor() {
  if (!editingLimit) return;
  const key = cellKey(editingLimit.rowId, editingLimit.colId);
  if (state.cellLimits) delete state.cellLimits[key];
  limitEditor.close();
  render();
  persist();
}

function parseItemLines(value, previousItems) {
  const previousByText = new Map(previousItems.map(item => [item.text.trim().toLowerCase(), item]));
  return value
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)
    .map(line => {
      const previous = previousByText.get(line.toLowerCase());
      return {
        id: previous?.id || createId(),
        text: line.slice(0, 180),
        level: previous?.level || 0,
        isSubtask: Boolean(previous?.level)
      };
    });
}

function toggleListItemSubtask(stickerId, itemId) {
  const sticker = findSticker(stickerId);
  const item = sticker?.items?.find(entry => entry.id === itemId);
  if (!item) return;
  item.level = ((item.level || 0) + 1) % 3;
  item.isSubtask = item.level > 0;
  render();
  persist();
  showToast(item.level === 0 ? 'Пункт снова без сдвига' : `Пункт сдвинут: уровень ${item.level}`);
}

function openLabelEditor(type, id) {
  const list = type === 'row' ? state.rows : state.cols;
  const item = list.find(entry => entry.id === id);
  if (!item) return;
  editingLabel = { type, id };
  document.getElementById('label-editor-title').textContent = type === 'row' ? 'Переименовать строку' : 'Переименовать колонку';
  document.getElementById('label-name').value = item.name || '';
  document.getElementById('label-tag').value = type === 'row' ? item.tag || '' : item.sub || '';
  document.getElementById('label-desc').value = type === 'row' ? item.desc || '' : item.sub || '';
  document.getElementById('label-color').value = stickerColor(item.color || '#ffffff');
  document.getElementById('label-tag-wrap').querySelector('input').previousSibling.textContent = type === 'row' ? 'Подпись' : 'Подпись под колонкой';
  document.getElementById('label-desc').closest('label').style.display = type === 'row' ? 'grid' : 'none';
  labelEditor.showModal();
}

function saveLabelEditor() {
  if (!editingLabel) return;
  const list = editingLabel.type === 'row' ? state.rows : state.cols;
  const item = list.find(entry => entry.id === editingLabel.id);
  if (!item) return;
  item.name = document.getElementById('label-name').value.trim() || item.name;
  item.color = document.getElementById('label-color').value;
  if (editingLabel.type === 'row') {
    item.tag = document.getElementById('label-tag').value.trim() || item.tag;
    item.desc = document.getElementById('label-desc').value.trim() || item.desc;
  } else {
    item.sub = document.getElementById('label-tag').value.trim() || item.sub;
  }
  labelEditor.close();
  render();
  persist();
}

function removeSticker(stickerId) {
  state.stickers = state.stickers.filter(sticker => sticker.id !== stickerId);
  state.frozen = state.frozen.filter(sticker => sticker.id !== stickerId);
  render();
  persist();
}

function findSticker(stickerId) {
  return state.stickers.find(sticker => sticker.id === stickerId) || state.frozen.find(sticker => sticker.id === stickerId);
}

function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 120);
}

async function saveNow() {
  try {
    state = normalizeClientState(await apiFetch(`/api/boards/${currentBoardId}/state`, {
      method: 'PUT',
      body: JSON.stringify(state)
    }));
    setSync(true, 'Сохранено');
  } catch {
    setSync(false, 'Не сохранено');
  }
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add('show');
  setTimeout(() => toast.classList.remove('show'), 1400);
}

function avatarColor(avatar) {
  return AVATAR_COLORS[avatar] || '#58738e';
}

function stickerColor(color) {
  const value = String(color || '').trim();
  if (/^#[0-9a-f]{6}$/i.test(value)) return value.toLowerCase();
  return LEGACY_COLORS[value] || LEGACY_COLORS.gray;
}

function readableTextColor(color) {
  const hex = stickerColor(color).slice(1);
  const red = parseInt(hex.slice(0, 2), 16);
  const green = parseInt(hex.slice(2, 4), 16);
  const blue = parseInt(hex.slice(4, 6), 16);
  const luminance = (0.299 * red + 0.587 * green + 0.114 * blue) / 255;
  return luminance > 0.58 ? '#242821' : '#ffffff';
}

function createId(prefix = 'st') {
  return `${prefix}_` + Math.random().toString(36).slice(2, 10);
}

function formatDate(value) {
  if (!value) return 'недавно';
  return new Date(value).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function escapeHtml(value) {
  const div = document.createElement('div');
  div.textContent = String(value || '');
  return div.innerHTML;
}
