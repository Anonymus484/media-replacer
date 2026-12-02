import { convertWithFFmpeg, mediaKind } from './ffmpeg.js';
import { openTileCombiner } from './tile-combiner.js';
import { openBloatDetector } from './bloat-detector.js';
import { archivePacks, archiveDocuments, isArchivePack, withArchiveCache, realDocument, syncStub } from './archives.js';

class MediaReplacer {
  static #webpCache = new Map();
  static #dirCache = new Map();
  static #dirCacheTime = 0;

  static init() {
    game.settings.register('media-replacer', 'webpQuality', {
      name: 'MR.Settings.WebPQuality',
      hint: 'MR.Settings.WebPQualityHint',
      scope: 'world',
      config: true,
      type: Number,
      range: { min: 0.1, max: 1.0, step: 0.1 },
      default: 0.8
    });

    game.settings.register('media-replacer', 'maxSize', {
      name: 'MR.Settings.MaxSize',
      hint: 'MR.Settings.MaxSizeHint',
      scope: 'world',
      config: true,
      type: String,
      choices: {
        '0': 'MR.Settings.MaxSizeUnlimited',
        '1024': '1024px',
        '2048': '2048px',
        '4096': '4096px',
        '8192': '8192px',
        '16384': '16384px'
      },
      default: '2048'
    });

    game.settings.register('media-replacer', 'maxMegapixels', {
      name: 'MR.Settings.MaxMegapixels',
      hint: 'MR.Settings.MaxMegapixelsHint',
      scope: 'world',
      config: true,
      type: Number,
      range: { min: 0.5, max: 16, step: 0.5 },
      default: 2
    });

    game.settings.register('media-replacer', 'notifyMissingWebP', {
      name: 'MR.Settings.NotifyMissingWebP',
      hint: 'MR.Settings.NotifyMissingWebPHint',
      scope: 'world',
      config: true,
      type: Boolean,
      default: true
    });

    game.settings.register('media-replacer', 'autoConvertOnStartup', {
      name: 'MR.Settings.AutoConvertOnStartup',
      hint: 'MR.Settings.AutoConvertOnStartupHint',
      scope: 'world',
      config: true,
      type: Boolean,
      default: false
    });

    game.settings.register('media-replacer', 'startupCheckPaths', {
      name: 'MR.Settings.StartupCheckPaths',
      hint: 'MR.Settings.StartupCheckPathsHint',
      scope: 'world',
      config: true,
      type: Boolean,
      default: true
    });

    game.settings.register('media-replacer', 'startupCheckInterval', {
      name: 'MR.Settings.StartupCheckInterval',
      hint: 'MR.Settings.StartupCheckIntervalHint',
      scope: 'world',
      config: true,
      type: String,
      choices: {
        '0': 'MR.Settings.IntervalEveryLoad',
        '24': 'MR.Settings.IntervalDaily',
        '168': 'MR.Settings.IntervalWeekly'
      },
      default: '24'
    });

    game.settings.register('media-replacer', 'lastStartupCheck', {
      scope: 'client',
      config: false,
      type: Number,
      default: 0
    });

    game.settings.register('media-replacer', 'autoFixPathsOnStartup', {
      name: 'MR.Settings.AutoFixPathsOnStartup',
      hint: 'MR.Settings.AutoFixPathsOnStartupHint',
      scope: 'world',
      config: true,
      type: Boolean,
      default: false
    });

    game.settings.register('media-replacer', 'autoOptimizeOnUpload', {
      name: 'MR.Settings.AutoOptimizeOnUpload',
      hint: 'MR.Settings.AutoOptimizeOnUploadHint',
      scope: 'world',
      config: true,
      type: Boolean,
      default: true
    });

    game.settings.register('media-replacer', 'excludeFolders', {
      name: 'MR.Settings.ExcludeFolders',
      hint: 'MR.Settings.ExcludeFoldersHint',
      scope: 'world',
      config: true,
      type: String,
      default: ''
    });

    game.settings.register('media-replacer', 'cleanFileNames', {
      name: 'MR.Settings.CleanFileNames',
      hint: 'MR.Settings.CleanFileNamesHint',
      scope: 'world',
      config: true,
      type: Boolean,
      default: false
    });

    game.settings.register('media-replacer', 'optimizeAudio', {
      name: 'MR.Settings.OptimizeAudio',
      hint: 'MR.Settings.OptimizeAudioHint',
      scope: 'world',
      config: true,
      type: Boolean,
      default: false
    });

    game.settings.register('media-replacer', 'optimizeVideo', {
      name: 'MR.Settings.OptimizeVideo',
      hint: 'MR.Settings.OptimizeVideoHint',
      scope: 'world',
      config: true,
      type: Boolean,
      default: false
    });

    game.settings.registerMenu('media-replacer', 'managerMenu', {
      name: 'MR.Settings.ManagerMenu',
      hint: 'MR.Settings.ManagerMenuHint',
      label: 'MR.Settings.ManagerMenu',
      icon: 'fas fa-images',
      type: MediaReplacerDialog,
      restricted: true
    });

    this.#installUploadHook();
    console.log('Media Replacer | Initialized');
  }

  static #uploadHookInstalled = false;

  static #installUploadHook() {
    if (this.#uploadHookInstalled) return;
    const FP = foundry.applications.apps.FilePicker.implementation;
    const original = FP.upload;
    const self = this;

    FP.upload = async function (source, path, file, body = {}, options = {}) {
      let toUpload = file;
      const kind = self.#uploadKind(source, path, file);
      if (kind) {
        let progress;
        try {
          let out;
          if (kind === 'image') {
            out = await self.#convertFileToWebP(file, game.settings.get('media-replacer', 'webpQuality'));
          } else {
            progress = ui.notifications.info(game.i18n.format('MR.Notify.Converting', { name: file.name }), { permanent: true });
            const maxSize = parseInt(game.settings.get('media-replacer', 'maxSize')) || 0;
            out = await convertWithFFmpeg(file, kind, { maxSize });
          }
          if (game.settings.get('media-replacer', 'cleanFileNames')) {
            out = new File([out], self.cleanFileName(out.name), { type: out.type });
          }
          if (out.size < file.size) {
            toUpload = out;
            const saved = Math.round((1 - out.size / file.size) * 100);
            ui.notifications.info(game.i18n.format('MR.Notify.UploadOptimized', { name: file.name, newName: out.name, saved }));
          }
        } catch (e) {
          console.warn('Media Replacer | Auto-optimize failed, uploading original:', e);
        } finally {
          if (progress) ui.notifications.remove?.(progress);
        }
      }
      return original.call(this, source, path, toUpload, body, options);
    };
    this.#uploadHookInstalled = true;
  }

  static cleanFileName(name) {
    const dot = name.lastIndexOf('.');
    const base = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    const clean = base.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9._-]+/g, '-').replace(/-{2,}/g, '-').replace(/^-+|-+$/g, '');
    return (clean || 'file') + ext.toLowerCase();
  }

  static #isExcludedFolder(path) {
    const list = String(game.settings.get('media-replacer', 'excludeFolders') || '')
      .split(',').map(f => f.trim()).filter(Boolean);
    return list.some(f => String(path ?? '').includes(f));
  }

  static async openFolderOptimizer(files, target) {
    const images = (files ?? []).map(f => this.#safeDecode(f.url ?? f))
      .filter(f => /\.(png|jpe?g|bmp)$/i.test(f));
    if (!images.length) {
      ui.notifications.info(game.i18n.localize('MR.Folder.NoImages'));
      return;
    }
    const esc = foundry.utils.escapeHTML ?? (x => x);
    const content = `<div style="max-height:50vh;overflow:auto">` + images.map((f, i) =>
      `<label style="display:block"><input type="checkbox" name="f${i}" checked> ${esc(f.split('/').pop())}</label>`).join('') + `</div>`;
    const DialogV2 = foundry.applications.api.DialogV2;
    const picked = await DialogV2.prompt({
      window: { title: game.i18n.localize('MR.Folder.Title') },
      content,
      ok: {
        label: game.i18n.localize('MR.Folder.Convert'),
        callback: (event, button) => images.filter((_, i) => button.form.elements[`f${i}`]?.checked)
      },
      rejectClose: false
    });
    if (!picked?.length) return;

    const quality = game.settings.get('media-replacer', 'webpQuality');
    const dirPath = this.#safeDecode(target ?? '').replace(/^\//, '').replace(/^data\//, '');
    let converted = 0, failed = 0;
    for (const path of picked) {
      try {
        const res = await fetch(path);
        if (!res.ok) throw new Error(res.statusText);
        const blob = await res.blob();
        const file = new File([blob], path.split('/').pop(), { type: blob.type });
        const webp = await this.#convertFileToWebP(file, quality);
        await foundry.applications.apps.FilePicker.implementation.upload('data', dirPath, webp, {});
        converted++;
      } catch (e) {
        console.warn('Media Replacer | Folder conversion failed:', path, e);
        failed++;
      }
    }
    ui.notifications.info(game.i18n.format('MR.Folder.Done', { converted, failed }));
  }

  static #uploadKind(source, path, file) {
    if (CONFIG.SUPPRESS_MEDIA_REPLACER_UPLOAD) return null;
    if (!game.settings.get('media-replacer', 'autoOptimizeOnUpload')) return null;
    if (!(file instanceof File)) return null;
    if (source === 's3') return null;
    if (this.#isExcludedFolder(path)) return null;
    if (/\.(png|jpe?g|bmp)$/i.test(file.name)) return 'image';
    const kind = mediaKind(file);
    if (kind === 'audio') return game.settings.get('media-replacer', 'optimizeAudio') ? 'audio' : null;
    if (kind === 'video' || kind === 'gif') return game.settings.get('media-replacer', 'optimizeVideo') ? kind : null;
    return null;
  }

  static get #worldRoot() {
    return `worlds/${game.world.id}`;
  }

  static async scanWebPFiles() {
    this.#clearDirCache();
    try {
      const browse = await foundry.applications.apps.FilePicker.implementation.browse('data', this.#worldRoot, { wildcard: false });
      this.#dirCache.set(this.#worldRoot, browse);
      await this.#scanDirectory(browse);
      console.log(`Media Replacer | Cache: ${this.#webpCache.size} WebP entries`);
    } catch (e) {
      console.warn('Media Replacer | Scan failed:', e.message);
    }
  }

  static async #scanDirectory(browse) {
    if (!browse) return;
    if (browse.files) {
      for (let file of browse.files) {
        file = this.#safeDecode(file);
        if (file.toLowerCase().endsWith('.webp')) {
          const webpPath = file.startsWith('/') ? file.slice(1) : file;
          this.#webpCache.set(webpPath, webpPath);
          this.#webpCache.set('data/' + webpPath, 'data/' + webpPath);
          const lowerPath = webpPath.toLowerCase();
          if (lowerPath !== webpPath) {
            if (!this.#webpCache.has(lowerPath)) this.#webpCache.set(lowerPath, webpPath);
            if (!this.#webpCache.has('data/' + lowerPath)) this.#webpCache.set('data/' + lowerPath, 'data/' + webpPath);
          }
        }
      }
    }
    if (browse.dirs) {
      for (let dir of browse.dirs) {
        try {
          dir = this.#safeDecode(dir);
          const dirPath = dir.replace(/^\//, '').replace(/^data\//, '');
          const subBrowse = await foundry.applications.apps.FilePicker.implementation.browse('data', dirPath, { wildcard: false });
          this.#dirCache.set(dirPath, subBrowse);
          await this.#scanDirectory(subBrowse);
        } catch (e) {  }
      }
    }
  }

  static async webpExistsAsync(webpPath) {
    if (this.#webpCache.has(webpPath)) return this.#webpCache.get(webpPath);

    const normalizedPath = webpPath.replace(/^data\//, '');
    const dirPath = normalizedPath.includes('/') ? normalizedPath.substring(0, normalizedPath.lastIndexOf('/')) : '';
    const fileName = normalizedPath.includes('/') ? normalizedPath.substring(normalizedPath.lastIndexOf('/') + 1) : normalizedPath;

    const browse = await this.#browseDir(dirPath);
    const exactMatch = browse?.files && browse.files.find(file => {
      const decodedFile = this.#safeDecode(file);
      const normalizedFile = decodedFile.replace(/^data\//, '');
      return normalizedFile === normalizedPath || decodedFile.endsWith(fileName);
    });

    if (exactMatch) {
      const decodedMatch = this.#safeDecode(exactMatch);
      this.#webpCache.set(webpPath, decodedMatch);
      return decodedMatch;
    }

    this.#webpCache.set(webpPath, false);
    return false;
  }

  static webpExistsSync(webpPath) {
    if (this.#webpCache.has(webpPath)) return this.#webpCache.get(webpPath);
    return false;
  }

  static #clearDirCache() {
    this.#dirCache.clear();
    this.#dirCacheTime = Date.now();
  }

  static #expireDirCache(maxAgeMs = 60_000) {
    if (Date.now() - this.#dirCacheTime > maxAgeMs) this.#clearDirCache();
  }

  static async #browseDir(dirPath) {
    if (this.#dirCache.has(dirPath)) return this.#dirCache.get(dirPath);
    const firstSegment = dirPath.split('/')[0];
    const primarySource = CONST.FILE_PICKER_PUBLIC_DIRS.includes(firstSegment) ? 'public' : 'data';
    const fallbackSource = primarySource === 'data' ? 'public' : 'data';

    let browse = await this.#tryBrowseDir(primarySource, dirPath);
    if (!browse?.files) browse = await this.#tryBrowseDir(fallbackSource, dirPath);

    this.#dirCache.set(dirPath, browse);
    return browse;
  }

  static async #tryBrowseDir(source, dirPath) {
    try {
      return await foundry.applications.apps.FilePicker.implementation.browse(source, dirPath, { wildcard: false });
    } catch (e) {
      return null;
    }
  }

  static async #getDocsToScan(types, scanCompendiums) {
    const docs = [];
    const typeMap = {
      actors: 'Actor', items: 'Item', scenes: 'Scene',
      journal: 'JournalEntry', tables: 'RollTable', macros: 'Macro', cards: 'Cards'
    };

    for (const type of types) {
      if (game[type]) {
        for (const doc of game[type]) docs.push({ doc, type });
      }
    }

    for (const pack of archivePacks()) {
      const uiTypeEntry = Object.entries(typeMap).find(([, v]) => v === pack.documentName);
      if (uiTypeEntry && types.includes(uiTypeEntry[0])) {
        for (const doc of await archiveDocuments(pack)) docs.push({ doc, type: uiTypeEntry[0] });
      }
    }

    if (scanCompendiums) {
      for (const pack of game.packs.contents) {
        if (pack.locked || isArchivePack(pack)) continue;
        const uiTypeEntry = Object.entries(typeMap).find(([, v]) => v === pack.documentName);
        if (uiTypeEntry && types.includes(uiTypeEntry[0])) {
          const packDocs = await pack.getDocuments();
          for (const doc of packDocs) docs.push({ doc, type: uiTypeEntry[0] });
        }
      }
    }
    return docs;
  }

  static async scanBrokenPaths(types, scanCompendiums = false) {
    this.#expireDirCache();
    const results = [];
    const docsToScan = await this.#getDocsToScan(types, scanCompendiums);
    let processed = 0;
    const total = docsToScan.length;

    for (const { doc, type } of docsToScan) {
      processed++;
      if (processed % 10 === 0) {
        this.#reportProgress(game.i18n?.localize('MR.Progress.ScanningBroken') ?? 'Scanning...', Math.round((processed / total) * 100));
        await new Promise(r => setTimeout(r, 0));
      }

      if (doc.img && type !== 'actors') {
        const broken = await this.#checkPathCase(doc.img);
        if (broken) {
          results.push({ document: doc, property: 'img', currentPath: doc.img, suggestedPath: broken.correctPath, type, issue: broken.issue });
        }
      }

      if (type === 'scenes') {
        const bg = this.#firstLevel(doc)?.background?.src || doc.img;
        if (bg && typeof bg === 'string') {
          const broken = await this.#checkPathCase(bg);
          if (broken) {
            results.push({ document: doc, property: 'levels.0.background.src', currentPath: bg, suggestedPath: broken.correctPath, type, issue: broken.issue });
          }
        }
        if (doc.thumb && typeof doc.thumb === 'string') {
          const broken = await this.#checkPathCase(doc.thumb);
          if (broken) {
            results.push({ document: doc, property: 'thumb', currentPath: doc.thumb, suggestedPath: broken.correctPath, type: 'scene-thumb', issue: broken.issue });
          }
        }
        for (const tile of doc.tiles ?? []) {
          const tileSrc = tile.texture?.src || tile.img;
          if (tileSrc) {
            const broken = await this.#checkPathCase(tileSrc);
            if (broken) {
              results.push({ document: doc, embedded: tile, property: tile.texture?.src ? 'texture.src' : 'img', currentPath: tileSrc, suggestedPath: broken.correctPath, type: 'scene-tiles', issue: broken.issue });
            }
          }
        }
        for (const token of doc.tokens ?? []) {
          const tokenImg = token.texture?.src || token.img;
          if (tokenImg) {
            const broken = await this.#checkPathCase(tokenImg);
            if (broken) {
              results.push({ document: doc, embedded: token, property: token.texture?.src ? 'texture.src' : 'img', currentPath: tokenImg, suggestedPath: broken.correctPath, type: 'scene-tokens', issue: broken.issue });
            }
          }
        }
      }

      if (type === 'actors') {
        if (doc.img) {
          const broken = await this.#checkPathCase(doc.img);
          if (broken) {
            results.push({ document: doc, property: 'img', currentPath: doc.img, suggestedPath: broken.correctPath, type, issue: broken.issue });
          }
        }
        const protoToken = doc.prototypeToken;
        if (protoToken) {
          const protoImg = protoToken.texture?.src || protoToken.img;
          if (protoImg) {
            const broken = await this.#checkPathCase(protoImg);
            if (broken) {
              results.push({ document: doc, property: protoToken.texture?.src ? 'prototypeToken.texture.src' : 'prototypeToken.img', currentPath: protoImg, suggestedPath: broken.correctPath, type: 'actor-prototype', issue: broken.issue });
            }
          }
        }
      }

      if (type === 'journal') {
        for (const page of doc.pages ?? []) {
          if (page.src && typeof page.src === 'string') {
            const broken = await this.#checkPathCase(page.src);
            if (broken) {
              results.push({ document: doc, property: `pages.${page.id}.src`, currentPath: page.src, suggestedPath: broken.correctPath, type: 'journal-pages', issue: broken.issue });
            }
          }
        }
      }

      if (type === 'tables') {
        for (const result of doc.results ?? []) {
          if (result.img) {
            const broken = await this.#checkPathCase(result.img);
            if (broken) {
              results.push({ document: doc, property: `results.${result.id}.img`, currentPath: result.img, suggestedPath: broken.correctPath, type: 'table-results', issue: broken.issue });
            }
          }
        }
      }

      if (type === 'cards') {
        if (doc.img) {
          const broken = await this.#checkPathCase(doc.img);
          if (broken) {
            results.push({ document: doc, property: 'img', currentPath: doc.img, suggestedPath: broken.correctPath, type, issue: broken.issue });
          }
        }
        for (const card of doc.cards ?? []) {
          if (card.img) {
            const broken = await this.#checkPathCase(card.img);
            if (broken) {
              results.push({ document: doc, property: `cards.${card.id}.img`, currentPath: card.img, suggestedPath: broken.correctPath, type: 'card-images', issue: broken.issue });
            }
          }
        }
      }
    }

    this.#reportProgress('Done', 100);
    return results;
  }

  static async checkImageExists(imagePath) {
    if (!imagePath || typeof imagePath !== 'string') return false;
    if (imagePath.startsWith('data:') || imagePath.startsWith('http://') || imagePath.startsWith('https://') || imagePath.startsWith('s3://')) return true;

    const decodedPath = this.#safeDecode(imagePath);
    const normalizedPath = decodedPath.replace(/^data\//, '');

    const lastSlash = normalizedPath.lastIndexOf('/');
    const dirPath = lastSlash > 0 ? normalizedPath.substring(0, lastSlash) : '';

    const browse = await this.#browseDir(dirPath);
    if (!browse?.files) return false;

    return browse.files.some(f => {
      const normalizedFile = this.#safeDecode(f).replace(/^data\//, '');
      return normalizedFile === normalizedPath;
    });
  }

  static async checkWebPPathCase(webpPath) {
    if (!webpPath || typeof webpPath !== 'string') {
      return { isCorrect: false, correctPath: null };
    }

    const result = await this.#checkPathCase(webpPath);
    if (result === null) {
      return { isCorrect: true, correctPath: webpPath };
    }

    return { isCorrect: false, correctPath: result.correctPath, issue: result.issue };
  }

  static async #checkPathCase(filePath) {
    if (!filePath || typeof filePath !== 'string') return null;
    if (filePath.startsWith('data:') || filePath.startsWith('http://') || filePath.startsWith('https://') || filePath.startsWith('s3://')) return null;
    if (filePath.toLowerCase().endsWith('.svg')) return null;

    const decodedPath = this.#safeDecode(filePath);
    const normalizedPath = decodedPath.replace(/^data\//, '');

    const lastSlash = normalizedPath.lastIndexOf('/');
    const dirPath = lastSlash > 0 ? normalizedPath.substring(0, lastSlash) : '';
    const fileName = lastSlash > 0 ? normalizedPath.substring(lastSlash + 1) : normalizedPath;

    const browse = await this.#browseDir(dirPath);

    if (!browse?.files) {
      return { correctPath: null, issue: `Cannot access directory: "${dirPath}"` };
    }

    const exactMatch = browse.files.find(f => {
      const normalizedFile = this.#safeDecode(f).replace(/^data\//, '');
      return normalizedFile === normalizedPath;
    });

    if (exactMatch) return null;

    const caseInsensitiveMatch = browse.files.find(f => {
      const normalizedFile = this.#safeDecode(f).replace(/^data\//, '');
      return normalizedFile.toLowerCase() === normalizedPath.toLowerCase();
    });

    if (caseInsensitiveMatch) {
      const correctedFile = this.#safeDecode(caseInsensitiveMatch).replace(/^data\//, '');
      return {
        correctPath: correctedFile,
        issue: `Case mismatch: "${fileName}" should be "${correctedFile.substring(lastSlash + 1)}"`
      };
    }

    return { correctPath: null, issue: `File not found: "${fileName}"` };
  }

  static async fixBrokenPaths(entries) {
    if (!game.user?.isGM) {
      ui.notifications?.warn('Media Replacer | Only GMs can fix paths.');
      return { fixed: 0, failed: 0, skipped: entries.length };
    }

    let fixed = 0, failed = 0, skipped = 0, processed = 0;
    const total = entries.length;

    for (const entry of entries) {
      processed++;
      if (processed % 5 === 0) {
        this.#reportProgress(game.i18n?.format('MR.Progress.FixingDoc', { name: entry.document.name || 'Doc' }) ?? 'Fixing...', Math.round((processed / total) * 100));
        await new Promise(r => setTimeout(r, 0));
      }

      const correctPath = entry.suggestedPath;

      if (!correctPath) {
        console.warn(`Media Replacer | Cannot fix: ${entry.currentPath} - ${entry.issue}`);
        skipped++;
        continue;
      }

      try {
        const doc = await realDocument(entry.document);
        const prop = entry.property;

        if (prop === 'img') {
          await doc.update({ img: correctPath });
        } else if (prop === 'background.src' || prop === 'levels.0.background.src') {
          const level = this.#firstLevel(doc);
          if (level) {
            try {
              await doc.updateEmbeddedDocuments('Level', [{ _id: level._id, 'background.src': correctPath }]);
            } catch {
              await doc.update({ 'levels.0.background.src': correctPath });
            }
          } else {
            await doc.update({ 'levels.0.background.src': correctPath });
          }
        } else if (prop === 'thumb') {
          await doc.update({ thumb: correctPath });
        } else if (prop.startsWith('pages.')) {
          const pageId = prop.split('.')[1];
          const page = doc.pages.get(pageId);
          if (page) await page.update({ src: correctPath });
        } else if (prop.startsWith('results.')) {
          const resultId = prop.split('.')[1];
          await doc.update({ [`results.${resultId}.img`]: correctPath });
        } else if (prop.startsWith('cards.')) {
          const cardId = prop.split('.')[1];
          await doc.update({ [`cards.${cardId}.img`]: correctPath });
        } else if (prop.startsWith('prototypeToken.')) {
          await doc.update({ [prop]: correctPath });
        } else if (entry.type === 'scene-tiles' && entry.embedded) {
          const tileId = entry.embedded.id;
          try {
            await doc.updateEmbeddedDocuments('Tile', [{ _id: tileId, [entry.property]: correctPath }]);
          } catch {
            await doc.update({ [`tiles.${tileId}.${entry.property}`]: correctPath });
          }
        } else if (entry.type === 'scene-tokens' && entry.embedded) {
          const tokenId = entry.embedded.id;
          try {
            await doc.updateEmbeddedDocuments('Token', [{ _id: tokenId, [entry.property]: correctPath }]);
          } catch {
            await doc.update({ [`tokens.${tokenId}.${entry.property}`]: correctPath });
          }
        }

        syncStub(entry, correctPath);
        fixed++;
        console.log(`Media Replacer | Fixed path: ${entry.currentPath} → ${correctPath}`);
      } catch (e) {
        console.warn(`Media Replacer | Failed to fix path: ${entry.currentPath}`, e.message);
        failed++;
      }
    }

    this.#reportProgress('Done', 100);
    return { fixed, failed, skipped };
  }

  static #getWebPVariants(source) {
    const supportedFormats = ['.png', '.jpg', '.jpeg', '.gif', '.bmp'];
    const lowerSource = source.toLowerCase();
    for (const format of supportedFormats) {
      if (lowerSource.endsWith(format)) {
        const basePath = source.slice(0, -format.length);
        const noSpacePath1 = basePath.replace(/ /g, '_') + '.webp';
        const noSpacePath2 = basePath.replace(/ /g, '-') + '.webp';
        const variants = new Set([
          basePath + '.webp',
          basePath.toLowerCase() + '.webp',
          noSpacePath1,
          noSpacePath1.toLowerCase(),
          noSpacePath2,
          noSpacePath2.toLowerCase()
        ]);
        return Array.from(variants);
      }
    }
    return [];
  }

  static #safeDecode(str) {
    if (!str || typeof str !== 'string') return str;
    try {
      let prev = str;
      let decoded = decodeURIComponent(str);
      while (decoded !== prev) {
        prev = decoded;
        try { decoded = decodeURIComponent(decoded); } catch { break; }
      }
      return decoded;
    } catch {
      return str;
    }
  }

  static async findWebP(source) {
    if (!source || typeof source !== 'string') return null;
    if (source.toLowerCase().endsWith('.webp')) return null;
    if (source.startsWith('data:') || source.startsWith('http://') || source.startsWith('https://') || source.startsWith('s3://')) return null;
    if (source.toLowerCase().endsWith('.svg')) return null;

    const decodedSource = this.#safeDecode(source);
    for (const webpPath of this.#getWebPVariants(decodedSource)) {
      const existsResult = await this.webpExistsAsync(webpPath);
      if (existsResult) {
        return typeof existsResult === 'string' ? existsResult : webpPath;
      }
    }
    return null;
  }

  static #convertFileToWebP(file, quality, maxPixels = 0) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();

      img.onload = async () => {
        try {
          const maxSize = parseInt(game.settings.get('media-replacer', 'maxSize')) || 0;

          if (window.Worker) {
            const worker = new Worker('modules/media-replacer/scripts/webp-worker.js');
            const bitmap = await createImageBitmap(img);
            const id = foundry.utils.randomID();

            worker.onmessage = function (e) {
              if (e.data.id === id) {
                if (e.data.success) {
                  const webpName = file.name.replace(/\.(png|jpe?g|gif|bmp)$/i, '.webp');
                  resolve(new File([e.data.blob], webpName, { type: 'image/webp' }));
                } else {
                  reject(new Error(e.data.error));
                }
                worker.terminate();
                URL.revokeObjectURL(url);
              }
            };
            worker.postMessage({ id, imageBitmap: bitmap, quality, maxSize, maxPixels }, [bitmap]);
            return;
          }

          let width = img.naturalWidth;
          let height = img.naturalHeight;
          if (maxSize > 0 && (width > maxSize || height > maxSize)) {
            const ratio = Math.min(maxSize / width, maxSize / height);
            width = Math.floor(width * ratio);
            height = Math.floor(height * ratio);
          }
          if (maxPixels > 0 && width * height > maxPixels) {
            const ratio = Math.sqrt(maxPixels / (width * height));
            width = Math.floor(width * ratio);
            height = Math.floor(height * ratio);
          }

          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          canvas.getContext('2d').drawImage(img, 0, 0, width, height);

          canvas.toBlob((blob) => {
            URL.revokeObjectURL(url);
            if (!blob) { reject(new Error('toBlob failed')); return; }
            const webpName = file.name.replace(/\.(png|jpe?g|gif|bmp)$/i, '.webp');
            resolve(new File([blob], webpName, { type: 'image/webp' }));
          }, 'image/webp', quality);
        } catch (err) {
          URL.revokeObjectURL(url);
          reject(err);
        }
      };

      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('Image load failed'));
      };

      img.src = url;
    });
  }

  static async scanDocuments(types, scanCompendiums = false) {
    const results = [];
    const docsToScan = await this.#getDocsToScan(types, scanCompendiums);
    let processed = 0;
    const total = docsToScan.length;

    for (const { doc, type } of docsToScan) {
      processed++;
      if (processed % 10 === 0) {
        this.#reportProgress(game.i18n?.localize('MR.Progress.Scanning') ?? 'Scanning...', Math.round((processed / total) * 100));
        await new Promise(r => setTimeout(r, 0));
      }

      if (doc.img && type !== 'actors') {
        const decodedImg = this.#safeDecode(doc.img);
        const webp = await this.findWebP(decodedImg);
        if (webp) results.push({ document: doc, property: 'img', currentPath: decodedImg, webpPath: this.#safeDecode(webp), type });
      }

      if (type === 'scenes') {
        const bg = this.#firstLevel(doc)?.background?.src || doc.img;
        if (bg && typeof bg === 'string') {
          const decodedBg = this.#safeDecode(bg);
          const webp = await this.findWebP(decodedBg);
          if (webp) results.push({ document: doc, property: 'levels.0.background.src', currentPath: decodedBg, webpPath: this.#safeDecode(webp), type });
        }
        if (doc.thumb && typeof doc.thumb === 'string') {
          const decodedThumb = this.#safeDecode(doc.thumb);
          const webp = await this.findWebP(decodedThumb);
          if (webp) results.push({ document: doc, property: 'thumb', currentPath: decodedThumb, webpPath: this.#safeDecode(webp), type: 'scene-thumb' });
        }
        for (const tile of doc.tiles ?? []) {
          const tileSrc = tile.texture?.src || tile.img;
          if (tileSrc) {
            const decodedTile = this.#safeDecode(tileSrc);
            const webp = await this.findWebP(decodedTile);
            if (webp) results.push({ document: doc, embedded: tile, property: tile.texture?.src ? 'texture.src' : 'img', currentPath: decodedTile, webpPath: this.#safeDecode(webp), type: 'scene-tiles' });
          }
        }
        for (const token of doc.tokens ?? []) {
          const tokenImg = token.texture?.src || token.img;
          if (tokenImg) {
            const decodedToken = this.#safeDecode(tokenImg);
            const webp = await this.findWebP(decodedToken);
            if (webp) results.push({ document: doc, embedded: token, property: token.texture?.src ? 'texture.src' : 'img', currentPath: decodedToken, webpPath: this.#safeDecode(webp), type: 'scene-tokens' });
          }
        }
      }

      if (type === 'actors') {
        if (doc.img) {
          const decodedImg = this.#safeDecode(doc.img);
          const webp = await this.findWebP(decodedImg);
          if (webp) results.push({ document: doc, property: 'img', currentPath: decodedImg, webpPath: this.#safeDecode(webp), type });
        }
        const protoToken = doc.prototypeToken;
        if (protoToken) {
          const protoImg = protoToken.texture?.src || protoToken.img;
          if (protoImg) {
            const decodedProto = this.#safeDecode(protoImg);
            const webp = await this.findWebP(decodedProto);
            if (webp) results.push({ document: doc, property: protoToken.texture?.src ? 'prototypeToken.texture.src' : 'prototypeToken.img', currentPath: decodedProto, webpPath: this.#safeDecode(webp), type: 'actor-prototype' });
          }
        }
      }

      if (type === 'journal') {
        for (const page of doc.pages ?? []) {
          if (page.src && typeof page.src === 'string') {
            const decodedPage = this.#safeDecode(page.src);
            const webp = await this.findWebP(decodedPage);
            if (webp) results.push({ document: doc, property: `pages.${page.id}.src`, currentPath: decodedPage, webpPath: this.#safeDecode(webp), type: 'journal-pages' });
          }
        }
      }

      if (type === 'tables') {
        for (const result of doc.results ?? []) {
          if (result.img) {
            const decodedResult = this.#safeDecode(result.img);
            const webp = await this.findWebP(decodedResult);
            if (webp) results.push({ document: doc, property: `results.${result.id}.img`, currentPath: decodedResult, webpPath: this.#safeDecode(webp), type: 'table-results' });
          }
        }
      }

      if (type === 'cards') {
        if (doc.img) {
          const decodedImg = this.#safeDecode(doc.img);
          const webp = await this.findWebP(decodedImg);
          if (webp) results.push({ document: doc, property: 'img', currentPath: decodedImg, webpPath: this.#safeDecode(webp), type });
        }
        for (const card of doc.cards ?? []) {
          if (card.img) {
            const decodedCard = this.#safeDecode(card.img);
            const webp = await this.findWebP(decodedCard);
            if (webp) results.push({ document: doc, property: `cards.${card.id}.img`, currentPath: decodedCard, webpPath: this.#safeDecode(webp), type: 'card-images' });
          }
        }
      }
    }

    this.#reportProgress('Done', 100);
    return results;
  }

  static async #checkMissingWebP(webpPath) {
    if (!webpPath || !/\.webp$/i.test(webpPath)) return null;

    const decodedWebp = this.#safeDecode(webpPath);
    if (await this.checkImageExists(decodedWebp)) return null;

    const pngPath = decodedWebp.replace(/\.webp$/i, '.png');
    if (await this.checkImageExists(pngPath)) return { originalPath: pngPath, webpPath: decodedWebp };

    const jpgPath = decodedWebp.replace(/\.webp$/i, '.jpg');
    if (await this.checkImageExists(jpgPath)) return { originalPath: jpgPath, webpPath: decodedWebp };

    return null;
  }

  static async scanForMissingWebP(types, scanCompendiums = false) {
    const results = [];
    const docsToScan = await this.#getDocsToScan(types, scanCompendiums);
    let processed = 0;
    const total = docsToScan.length;

    for (const { doc, type } of docsToScan) {
      processed++;
      if (processed % 10 === 0) {
        this.#reportProgress(game.i18n?.localize('MR.Progress.ScanningMissing') ?? 'Scanning...', Math.round((processed / total) * 100));
        await new Promise(r => setTimeout(r, 0));
      }

      if (doc.img && type !== 'actors') {
        if (/\.(png|jpe?g|gif|bmp)$/i.test(doc.img)) {
          const decodedImg = this.#safeDecode(doc.img);
          if (!await this.findWebP(decodedImg)) {
            results.push({ document: doc, property: 'img', currentPath: decodedImg, type, imageExists: await this.checkImageExists(decodedImg) });
          }
        }
        const missingWebP = await this.#checkMissingWebP(doc.img);
        if (missingWebP) {
          results.push({ document: doc, property: 'img', currentPath: missingWebP.originalPath, type, missingWebP: missingWebP.webpPath });
        }
      }

      if (type === 'scenes') {
        const bg = this.#firstLevel(doc)?.background?.src || doc.img;
        if (bg && typeof bg === 'string') {
          if (/\.(png|jpe?g|gif|bmp)$/i.test(bg)) {
            const decodedBg = this.#safeDecode(bg);
            if (!await this.findWebP(decodedBg)) {
              results.push({ document: doc, property: 'levels.0.background.src', currentPath: decodedBg, type, imageExists: await this.checkImageExists(decodedBg) });
            }
          }
          const bgMissingWebP = await this.#checkMissingWebP(bg);
          if (bgMissingWebP) {
            results.push({ document: doc, property: 'levels.0.background.src', currentPath: bgMissingWebP.originalPath, type, missingWebP: bgMissingWebP.webpPath });
          }
        }
        if (doc.thumb && typeof doc.thumb === 'string') {
          if (/\.(png|jpe?g|gif|bmp)$/i.test(doc.thumb)) {
            const decodedThumb = this.#safeDecode(doc.thumb);
            if (!await this.findWebP(decodedThumb)) {
              results.push({ document: doc, property: 'thumb', currentPath: decodedThumb, type: 'scene-thumb', imageExists: await this.checkImageExists(decodedThumb) });
            }
          }
          const thumbMissingWebP = await this.#checkMissingWebP(doc.thumb);
          if (thumbMissingWebP) {
            results.push({ document: doc, property: 'thumb', currentPath: thumbMissingWebP.originalPath, type: 'scene-thumb', missingWebP: thumbMissingWebP.webpPath });
          }
        }
        for (const tile of doc.tiles ?? []) {
          const tileImg = tile.texture?.src || tile.img;
          if (tileImg) {
            if (/\.(png|jpe?g|gif|bmp)$/i.test(tileImg)) {
              const decodedTile = this.#safeDecode(tileImg);
              if (!await this.findWebP(decodedTile)) {
                results.push({ document: doc, embedded: tile, property: tile.texture?.src ? 'texture.src' : 'img', currentPath: decodedTile, type: 'scene-tiles', imageExists: await this.checkImageExists(decodedTile) });
              }
            }
            const tileMissingWebP = await this.#checkMissingWebP(tileImg);
            if (tileMissingWebP) {
              results.push({ document: doc, embedded: tile, property: tile.texture?.src ? 'texture.src' : 'img', currentPath: tileMissingWebP.originalPath, type: 'scene-tiles', missingWebP: tileMissingWebP.webpPath });
            }
          }
        }
        for (const token of doc.tokens ?? []) {
          const tokenImg = token.texture?.src || token.img;
          if (tokenImg) {
            if (/\.(png|jpe?g|gif|bmp)$/i.test(tokenImg)) {
              const decodedToken = this.#safeDecode(tokenImg);
              if (!await this.findWebP(decodedToken)) {
                results.push({ document: doc, embedded: token, property: token.texture?.src ? 'texture.src' : 'img', currentPath: decodedToken, type: 'scene-tokens', imageExists: await this.checkImageExists(decodedToken) });
              }
            }
            const tokenMissingWebP = await this.#checkMissingWebP(tokenImg);
            if (tokenMissingWebP) {
              results.push({ document: doc, embedded: token, property: token.texture?.src ? 'texture.src' : 'img', currentPath: tokenMissingWebP.originalPath, type: 'scene-tokens', missingWebP: tokenMissingWebP.webpPath });
            }
          }
        }
      }

      if (type === 'actors') {
        if (doc.img) {
          if (/\.(png|jpe?g|gif|bmp)$/i.test(doc.img)) {
            const decodedImg = this.#safeDecode(doc.img);
            if (!await this.findWebP(decodedImg)) {
              results.push({ document: doc, property: 'img', currentPath: decodedImg, type, imageExists: await this.checkImageExists(decodedImg) });
            }
          }
          const actorMissingWebP = await this.#checkMissingWebP(doc.img);
          if (actorMissingWebP) {
            results.push({ document: doc, property: 'img', currentPath: actorMissingWebP.originalPath, type, missingWebP: actorMissingWebP.webpPath });
          }
        }
        const protoToken = doc.prototypeToken;
        if (protoToken) {
          const protoImg = protoToken.texture?.src || protoToken.img;
          if (protoImg) {
            if (/\.(png|jpe?g|gif|bmp)$/i.test(protoImg)) {
              const decodedProto = this.#safeDecode(protoImg);
              if (!await this.findWebP(decodedProto)) {
                results.push({ document: doc, property: protoToken.texture?.src ? 'prototypeToken.texture.src' : 'prototypeToken.img', currentPath: decodedProto, type: 'actor-prototype', imageExists: await this.checkImageExists(decodedProto) });
              }
            }
            const protoMissingWebP = await this.#checkMissingWebP(protoImg);
            if (protoMissingWebP) {
              results.push({ document: doc, property: protoToken.texture?.src ? 'prototypeToken.texture.src' : 'prototypeToken.img', currentPath: protoMissingWebP.originalPath, type: 'actor-prototype', missingWebP: protoMissingWebP.webpPath });
            }
          }
        }
      }

      if (type === 'journal') {
        for (const page of doc.pages ?? []) {
          if (page.src && typeof page.src === 'string') {
            if (/\.(png|jpe?g|gif|bmp)$/i.test(page.src)) {
              const decodedPage = this.#safeDecode(page.src);
              if (!await this.findWebP(decodedPage)) {
                results.push({ document: doc, property: `pages.${page.id}.src`, currentPath: decodedPage, type: 'journal-pages', imageExists: await this.checkImageExists(decodedPage) });
              }
            }
            const pageMissingWebP = await this.#checkMissingWebP(page.src);
            if (pageMissingWebP) {
              results.push({ document: doc, property: `pages.${page.id}.src`, currentPath: pageMissingWebP.originalPath, type: 'journal-pages', missingWebP: pageMissingWebP.webpPath });
            }
          }
        }
      }

      if (type === 'tables') {
        for (const result of doc.results ?? []) {
          if (result.img) {
            if (/\.(png|jpe?g|gif|bmp)$/i.test(result.img)) {
              const decodedResult = this.#safeDecode(result.img);
              if (!await this.findWebP(decodedResult)) {
                results.push({ document: doc, property: `results.${result.id}.img`, currentPath: decodedResult, type: 'table-results', imageExists: await this.checkImageExists(decodedResult) });
              }
            }
            const resultMissingWebP = await this.#checkMissingWebP(result.img);
            if (resultMissingWebP) {
              results.push({ document: doc, property: `results.${result.id}.img`, currentPath: resultMissingWebP.originalPath, type: 'table-results', missingWebP: resultMissingWebP.webpPath });
            }
          }
        }
      }

      if (type === 'cards') {
        if (doc.img) {
          if (/\.(png|jpe?g|gif|bmp)$/i.test(doc.img)) {
            const decodedImg = this.#safeDecode(doc.img);
            if (!await this.findWebP(decodedImg)) {
              results.push({ document: doc, property: 'img', currentPath: decodedImg, type, imageExists: await this.checkImageExists(decodedImg) });
            }
          }
        }
        for (const card of doc.cards ?? []) {
          if (card.img) {
            if (/\.(png|jpe?g|gif|bmp)$/i.test(card.img)) {
              const decodedCard = this.#safeDecode(card.img);
              if (!await this.findWebP(decodedCard)) {
                results.push({ document: doc, property: `cards.${card.id}.img`, currentPath: decodedCard, type: 'card-images', imageExists: await this.checkImageExists(decodedCard) });
              }
            }
            const cardMissingWebP = await this.#checkMissingWebP(card.img);
            if (cardMissingWebP) {
              results.push({ document: doc, property: `cards.${card.id}.img`, currentPath: cardMissingWebP.originalPath, type: 'card-images', missingWebP: cardMissingWebP.webpPath });
            }
          }
        }
      }
    }

    this.#reportProgress('Done', 100);
    return results;
  }

  static async scanOversizedImages(types, scanCompendiums = false) {
    const limit = game.settings.get('media-replacer', 'maxMegapixels') ?? 2;
    const docsToScan = await this.#getDocsToScan(types, scanCompendiums);
    const candidates = [];

    for (const { doc, type } of docsToScan) {
      const seen = new Set();
      for (const path of this.#extractImagePaths(doc, type)) {
        if (!path || typeof path !== 'string' || seen.has(path)) continue;
        seen.add(path);
        if (/^(data:|https?:|s3:)/i.test(path) || /\.svg$/i.test(path)) continue;
        candidates.push({ doc, type, path });
      }
    }

    const sizes = new Map();
    const uniquePaths = [...new Set(candidates.map(c => c.path))];
    const CONCURRENCY = 6;
    for (let i = 0; i < uniquePaths.length; i += CONCURRENCY) {
      const batch = uniquePaths.slice(i, i + CONCURRENCY);
      await Promise.all(batch.map(async p => sizes.set(p, await this.#measureImage(p))));
      this.#reportProgress(game.i18n?.localize('MR.Progress.ScanningOversized') ?? 'Scanning...', Math.round(Math.min(i + CONCURRENCY, uniquePaths.length) / uniquePaths.length * 100));
      await new Promise(r => setTimeout(r, 0));
    }

    const results = [];
    for (const { doc, type, path } of candidates) {
      const size = sizes.get(path);
      if (!size) continue;
      const megapixels = (size.width * size.height) / 1_000_000;
      if (megapixels > limit) {
        results.push({ document: doc, currentPath: this.#safeDecode(path), type, width: size.width, height: size.height, megapixels, limit });
      }
    }

    results.sort((a, b) => b.megapixels - a.megapixels);
    this.#reportProgress('Done', 100);
    return results;
  }

  static async scanProblems(types, scanCompendiums = false) {
    const docsToScan = await this.#getDocsToScan(types, scanCompendiums);
    const refs = [];
    for (const { doc, type } of docsToScan) {
      const seen = new Set();
      for (const path of this.#extractImagePaths(doc, type)) {
        if (!path || typeof path !== 'string' || seen.has(path)) continue;
        seen.add(path);
        if (/^(data:|https?:|s3:)/i.test(path)) continue;
        refs.push({ doc, type, path });
      }
    }

    const MB = 1048576;
    const limits = { video: 50 * MB, image: 8 * MB };
    const info = new Map();
    const unique = [...new Set(refs.map(r => r.path))];
    const CONCURRENCY = 8;
    for (let i = 0; i < unique.length; i += CONCURRENCY) {
      await Promise.all(unique.slice(i, i + CONCURRENCY).map(async (p) => {
        try {
          const r = await fetch(this.#safeDecode(p), { method: 'HEAD' });
          info.set(p, r.ok ? (Number(r.headers.get('content-length')) || 0) : null);
        } catch { info.set(p, null); }
      }));
      this.#reportProgress(game.i18n?.localize('MR.Progress.ScanningProblems') ?? 'Checking files...', Math.round(Math.min(i + CONCURRENCY, unique.length) / unique.length * 100));
      await new Promise(r => setTimeout(r, 0));
    }

    const results = [];
    for (const { doc, type, path } of refs) {
      const size = info.get(path);
      const entry = { document: doc, type, currentPath: this.#safeDecode(path), sizeMB: (size ?? 0) / MB };
      if (size === null) { results.push({ ...entry, issue: 'missing', severity: 0 }); continue; }
      const kind = /\.(webm|mp4|m4v)$/i.test(path) ? 'video' : 'image';
      if (size > limits[kind]) results.push({ ...entry, issue: 'big', severity: 1 });
      else if (kind === 'image' && /\.(png|jpe?g|bmp)$/i.test(path) && size > MB) results.push({ ...entry, issue: 'notWebP', severity: 2 });
      else if (kind === 'video') results.push({ ...entry, issue: 'video', severity: 2 });
    }
    results.sort((a, b) => a.severity - b.severity || b.sizeMB - a.sizeMB);
    this.#reportProgress('Done', 100);
    return results;
  }

  static async resizeOversizedImages(entries) {
    if (!game.user?.isGM) {
      ui.notifications?.warn('Media Replacer | Only GMs can convert images.');
      return { converted: 0, failed: entries.length, skipped: 0 };
    }

    const limit = game.settings.get('media-replacer', 'maxMegapixels') ?? 2;
    const maxPixels = Math.floor(limit * 1_000_000);
    const quality = game.settings.get('media-replacer', 'webpQuality') ?? 0.8;
    const paths = [...new Set(entries.map(e => e.currentPath))];

    let converted = 0, failed = 0, skipped = 0, processed = 0;

    for (const path of paths) {
      try {
        const isWebP = /\.webp$/i.test(path);
        if (!isWebP && await this.findWebP(path)) { skipped++; continue; }

        const response = await fetch(path);
        if (!response.ok || !(response.headers.get('content-type') || '').startsWith('image/')) {
          failed++;
          continue;
        }

        const blob = await response.blob();
        const file = new File([blob], path.split('/').pop(), { type: blob.type });
        const webpFile = await this.#convertFileToWebP(file, quality, maxPixels);

        const dirPath = path.replace(/[^/]+$/, '').replace(/^\//, '').replace(/^data\//, '');
        const uploadResult = await foundry.applications.apps.FilePicker.implementation.upload('data', dirPath, webpFile, {});
        const serverPath = this.#safeDecode(uploadResult.path);
        this.#webpCache.set(serverPath, serverPath);
        this.#webpCache.set('data/' + serverPath, 'data/' + serverPath);

        const normalize = p => this.#safeDecode(p).replace(/^\//, '').replace(/^data\//, '');
        if (normalize(path) !== normalize(serverPath)) {
          for (const entry of entries.filter(e => e.currentPath === path)) {
            await this.#replacePathInDocument(await realDocument(entry.document), path, serverPath);
          }
        }
        converted++;
        console.log(`Media Replacer | Resized: ${path} → ${serverPath}`);
      } catch (e) {
        console.warn(`Media Replacer | Resize failed: ${path}`, e.message);
        failed++;
      } finally {
        processed++;
        this.#reportProgress(game.i18n?.format('MR.Progress.ConvertingImg', { name: path.split('/').pop() }) ?? 'Converting...', Math.round((processed / paths.length) * 100));
      }
    }

    this.#reportProgress('Done', 100);
    return { converted, failed, skipped };
  }

  static #measureImage(path) {
    return new Promise(resolve => {
      const img = new Image();
      img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
      img.onerror = () => resolve(null);
      img.src = path;
    });
  }

  static async checkOnLoad() {
    if (!game.user?.isGM) return;
    const get = key => game.settings.get('media-replacer', key);
    const autoConvert = get('autoConvertOnStartup');
    const checkWebP = autoConvert || get('notifyMissingWebP');
    const autoFix = get('autoFixPathsOnStartup');
    const checkPaths = autoFix || get('startupCheckPaths');
    if (!checkWebP && !checkPaths) return;

    const intervalMs = parseInt(get('startupCheckInterval')) * 3_600_000;
    if (Date.now() - get('lastStartupCheck') < intervalMs) return;
    await game.settings.set('media-replacer', 'lastStartupCheck', Date.now());

    const types = ['actors', 'items', 'scenes', 'journal', 'tables', 'cards'];
    const lines = [];
    const details = {};
    try {
      await withArchiveCache(() => this.#runStartupChecks(types, { checkPaths, autoFix, checkWebP, autoConvert }, lines, details));
    } catch (e) {
      console.warn('Media Replacer | Startup check failed:', e.message);
      return;
    }

    if (!lines.length) return;
    console.groupCollapsed('Media Replacer | Startup check');
    for (const [key, entries] of Object.entries(details)) {
      if (!entries.length) continue;
      console.log(`${key}: ${entries.length}`);
      console.table(entries.map(e => ({ document: e.document?.name, type: e.type, path: e.currentPath, issue: e.issue ?? '' })));
    }
    console.groupEnd();
    ui.notifications?.warn(`Media Replacer: ${lines.join(' · ')}. ${game.i18n.localize('MR.Notify.StartupOpenManager')}`, { permanent: true });
  }

  static async #runStartupChecks(types, { checkPaths, autoFix, checkWebP, autoConvert }, lines, details) {
    await this.scanWebPFiles();

    if (checkPaths) {
      const updatable = await this.scanDocuments(types, false);
      const broken = await this.scanBrokenPaths(types, false);
      const fixable = broken.filter(b => b.suggestedPath);
      const missing = broken.filter(b => !b.suggestedPath);

      if (autoFix && (updatable.length || fixable.length)) {
        const { updated, failed: updateFailed } = await this.updatePaths(updatable);
        const { fixed, failed: fixFailed } = await this.fixBrokenPaths(fixable);
        lines.push(game.i18n.format('MR.Notify.StartupAutoFixed', { updated, fixed, failed: updateFailed + fixFailed }));
      } else {
        if (updatable.length) lines.push(game.i18n.format('MR.Notify.StartupUpdatable', { count: updatable.length }));
        if (fixable.length) lines.push(game.i18n.format('MR.Notify.StartupWrongCase', { count: fixable.length }));
      }
      if (missing.length) lines.push(game.i18n.format('MR.Notify.StartupMissingFiles', { count: missing.length }));
      Object.assign(details, { updatable, fixable, missing });
    }

    if (checkWebP) {
      const results = await this.scanForMissingWebP(types, false);
      if (results.length && autoConvert) {
        const { converted, failed } = await this.convertSelectedImages(results);
        lines.push(game.i18n.format('MR.Notify.AutoConverted', { converted, failed }));
      } else if (results.length) {
        lines.push(game.i18n.format('MR.Notify.MissingWebP', { count: results.length }));
      }
      details.withoutWebP = results;
    }
  }

  static async convertSelectedImages(entries) {
    if (!game.user?.isGM) {
      ui.notifications?.warn('Media Replacer | Only GMs can convert images.');
      return { converted: 0, failed: entries.length };
    }

    const CONCURRENCY = 4;
    let converted = 0, failed = 0, processed = 0;
    const total = entries.length;

    const convertOne = async (entry) => {
      try {
        const response = await fetch(entry.currentPath);
        if (!response.ok) {
          console.warn(`Media Replacer | Cannot fetch: ${entry.currentPath}`);
          failed++;
          return;
        }

        const contentType = response.headers.get('content-type') || '';
        if (!contentType.startsWith('image/')) {
          console.warn(`Media Replacer | Not an image: ${entry.currentPath}`);
          failed++;
          return;
        }

        const blob = await response.blob();
        const fileName = entry.currentPath.split('/').pop();
        const file = new File([blob], fileName, { type: blob.type });

        const quality = game.settings.get('media-replacer', 'webpQuality') ?? 0.8;
        const webpFile = await this.#convertFileToWebP(file, quality);

        let dirPath = this.#safeDecode(entry.currentPath.replace(/[^/]+$/, ''))
          .replace(/^\//, '').replace(/^data\//, '');

        let uploadResult;
        try {
          uploadResult = await foundry.applications.apps.FilePicker.implementation.upload('data', dirPath, webpFile, {});
        } catch (uploadErr) {
          try {
            await foundry.applications.apps.FilePicker.implementation.browse('data', dirPath);
          } catch {  }
          throw uploadErr;
        }

        const serverWebpPath = this.#safeDecode(uploadResult.path);
        this.#webpCache.set(serverWebpPath, serverWebpPath);
        this.#webpCache.set('data/' + serverWebpPath, 'data/' + serverWebpPath);
        const lowerWebpPath = serverWebpPath.toLowerCase();
        if (lowerWebpPath !== serverWebpPath) {
          if (!this.#webpCache.has(lowerWebpPath)) this.#webpCache.set(lowerWebpPath, serverWebpPath);
          if (!this.#webpCache.has('data/' + lowerWebpPath)) this.#webpCache.set('data/' + lowerWebpPath, 'data/' + serverWebpPath);
        }

        await this.#applyPathUpdate(entry, serverWebpPath);
        converted++;
        console.log(`Media Replacer | Converted: ${entry.currentPath} → ${serverWebpPath}`);
      } catch (e) {
        console.warn(`Media Replacer | Conversion failed: ${entry.currentPath}`, e.message);
        failed++;
      } finally {
        processed++;
        this.#reportProgress(game.i18n?.format('MR.Progress.ConvertingImg', { name: entry.document?.name || 'Image' }) ?? 'Converting...', Math.round((processed / total) * 100));
      }
    };

    for (let i = 0; i < entries.length; i += CONCURRENCY) {
      const batch = entries.slice(i, i + CONCURRENCY);
      await Promise.all(batch.map(convertOne));
      await new Promise(r => setTimeout(r, 0));
    }

    this.#reportProgress('Done', 100);
    return { converted, failed };
  }

  static async updatePaths(entries) {
    if (!game.user?.isGM) {
      ui.notifications?.warn('Media Replacer | Only GMs can update paths.');
      return { updated: 0, failed: entries.length };
    }

    let updated = 0, failed = 0, processed = 0;
    const total = entries.length;

    for (const entry of entries) {
      processed++;
      if (processed % 5 === 0) {
        this.#reportProgress(game.i18n?.format('MR.Progress.UpdatingDoc', { name: entry.document?.name || 'Doc' }) ?? 'Updating...', Math.round((processed / total) * 100));
        await new Promise(r => setTimeout(r, 0));
      }

      try {
        const decodedWebpPath = this.#safeDecode(entry.webpPath);
        const webpCaseCheck = await this.checkWebPPathCase(decodedWebpPath);
        const finalWebpPath = webpCaseCheck.isCorrect ? decodedWebpPath : webpCaseCheck.correctPath;

        if (!finalWebpPath) {
          console.warn(`Media Replacer | Cannot update ${entry.currentPath} - WebP path not found or invalid`);
          failed++;
          continue;
        }

        await this.#applyPathUpdate(entry, finalWebpPath);
        updated++;
        console.log(`Media Replacer | Updated: ${entry.currentPath} → ${finalWebpPath}`);
      } catch (e) {
        console.warn(`Media Replacer | Update failed: ${entry.currentPath}`, e.message);
        failed++;
      }
    }

    this.#reportProgress('Done', 100);
    return { updated, failed };
  }

  static async #replacePathInDocument(doc, oldPath, newPath) {
    const same = v => typeof v === 'string' && this.#safeDecode(v).replace(/^\//, '') === this.#safeDecode(oldPath).replace(/^\//, '');
    const collect = (obj, prefix, out) => {
      if (Array.isArray(obj)) return;
      for (const [k, v] of Object.entries(obj ?? {})) {
        if (k === '_id' || k === '_stats') continue;
        if (same(v)) out[prefix + k] = newPath;
        else if (v && typeof v === 'object') collect(v, `${prefix}${k}.`, out);
      }
    };

    const update = {};
    collect(doc.toObject(), '', update);
    for (const key of Object.keys(update)) {
      if (Array.isArray(foundry.utils.getProperty(doc._source, key.split('.').slice(0, -1).join('.')))) delete update[key];
    }
    if (Object.keys(update).length) await doc.update(update);

    for (const collection of Object.values(doc.collections ?? {})) {
      const updates = [];
      for (const embedded of collection) {
        const changes = {};
        collect(embedded.toObject(), '', changes);
        if (Object.keys(changes).length) updates.push({ _id: embedded.id, ...changes });
      }
      if (updates.length) await doc.updateEmbeddedDocuments(collection.documentName, updates);
    }
  }

  static async #applyPathUpdate(entry, newPath) {
    const doc = await realDocument(entry.document);
    const prop = entry.property;

    if (prop === 'img') {
      await doc.update({ img: newPath });
    } else if (prop === 'background.src' || prop === 'levels.0.background.src') {
      const level = this.#firstLevel(doc);
      if (level) {
        try {
          await doc.updateEmbeddedDocuments('Level', [{ _id: level._id, 'background.src': newPath }]);
        } catch {
          await doc.update({ 'levels.0.background.src': newPath });
        }
      } else {
        await doc.update({ 'levels.0.background.src': newPath });
      }
    } else if (prop === 'thumb') {
      await doc.update({ thumb: newPath });
    } else if (prop.startsWith('pages.')) {
      const pageId = prop.split('.')[1];
      const page = doc.pages.get(pageId);
      if (page) await page.update({ src: newPath });
    } else if (prop.startsWith('results.')) {
      const resultId = prop.split('.')[1];
      await doc.update({ [`results.${resultId}.img`]: newPath });
    } else if (prop.startsWith('cards.')) {
      const cardId = prop.split('.')[1];
      await doc.update({ [`cards.${cardId}.img`]: newPath });
    } else if (prop.startsWith('prototypeToken.')) {
      await doc.update({ [prop]: newPath });
    } else if (entry.type === 'scene-tiles' && entry.embedded) {
      const tileId = entry.embedded.id;
      try {
        await doc.updateEmbeddedDocuments('Tile', [{ _id: tileId, [prop]: newPath }]);
      } catch {
        await doc.update({ [`tiles.${tileId}.${prop}`]: newPath });
      }
    } else if (entry.type === 'scene-tokens' && entry.embedded) {
      const tokenId = entry.embedded.id;
      try {
        await doc.updateEmbeddedDocuments('Token', [{ _id: tokenId, [prop]: newPath }]);
      } catch {
        await doc.update({ [`tokens.${tokenId}.${prop}`]: newPath });
      }
    }
    syncStub(entry, newPath);
  }

  static #progressListener = null;
  static #progressNotification = null;

  static setProgressListener(fn) {
    MediaReplacer.#progressListener = fn;
  }

  static #reportProgress(label, pct) {
    const clampedPct = Math.clamp(pct, 0, 100);
    try {
      MediaReplacer.#progressListener?.({ label, pct: clampedPct });
    } catch {  }
    try {
      let notification = MediaReplacer.#progressNotification;
      if (!notification || !ui.notifications.has(notification)) {
        notification = MediaReplacer.#progressNotification = ui.notifications.info(label, { progress: true });
      }
      notification.update({ message: label, pct: clampedPct / 100 });
    } catch {  }
  }

  static #ORIGINAL_EXT = /\.(png|jpe?g|gif|bmp)$/i;

  static async #walkAllFiles(dirPath, out) {
    let browse;
    try {
      browse = await foundry.applications.apps.FilePicker.implementation.browse('data', dirPath, { wildcard: false });
    } catch { return; }
    for (const file of browse?.files ?? []) {
      out.push(this.#safeDecode(file).replace(/^\//, '').replace(/^data\//, ''));
    }
    for (const dir of browse?.dirs ?? []) {
      await this.#walkAllFiles(this.#safeDecode(dir).replace(/^\//, '').replace(/^data\//, ''), out);
    }
  }

  static async scanDeletableOriginals(types, scanCompendiums = false) {
    this.#reportProgress(game.i18n?.localize('MR.Progress.ScanningFiles') ?? 'Scanning files...', 0);
    const files = [];
    await this.#walkAllFiles(this.#worldRoot, files);

    const webpByStem = new Map();
    for (const f of files) {
      if (/\.webp$/i.test(f)) webpByStem.set(f.replace(/\.webp$/i, '').toLowerCase(), f);
    }

    const norm = (p) => this.#safeDecode(p).replace(/^\//, '').replace(/^data\//, '').toLowerCase();
    const referenced = new Set();
    const docs = await this.#getDocsToScan(types, scanCompendiums);
    for (const { doc, type } of docs) {
      for (const p of this.#extractImagePaths(doc, type)) referenced.add(norm(p));
    }

    const results = [];
    for (const f of files) {
      if (!this.#ORIGINAL_EXT.test(f)) continue;
      const webpPath = webpByStem.get(f.replace(this.#ORIGINAL_EXT, '').toLowerCase());
      if (webpPath) results.push({ path: f, webpPath, referenced: referenced.has(f.toLowerCase()) });
    }
    results.sort((a, b) => a.path.localeCompare(b.path));
    this.#reportProgress('Done', 100);
    return results;
  }

  static buildDeleteScript(entries) {
    const q = (s) => `'${s.replace(/'/g, `'\\''`)}'`;
    const lines = [
      '#!/bin/bash',
      '# Generated by Media Replacer. Usage: bash delete-originals.sh.txt [--dry-run] [<Foundry Data dir>]',
      '# Without a data dir, the script assumes it lives in <Data>/worlds/<world>/.',
      'set -u',
      'DRY=""; DATA=""',
      'for a in "$@"; do if [ "$a" = "--dry-run" ]; then DRY="$a"; else DATA="$a"; fi; done',
      'DATA="${DATA:-$(dirname -- "$(readlink -f -- "$0")")/../..}"',
      'cd "$DATA" || exit 1',
      'del=0; skip=0',
      'rm_orig() {',
      '  local f="$1" w="$2"',
      '  if [ -f "$f" ] && [ -f "$w" ]; then',
      '    if [ "$DRY" = "--dry-run" ]; then echo "[WÜRDE LÖSCHEN] $f"; else rm -f -- "$f" && echo "[GELÖSCHT] $f"; fi',
      '    ((del++))',
      '  else echo "[ÜBERSPRUNGEN] $f"; ((skip++)); fi',
      '}',
      ...entries.map(e => `rm_orig ${q(e.path)} ${q(e.webpPath)}`),
      'echo "Gelöscht: $del, Übersprungen: $skip"',
      '# Remove this script after a real run; a dry run keeps it for the actual pass.',
      '[ "$DRY" = "--dry-run" ] || rm -f -- "$(readlink -f -- "$0")"',
      ''
    ];
    return lines.join('\n');
  }

  static #firstLevel(doc) {
    return doc.levels?.contents?.[0] ?? doc.levels?.[0];
  }

  static #extractImagePaths(doc, type) {
    const paths = [];
    if (doc.img) paths.push(doc.img);
    if (type === 'scenes') {
      const bg = this.#firstLevel(doc)?.background?.src || doc.img;
      if (bg) paths.push(bg);
      if (doc.thumb) paths.push(doc.thumb);
      for (const tile of doc.tiles ?? []) {
        const tileImg = tile.texture?.src || tile.img;
        if (tileImg) paths.push(tileImg);
      }
      for (const token of doc.tokens ?? []) {
        const tokenImg = token.texture?.src || token.img;
        if (tokenImg) paths.push(tokenImg);
      }
    }
    if (type === 'actors') {
      const protoToken = doc.prototypeToken;
      if (protoToken) {
        const protoImg = protoToken.texture?.src || protoToken.img;
        if (protoImg) paths.push(protoImg);
      }
    }
    if (type === 'journal') {
      for (const page of doc.pages ?? []) { if (page.src && typeof page.src === 'string') paths.push(page.src); }
    }
    if (type === 'tables') {
      for (const result of doc.results ?? []) { if (result.img) paths.push(result.img); }
    }
    if (type === 'cards') {
      for (const card of doc.cards ?? []) { if (card.img) paths.push(card.img); }
    }
    return paths;
  }
}

class MediaReplacerDialog extends foundry.applications.api.HandlebarsApplicationMixin(
  foundry.applications.api.ApplicationV2
) {
  static DEFAULT_OPTIONS = {
    id: 'media-replacer-dialog',
    window: {
      title: 'MR.Dialog.Title',
      resizable: true
    },
    position: {
      width: 820,
      height: 700
    }
  };

  static PARTS = {
    form: {
      template: 'modules/media-replacer/templates/manager.html'
    }
  };

  async _prepareContext() {
    return {
      resourceTypes: [
        { id: 'actors',  label: game.i18n.localize('MR.Dialog.TypeActors'),  icon: 'fa-user' },
        { id: 'items',   label: game.i18n.localize('MR.Dialog.TypeItems'),   icon: 'fa-suitcase' },
        { id: 'scenes',  label: game.i18n.localize('MR.Dialog.TypeScenes'),  icon: 'fa-map' },
        { id: 'journal', label: game.i18n.localize('MR.Dialog.TypeJournal'), icon: 'fa-book' },
        { id: 'tables',  label: game.i18n.localize('MR.Dialog.TypeTables'),  icon: 'fa-dice' },
        { id: 'macros',  label: game.i18n.localize('MR.Dialog.TypeMacros'),  icon: 'fa-code' },
        { id: 'cards',   label: game.i18n.localize('MR.Dialog.TypeCards'),   icon: 'fa-clone' }
      ]
    };
  }

  _onRender(context, options) {
    if (!game.user?.isGM) {
      ui.notifications?.error('Media Replacer | Only GMs can use the Media Manager.');
      this.close();
      return;
    }

    const html = $(this.element);

    const wrapProgress = async (progressId, action) => {
      const progressContainer = html.find(`#${progressId}`);
      const progressBar = progressContainer.find('.mr-bar');
      const progressLabel = progressContainer.find('.mr-label');

      MediaReplacer.setProgressListener((data) => {
        progressContainer.show();
        progressBar.css('width', `${data.pct}%`);
        progressLabel.text(`${data.label} (${data.pct}%)`);
      });

      try {
        await action();
      } finally {
        MediaReplacer.setProgressListener(null);
        setTimeout(() => progressContainer.hide(), 1000);
      }
    };

    html.find('.tabs .item').off('click').on('click', function () {
      const tab = this.dataset.tab;
      html.find('.tabs .item').removeClass('active');
      this.classList.add('active');
      html.find('.tab[data-tab]').removeClass('active');
      html.find(`.tab[data-tab="${tab}"]`).addClass('active');
    });

    html.find('#mr-scan-all').off('click').on('click', async () => {
      const types = this.#getSelectedTypes(html);
      if (types.length === 0) return;
      const scanCompendiums = html.find('#mr-scan-compendiums').is(':checked');

      const statusAll = html.find('#mr-status-all');
      statusAll.text(game.i18n?.localize('MR.Progress.ScanningAll') ?? 'Scanning everything...');

      this._scanResults = null;
      this._scanMissingResults = null;
      this._scanBrokenResults = null;
      this._scanOversizedResults = null;
      this._scanProblemResults = null;
      html.find('#mr-results tbody, #mr-results-missing tbody, #mr-results-broken tbody, #mr-results-oversized tbody, #mr-results-problems tbody').empty();
      html.find('#mr-search-update, #mr-search-missing, #mr-search-broken, #mr-search-oversized').val('');
      html.find('#mr-status, #mr-status-missing, #mr-status-broken, #mr-status-oversized').text('');

      await wrapProgress('mr-progress-all', () => withArchiveCache(async () => {
        await MediaReplacer.scanWebPFiles();

        if (html.find('#mr-auto-convert').is(':checked')) {
          const pending = await MediaReplacer.scanForMissingWebP(types, scanCompendiums);
          if (pending.length) {
            statusAll.text(game.i18n.localize('MR.Progress.Converting'));
            const { converted, failed } = await MediaReplacer.convertSelectedImages(pending);
            ui.notifications?.info(game.i18n.format('MR.Progress.ConvertDone', { converted, failed }));
          }
        }

        const updateResults = await MediaReplacer.scanDocuments(types, scanCompendiums);
        this._scanResults = updateResults;
        await this.#renderUpdateTable(html, updateResults);
        html.find('#mr-status').text(updateResults.length
          ? `Found ${updateResults.length} images with WebP available.`
          : game.i18n.localize('MR.Progress.NoUpdates'));
        this.#updateBadge(html, 'update', updateResults.length);

        const missingResults = await MediaReplacer.scanForMissingWebP(types, scanCompendiums);
        this._scanMissingResults = missingResults;
        await this.#renderMissingTable(html, missingResults);
        html.find('#mr-status-missing').text(missingResults.length
          ? `Found ${missingResults.length} images WITHOUT WebP. Select and click "Convert Selected".`
          : game.i18n.localize('MR.Progress.NoMissing'));
        this.#updateBadge(html, 'convert', missingResults.length);

        const brokenResults = await MediaReplacer.scanBrokenPaths(types, scanCompendiums);
        this._scanBrokenResults = brokenResults;
        await this.#renderBrokenTable(html, brokenResults);
        html.find('#mr-status-broken').text(brokenResults.length
          ? `Found ${brokenResults.length} paths with incorrect case. Select and click "Fix Selected".`
          : game.i18n.localize('MR.Progress.NoBroken'));
        this.#updateBadge(html, 'fixpaths', brokenResults.length);

        const oversizedResults = await MediaReplacer.scanOversizedImages(types, scanCompendiums);
        this._scanOversizedResults = oversizedResults;
        this.#renderOversizedTable(html, oversizedResults);
        html.find('#mr-status-oversized').text(oversizedResults.length
          ? game.i18n.format('MR.Progress.FoundOversized', { count: oversizedResults.length, limit: game.settings.get('media-replacer', 'maxMegapixels') })
          : game.i18n.localize('MR.Progress.NoOversized'));
        this.#updateBadge(html, 'oversized', oversizedResults.length);

        const problemResults = await MediaReplacer.scanProblems(types, scanCompendiums);
        this._scanProblemResults = problemResults;
        this.#renderProblemsTable(html, problemResults);
        html.find('#mr-status-problems').text(problemResults.length
          ? game.i18n.format('MR.Progress.FoundProblems', { count: problemResults.length })
          : game.i18n.localize('MR.Progress.NoProblems'));
        this.#updateBadge(html, 'problems', problemResults.filter(r => r.severity < 2).length);

        statusAll.text(`Scan complete: ${updateResults.length} to update, ${missingResults.length} to convert, ${brokenResults.length} broken paths, ${oversizedResults.length} oversized, ${problemResults.length} health findings.`);
      }));
    });

    html.find('#mr-scan').off('click').on('click', async () => {
      const types = this.#getSelectedTypes(html);
      if (types.length === 0) return;
      const scanCompendiums = html.find('#mr-scan-compendiums').is(':checked');

      const status = html.find('#mr-status');
      status.text(game.i18n.localize('MR.Progress.Scanning'));
      this._scanResults = null;
      html.find('#mr-results tbody').empty();
      html.find('#mr-search-update').val('');

      await wrapProgress('mr-progress-update', async () => {
        await MediaReplacer.scanWebPFiles();
        const results = await MediaReplacer.scanDocuments(types, scanCompendiums);
        this._scanResults = results;
        this.#updateBadge(html, 'update', results.length);

        if (results.length === 0) {
          status.text(game.i18n.localize('MR.Progress.NoUpdates'));
          return;
        }

        await this.#renderUpdateTable(html, results);
        status.text(`Found ${results.length} images with WebP available.`);
      });
    });

    html.find('#mr-search-update').off('input').on('input', async (event) => {
      await this.#renderUpdateTable(html, this._scanResults ?? [], event.target.value);
    });

    html.find('#mr-update').off('click').on('click', async () => {
      if (!this._scanResults?.length) return;

      const results = this._scanResults;
      const selected = [];
      html.find('.mr-entry:checked').each(function () { selected.push(results[parseInt(this.dataset.idx)]); });
      if (selected.length === 0) return;

      const status = html.find('#mr-status');
      status.text(`Updating ${selected.length} paths...`);

      await wrapProgress('mr-progress-update', async () => {
        const { updated, failed } = await MediaReplacer.updatePaths(selected);
        status.text(`Done: ${updated} updated, ${failed} failed.`);
      });
    });

    html.find('#mr-select-all').off('click').on('click', () => html.find('.mr-entry').prop('checked', true));
    html.find('#mr-select-none').off('click').on('click', () => html.find('.mr-entry').prop('checked', false));

    html.find('#mr-scan-missing').off('click').on('click', async () => {
      const types = this.#getSelectedTypes(html);
      if (types.length === 0) return;
      const scanCompendiums = html.find('#mr-scan-compendiums').is(':checked');

      const status = html.find('#mr-status-missing');
      status.text(game.i18n.localize('MR.Progress.ScanningMissing'));
      this._scanMissingResults = null;
      html.find('#mr-results-missing tbody').empty();
      html.find('#mr-search-missing').val('');

      await wrapProgress('mr-progress-convert', async () => {
        await MediaReplacer.scanWebPFiles();
        const results = await MediaReplacer.scanForMissingWebP(types, scanCompendiums);
        this._scanMissingResults = results;
        this.#updateBadge(html, 'convert', results.length);

        if (results.length === 0) {
          status.text(game.i18n.localize('MR.Progress.NoMissing'));
          return;
        }

        await this.#renderMissingTable(html, results);
        status.text(`Found ${results.length} images WITHOUT WebP. Select and click "Convert Selected".`);
      });
    });

    html.find('#mr-search-missing').off('input').on('input', async (event) => {
      await this.#renderMissingTable(html, this._scanMissingResults ?? [], event.target.value);
    });

    html.find('#mr-convert-selected').off('click').on('click', async () => {
      if (!this._scanMissingResults?.length) return;

      const results = this._scanMissingResults;
      const selected = [];
      html.find('.mr-entry-missing:checked').each(function () { selected.push(results[parseInt(this.dataset.idx)]); });
      if (selected.length === 0) return;

      const status = html.find('#mr-status-missing');
      status.text(`Converting ${selected.length} images...`);

      await wrapProgress('mr-progress-convert', async () => {
        const { converted, failed } = await MediaReplacer.convertSelectedImages(selected);
        status.text(`Done: ${converted} converted, ${failed} failed.`);
        if (converted > 0) await MediaReplacer.scanWebPFiles();
      });
    });

    html.find('#mr-select-all-missing').off('click').on('click', () => html.find('.mr-entry-missing').prop('checked', true));
    html.find('#mr-select-none-missing').off('click').on('click', () => html.find('.mr-entry-missing').prop('checked', false));

    html.find('#mr-scan-broken').off('click').on('click', async () => {
      const types = this.#getSelectedTypes(html);
      if (types.length === 0) return;
      const scanCompendiums = html.find('#mr-scan-compendiums').is(':checked');

      const status = html.find('#mr-status-broken');
      status.text(game.i18n.localize('MR.Progress.ScanningBroken'));
      this._scanBrokenResults = null;
      html.find('#mr-results-broken tbody').empty();
      html.find('#mr-search-broken').val('');

      await wrapProgress('mr-progress-fix', async () => {
        const results = await MediaReplacer.scanBrokenPaths(types, scanCompendiums);
        this._scanBrokenResults = results;
        this.#updateBadge(html, 'fixpaths', results.length);

        if (results.length === 0) {
          status.text(game.i18n.localize('MR.Progress.NoBroken'));
          return;
        }

        await this.#renderBrokenTable(html, results);
        status.text(`Found ${results.length} paths with incorrect case. Select and click "Fix Selected".`);
      });
    });

    html.find('#mr-search-broken').off('input').on('input', async (event) => {
      await this.#renderBrokenTable(html, this._scanBrokenResults ?? [], event.target.value);
    });

    html.find('#mr-fix-selected').off('click').on('click', async () => {
      if (!this._scanBrokenResults?.length) return;

      const results = this._scanBrokenResults;
      const selected = [];
      html.find('.mr-entry-broken:checked').each(function () { selected.push(results[parseInt(this.dataset.idx)]); });
      if (selected.length === 0) return;

      const status = html.find('#mr-status-broken');
      status.text(`Fixing ${selected.length} paths...`);

      await wrapProgress('mr-progress-fix', async () => {
        const { fixed, failed } = await MediaReplacer.fixBrokenPaths(selected);
        status.text(`Done: ${fixed} fixed, ${failed} failed.`);
      });
    });

    html.find('#mr-select-all-broken').off('click').on('click', () => html.find('.mr-entry-broken').prop('checked', true));
    html.find('#mr-select-none-broken').off('click').on('click', () => html.find('.mr-entry-broken').prop('checked', false));

    html.find('#mr-scan-oversized').off('click').on('click', async () => {
      const types = this.#getSelectedTypes(html);
      if (types.length === 0) return;
      const scanCompendiums = html.find('#mr-scan-compendiums').is(':checked');

      const status = html.find('#mr-status-oversized');
      status.text(game.i18n.localize('MR.Progress.ScanningOversized'));
      this._scanOversizedResults = null;
      html.find('#mr-results-oversized tbody').empty();
      html.find('#mr-search-oversized').val('');

      await wrapProgress('mr-progress-oversized', async () => {
        const results = await MediaReplacer.scanOversizedImages(types, scanCompendiums);
        this._scanOversizedResults = results;
        this.#updateBadge(html, 'oversized', results.length);
        this.#renderOversizedTable(html, results);
        status.text(results.length
          ? game.i18n.format('MR.Progress.FoundOversized', { count: results.length, limit: game.settings.get('media-replacer', 'maxMegapixels') })
          : game.i18n.localize('MR.Progress.NoOversized'));
      });
    });

    html.find('#mr-resize-oversized').off('click').on('click', async () => {
      const results = this._scanOversizedResults;
      if (!results?.length) return;

      const selected = [];
      html.find('.mr-entry-oversized:checked').each(function () { selected.push(results[parseInt(this.dataset.idx)]); });
      if (selected.length === 0) return;

      const confirmed = await foundry.applications.api.DialogV2.confirm({
        window: { title: game.i18n.localize('MR.Dialog.TabOversized') },
        content: `<p>${game.i18n.localize('MR.Dialog.OversizedConfirm')}</p>`
      });
      if (!confirmed) return;

      const status = html.find('#mr-status-oversized');
      status.text(game.i18n.localize('MR.Progress.Converting'));

      await wrapProgress('mr-progress-oversized', async () => {
        await MediaReplacer.scanWebPFiles();
        const { converted, failed, skipped } = await MediaReplacer.resizeOversizedImages(selected);
        status.text(game.i18n.format('MR.Progress.ResizeDone', { converted, failed, skipped }));
      });
    });

    html.find('#mr-select-all-oversized').off('click').on('click', () => html.find('.mr-entry-oversized').prop('checked', true));
    html.find('#mr-select-none-oversized').off('click').on('click', () => html.find('.mr-entry-oversized').prop('checked', false));

    html.find('#mr-search-oversized').off('input').on('input', (event) => {
      this.#renderOversizedTable(html, this._scanOversizedResults ?? [], event.target.value);
    });

    html.find('#mr-scan-problems').off('click').on('click', async () => {
      const types = this.#getSelectedTypes(html);
      if (types.length === 0) return;
      const scanCompendiums = html.find('#mr-scan-compendiums').is(':checked');
      const status = html.find('#mr-status-problems');
      status.text(game.i18n.localize('MR.Progress.ScanningProblems'));
      this._scanProblemResults = null;
      html.find('#mr-results-problems tbody').empty();
      html.find('#mr-search-problems').val('');

      await wrapProgress('mr-progress-problems', async () => {
        const results = await MediaReplacer.scanProblems(types, scanCompendiums);
        this._scanProblemResults = results;
        this.#updateBadge(html, 'problems', results.filter(r => r.severity < 2).length);
        this.#renderProblemsTable(html, results);
        status.text(results.length
          ? game.i18n.format('MR.Progress.FoundProblems', { count: results.length })
          : game.i18n.localize('MR.Progress.NoProblems'));
      });
    });

    html.find('#mr-search-problems').off('input').on('input', (event) => {
      this.#renderProblemsTable(html, this._scanProblemResults ?? [], event.target.value);
    });

    html.find('#mr-scan-cleanup').off('click').on('click', async () => {
      const types = this.#getSelectedTypes(html);
      const scanCompendiums = html.find('#mr-scan-compendiums').is(':checked');

      const status = html.find('#mr-status-cleanup');
      status.text(game.i18n.localize('MR.Progress.ScanningFiles'));
      this._scanCleanupResults = null;
      html.find('#mr-results-cleanup tbody').empty();
      html.find('#mr-search-cleanup').val('');

      await wrapProgress('mr-progress-cleanup', async () => {
        const results = await MediaReplacer.scanDeletableOriginals(types, scanCompendiums);
        this._scanCleanupResults = results;
        this.#updateBadge(html, 'cleanup', results.length);
        this.#renderCleanupTable(html, results);
        const refs = results.filter(r => r.referenced).length;
        status.text(results.length
          ? game.i18n.format('MR.Progress.FoundCleanup', { count: results.length, referenced: refs })
          : game.i18n.localize('MR.Progress.NoCleanup'));
      });
    });

    html.find('#mr-export-cleanup').off('click').on('click', async () => {
      const results = this._scanCleanupResults;
      if (!results?.length) return;
      const selected = [];
      html.find('.mr-entry-cleanup:checked').each(function () { selected.push(results[parseInt(this.dataset.idx)]); });
      if (selected.length === 0) return;

      const script = MediaReplacer.buildDeleteScript(selected);
      const fileName = 'delete-originals.sh.txt';
      const folder = `worlds/${game.world.id}`;
      const res = await foundry.applications.apps.FilePicker.implementation.upload(
        'data', folder, new File([script], fileName, { type: 'text/plain' }), {}, { notify: false });
      if (!res?.path) foundry.utils.saveDataToFile(script, 'text/plain', fileName);
      html.find('#mr-status-cleanup').text(game.i18n.format('MR.Progress.CleanupExported',
        { count: selected.length, path: res?.path ?? fileName }));
    });

    html.find('#mr-select-all-cleanup').off('click').on('click', () => html.find('.mr-entry-cleanup').prop('checked', true));
    html.find('#mr-select-none-cleanup').off('click').on('click', () => html.find('.mr-entry-cleanup').prop('checked', false));

    html.find('#mr-search-cleanup').off('input').on('input', (event) => {
      this.#renderCleanupTable(html, this._scanCleanupResults ?? [], event.target.value);
    });
  }

  #renderCleanupTable(html, results, filterText = '') {
    const tbody = html.find('#mr-results-cleanup tbody');
    tbody.empty();
    const term = (filterText ?? '').trim().toLowerCase();
    const filtered = term ? results.filter(r => r.path.toLowerCase().includes(term)) : results;
    const esc = foundry.utils.escapeHTML;

    for (const r of filtered) {
      const idx = results.indexOf(r);
      tbody.append(`<tr>
        <td><input type="checkbox" class="mr-entry-cleanup" ${r.referenced ? '' : 'checked'} data-idx="${idx}"></td>
        <td title="${esc(r.path)}"><small>${esc(this.#shorten(r.path))}</small></td>
        <td title="${esc(r.webpPath)}"><small>${esc(this.#shorten(r.webpPath))}</small></td>
        <td>${r.referenced ? `<small style="color:orange;">${game.i18n.localize('MR.Dialog.CleanupReferenced')}</small>` : ''}</td>
      </tr>`);
    }

    html.find('#mr-count-cleanup').text(`${filtered.length} / ${results.length}`);
  }

  #matchesSearch(r, term) {
    const hay = [
      r.document?.name, r.document?.id, r.currentPath, r.webpPath,
      r.suggestedPath, r.missingWebP, r.issue, r.type
    ].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(term);
  }

  #updateBadge(html, tabKey, count) {
    const badge = html.find(`.tabs .item[data-tab="${tabKey}"] .mr-badge`);
    if (count > 0) badge.text(count).show();
    else badge.text('').hide();
  }

  async #renderUpdateTable(html, results, filterText = '') {
    const tbody = html.find('#mr-results tbody');
    tbody.empty();
    const term = (filterText ?? '').trim().toLowerCase();
    const filtered = term ? results.filter(r => this.#matchesSearch(r, term)) : results;

    for (const r of filtered) {
      const webpCheck = await MediaReplacer.checkWebPPathCase(r.webpPath);
      const isWebPCorrect = webpCheck.isCorrect;
      const idx = results.indexOf(r);

      const checked = `<input type="checkbox" class="mr-entry" ${isWebPCorrect ? 'checked' : ''} data-idx="${idx}">`;
      const docName = (r.document.name ?? r.document.id).substring(0, 30);
      const imgCurrent = `<img src="${r.currentPath}" style="width:50px;height:50px;object-fit:cover;border-radius:3px;" onerror="this.style.display='none'" title="Current">`;
      const imgWebP = isWebPCorrect
        ? `<img src="${r.webpPath}" style="width:50px;height:50px;object-fit:cover;border-radius:3px;border:2px solid green;" onerror="this.style.display='none'" title="WebP (correct case)">`
        : `<img src="${r.webpPath}" style="width:50px;height:50px;object-fit:cover;border-radius:3px;border:2px solid orange;opacity:0.7;" onerror="this.style.display='none'" title="WebP (case issue: ${webpCheck.correctPath ?? 'not found'})">`;

      tbody.append(`<tr>
        <td>${checked}</td>
        <td><i class="fas ${this.#getIcon(r.type)}"></i> ${r.type}</td>
        <td title="${r.document.name}">${docName}</td>
        <td>${imgCurrent}</td>
        <td>${imgWebP}</td>
        <td title="${r.currentPath}"><small>${this.#shorten(r.currentPath)}</small></td>
        <td title="${r.webpPath}"><small>${this.#shorten(r.webpPath)}${isWebPCorrect ? '' : ' ⚠️'}</small></td>
      </tr>`);
    }

    html.find('#mr-count-update').text(`${filtered.length} / ${results.length}`);
  }

  async #renderMissingTable(html, results, filterText = '') {
    const tbody = html.find('#mr-results-missing tbody');
    tbody.empty();
    const term = (filterText ?? '').trim().toLowerCase();
    const filtered = term ? results.filter(r => this.#matchesSearch(r, term)) : results;

    for (const r of filtered) {
      const imageExists = r.imageExists ?? true;
      const isMissingWebP = !!r.missingWebP;
      const idx = results.indexOf(r);

      const checked = `<input type="checkbox" class="mr-entry-missing" ${(imageExists || isMissingWebP) ? 'checked' : ''} data-idx="${idx}">`;
      const docName = (r.document.name ?? r.document.id).substring(0, 30);
      const thumbStyle = isMissingWebP
        ? 'width:50px;height:50px;object-fit:cover;border-radius:3px;border:2px solid orange;'
        : imageExists
          ? 'width:50px;height:50px;object-fit:cover;border-radius:3px;'
          : 'width:50px;height:50px;object-fit:cover;border-radius:3px;opacity:0.5;border:2px solid red;';
      const thumbTitle = isMissingWebP ? 'Original exists, WebP missing' : (imageExists ? 'Image exists' : 'Image not found');
      const thumbnail = `<img src="${r.currentPath}" style="${thumbStyle}" onerror="this.style.display='none'" title="${thumbTitle}">`;
      const pathDisplay = isMissingWebP
        ? `<small>${this.#shorten(r.currentPath)} → ${this.#shorten(r.missingWebP)} 🔄</small>`
        : `<small>${this.#shorten(r.currentPath)}${imageExists ? '' : ' ❌'}</small>`;

      tbody.append(`<tr>
        <td>${checked}</td>
        <td><i class="fas ${this.#getIcon(r.type)}"></i> ${r.type}</td>
        <td title="${r.document.name}">${docName}</td>
        <td>${thumbnail}</td>
        <td title="${r.currentPath}">${pathDisplay}</td>
      </tr>`);
    }

    html.find('#mr-count-missing').text(`${filtered.length} / ${results.length}`);
  }

  async #renderBrokenTable(html, results, filterText = '') {
    const tbody = html.find('#mr-results-broken tbody');
    tbody.empty();
    const term = (filterText ?? '').trim().toLowerCase();
    const filtered = term ? results.filter(r => this.#matchesSearch(r, term)) : results;

    for (const r of filtered) {
      const canFix = !!r.suggestedPath;
      const idx = results.indexOf(r);
      const checked = `<input type="checkbox" class="mr-entry-broken" ${canFix ? 'checked' : ''} data-idx="${idx}">`;
      const docName = (r.document.name ?? r.document.id).substring(0, 30);
      const imgCurrent = `<img src="${r.currentPath}" style="width:50px;height:50px;object-fit:cover;border-radius:3px;opacity:0.5;" onerror="this.style.display='none'" title="Current (broken)">`;
      const imgFixed = r.suggestedPath
        ? `<img src="${r.suggestedPath}" style="width:50px;height:50px;object-fit:cover;border-radius:3px;border:2px solid green;" onerror="this.style.display='none'" title="Fixed">`
        : `<div style="width:50px;height:50px;display:flex;align-items:center;justify-content:center;background:#f0f0f0;border-radius:3px;font-size:20px;">❌</div>`;

      tbody.append(`<tr>
        <td>${checked}</td>
        <td><i class="fas ${this.#getIcon(r.type)}"></i> ${r.type}</td>
        <td title="${r.document.name}">${docName}</td>
        <td>${imgCurrent}</td>
        <td>${imgFixed}</td>
        <td title="${r.currentPath}"><small>${this.#shorten(r.currentPath)}</small></td>
        <td title="${r.suggestedPath ?? ''}"><small style="color:green;">${this.#shorten(r.suggestedPath)}</small></td>
        <td><small style="color:orange;">${r.issue}</small></td>
      </tr>`);
    }

    html.find('#mr-count-broken').text(`${filtered.length} / ${results.length}`);
  }

  #renderOversizedTable(html, results, filterText = '') {
    const tbody = html.find('#mr-results-oversized tbody');
    tbody.empty();
    const term = (filterText ?? '').trim().toLowerCase();
    const filtered = term ? results.filter(r => this.#matchesSearch(r, term)) : results;

    for (const r of filtered) {
      const docName = (r.document.name ?? r.document.id).substring(0, 30);
      const idx = results.indexOf(r);
      tbody.append(`<tr>
        <td><input type="checkbox" class="mr-entry-oversized" checked data-idx="${idx}"></td>
        <td><i class="fas ${this.#getIcon(r.type)}"></i> ${r.type}</td>
        <td title="${r.document.name}">${docName}</td>
        <td><img src="${r.currentPath}" style="width:50px;height:50px;object-fit:cover;border-radius:3px;" onerror="this.style.display='none'"></td>
        <td title="${r.currentPath}"><small>${this.#shorten(r.currentPath)}</small></td>
        <td><small>${r.width} × ${r.height}</small></td>
        <td><small style="color:orange;">${r.megapixels.toFixed(1)} MP</small></td>
      </tr>`);
    }

    html.find('#mr-count-oversized').text(`${filtered.length} / ${results.length}`);
  }

  #renderProblemsTable(html, results, filterText = '') {
    const tbody = html.find('#mr-results-problems tbody');
    tbody.empty();
    const term = (filterText ?? '').trim().toLowerCase();
    const filtered = term ? results.filter(r => this.#matchesSearch(r, term)) : results;
    const color = { missing: 'red', big: 'orange', notWebP: 'gray', video: 'gray' };

    for (const r of filtered) {
      const docName = (r.document.name ?? r.document.id).substring(0, 30);
      const preview = r.issue === 'missing' || r.issue === 'video' ? '' :
        `<img src="${r.currentPath}" style="width:50px;height:50px;object-fit:cover;border-radius:3px;" onerror="this.style.display='none'">`;
      tbody.append(`<tr>
        <td><i class="fas ${this.#getIcon(r.type)}"></i> ${r.type}</td>
        <td title="${r.document.name}">${docName}</td>
        <td>${preview}</td>
        <td title="${r.currentPath}"><small>${this.#shorten(r.currentPath)}</small></td>
        <td><small style="color:${color[r.issue]};">${game.i18n.localize('MR.Dialog.Issue_' + r.issue)}</small></td>
        <td><small>${r.issue === 'missing' ? '-' : r.sizeMB.toFixed(1) + ' MB'}</small></td>
      </tr>`);
    }
    html.find('#mr-count-problems').text(`${filtered.length} / ${results.length}`);
  }

  #getSelectedTypes(html) {
    const types = [];
    html.find('.mr-type-check:checked').each(function () { types.push(this.value); });
    return types;
  }

  #getIcon(type) {
    const icons = {
      actors: 'fa-user', items: 'fa-suitcase', scenes: 'fa-map',
      'scene-tiles': 'fa-th', 'scene-tokens': 'fa-chess',
      journal: 'fa-book', 'journal-pages': 'fa-file-alt',
      tables: 'fa-dice', 'table-results': 'fa-list',
      macros: 'fa-code', cards: 'fa-clone', 'card-images': 'fa-image',
      'actor-prototype': 'fa-user', 'scene-thumb': 'fa-image'
    };
    return icons[type] ?? 'fa-image';
  }

  #shorten(path) {
    if (!path) return '';
    return path.length > 40 ? '...' + path.slice(-37) : path;
  }
}

Hooks.on('getSceneControlButtons', (controls) => {
  if (!game.user?.isGM) return;
  controls['media-replacer'] = {
    name: 'media-replacer',
    order: 9,
    title: 'MR.Settings.ManagerMenu',
    icon: 'fas fa-images',
    tools: {
      open: {
        name: 'open',
        order: 1,
        title: 'MR.Settings.ManagerMenu',
        icon: 'fas fa-images',
        button: true,
        onChange: () => new MediaReplacerDialog().render(true)
      },
      bloat: {
        name: 'bloat',
        order: 2,
        title: 'MR.Bloat.Title',
        icon: 'fas fa-weight-hanging',
        button: true,
        onChange: () => openBloatDetector()
      },
      combine: {
        name: 'combine',
        order: 3,
        title: 'MR.Combiner.Title',
        icon: 'fas fa-object-group',
        button: true,
        onChange: () => openTileCombiner()
      }
    }
  };
});

Hooks.on('getHeaderControlsFilePicker', (app, controls) => {
  if (!game.user?.isGM) return;
  controls.unshift({
    action: 'media-replacer-optimize',
    icon: 'fas fa-compress',
    label: 'MR.Folder.Button',
    visible: true,
    onClick: () => MediaReplacer.openFolderOptimizer(app.result?.files, app.result?.target)
  });
});

Hooks.on('ready', () => {
  MediaReplacer.init();

  if (game.user?.isGM) {
    setTimeout(() => MediaReplacer.checkOnLoad(), 3000);
  }
});
