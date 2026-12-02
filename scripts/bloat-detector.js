import { archivePacks, archiveDocuments } from './archives.js';

const T = (key, data) => data ? game.i18n.format(`MR.Bloat.${key}`, data) : game.i18n.localize(`MR.Bloat.${key}`);

const LIMITS = {
  tiles: 150, tokens: 100, lights: 100, walls: 1500, drawings: 200, sounds: 50,
  collection: 500, messages: 1500, pageChars: 200000
};

const MEDIA_RE = /\.(png|jpe?g|webp|gif|bmp|svg|avif|webm|mp4|m4v|mp3|ogg|oga|wav|flac|m4a|opus)$/i;
const MB = 1048576;
const MAX_MB = { image: 8, audio: 20, video: 50 };

function mediaType(path) {
  if (/\.(webm|mp4|m4v)$/i.test(path)) return 'video';
  if (/\.(mp3|ogg|oga|wav|flac|m4a|opus)$/i.test(path)) return 'audio';
  return 'image';
}

function collectPaths(value, out) {
  if (typeof value === 'string') {
    if (MEDIA_RE.test(value) && !/^(https?:|data:)/.test(value)) out.add(decodeURI(value.replace(/^\//, '')));
  } else if (Array.isArray(value)) {
    value.forEach(v => collectPaths(v, out));
  } else if (value && typeof value === 'object') {
    Object.values(value).forEach(v => collectPaths(v, out));
  }
}

async function probe(src) {
  try {
    const r = await fetch(src, { method: 'HEAD' });
    if (!r.ok) return null;
    return Number(r.headers.get('content-length')) || 0;
  } catch { return null; }
}

async function mapLimit(items, limit, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) await fn(items[i++]);
  }));
}

export async function scanBloat() {
  const issues = [];
  const add = (doc, text, severity = 'warn') => issues.push({ uuid: doc?.uuid, name: doc?.name ?? '', text, severity });

  for (const scene of game.scenes) {
    const counts = {
      tiles: scene.tiles.size, tokens: scene.tokens.size, lights: scene.lights.size,
      walls: scene.walls.size, drawings: scene.drawings.size, sounds: scene.sounds.size
    };
    for (const [k, n] of Object.entries(counts)) {
      if (n > LIMITS[k]) add(scene, T('TooMany', { count: n, kind: T(`Kind.${k}`) }));
    }
  }

  for (const [label, coll] of [['Actors', game.actors], ['Items', game.items], ['Journal', game.journal],
    ['Scenes', game.scenes], ['Tables', game.tables], ['Macros', game.macros], ['Playlists', game.playlists]]) {
    if (coll.size > LIMITS.collection) add(null, T('LargeCollection', { kind: label, count: coll.size }));
  }
  if (game.messages.size > LIMITS.messages) add(null, T('ChatLog', { count: game.messages.size }));
  for (const entry of game.journal) {
    for (const page of entry.pages) {
      const len = page.text?.content?.length ?? 0;
      if (len > LIMITS.pageChars) add(entry, T('LongPage', { page: page.name, kb: Math.round(len / 1024) }));
    }
  }

  const refs = new Map();
  const collections = Object.values(game.collections ?? {})
    .filter(c => c?.documentName && !['ChatMessage', 'User'].includes(c.documentName));
  const addRefs = (doc) => {
    const found = new Set();
    collectPaths(doc.toObject(), found);
    for (const path of found) {
      if (!refs.has(path)) refs.set(path, new Set());
      refs.get(path).add(doc);
    }
  };
  for (const coll of collections) {
    for (const doc of coll) addRefs(doc);
  }
  for (const pack of archivePacks()) {
    for (const doc of await archiveDocuments(pack)) addRefs(doc);
  }
  const paths = [...refs.keys()];
  ui.notifications.info(T('Probing', { count: paths.length }));
  await mapLimit(paths, 8, async (path) => {
    const size = await probe(path);
    const docs = [...refs.get(path)];
    const first = docs[0];
    const more = docs.length > 1 ? ` (+${docs.length - 1})` : '';
    if (size === null) {
      add(first, T('Missing', { file: path }) + more, 'error');
      return;
    }
    const type = mediaType(path);
    if (size > MAX_MB[type] * MB) add(first, T('BigFile', { file: path.split('/').pop(), mb: (size / MB).toFixed(1) }) + more);
    if (type === 'image' && /\.(png|jpe?g|bmp)$/i.test(path) && size > MB) {
      add(first, T('NotWebP', { file: path.split('/').pop() }) + more, 'info');
    }
  });

  const rank = { error: 0, warn: 1, info: 2 };
  return issues.sort((x, y) => rank[x.severity] - rank[y.severity]);
}

export async function openBloatDetector() {
  ui.notifications.info(T('Scanning'));
  const issues = await scanBloat();
  const esc = foundry.utils.escapeHTML ?? (x => x);
  const content = issues.length
    ? `<p>${T('Found', { count: issues.length })}</p><ul style="max-height:50vh;overflow:auto">` +
      issues.map(i => `<li>${{ error: '⛔ ', warn: '⚠️ ', info: 'ℹ️ ' }[i.severity]}${i.uuid ? `<a class="mr-open" data-uuid="${esc(i.uuid)}"><b>${esc(i.name)}</b></a>: ` : ''}${esc(i.text)}</li>`).join('') + '</ul>'
    : `<p>${T('None')}</p>`;
  await foundry.applications.api.DialogV2.prompt({
    window: { title: T('Title') },
    content,
    ok: { label: T('Close') },
    render: (event, dialog) => {
      dialog.element.querySelectorAll('.mr-open').forEach(a =>
        a.addEventListener('click', async () => (await fromUuid(a.dataset.uuid))?.sheet?.render(true)));
    },
    rejectClose: false
  });
}
