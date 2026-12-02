const T = (key, data) => data ? game.i18n.format(`MR.Combiner.${key}`, data) : game.i18n.localize(`MR.Combiner.${key}`);

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Cannot load ${src}`));
    img.src = src;
  });
}

export async function openTileCombiner() {
  const scene = canvas.scene;
  if (!scene) return ui.notifications.warn(T('NoScene'));
  const selected = canvas.tiles?.controlled?.map(t => t.document) ?? [];
  const DialogV2 = foundry.applications.api.DialogV2;
  const defFolder = `worlds/${game.world.id}/combined`;

  const content = `
    <p class="notes">${T('Warning')}</p>
    <div class="form-group"><label>${T('Mode')}</label>
      <select name="mode">
        <option value="selected" ${selected.length ? 'selected' : ''}>${T('ModeSelected')} (${selected.length})</option>
        <option value="all" ${selected.length ? '' : 'selected'}>${T('ModeAll')} (${scene.tiles.size})</option>
      </select></div>
    <div class="form-group"><label>${T('Folder')}</label><input type="text" name="folder" value="${defFolder}"></div>
    <div class="form-group"><label>${T('FileName')}</label><input type="text" name="fileName" value="combined-${foundry.utils.randomID(4)}"></div>
    <div class="form-group"><label>${T('IncludeBackground')}</label><input type="checkbox" name="background">
      <p class="hint">${T('IncludeBackgroundHint')}</p></div>
    <div class="form-group"><label>${T('DeleteTiles')}</label><input type="checkbox" name="deleteTiles" checked></div>
    <div class="form-group"><label>${T('Backup')}</label><input type="checkbox" name="backup" checked></div>`;

  const opts = await DialogV2.prompt({
    window: { title: T('Title') },
    content,
    ok: {
      label: T('Combine'),
      callback: (ev, button) => {
        const f = button.form.elements;
        return {
          mode: f.mode.value, folder: f.folder.value.trim(), fileName: f.fileName.value.trim(),
          background: f.background.checked, deleteTiles: f.deleteTiles.checked, backup: f.backup.checked
        };
      }
    },
    rejectClose: false
  });
  if (!opts) return;
  try {
    await combine(scene, opts, selected);
  } catch (e) {
    console.error('Media Replacer | Tile combine failed', e);
    ui.notifications.error(T('Failed', { error: e.message }));
  }
}

async function combine(scene, { mode, folder, fileName, background, deleteTiles, backup }, selected) {
  const FP = foundry.applications.apps.FilePicker.implementation;
  const tiles = (mode === 'selected' ? selected : scene.tiles.contents)
    .filter(t => !t.hidden && t.texture?.src && !/\.(webm|mp4|m4v)$/i.test(t.texture.src));
  if (!tiles.length) return ui.notifications.warn(T('NoTiles'));
  fileName = (fileName || 'combined').replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9._-]+/g, '-');
  if (!folder) folder = `worlds/${game.world.id}/combined`;

  ui.notifications.info(T('Working'));

  try { await FP.browse('data', folder); } catch {
    try { await FP.createDirectory('data', folder); } catch {  }
  }

  if (backup) {
    const json = new File([JSON.stringify(scene.toObject(), null, 2)], `${scene.id}-backup-${Date.now()}.json`, { type: 'application/json' });
    await FP.upload('data', folder, json, {});
  }

  const rotatedBounds = (t) => {
    const r = Math.toRadians(t.rotation || 0);
    const w = t.width, h = t.height;
    const bw = Math.abs(w * Math.cos(r)) + Math.abs(h * Math.sin(r));
    const bh = Math.abs(w * Math.sin(r)) + Math.abs(h * Math.cos(r));
    const cx = t.x + w / 2, cy = t.y + h / 2;
    return { x0: cx - bw / 2, y0: cy - bh / 2, x1: cx + bw / 2, y1: cy + bh / 2 };
  };
  let box;
  const bgSrc = scene.background?.src;
  if (background) {
    const r = scene.dimensions.sceneRect;
    box = { x0: r.x, y0: r.y, x1: r.x + r.width, y1: r.y + r.height };
  } else {
    box = tiles.map(rotatedBounds).reduce((a, b) => ({
      x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1)
    }));
  }
  const worldW = Math.ceil(box.x1 - box.x0), worldH = Math.ceil(box.y1 - box.y0);

  const maxSize = parseInt(game.settings.get('media-replacer', 'maxSize')) || 16384;
  const scale = Math.min(1, maxSize / Math.max(worldW, worldH));
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.floor(worldW * scale));
  cv.height = Math.max(1, Math.floor(worldH * scale));
  const ctx = cv.getContext('2d');

  if (background && bgSrc) {
    ctx.drawImage(await loadImage(bgSrc), 0, 0, cv.width, cv.height);
  }

  const ordered = [...tiles].sort((a, b) => (a.elevation ?? 0) - (b.elevation ?? 0) || (a.sort ?? 0) - (b.sort ?? 0));
  for (const t of ordered) {
    const img = await loadImage(t.texture.src);
    ctx.save();
    ctx.globalAlpha = t.alpha ?? 1;
    ctx.translate((t.x + t.width / 2 - box.x0) * scale, (t.y + t.height / 2 - box.y0) * scale);
    ctx.rotate(Math.toRadians(t.rotation || 0));
    ctx.scale(t.texture.scaleX ?? 1, t.texture.scaleY ?? 1);
    const w = t.width * scale, h = t.height * scale;
    ctx.drawImage(img, -w / 2, -h / 2, w, h);
    ctx.restore();
  }

  const quality = game.settings.get('media-replacer', 'webpQuality');
  const blob = await new Promise(res => cv.toBlob(res, 'image/webp', quality));
  if (!blob) throw new Error('toBlob failed');
  const res = await FP.upload('data', folder, new File([blob], `${fileName}.webp`, { type: 'image/webp' }), {});
  const newSrc = decodeURI(res.path);

  if (background) {
    await scene.update({ 'background.src': newSrc });
  } else {
    await scene.createEmbeddedDocuments('Tile', [{
      x: box.x0, y: box.y0, width: worldW, height: worldH,
      texture: { src: newSrc }, elevation: Math.max(...tiles.map(t => t.elevation ?? 0))
    }]);
  }
  if (deleteTiles) await scene.deleteEmbeddedDocuments('Tile', tiles.map(t => t.id));
  ui.notifications.info(T('Done', { count: tiles.length, path: newSrc }));
}
