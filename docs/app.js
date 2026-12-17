import { DEFAULTS, PROMPT, SCHEMA, KNOWLEDGE_README, VIDEO_FPS, PRICES } from './config.js';

// ---------- utilidades ----------
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const slug = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'sin-titulo';
const today = () => new Date().toISOString().slice(0, 10);
const yaml = s => JSON.stringify(String(s ?? ''));   // cadena YAML segura

const b64encode = str => {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};
const b64decode = b64 => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\n/g, '')), c => c.charCodeAt(0)));

function videoId(input) {
  const m = String(input || '').match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|live\/|embed\/)|youtu\.be\/)([\w-]{11})/);
  return m ? m[1] : null;
}

// ---------- ajustes ----------
const cfg = () => ({ ...DEFAULTS, ...JSON.parse(localStorage.getItem('ytk') || '{}') });
// Migración: quien guardó los ajustes con el modelo caro antiguo pasa al barato.
(() => { const s = JSON.parse(localStorage.getItem('ytk') || '{}'); if (['gemini-3.8-flash', 'gemini-2.5-flash-lite'].includes(s.model)) { delete s.model; localStorage.setItem('ytk', JSON.stringify(s)); } })();
const ready = () => { const c = cfg(); return c.gemini && c.gh && c.repo; };

// ---------- GitHub ----------
async function gh(path, opts = {}) {
  const c = cfg();
  const r = await fetch(`https://api.github.com/repos/${c.repo}${path ? '/' + path : ''}`, {
    ...opts,
    headers: { Authorization: `Bearer ${c.gh}`, Accept: 'application/vnd.github+json', ...(opts.headers || {}) },
  });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`GitHub ${r.status}: ${(await r.json().catch(() => ({}))).message || r.statusText}`);
  return r.json();
}
async function getFile(path) {
  const f = await gh(`contents/${encodeURI(path)}?ref=${cfg().branch}`);
  return f ? { sha: f.sha, text: b64decode(f.content) } : null;
}
async function putFile(path, text, message, sha) {
  return gh(`contents/${encodeURI(path)}`, {
    method: 'PUT',
    body: JSON.stringify({ message, content: b64encode(text), branch: cfg().branch, ...(sha ? { sha } : {}) }),
  });
}

// index.json: lista ligera de todo lo guardado (para la biblioteca y para que una IA lo vea de un vistazo)
async function loadIndex() {
  const f = await getFile('index.json');
  const idx = f ? JSON.parse(f.text) : { videos: [] };
  localStorage.setItem('ytk-index', JSON.stringify(idx));
  return { idx, sha: f?.sha };
}
async function addToIndex(entry) {
  for (let i = 0; i < 3; i++) {             // reintenta si otro dispositivo escribió a la vez
    const { idx, sha } = await loadIndex();
    if (!sha && !(await getFile('README.md'))) await putFile('README.md', KNOWLEDGE_README, 'README del repo de conocimiento');
    idx.videos = idx.videos.filter(v => v.path !== entry.path);
    idx.videos.unshift(entry);
    try { await putFile('index.json', JSON.stringify(idx, null, 2) + '\n', `índice: ${entry.title}`, sha); localStorage.setItem('ytk-index', JSON.stringify(idx)); return; }
    catch (e) { if (!/409|422/.test(e.message) || i === 2) throw e; }
  }
}

// ---------- YouTube / Gemini ----------
async function oembed(url) {
  for (const u of [`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`,
                   `https://noembed.com/embed?url=${encodeURIComponent(url)}`]) {
    try { const r = await fetch(u); if (r.ok) { const j = await r.json(); if (j.title) return j; } } catch {}
  }
  return {};
}

async function gemini(url, retried) {
  const c = cfg();
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${c.model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': c.gemini },
    body: JSON.stringify({
      contents: [{ parts: [{ fileData: { fileUri: url }, videoMetadata: { fps: VIDEO_FPS } }, { text: PROMPT }] }],
      generationConfig: { responseMimeType: 'application/json', responseSchema: SCHEMA, mediaResolution: 'MEDIA_RESOLUTION_LOW' },
    }),
  });
  const j = await r.json().catch(() => ({}));
  // Si Google retira el modelo y sugiere otro, cambiar a ese solo y reintentar una vez.
  const sug = r.status === 404 && !retried && (j.error?.message || '').match(/use models\/(gemini-[\w.-]+)/);
  if (sug) {
    const s = JSON.parse(localStorage.getItem('ytk') || '{}');
    s.model = sug[1]; localStorage.setItem('ytk', JSON.stringify(s));
    return gemini(url, true);
  }
  if (!r.ok) throw new Error(`Gemini ${r.status}: ${j.error?.message || r.statusText}${r.status === 404 ? '\nPrueba otro modelo en Ajustes (p. ej. gemini-3.1-flash-lite).' : ''}`);
  const cand = j.candidates?.[0];
  if (cand?.finishReason === 'MAX_TOKENS') throw new Error('El vídeo es demasiado largo para una sola pasada.');
  const text = (cand?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('');
  if (!text) throw new Error(`Gemini no devolvió texto (${cand?.finishReason || j.promptFeedback?.blockReason || 'sin motivo'}).`);
  return { ...JSON.parse(text), cost: estimateCost(c.model, j.usageMetadata) };
}

// Coste aproximado si la clave tiene facturación; con clave gratuita es 0.
function estimateCost(model, u) {
  const p = PRICES[model];
  if (!p || !u) return '';
  const tok = m => (u.promptTokensDetails || []).filter(d => d.modality === m).reduce((a, d) => a + d.tokenCount, 0);
  const audio = tok('AUDIO'), rest = (u.promptTokenCount || 0) - audio;
  const out = (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0);
  const usd = (audio * p.audio + rest * p.video + out * p.out) / 1e6;
  return `${Math.round((u.totalTokenCount || 0) / 1000)}k tokens ≈ ${usd.toFixed(3)} $ (0 $ con clave gratuita)`;
}

function buildMarkdown({ id, url, topic, note, meta, ai }) {
  const title = meta.title || ai.title;
  const channel = meta.author_name || ai.channel || '';
  return `---
title: ${yaml(title)}
channel: ${yaml(channel)}
url: ${url}
video_id: ${id}
topic: ${topic}
saved: ${today()}
language: ${ai.language || ''}
tags: [${(ai.tags || []).map(yaml).join(', ')}]
---

# ${title}

**Canal:** ${channel || '—'} · **Vídeo:** ${url}

${note ? `## Mi nota\n\n${note}\n\n` : ''}## Resumen

${ai.summary}

## Puntos clave

${(ai.key_points || []).map(p => `- ${p}`).join('\n')}

## Transcripción

${ai.transcript}
`;
}

// ---------- vistas ----------
function show(v) {
  document.querySelectorAll('.view').forEach(s => s.classList.add('hidden'));
  $(`#v-${v}`).classList.remove('hidden');
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.v === v || (v === 'doc' && b.dataset.v === 'lib')));
  if (v === 'lib') renderLib(true);
  if (v === 'set') fillSettings();
}
document.querySelectorAll('nav button').forEach(b => b.onclick = () => show(b.dataset.v));

function status(el, msg, kind = '') { el.textContent = msg; el.className = `status ${kind}`; }

// --- Guardar ---
async function updatePreview() {
  const id = videoId($('#url').value), box = $('#preview');
  if (!id) return box.classList.add('hidden');
  box.classList.remove('hidden');
  box.innerHTML = `<img src="https://i.ytimg.com/vi/${id}/mqdefault.jpg" alt=""><div><b>Cargando…</b></div>`;
  const m = await oembed(`https://www.youtube.com/watch?v=${id}`);
  box.innerHTML = `<img src="https://i.ytimg.com/vi/${id}/mqdefault.jpg" alt=""><div><b>${esc(m.title || 'Vídeo de YouTube')}</b><span>${esc(m.author_name || '')}</span></div>`;
}
$('#url').addEventListener('input', updatePreview);
$('#btn-paste').onclick = async () => {
  try { $('#url').value = (await navigator.clipboard.readText()).trim(); updatePreview(); $('#topic').focus(); }
  catch { status($('#status'), 'No puedo leer el portapapeles: mantén pulsado el campo y pega.', 'err'); }
};

function fillTopics() {
  const idx = JSON.parse(localStorage.getItem('ytk-index') || '{"videos":[]}');
  const topics = [...new Set(idx.videos.map(v => v.topic))].sort();
  $('#topics').innerHTML = topics.map(t => `<option value="${esc(t)}">`).join('');
}

$('#btn-save').onclick = async () => {
  const st = $('#status'), btn = $('#btn-save');
  if (!ready()) { status(st, 'Primero rellena los Ajustes (claves de Gemini y GitHub).', 'err'); return show('set'); }
  const id = videoId($('#url').value);
  if (!id) return status(st, 'Ese enlace no parece de YouTube.', 'err');
  const topic = slug($('#topic').value || 'general');
  const url = `https://www.youtube.com/watch?v=${id}`;
  btn.disabled = true;
  try {
    status(st, 'Comprobando si ya está guardado…');
    const { idx } = await loadIndex();
    const dup = idx.videos.find(v => v.video_id === id);
    if (dup && !confirm(`Ya lo guardaste en "${dup.topic}". ¿Guardarlo otra vez?`)) { status(st, ''); return; }

    status(st, 'Gemini está viendo el vídeo y transcribiendo…\n(1-2 min en vídeos largos; no cierres la app)');
    const [meta, ai] = await Promise.all([oembed(url), gemini(url)]);

    const title = meta.title || ai.title;
    const path = `${cfg().folder}/${topic}/${today()}-${slug(title)}.md`;
    status(st, 'Guardando en GitHub…');
    const existing = await getFile(path);
    await putFile(path, buildMarkdown({ id, url, topic, note: $('#note').value.trim(), meta, ai }), `vídeo: ${title}`, existing?.sha);
    await addToIndex({ title, channel: meta.author_name || ai.channel || '', url, video_id: id, topic, saved: today(), tags: ai.tags || [], summary: ai.summary, path });

    status(st, `✓ Guardado en ${path}${ai.cost ? `\nCoste: ${ai.cost}` : ''}`, 'ok');
    $('#url').value = ''; $('#note').value = ''; $('#preview').classList.add('hidden');
    fillTopics();
  } catch (e) {
    status(st, `✗ ${e.message}`, 'err');
  } finally { btn.disabled = false; }
};

// --- Biblioteca ---
let libLoaded = false;
async function renderLib(refresh) {
  const cached = JSON.parse(localStorage.getItem('ytk-index') || '{"videos":[]}');
  draw(cached);
  if (refresh && ready()) {
    try { draw((await loadIndex()).idx); libLoaded = true; }
    catch (e) { if (!libLoaded) $('#list').innerHTML = `<p class="status err">${esc(e.message)}</p>`; }
  } else if (!ready()) $('#list').innerHTML = '<p class="hint">Rellena los Ajustes para ver tu biblioteca.</p>';
}
function draw(idx) {
  const norm = t => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const q = norm($('#q').value);
  const hay = v => norm([v.title, v.channel, v.topic, ...(v.tags || []), v.summary].join(' '));
  const vids = idx.videos.filter(v => !q || q.split(' ').every(w => hay(v).includes(w)));
  if (!vids.length) { $('#list').innerHTML = `<p class="hint">${idx.videos.length ? 'Sin resultados.' : 'Aún no hay vídeos guardados.'}</p>`; return; }
  const groups = {};
  vids.forEach(v => (groups[v.topic] ||= []).push(v));
  $('#list').innerHTML = Object.keys(groups).sort().map(t => `<div class="topic-h">${esc(t)} · ${groups[t].length}</div>` +
    groups[t].map(v => `<div class="item" data-path="${esc(v.path)}"><b>${esc(v.title)}</b><small>${esc(v.channel)} · ${esc(v.saved)}</small><div>${(v.tags || []).map(x => `<span class="tag">${esc(x)}</span>`).join('')}</div></div>`).join('')).join('');
  document.querySelectorAll('.item').forEach(el => el.onclick = () => openDoc(el.dataset.path));
}
$('#q').addEventListener('input', () => draw(JSON.parse(localStorage.getItem('ytk-index') || '{"videos":[]}')));

// --- Detalle ---
function md(text) {
  const body = text.replace(/^---[\s\S]*?\n---\n/, '').trim();
  const inline = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
  return body.split(/\n{2,}/).map(block => {
    if (/^# /.test(block)) return `<h1>${inline(block.slice(2))}</h1>`;
    if (/^## /.test(block)) return `<h2>${inline(block.slice(3))}</h2>`;
    if (/^- /.test(block)) return `<ul>${block.split('\n').map(l => `<li>${inline(l.replace(/^- /, ''))}</li>`).join('')}</ul>`;
    return `<p>${inline(block).replace(/\n/g, '<br>')}</p>`;
  }).join('');
}
let currentPath = '';
async function openDoc(path) {
  currentPath = path; show('doc');
  const c = cfg();
  $('#doc-gh').href = `https://github.com/${c.repo}/blob/${c.branch}/${path}`;
  $('#doc').innerHTML = '<p class="hint">Cargando…</p>';
  try { const f = await getFile(path); $('#doc').innerHTML = f ? md(f.text) : '<p class="status err">No encontrado.</p>'; }
  catch (e) { $('#doc').innerHTML = `<p class="status err">${esc(e.message)}</p>`; }
}
$('#btn-back').onclick = () => show('lib');
$('#doc-copy').onclick = async () => {
  const txt = `Lee el archivo ${currentPath} del repo de GitHub ${cfg().repo}`;
  try { await navigator.clipboard.writeText(txt); $('#doc-copy').textContent = '✓ Copiado'; } catch { prompt('Copia esto:', txt); }
  setTimeout(() => $('#doc-copy').textContent = 'Copiar ruta para Claude', 2000);
};

// --- Ajustes ---
const FIELDS = { gemini: '#s-gemini', model: '#s-model', gh: '#s-gh', repo: '#s-repo', branch: '#s-branch' };
function fillSettings() { const c = cfg(); for (const [k, s] of Object.entries(FIELDS)) $(s).value = c[k] || ''; }
$('#btn-set').onclick = async () => {
  const c = {};
  for (const [k, s] of Object.entries(FIELDS)) { const v = $(s).value.trim(); if (v && v !== DEFAULTS[k]) c[k] = v; }
  localStorage.setItem('ytk', JSON.stringify(c));
  const st = $('#set-status');
  status(st, 'Comprobando acceso a GitHub…');
  try {
    const r = await gh('');
    if (!r) throw new Error('No encuentro el repo (revisa el nombre o los permisos del token).');
    if (r.permissions && !r.permissions.push) throw new Error('El token no tiene permiso de escritura.');
    status(st, `✓ Ajustes guardados. Repo ${r.full_name} accesible.`, 'ok');
    loadIndex().then(fillTopics).catch(() => {});
  } catch (e) { status(st, `Ajustes guardados, pero: ${e.message}`, 'err'); }
};

// ---------- arranque ----------
const p = new URLSearchParams(location.search);
const shared = [p.get('url'), p.get('text'), p.get('title')].find(videoId);
if (shared) {
  $('#url').value = `https://www.youtube.com/watch?v=${videoId(shared)}`;
  history.replaceState(null, '', location.pathname);
  updatePreview();
  setTimeout(() => $('#topic').focus(), 300);
}
fillTopics();
if (!ready() && !shared) show('set');
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
