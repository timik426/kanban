const TOKEN_TTL_MS = 1000 * 60 * 60 * 24 * 14;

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

const INITIAL_STATE = {
  ritualDone: false,
  rows: DEFAULT_ROWS,
  cols: DEFAULT_COLS,
  cellLimits: {},
  stickers: [
    { id: id(), text: 'Звонок от поставщика - счет не пришел', color: 'gray', priority: 'low', row: 'deputy', col: 'inbox', size: 's' },
    { id: id(), text: 'Проект "Аврора": разблокировать подрядчика', color: 'violet', priority: 'high', row: 'director', col: 'analysis', size: 'l' },
    { id: id(), text: 'Запуск нового продукта - флагман недели', color: 'red', priority: 'critical', row: 'director', col: 'progress', size: 'l' }
  ],
  frozen: []
};

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const rawPath = context.params.path || [];
  const path = '/' + (Array.isArray(rawPath) ? rawPath.join('/') : String(rawPath));

  try {
    if (!env.DB) return json({ error: 'D1 binding DB is missing' }, 500);

    if (request.method === 'POST' && path === '/auth') {
      const body = await readJson(request);
      if (String(body.password || '') !== String(env.APP_PASSWORD || '1234')) {
        return json({ error: 'Wrong password' }, 401);
      }
      return json({ token: await makeToken(env) });
    }

    if (request.method === 'GET' && path === '/config') {
      return json({
        appName: 'Директорский канбан',
        telegramReady: Boolean(env.BOT_TOKEN),
        publicUrl: env.PUBLIC_URL || url.origin
      });
    }

    if (!await requireAuth(request, env, url)) return json({ error: 'Unauthorized' }, 401);

    await ensureSeedBoard(env);

    if (request.method === 'GET' && path === '/boards') {
      const result = await env.DB.prepare('SELECT id, name, created_at, updated_at FROM boards ORDER BY updated_at DESC').all();
      return json({
        boards: result.results.map(row => ({
          id: row.id,
          name: row.name,
          createdAt: row.created_at,
          updatedAt: row.updated_at
        }))
      });
    }

    if (request.method === 'POST' && path === '/boards') {
      const body = await readJson(request);
      const now = new Date().toISOString();
      const board = {
        id: id('board'),
        name: String(body.name || 'Новая доска').slice(0, 64),
        createdAt: now,
        updatedAt: now,
        state: templateState()
      };
      await env.DB.prepare('INSERT INTO boards (id, name, created_at, updated_at, state) VALUES (?, ?, ?, ?, ?)')
        .bind(board.id, board.name, board.createdAt, board.updatedAt, JSON.stringify(board.state))
        .run();
      return json(board, 201);
    }

    const boardMatch = path.match(/^\/boards\/([^/]+)$/);
    if (boardMatch && request.method === 'DELETE') {
      const count = await env.DB.prepare('SELECT COUNT(*) AS count FROM boards').first();
      if (Number(count.count) <= 1) return json({ error: 'Cannot delete the last board' }, 400);
      const existing = await env.DB.prepare('SELECT id FROM boards WHERE id = ?').bind(boardMatch[1]).first();
      if (!existing) return json({ error: 'Board not found' }, 404);
      await env.DB.prepare('DELETE FROM boards WHERE id = ?').bind(boardMatch[1]).run();
      const next = await env.DB.prepare('SELECT id FROM boards ORDER BY updated_at DESC LIMIT 1').first();
      return json({ ok: true, nextBoardId: next?.id || '' });
    }

    const stateMatch = path.match(/^\/boards\/([^/]+)\/state$/);
    if (stateMatch && request.method === 'GET') {
      const board = await readBoard(env, stateMatch[1]);
      if (!board) return json({ error: 'Board not found' }, 404);
      return json(board.state);
    }

    if (stateMatch && request.method === 'PUT') {
      const board = await readBoard(env, stateMatch[1]);
      if (!board) return json({ error: 'Board not found' }, 404);
      const state = normalizeState(await readJson(request));
      const now = new Date().toISOString();
      await env.DB.prepare('UPDATE boards SET state = ?, updated_at = ? WHERE id = ?')
        .bind(JSON.stringify(state), now, stateMatch[1])
        .run();
      return json(state);
    }

    const eventsMatch = path.match(/^\/boards\/([^/]+)\/events$/);
    if (eventsMatch && request.method === 'GET') {
      const board = await readBoard(env, eventsMatch[1]);
      if (!board) return json({ error: 'Board not found' }, 404);
      return new Response(`event: state\ndata: ${JSON.stringify(board.state)}\n\n`, {
        headers: {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-store'
        }
      });
    }

    return json({ error: 'Not found' }, 404);
  } catch (error) {
    return json({ error: 'Server error', detail: String(error?.message || error) }, 500);
  }
}

async function ensureSeedBoard(env) {
  const existing = await env.DB.prepare('SELECT id FROM boards LIMIT 1').first();
  if (existing) return;
  const now = new Date().toISOString();
  await env.DB.prepare('INSERT INTO boards (id, name, created_at, updated_at, state) VALUES (?, ?, ?, ?, ?)')
    .bind('board_test', 'Тестовая доска', now, now, JSON.stringify(normalizeState(INITIAL_STATE)))
    .run();
}

async function readBoard(env, boardId) {
  const row = await env.DB.prepare('SELECT id, name, created_at, updated_at, state FROM boards WHERE id = ?').bind(boardId).first();
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    state: normalizeState(JSON.parse(row.state))
  };
}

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

function normalizeSticker(sticker, rows, cols) {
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

async function readJson(request) {
  return JSON.parse(await request.text() || '{}');
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  });
}

async function makeToken(env) {
  const payload = btoa(JSON.stringify({ exp: Date.now() + TOKEN_TTL_MS })).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
  return `${payload}.${await sign(payload, env)}`;
}

async function sign(payload, env) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(env.APP_SECRET || 'dev-secret-change-me'),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  return base64Url(signature);
}

async function requireAuth(request, env, url) {
  const header = request.headers.get('Authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : url.searchParams.get('token') || '';
  if (!token.includes('.')) return false;
  const [payload, signature] = token.split('.');
  if (!safeEqual(signature, await sign(payload, env))) return false;
  try {
    const data = JSON.parse(new TextDecoder().decode(base64UrlToBytes(payload)));
    return Number(data.exp) > Date.now();
  } catch {
    return false;
  }
}

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index += 1) diff |= a.charCodeAt(index) ^ b.charCodeAt(index);
  return diff === 0;
}

function base64Url(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function base64UrlToBytes(value) {
  const base64 = value.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - value.length % 4) % 4);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function id(prefix = 'st') {
  return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
}
