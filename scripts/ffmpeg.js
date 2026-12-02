const BASE = 'modules/media-replacer/lib/ffmpeg';
const CORE = 'https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm';

let ffmpegPromise = null;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = src;
    el.onload = resolve;
    el.onerror = () => reject(new Error(`Cannot load ${src}`));
    document.head.appendChild(el);
  });
}

async function getFFmpeg() {
  if (!ffmpegPromise) {
    ffmpegPromise = (async () => {
      if (!window.FFmpegWASM) await loadScript(`${BASE}/ffmpeg.js`);
      const ffmpeg = new window.FFmpegWASM.FFmpeg();
      const abs = (f) => new URL(`${BASE}/${f}`, window.location.origin + '/').href;
      await ffmpeg.load({
        classWorkerURL: abs('814.ffmpeg.js'),
        coreURL: `${CORE}/ffmpeg-core.js`,
        wasmURL: `${CORE}/ffmpeg-core.wasm`
      });
      return ffmpeg;
    })().catch((e) => { ffmpegPromise = null; throw e; });
  }
  return ffmpegPromise;
}

export function mediaKind(file) {
  const name = file.name.toLowerCase();
  const type = file.type || '';
  if (type === 'audio/ogg' || type === 'video/webm' || /\.(ogg|oga|opus|webm)$/.test(name)) return null;
  if (type === 'image/gif' || name.endsWith('.gif')) return 'gif';
  if (type.startsWith('audio/') || /\.(mp3|wav|flac|m4a|aac|aiff?)$/.test(name)) return 'audio';
  if (type.startsWith('video/') || /\.(mp4|m4v|mov|mkv|avi)$/.test(name)) return 'video';
  return null;
}

export async function convertWithFFmpeg(file, kind, { maxSize = 0 } = {}) {
  const ffmpeg = await getFFmpeg();
  const ext = file.name.includes('.') ? file.name.split('.').pop().toLowerCase() : 'bin';
  const input = `in.${ext}`;
  const output = kind === 'audio' ? 'out.ogg' : 'out.webm';

  const cap = maxSize > 0
    ? `scale='if(gt(iw,ih),min(${maxSize},iw),-2)':'if(gt(iw,ih),-2,min(${maxSize},ih))'`
    : 'scale=trunc(iw/2)*2:trunc(ih/2)*2';

  let args;
  if (kind === 'audio') {
    args = ['-i', input, '-vn', '-c:a', 'libvorbis', '-q:a', '4', output];
  } else if (kind === 'gif') {
    args = ['-i', input, '-an', '-vf', cap, '-c:v', 'libvpx', '-pix_fmt', 'yuva420p', '-auto-alt-ref', '0',
      '-b:v', '0', '-crf', '30', output];
  } else {
    args = ['-i', input, '-vf', cap, '-c:v', 'libvpx', '-b:v', '0', '-crf', '30', '-deadline', 'good', '-cpu-used', '4',
      '-c:a', 'libvorbis', '-q:a', '4', output];
  }

  try {
    await ffmpeg.writeFile(input, new Uint8Array(await file.arrayBuffer()));
    const code = await ffmpeg.exec(args);
    if (code !== 0) throw new Error(`ffmpeg exited with ${code}`);
    const data = await ffmpeg.readFile(output);
    const base = file.name.replace(/\.[^.]+$/, '');
    return new File([data], `${base}.${output.split('.')[1]}`, { type: kind === 'audio' ? 'audio/ogg' : 'video/webm' });
  } finally {
    await ffmpeg.deleteFile(input).catch(() => {});
    await ffmpeg.deleteFile(output).catch(() => {});
  }
}
