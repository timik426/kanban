import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

loadEnv();

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const PORT = Number(process.env.PORT || 8000);
const PUBLIC_DIR = resolve(__dirname, 'public');
const DATA_DIR = resolve(__dirname, 'data');
const LEGACY_DATA_FILE = join(DATA_DIR, 'board.json');
const BOARDS_FILE = join(DATA_DIR, 'boards.json');
const APP_PASSWORD = process.env.APP_PASSWORD || '1234';
const APP_SECRET = process.env.APP_SECRET || 'dev-secret-change-me';
const TOKEN_TTL_MS = 1000 * 60 * 60 * 24 * 14;

const clients = new Map();

const DEFAULT_ROWS = [
  { id: 'deputy', name: 'Заместитель', tag: 'Сортировка и рутина', desc: 'Сюда падает хаос. Заместитель разбирает поток и отсекает мусор.', color: '#f0effa' },
  { id: 'director', name: 'Руководитель', tag: 'Стратегия и проекты', desc: 'Личная зона фокуса. Только задачи, требующие контроля.', color: '#fff5e5' },
  { id: 'team', name: 'Команда', tag: 'Делегировано', desc: 'Задачи, переданные остальной команде.', color: '#eaf5ef' }
];

const DEFAULT_COLS = [
  { id: 'inbox', name: 'Входящие', sub: 'Общая корзина', color: '#ffffff' },
  { id: 'analysis', name: 'Анализ / Приоритет', sub: 'Летучка с замом', color: '#ffffff' },
  { id: 'progress', name: 'В работе', sub: 'Делается сейчас', color: '#ffffff' },
  { id: 'done', name: 'Готово', sub: 'Архив', color: '#ffffff' }
];

const initialState = {
  ritualDone: false,
  rows: DEFAULT_ROWS,
  cols: DEFAULT_COLS,
  cellLimits: {},
  stickers: [
    { id: id(), text: 'Звонок от поставщика - счет не пришел', color: 'gray', priority: 'low', row: 'deputy', col: 'inbox', size: 's' },
    { id: id(), text: 'Запрос от HR: график отпусков', color: 'gray', priority: 'low', row: 'deputy', col: 'inbox', size: 's' },
    { id: id(), text: 'Проект "Аврора": разблокировать подрядчика', color: 'violet', priority: 'high', row: 'director', col: 'analysis', size: 'l' },
    { id: id(), text: 'Запуск нового продукта - флагман недели', color: 'red', priority: 'critical', row: 'director', col: 'progress', size: 'l' },
    { id: id(), text: 'Подготовить отчет по продажам', color: 'gray', priority: 'normal', row: 'team', col: 'progress', size: 's', avatar: 'Игорь' }
  ],
  frozen: []
};

function templateState() {
  return normalizeState({
    ritualDone: false,
    rows: DEFAULT_ROWS,
    cols: DEFAULT_COLS,
    cellLimits: {},
    stickers: [],
    frozen: []
  });
}

function loadEnv() {
  const envPath = new URL('.env', import.meta.url);
  if (!existsSync(envPath)) return;
  const raw = readFileSyncSafe(envPath);
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const index = trimmed.indexOf('=');
    if (index === -1) continue;
    const key = trimmed.slice(0, index).trim();
    const value = trimmed.slice(index + 1).trim().replace(/^["']|["']$/g, '');
    if (key && process.env[key] === undefined) process.env[key] = value;
  }
}

function readFileSyncSafe(url) {
  try {
    return readFileSync(url, 'utf8');
  } catch {
    return '';
  }
}

function id(prefix = 'st') {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

async function ensureBoardsFile() {
  await mkdir(DATA_DIR, { recursive: true });
  if (existsSync(BOARDS_FILE)) return;

  let state = initialState;
  if (existsSync(LEGACY_DATA_FILE)) {
    try {
      state = JSON.parse(await readFile(LEGACY_DATA_FILE, 'utf8'));
    } catch {
      state = initialState;
    }
  }

  const now = new Date().toISOString();
  await writeBoards({
    boards: [
      {
        id: 'board_test',
        name: 'Тестовая доска',
        createdAt: now,
        updatedAt: now,
        state: normalizeState(state)
      }
    ]
  });
}

async function readBoards() {
  await ensureBoardsFile();
  const raw = await readFile(BOARDS_FILE, 'utf8');
  return normalizeBoards(JSON.parse(raw));
}

async function writeBoards(data) {
  await writeFile(BOARDS_FILE, JSON.stringify(normalizeBoards(data), null, 2), 'utf8');
}

function normalizeBoards(data) {
  const boards = Array.isArray(data?.boards) ? data.boards : [];
  return {
    boards: boards.map(board => ({
      id: String(board.id || id('board')).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || id('board'),
      name: String(board.name || 'Новая доска').slice(0, 64),
      createdAt: board.createdAt || new Date().toISOString(),
      updatedAt: board.updatedAt || new Date().toISOString(),
      state: normalizeState(board.state || initialState)
    }))
  };
}

async function readBoardState(boardId) {
  const data = await readBoards();
  const board = data.boards.find(item => item.id === boardId);
  return board ? board.state : null;
}

async function updateBoardState(boardId, state) {
  const data = await readBoards();
  const board = data.boards.find(item => item.id === boardId);
  if (!board) return null;
  board.state = normalizeState(state);
  board.updatedAt = new Date().toISOString();
  await writeBoards(data);
  return board.state;
}

function normalizeState(state) {
  const rows = normalizeLabels(state?.rows, DEFAULT_ROWS);
  const cols = normalizeLabels(state?.cols, DEFAULT_COLS);
  return {
    ritualDone: Boolean(state?.ritualDone),
    rows,
    cols,
    cellLimits: normalizeCellLimits(state?.cellLimits),
    stickers: Array.isArray(state?.stickers) ? state.stickers.map(sticker => normalizeSticker(sticker, rows, cols)) : [],
    frozen: Array.isArray(state?.frozen) ? state.frozen.map(sticker => normalizeSticker(sticker, rows, cols)) : []
  };
}

function normalizeCellLimits(limits) {
  const normalized = {};
  if (!limits || typeof limits !== 'object') return normalized;
  for (const [key, value] of Object.entries(limits)) {
    const limit = Number(value);
    if (/^[a-zA-Z0-9_-]+:[a-zA-Z0-9_-]+$/.test(key) && Number.isInteger(limit) && limit > 0 && limit <= 99) {
      normalized[key] = limit;
    }
  }
  return normalized;
}

function normalizeLabels(labels, defaults) {
  const source = Array.isArray(labels) && labels.length ? labels : defaults;
  const seen = new Set();
  return source.map((item, index) => {
    const fallback = defaults[index] || {};
    const rawId = String(item.id || fallback.id || id('label')).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
    const labelId = rawId && !seen.has(rawId) ? rawId : id('label');
    seen.add(labelId);
    return {
      id: labelId,
      name: String(item.name || fallback.name || 'Новая строка').slice(0, 48),
      tag: String(item.tag || fallback.tag || '').slice(0, 72),
      desc: String(item.desc || fallback.desc || '').slice(0, 160),
      sub: String(item.sub || fallback.sub || '').slice(0, 72),
      color: normalizeColor(item.color || fallback.color || '#ffffff')
    };
  }).slice(0, 12);
}

function normalizeSticker(sticker, rows = DEFAULT_ROWS, cols = DEFAULT_COLS) {
  const rowIds = new Set([...rows.map(row => row.id), 'freezer']);
  const colIds = new Set([...cols.map(col => col.id), 'frozen']);
  return {
    id: String(sticker.id || id()),
    text: String(sticker.text || '').slice(0, 240),
    color: normalizeColor(sticker.color),
    priority: ['low', 'normal', 'high', 'critical'].includes(sticker.priority) ? sticker.priority : 'normal',
    row: rowIds.has(sticker.row) ? sticker.row : rows[0]?.id || 'deputy',
    col: colIds.has(sticker.col) ? sticker.col : cols[0]?.id || 'inbox',
    size: ['s', 'm', 'l'].includes(sticker.size) ? sticker.size : 'm',
    avatar: sticker.avatar ? String(sticker.avatar).slice(0, 40) : '',
    isSubtask: Boolean(sticker.isSubtask),
    parentId: sticker.parentId ? String(sticker.parentId) : '',
    items: normalizeItems(sticker.items)
  };
}

function normalizeColor(color) {
  const value = String(color || '').trim();
  if (/^#[0-9a-f]{6}$/i.test(value)) return value.toLowerCase();
  if (['gray', 'violet', 'red', 'green', 'yellow'].includes(value)) return value;
  return 'gray';
}

function normalizeItems(items) {
  if (!Array.isArray(items)) return [];
  return items
    .map(item => {
      const rawLevel = Number(item.level);
      const level = Number.isInteger(rawLevel) ? Math.min(Math.max(rawLevel, 0), 2) : (item.isSubtask ? 1 : 0);
      return {
        id: String(item.id || id()),
        text: String(item.text || '').slice(0, 180),
        level,
        isSubtask: level > 0
      };
    })
    .filter(item => item.text);
}

function makeToken() {
  const payload = Buffer.from(JSON.stringify({ exp: Date.now() + TOKEN_TTL_MS })).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

function sign(payload) {
  return createHmac('sha256', APP_SECRET).update(payload).digest('base64url');
}

function verifyToken(token) {
  if (!token || !token.includes('.')) return false;
  const [payload, signature] = token.split('.');
  const expected = sign(payload);
  if (!safeEqual(signature, expected)) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return Number(data.exp) > Date.now();
  } catch {
    return false;
  }
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && timingSafeEqual(left, right);
}

function getAuthToken(req, url) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) return header.slice(7);
  return url.searchParams.get('token') || '';
}

function requireAuth(req, res, url) {
  if (verifyToken(getAuthToken(req, url))) return true;
  sendJson(res, 401, { error: 'Unauthorized' });
  return false;
}

function sendJson(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(body));
}

async function readJsonBody(req, maxBytes = 1_000_000) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > maxBytes) throw new Error('Payload too large');
  }
  return body ? JSON.parse(body) : {};
}

function getBoardClients(boardId) {
  if (!clients.has(boardId)) clients.set(boardId, new Set());
  return clients.get(boardId);
}

function broadcast(boardId, state) {
  const payload = `event: state\ndata: ${JSON.stringify(state)}\n\n`;
  for (const res of getBoardClients(boardId)) {
    res.write(payload);
  }
}

async function serveStatic(req, res, url) {
  const pathname = decodeURIComponent(url.pathname);
  const filePath = pathname === '/' ? join(PUBLIC_DIR, 'index.html') : resolve(PUBLIC_DIR, pathname.slice(1));

  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  try {
    const content = await readFile(filePath);
    const type = mimeType(extname(filePath));
    res.writeHead(200, {
      'Content-Type': type,
      'Cache-Control': 'no-store'
    });
    res.end(content);
  } catch {
    res.writeHead(404);
    res.end('Not found');
  }
}

function mimeType(ext) {
  return {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml'
  }[ext] || 'application/octet-stream';
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  try {
    if (req.method === 'POST' && url.pathname === '/api/auth') {
      const body = await readJsonBody(req, 20_000);
      if (String(body.password || '') !== APP_PASSWORD) {
        sendJson(res, 401, { error: 'Wrong password' });
        return;
      }
      sendJson(res, 200, { token: makeToken() });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/config') {
      sendJson(res, 200, {
        appName: 'Директорский канбан',
        telegramReady: Boolean(process.env.BOT_TOKEN),
        publicUrl: process.env.PUBLIC_URL || ''
      });
      return;
    }

    if (url.pathname.startsWith('/api/') && !requireAuth(req, res, url)) return;

    if (req.method === 'GET' && url.pathname === '/api/boards') {
      const data = await readBoards();
      sendJson(res, 200, {
        boards: data.boards.map(board => ({
          id: board.id,
          name: board.name,
          createdAt: board.createdAt,
          updatedAt: board.updatedAt
        }))
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/boards') {
      const body = await readJsonBody(req);
      const data = await readBoards();
      const now = new Date().toISOString();
      const board = {
        id: id('board'),
        name: String(body.name || 'Новая доска').slice(0, 64),
        createdAt: now,
        updatedAt: now,
        state: templateState()
      };
      data.boards.push(board);
      await writeBoards(data);
      sendJson(res, 201, { id: board.id, name: board.name, createdAt: board.createdAt, updatedAt: board.updatedAt });
      return;
    }

    const boardMatch = url.pathname.match(/^\/api\/boards\/([^/]+)$/);
    if (boardMatch && req.method === 'DELETE') {
      const data = await readBoards();
      if (data.boards.length <= 1) {
        sendJson(res, 400, { error: 'Cannot delete the last board' });
        return;
      }
      const nextBoards = data.boards.filter(board => board.id !== boardMatch[1]);
      if (nextBoards.length === data.boards.length) {
        sendJson(res, 404, { error: 'Board not found' });
        return;
      }
      await writeBoards({ boards: nextBoards });
      sendJson(res, 200, { ok: true, nextBoardId: nextBoards[0].id });
      return;
    }

    const stateMatch = url.pathname.match(/^\/api\/boards\/([^/]+)\/state$/);
    if (stateMatch && req.method === 'GET') {
      const state = await readBoardState(stateMatch[1]);
      if (!state) {
        sendJson(res, 404, { error: 'Board not found' });
        return;
      }
      sendJson(res, 200, state);
      return;
    }

    if (stateMatch && req.method === 'PUT') {
      const state = await updateBoardState(stateMatch[1], await readJsonBody(req));
      if (!state) {
        sendJson(res, 404, { error: 'Board not found' });
        return;
      }
      broadcast(stateMatch[1], state);
      sendJson(res, 200, state);
      return;
    }

    const eventsMatch = url.pathname.match(/^\/api\/boards\/([^/]+)\/events$/);
    if (eventsMatch && req.method === 'GET') {
      const state = await readBoardState(eventsMatch[1]);
      if (!state) {
        sendJson(res, 404, { error: 'Board not found' });
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no'
      });
      const boardClients = getBoardClients(eventsMatch[1]);
      boardClients.add(res);
      res.write(`event: state\ndata: ${JSON.stringify(state)}\n\n`);
      req.on('close', () => boardClients.delete(res));
      return;
    }

    await serveStatic(req, res, url);
  } catch (error) {
    console.error(error);
    sendJson(res, 500, { error: 'Server error' });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Kanban Mini App is running: http://localhost:${PORT}`);
});
