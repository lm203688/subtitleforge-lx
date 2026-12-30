/* SubtitleForgeLy business module — local-first video subtitle editor.
   Import a video, generate editable subtitles with timecodes from its audio track
   using a local Whisper recogniser (WebAssembly), edit cues on a timeline, style them,
   and export SRT/VTT or burn them into the video. Everything runs in your browser;
   the video and audio never leave your device. */
export const MODULE = {
  id: 'subtitleforge',
  title: 'Subtitle Editor',
  order: 40,
  async init(ctx) {
    const api = makeSubtitleForgeLy(ctx);
    ctx.sub = api;
    return api;
  },
  render(el) {
    renderEditor(el);
  }
};

/* ------------------------------------------------------------------ */
/* Constants. Free tier: 3-minute per-run recognition, 60-second export. */
const TRANSFORMERS_CDN = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.6';
const TARGET_RATE = 16000;

/* Core styles (Free). Pro adds five or more style packs. */
const CORE_STYLES = [
  { id: 'classic', label: 'Classic White', font: 'sans-serif', size: 0.05, color: '#ffffff', outline: '#000000', pos: 'bottom' },
  { id: 'yellow', label: 'Yellow Bold', font: 'sans-serif', size: 0.06, color: '#ffe600', outline: '#000000', pos: 'bottom' },
  { id: 'boxed', label: 'Boxed', font: 'sans-serif', size: 0.05, color: '#111111', outline: '#ffffff', pos: 'bottom' }
];
const PRO_STYLE_PACKS = [
  { id: 'top', label: 'Top', font: 'sans-serif', size: 0.05, color: '#ffffff', outline: '#000000', pos: 'top' },
  { id: 'center', label: 'Center', font: 'sans-serif', size: 0.06, color: '#ffffff', outline: '#000000', pos: 'middle' },
  { id: 'serif', label: 'Serif', font: 'serif', size: 0.05, color: '#ffffff', outline: '#000000', pos: 'bottom' },
  { id: 'neon', label: 'Neon', font: 'monospace', size: 0.06, color: '#00ffcc', outline: '#003333', pos: 'bottom' },
  { id: 'outline', label: 'Outline', font: 'sans-serif', size: 0.05, color: '#ffffff', outline: '#7c3aed', pos: 'bottom' },
  { id: 'caption', label: 'Caption Bar', font: 'sans-serif', size: 0.04, color: '#ffffff', outline: '#000000', pos: 'bottom' }
];

function allStyles(isPro) {
  return isPro ? CORE_STYLES.concat(PRO_STYLE_PACKS) : CORE_STYLES.slice();
}

function esc(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function msToTimecode(ms, sep) {
  const h = Math.floor(ms / 3600000);
  const m = Math.floor(ms / 60000) % 60;
  const s = Math.floor(ms / 1000) % 60;
  const r = ms % 1000;
  const p = (n, w) => String(n).padStart(w, '0');
  return p(h, 2) + ':' + p(m, 2) + ':' + p(s, 2) + sep + p(r, 3);
}
function toSrtTime(ms) { return msToTimecode(ms, ','); }
function toVttTime(ms) { return msToTimecode(ms, '.'); }
function toSrt(cues) {
  return cues.map((c, i) => (i + 1) + '\n' + toSrtTime(c.start) + ' --> ' + toSrtTime(c.end) + '\n' + c.text).join('\n\n') + '\n';
}
function toVtt(cues) {
  return 'WEBVTT\n\n' + cues.map((c) => toVttTime(c.start) + ' --> ' + toVttTime(c.end) + '\n' + c.text).join('\n\n') + '\n';
}

/* ------------------------------------------------------------------ */
/* Audio: decode a video/audio file to 16 kHz mono Float32Array. */
async function decodeAudioToMono(file) {
  const buf = await file.arrayBuffer();
  const Ctx = window.AudioContext || window.webkitAudioContext;
  const ac = new Ctx();
  let audio;
  try { audio = await ac.decodeAudioData(buf.slice(0)); }
  finally { await ac.close(); }
  const ch0 = audio.getChannelData(0);
  const len = Math.floor(audio.duration * TARGET_RATE);
  const out = new Float32Array(len);
  const ratio = audio.sampleRate / TARGET_RATE;
  for (let i = 0; i < len; i++) {
    const src = Math.floor(i * ratio);
    out[i] = src < ch0.length ? ch0[src] : 0;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Whisper via transformers.js. The library loads from a CDN and the   */
/* model downloads once, then is cached by the library for offline use. */
let _pipe = null;
let _pipeModel = '';
async function loadWhisper(modelId, dtype, onProgress) {
  if (_pipe && _pipeModel === modelId) return _pipe;
  let mod;
  try { mod = await import(TRANSFORMERS_CDN); }
  catch (e) { throw new Error('Could not load the speech recogniser library: ' + (e.message || e)); }
  try {
    _pipe = await mod.pipeline('automatic-speech-recognition', modelId, {
      dtype: dtype || 'q8',
      progress_callback: (p) => { if (onProgress) onProgress(p); }
    });
  } catch (e) { throw new Error('Could not load the recognition model: ' + (e.message || e)); }
  _pipeModel = modelId;
  return _pipe;
}

async function transcribe(audio, modelId, dtype, onProgress) {
  const pipe = await loadWhisper(modelId, dtype, onProgress);
  const out = await pipe(audio, {
    chunk_length_s: 30,
    stride_length_s: 5,
    return_timestamps: true
  });
  return out && out.chunks ? out.chunks : [];
}

function chunksToCues(chunks) {
  const cues = [];
  for (const ch of chunks || []) {
    const t = ch.timestamp || [0, 0];
    const start = Math.max(0, Math.round((t[0] || 0) * 1000));
    const end = Math.round((t[1] || 0) * 1000);
    const text = String(ch.text || '').trim();
    if (!text) continue;
    cues.push({ id: 'c' + Date.now() + '_' + cues.length, start, end, text });
  }
  return cues;
}

/* ------------------------------------------------------------------ */
/* Burn-in: draw styled subtitles onto video frames and encode with     */
/* MediaRecorder. WebM is the safe default; MP4 where the browser      */
/* supports it. */
function pickMime() {
  if (typeof MediaRecorder === 'undefined') return '';
  const cands = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  for (const c of cands) { try { if (MediaRecorder.isTypeSupported(c)) return c; } catch (e) {} }
  return '';
}

function drawCue(ctx, timeMs, cues, style, W, H) {
  const active = (cues || []).filter((c) => timeMs >= c.start && timeMs <= c.end);
  if (!active.length) return;
  const fontSize = Math.max(18, Math.round(H * (style.size || 0.05)));
  ctx.font = (style.font === 'serif' ? 'serif' : style.font === 'monospace' ? 'monospace' : 'sans-serif') + ' ' + fontSize + 'px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = Math.max(2, fontSize * 0.12);
  ctx.strokeStyle = style.outline || '#000000';
  ctx.fillStyle = style.color || '#ffffff';
  const y = style.pos === 'top' ? H * 0.12 : style.pos === 'middle' ? H * 0.5 : H * 0.88;
  for (const c of active) {
    ctx.strokeText(c.text, W / 2, y);
    ctx.fillText(c.text, W / 2, y);
  }
}

async function burnIn(videoEl, cues, style, onProgress) {
  const mime = pickMime();
  if (!mime) throw new Error('This browser cannot encode video (no supported MediaRecorder mime). Use SRT/VTT export instead.');
  const canvas = document.createElement('canvas');
  canvas.width = videoEl.videoWidth || 640;
  canvas.height = videoEl.videoHeight || 360;
  const c2d = canvas.getContext('2d');
  const stream = canvas.captureStream(30);
  const Ctx = window.AudioContext || window.webkitAudioContext;
  const ac = new Ctx();
  let combined = stream;
  try {
    const src = ac.createMediaElementSource(videoEl);
    const dest = ac.createMediaStreamDestination();
    src.connect(dest);
    combined = new MediaStream([].concat(stream.getVideoTracks(), dest.stream.getAudioTracks()));
  } catch (e) {
    /* Some browsers restrict createMediaElementSource; fall back to video-only. */
  }
  const rec = new MediaRecorder(combined, { mimeType: mime });
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
  const stopped = new Promise((res) => { rec.onstop = res; });
  rec.start(250);
  videoEl.currentTime = 0;
  await videoEl.play();
  const total = videoEl.duration || 0;
  const draw = () => {
    c2d.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
    drawCue(c2d, videoEl.currentTime * 1000, cues, style, canvas.width, canvas.height);
    if (onProgress && total) onProgress(Math.min(1, videoEl.currentTime / total));
    if (!videoEl.paused && !videoEl.ended) requestAnimationFrame(draw);
  };
  draw();
  await new Promise((res) => { videoEl.onended = res; });
  rec.stop();
  await stopped;
  try { await ac.close(); } catch (e) {}
  return new Blob(chunks, { type: mime });
}

/* ------------------------------------------------------------------ */
/* API. ctx.db is the generic IndexedDB CRUD factory.                  */
function makeSubtitleForgeLy(ctx) {
  const cfg = (ctx.config && ctx.config.subtitleforge) || {};
  const models = cfg.models || {};
  const api = {
    freeRecognitionSeconds: cfg.freeRecognitionSeconds || 180,
    freeExportSeconds: cfg.freeExportSeconds || 60,
    defaultModel: cfg.defaultModel || 'Xenova/whisper-tiny.en',
    modelList: Object.keys(models),
    modelLabel: (id) => (models[id] && models[id].label) || id,
    isPro: () => Boolean(ctx.pro && ctx.pro.isPro && ctx.pro.isPro()),
    decodeAudioToMono,
    transcribe,
    chunksToCues,
    toSrt,
    toVtt,
    burnIn,
    allStyles: () => allStyles(api.isPro()),
    async listProjects() { return ctx.db.getAll('projects'); },
    async saveProject(rec) {
      const now = Date.now();
      const clean = Object.assign({}, rec, { updatedAt: now });
      if (rec.id) return ctx.db.update('projects', rec.id, clean);
      const id = await ctx.db.add('projects', Object.assign({}, clean, { id: null, createdAt: now }));
      return Object.assign({}, clean, { id });
    },
    async deleteProject(id) { return ctx.db.remove('projects', id); },
    async saveTrack(rec) {
      const clean = Object.assign({}, rec, { updatedAt: Date.now() });
      if (rec.id) return ctx.db.update('tracks', rec.id, clean);
      const id = await ctx.db.add('tracks', Object.assign({}, clean, { id: null }));
      return Object.assign({}, clean, { id });
    },
    async listTracks() { return ctx.db.getAll('tracks'); }
  };
  return api;
}

/* ------------------------------------------------------------------ */
/* UI. */
let state = {
  videoFile: null,
  videoUrl: '',
  durationMs: 0,
  cues: [],
  style: Object.assign({}, CORE_STYLES[0]),
  model: '',
  audio: null,
  status: ''
};

function renderEditor(el) {
  const app = el.__api;
  el.innerHTML =
    '<section class="panel">' +
      '<div class="row between"><div><h2>New subtitle track</h2>' +
      '<p class="muted small">Import a video, generate subtitles from its audio, edit the cues, then export or burn in.</p></div>' +
      '<button class="ghost" data-x="save">Save project</button></div>' +
      '<div class="add-form">' +
        '<input type="file" data-x="file" accept="video/*,audio/*" />' +
        '<p class="muted small" data-x="fileNote">Drop a video here or choose a file. The audio is decoded on your device — nothing is uploaded.</p>' +
      '</div>' +
      '<div class="row between" data-x="modelRow">' +
        '<label class="inline"><span style="margin:0 6px 0 0">Model</span><select data-x="model"></select></label>' +
        '<button class="primary" data-x="transcribe">Generate subtitles</button>' +
      '</div>' +
      '<div class="hidden" data-x="progressBox"><div class="progressbar" style="background:var(--soft);border-radius:8px;height:10px;overflow:hidden"><div data-x="progressBar" style="height:100%;width:0;background:var(--accent)"></div></div>' +
      '<p class="muted small" data-x="progressText">Loading…</p></div>' +
      '<p class="muted small" data-x="status"></p>' +
    '</section>' +
    '<section class="panel"><h2>Preview</h2>' +
      '<video data-x="video" controls playsinline style="width:100%;max-width:640px;border-radius:8px;background:#000;display:none"></video>' +
    '</section>' +
    '<section class="panel"><div class="row between"><h2>Cues</h2><button class="ghost" data-x="clearCues">Clear</button></div>' +
      '<div class="row" style="gap:8px;flex-wrap:wrap">' +
        '<button class="ghost" data-x="exportSrt">Export SRT</button>' +
        '<button class="ghost" data-x="exportVtt">Export VTT</button>' +
        '<button class="primary" data-x="burn">Burn into video (Pro)</button>' +
        '<button class="ghost" data-x="batch">Batch export (Pro)</button>' +
      '</div>' +
      '<p class="muted small" data-x="exportNote"></p>' +
      '<div class="table-wrap" data-x="cueList"></div>' +
    '</section>' +
    '<section class="panel"><h2>Style</h2>' +
      '<div class="chips" data-x="styleChips"></div>' +
      '<div class="grid2">' +
        '<label><span>Font</span><select data-x="font"><option value="sans-serif">Sans-serif</option><option value="serif">Serif</option><option value="monospace">Monospace</option></select></label>' +
        '<label><span>Size</span><input type="range" data-x="size" min="0.03" max="0.1" step="0.005" /></label>' +
        '<label><span>Colour</span><input type="color" data-x="color" value="#ffffff" /></label>' +
        '<label><span>Outline</span><input type="color" data-x="outline" value="#000000" /></label>' +
        '<label><span>Position</span><select data-x="pos"><option value="bottom">Bottom</option><option value="middle">Middle</option><option value="top">Top</option></select></label>' +
      '</div>' +
    '</section>';

  const q = (x) => el.querySelector('[data-x="' + x + '"]');
  const file = q('file');
  const video = q('video');
  const status = q('status');
  const modelSel = q('model');
  const progressBox = q('progressBox');
  const progressBar = q('progressBar');
  const progressText = q('progressText');

  /* Model selector. */
  modelSel.innerHTML = app.modelList.map((m) => '<option value="' + esc(m) + '">' + esc(app.modelLabel(m)) + '</option>').join('');
  if (app.modelList.length) modelSel.value = app.defaultModel || app.modelList[0];

  function setStatus(t) { status.textContent = t || ''; }
  function setProgress(pct, text) {
    progressBox.classList.remove('hidden');
    progressBar.style.width = Math.round((pct || 0) * 100) + '%';
    progressText.textContent = text || '';
  }
  function hideProgress() { progressBox.classList.add('hidden'); }

  function renderCueList() {
    const box = q('cueList');
    if (!state.cues.length) {
      box.innerHTML = '<p class="muted small">No cues yet. Import a video and generate subtitles, or add a cue manually below.</p>';
      return;
    }
    const rows = state.cues.map((c, i) =>
      '<div class="item" data-idx="' + i + '">' +
        '<span class="small muted">#' + (i + 1) + ' · ' + toSrtTime(c.start) + ' → ' + toSrtTime(c.end) + '</span>' +
        '<input data-cue="text" data-idx="' + i + '" value="' + esc(c.text) + '" style="flex:1" />' +
        '<span class="small muted">Start</span><input data-cue="start" data-idx="' + i + '" type="number" min="0" step="10" value="' + c.start + '" style="width:90px" />' +
        '<span class="small muted">End</span><input data-cue="end" data-idx="' + i + '" type="number" min="0" step="10" value="' + c.end + '" style="width:90px" />' +
        '<button class="btn-inline" data-act="split" data-idx="' + i + '">Split</button>' +
        '<button class="btn-inline" data-act="mergeUp" data-idx="' + i + '">Merge up</button>' +
        '<button class="btn-inline danger" data-act="del" data-idx="' + i + '">Delete</button>' +
      '</div>').join('');
    box.innerHTML = '<div>' + rows + '</div><div class="add-form" style="margin-top:10px"><div class="row">' +
      '<input data-x="newStart" type="number" min="0" step="10" placeholder="Start ms" style="width:100px" />' +
      '<input data-x="newEnd" type="number" min="0" step="10" placeholder="End ms" style="width:100px" />' +
      '<input data-x="newText" placeholder="Subtitle text" style="flex:1" />' +
      '<button class="ghost" data-x="addCue">Add</button></div></div>';
    /* Bind cue edits. */
    el.querySelectorAll('[data-cue]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const idx = Number(inp.dataset.idx);
        const cue = state.cues[idx];
        if (!cue) return;
        if (inp.dataset.cue === 'text') cue.text = inp.value;
        else if (inp.dataset.cue === 'start') cue.start = Math.max(0, Number(inp.value) || 0);
        else if (inp.dataset.cue === 'end') cue.end = Math.max(cue.start, Number(inp.value) || 0);
      });
    });
    el.querySelectorAll('[data-act]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.idx);
        const act = btn.dataset.act;
        if (act === 'del') state.cues.splice(idx, 1);
        else if (act === 'split') splitCue(idx);
        else if (act === 'mergeUp') mergeCue(idx);
        renderCueList();
      });
    });
    el.querySelector('[data-x="addCue"]').addEventListener('click', () => {
      const start = Number(el.querySelector('[data-x="newStart"]').value) || 0;
      const end = Number(el.querySelector('[data-x="newEnd"]').value) || (start + 2000);
      const text = el.querySelector('[data-x="newText"]').value.trim();
      if (!text) return;
      state.cues.push({ id: 'c' + Date.now(), start, end, text });
      state.cues.sort((a, b) => a.start - b.start);
      renderCueList();
    });
  }

  function splitCue(idx) {
    const c = state.cues[idx];
    if (!c || c.end - c.start < 200) return;
    const mid = Math.round(c.start + (c.end - c.start) / 2);
    state.cues.splice(idx, 1,
      { id: 'c' + Date.now() + 'a', start: c.start, end: mid, text: c.text },
      { id: 'c' + Date.now() + 'b', start: mid, end: c.end, text: c.text });
  }

  function mergeCue(idx) {
    const a = state.cues[idx - 1];
    const b = state.cues[idx];
    if (!a || !b) return;
    a.end = b.end;
    a.text = (a.text + ' ' + b.text).trim();
    state.cues.splice(idx, 1);
  }

  function renderStyles() {
    const box = q('styleChips');
    const list = app.allStyles();
    box.innerHTML = list.map((s) =>
      '<button class="chip' + (s.id === state.style.id ? ' active' : '') + '" data-style="' + esc(s.id) + '">' + esc(s.label) + '</button>').join('');
    el.querySelectorAll('[data-style]').forEach((b) => {
      b.addEventListener('click', () => {
        const s = list.find((x) => x.id === b.dataset.style);
        if (s) { state.style = Object.assign({}, s); applyStyleControls(); renderStyles(); }
      });
    });
    q('font').value = state.style.font;
    q('size').value = state.style.size;
    q('color').value = state.style.color;
    q('outline').value = state.style.outline;
    q('pos').value = state.style.pos;
  }
  function applyStyleControls() {
    q('font').value = state.style.font;
    q('size').value = state.style.size;
    q('color').value = state.style.color;
    q('outline').value = state.style.outline;
    q('pos').value = state.style.pos;
  }

  function exportCues(kind) {
    if (!state.cues.length) { setStatus('No cues to export.'); return; }
    const pro = app.isPro();
    let cues = state.cues.slice();
    let limited = false;
    if (!pro && kind === 'srt' || !pro && kind === 'vtt') {
      const limitMs = app.freeExportSeconds * 1000;
      const within = cues.filter((c) => c.start < limitMs);
      if (within.length < cues.length) { cues = within; limited = true; }
    }
    if (!cues.length) { setStatus('No cues within the free export range. Upgrade to Pro to export the whole track.'); return; }
    const text = kind === 'srt' ? app.toSrt(cues) : app.toVtt(cues);
    const blob = new Blob([text], { type: 'text/plain' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'subtitles.' + kind;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    setStatus((limited ? 'Exported first ' + app.freeExportSeconds + 's (Free limit). ' : 'Exported ') + cues.length + ' cues.');
  }

  async function doTranscribe() {
    if (!state.videoFile) { setStatus('Import a video first.'); return; }
    const model = modelSel.value || app.defaultModel;
    setStatus('Preparing audio…');
    try {
      state.audio = await app.decodeAudioToMono(state.videoFile);
    } catch (e) {
      setStatus('Could not decode this file\'s audio in your browser: ' + (e.message || e));
      return;
    }
    const durationSec = Math.round(state.audio.length / TARGET_RATE);
    let audio = state.audio;
    let limited = false;
    if (!app.isPro() && durationSec > app.freeRecognitionSeconds) {
      const keep = Math.floor(app.freeRecognitionSeconds * TARGET_RATE);
      audio = audio.slice(0, keep);
      limited = true;
    }
    setStatus('Downloading/running the speech model — first run downloads it once, then it is cached. ' + (limited ? 'Free tier: recognising the first ' + app.freeRecognitionSeconds + 's.' : ''));
    setProgress(0, 'Loading model…');
    try {
      const chunks = await app.transcribe(audio, model, 'q8', (p) => {
        if (p && p.status === 'progress' && p.total) setProgress(p.loaded / p.total, 'Model download ' + Math.round((p.loaded / p.total) * 100) + '%');
        else if (p && p.status === 'initiate') setProgress(0, 'Starting…');
      });
      const cues = app.chunksToCues(chunks);
      if (!cues.length) { setStatus('No speech detected. Try a quieter room or a better model.'); }
      else {
        state.cues = cues;
        renderCueList();
        setStatus('Generated ' + cues.length + ' cues from ' + durationSec + 's of audio. Accuracy varies with audio quality.');
      }
    } catch (e) {
      setStatus('Recognition failed: ' + (e.message || e));
    } finally {
      hideProgress();
    }
  }

  async function doBurn() {
    if (!app.isPro()) { setStatus('Burn-in is a Pro feature. Upgrade in the Pro tab.'); return; }
    if (!state.videoFile) { setStatus('Import a video first.'); return; }
    if (!state.cues.length) { setStatus('No cues to burn in.'); return; }
    setProgress(0, 'Rendering…');
    try {
      const blob = await app.burnIn(video, state.cues, state.style, (p) => setProgress(p, 'Rendering ' + Math.round(p * 100) + '%'));
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'subtitled.' + (blob.type.includes('mp4') ? 'mp4' : 'webm');
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      setStatus('Burned subtitles into the video. The output format is ' + (blob.type.includes('mp4') ? 'MP4' : 'WebM') + '.');
    } catch (e) {
      setStatus('Burn-in failed: ' + (e.message || e));
    } finally {
      hideProgress();
    }
  }

  async function doBatch() {
    if (!app.isPro()) { setStatus('Batch export is a Pro feature. Upgrade in the Pro tab.'); return; }
    const projects = await app.listProjects();
    if (!projects.length) { setStatus('No saved projects to batch export.'); return; }
    let n = 0;
    for (const p of projects) {
      if (!p.cues || !p.cues.length) continue;
      const text = app.toSrt(p.cues);
      const blob = new Blob([text], { type: 'text/plain' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = (p.name || 'subtitle') + '.srt';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      n++;
      await new Promise((r) => setTimeout(r, 300));
    }
    setStatus('Batch exported ' + n + ' subtitle files.');
  }

  /* File drop + input. */
  function onFile(f) {
    if (!f) return;
    state.videoFile = f;
    if (state.videoUrl) URL.revokeObjectURL(state.videoUrl);
    state.videoUrl = URL.createObjectURL(f);
    video.src = state.videoUrl;
    video.style.display = 'block';
    state.cues = [];
    renderCueList();
    video.addEventListener('loadedmetadata', () => {
      state.durationMs = Math.round((video.duration || 0) * 1000);
      setStatus('Loaded "' + f.name + '" — ' + Math.round(video.duration) + 's. ' + (!app.isPro() && Math.round(video.duration) > app.freeRecognitionSeconds ? 'Free tier recognises the first ' + app.freeRecognitionSeconds + 's.' : ''));
    }, { once: true });
  }
  file.addEventListener('change', () => onFile(file.files[0]));
  el.addEventListener('dragover', (e) => e.preventDefault());
  el.addEventListener('drop', (e) => {
    e.preventDefault();
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) onFile(e.dataTransfer.files[0]);
  });

  q('transcribe').addEventListener('click', doTranscribe);
  q('exportSrt').addEventListener('click', () => exportCues('srt'));
  q('exportVtt').addEventListener('click', () => exportCues('vtt'));
  q('burn').addEventListener('click', doBurn);
  q('batch').addEventListener('click', doBatch);
  q('clearCues').addEventListener('click', () => { state.cues = []; renderCueList(); });
  q('save').addEventListener('click', async () => {
    if (!state.videoFile) { setStatus('Import a video first.'); return; }
    const name = (state.videoFile.name || 'video').replace(/\.[^.]+$/, '') || 'project';
    await app.saveProject({ id: null, name, videoMeta: { name: state.videoFile.name, size: state.videoFile.size, durationMs: state.durationMs }, cues: state.cues.slice(), style: state.style, ts: Date.now() });
    setStatus('Saved "' + name + '" to local storage.');
  });

  /* Live style controls. */
  q('font').addEventListener('change', () => { state.style.font = q('font').value; });
  q('size').addEventListener('input', () => { state.style.size = Number(q('size').value); });
  q('color').addEventListener('input', () => { state.style.color = q('color').value; });
  q('outline').addEventListener('input', () => { state.style.outline = q('outline').value; });
  q('pos').addEventListener('change', () => { state.style.pos = q('pos').value; });

  renderStyles();
  renderCueList();
  q('exportNote').textContent = 'Free tier: up to ' + app.freeRecognitionSeconds + 's recognition per run and ' + app.freeExportSeconds + 's export. Pro: unlimited recognition and export, burn-in, and ' + (PRO_STYLE_PACKS.length) + ' style packs.';
}
