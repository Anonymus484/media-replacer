const ARCHIVE_PACKS = ['world.npc-archiv', 'world.szenen-archiv'];

export function archivePacks() {
  if (!game.modules.get('auto-compendium')?.active) return [];
  return ARCHIVE_PACKS.map(id => game.packs.get(id)).filter(Boolean);
}

export const isArchivePack = (pack) => ARCHIVE_PACKS.includes(pack?.collection);

export async function archiveDocuments(pack) {
  const world = game.collections.get(pack.documentName);
  let docs = runCache?.get(pack.collection);
  if (!docs) {
    docs = loadArchive(pack);
    runCache?.set(pack.collection, docs);
  }
  return (await docs).filter(doc => !world?.has(doc.id));
}

async function loadArchive(pack) {
  const api = game.modules.get('auto-compendium')?.api;
  if (typeof api?.imagePaths !== 'function') return pack.getDocuments();
  try {
    return archiveStubs(pack, await api.imagePaths({ type: pack.documentName }));
  } catch (e) {
    console.warn(`Media Replacer | imagePaths() failed for ${pack.collection}, loading documents:`, e.message);
    return pack.getDocuments();
  }
}

function archiveStubs(pack, entries) {
  const stubs = new Map();
  for (const { docId, uuid, property, path } of entries) {
    if (!uuid?.startsWith(`Compendium.${pack.collection}.`)) continue;
    let stub = stubs.get(docId);
    if (!stub) {
      stub = {
        id: docId, _id: docId, uuid, isArchiveStub: true,
        name: pack.index.get(docId)?.name ?? docId,
        documentName: pack.documentName,
        levels: [], tiles: [], tokens: []
      };
      Object.defineProperty(stub, 'toObject', { value: () => foundry.utils.deepClone({ ...stub }) });
      stubs.set(docId, stub);
    }
    const [head, id, ...rest] = property.split('.');
    if (['levels', 'tiles', 'tokens'].includes(head)) {
      let embedded = stub[head].find(e => e.id === id);
      if (!embedded) stub[head].push(embedded = { id, _id: id });
      foundry.utils.setProperty(embedded, rest.join('.'), path);
    } else {
      foundry.utils.setProperty(stub, property, path);
    }
  }
  return [...stubs.values()];
}

export async function realDocument(doc) {
  if (!doc?.isArchiveStub) return doc;
  if (!doc.real) Object.defineProperty(doc, 'real', { value: fromUuid(doc.uuid) });
  return doc.real;
}

export function syncStub(entry, path) {
  const stub = entry.document;
  if (!stub?.isArchiveStub) return;
  if (entry.embedded) foundry.utils.setProperty(entry.embedded, entry.property, path);
  else if (/^(levels\.0\.)?background\.src$/.test(entry.property)) { if (stub.levels[0]) stub.levels[0].background.src = path; }
  else foundry.utils.setProperty(stub, entry.property, path);
}

let runCache = null;
export async function withArchiveCache(fn) {
  if (runCache) return fn();
  runCache = new Map();
  try {
    return await fn();
  } finally {
    runCache = null;
  }
}
