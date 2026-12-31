// Ranger tracker + browser call simulator.
const $ = (id) => document.getElementById(id);
const wsBase = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host;
let MAP = null, BATT_SECONDS = 420, call = null; // call = { id, state, transcript }
const OUT = {
  won: ['SHE MADE IT', 'Wren reached the fire tower.'],
  caught: ['SIGNAL LOST', 'The creature found her.'],
  battery: ['BATTERY DEAD', 'The line went silent.'],
  hungup: ['CALL DROPPED', 'You hung up on her.'],
};

// ---------- tracker feed ----------
function connectLive() {
  const ws = new WebSocket(wsBase + '/live');
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.type === 'map') { MAP = m.map; BATT_SECONDS = m.batterySeconds; if (m.phone) $('phone').textContent = m.phone; }
    else if (m.type === 'call') { call = { id: m.id, state: m.state, transcript: m.transcript }; $('log').innerHTML = ''; m.transcript.forEach(addLine); $('overlay').classList.add('hidden'); }
    else if (!call || m.id !== call.id) return;
    else if (m.type === 'state') call.state = m.state;
    else if (m.type === 'line') addLine(m.line);
    else if (m.type === 'end') { call.state.outcome = m.outcome; }
    renderHud();
  };
  ws.onclose = () => setTimeout(connectLive, 1500);
}

function addLine(l) {
  const d = document.createElement('div');
  d.className = 'line ' + l.role;
  d.innerHTML = `<span class="who">${l.role === 'wren' ? 'WREN' : 'YOU'} · ${fmt(l.t)}</span>`;
  d.appendChild(document.createTextNode(l.text));
  $('log').appendChild(d);
  $('log').scrollTop = 1e9;
}
const fmt = (s) => String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(Math.floor(s % 60)).padStart(2, '0');

function renderHud() {
  const st = call?.state;
  const live = st && !st.outcome;
  $('status').textContent = !st ? 'NO ACTIVE CALL' : live ? `● LIVE — ${st.hidden ? 'HIDING' : 'MOVING'}` : 'CALL ENDED';
  $('status').classList.toggle('live', !!live);
  $('clock').textContent = fmt(st?.elapsed || 0);
  const b = st ? st.battery : 0;
  $('batt').style.width = b + '%';
  $('batt').style.background = b <= 20 ? 'var(--red)' : b <= 40 ? 'var(--amber)' : 'var(--ink)';
  $('battPct').textContent = st ? b + '%' : '--%';
  if (st?.outcome && OUT[st.outcome]) {
    const [t, sub] = OUT[st.outcome];
    $('ovTitle').textContent = t; $('ovTitle').className = 'ovtitle ' + (st.outcome === 'won' ? 'won' : 'lost');
    $('ovSub').textContent = `${sub}  ${fmt(st.elapsed)} on the line · ${st.moves} moves`;
    $('overlay').classList.remove('hidden');
  }
}

// ---------- map ----------
const cv = $('map'), ctx = cv.getContext('2d');
const LABEL_BELOW = new Set(['overlook', 'gate', 'footbridge']);
function draw(now) {
  requestAnimationFrame(draw);
  const dpr = devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
  if (cv.width !== W * dpr || cv.height !== H * dpr) { cv.width = W * dpr; cv.height = H * dpr; }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  // grid
  ctx.strokeStyle = 'rgba(80,140,100,.08)'; ctx.lineWidth = 1;
  for (let x = 0; x < W; x += 40) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
  for (let y = 0; y < H; y += 40) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  if (!MAP) return;
  const pad = 70, P = (n) => [pad + n.x * (W - pad * 2), pad * 0.7 + n.y * (H - pad * 1.7)];
  // trails
  ctx.strokeStyle = 'rgba(184,245,196,.22)'; ctx.setLineDash([4, 6]); ctx.lineWidth = 1.5;
  for (const [id, n] of Object.entries(MAP)) for (const to of n.exits) if (id < to || to === 'tower') {
    const [a, b] = [P(n), P(MAP[to])]; ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.stroke();
  }
  ctx.setLineDash([]);
  const st = call?.state;
  // where she has been
  if (st?.trail?.length > 1) {
    ctx.strokeStyle = 'rgba(184,245,196,.75)'; ctx.lineWidth = 2.5; ctx.beginPath();
    st.trail.forEach((id, i) => { const p = P(MAP[id]); i ? ctx.lineTo(...p) : ctx.moveTo(...p); }); ctx.stroke();
  }
  // nodes
  ctx.font = '12px ui-monospace, Menlo, monospace'; ctx.textAlign = 'center';
  for (const [id, n] of Object.entries(MAP)) {
    const [x, y] = P(n);
    ctx.beginPath(); ctx.arc(x, y, n.safe ? 9 : 6, 0, 7);
    if (n.safe) { ctx.fillStyle = Math.sin(now / 300) > 0 ? '#ff3b30' : '#5a1512'; ctx.fill(); }
    else { ctx.fillStyle = '#050806'; ctx.fill(); ctx.strokeStyle = n.cover ? '#b8f5c4' : '#4c7a57'; ctx.lineWidth = n.cover ? 2 : 1; ctx.stroke(); }
    ctx.fillStyle = n.safe ? '#ffb4ae' : '#6f9e7a';
    ctx.fillText(n.name.toUpperCase(), x, LABEL_BELOW.has(id) ? y + 22 : y - 14);
  }
  if (!st) return;
  // motion blip
  if (st.stag && MAP[st.stag]) {
    const [x, y] = P(MAP[st.stag]); const r = 10 + ((now / 25) % 30);
    ctx.strokeStyle = `rgba(255,176,46,${1 - (r - 10) / 30})`; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.stroke();
    ctx.fillStyle = '#ffb02e'; ctx.beginPath(); ctx.arc(x, y, 5, 0, 7); ctx.fill();
  }
  // Wren
  const [x, y] = P(MAP[st.hiker]);
  const pulse = 8 + Math.sin(now / 200) * 3;
  ctx.fillStyle = st.hidden ? 'rgba(184,245,196,.35)' : '#b8f5c4';
  ctx.shadowColor = '#b8f5c4'; ctx.shadowBlur = 16;
  ctx.beginPath(); ctx.arc(x, y, pulse, 0, 7); ctx.fill(); ctx.shadowBlur = 0;
  ctx.fillStyle = '#b8f5c4'; ctx.fillText(st.hidden ? 'WREN (HIDING)' : 'WREN', x, y + 26);
}
requestAnimationFrame(draw);

// ---------- browser call simulator (speaks the ConversationRelay protocol) ----------
let sim = null;
async function initSim() {
  const cfg = await fetch('config.json').then((r) => r.json()).catch(() => ({}));
  if (cfg.phone) $('phone').textContent = cfg.phone;
  if (!cfg.simulator) return;
  $('sim').classList.remove('hidden');
  if (cfg.needsCode) $('code').classList.remove('hidden');
  $('callBtn').onclick = () => (sim ? hangUp() : startCall());
  $('say').onsubmit = (e) => { e.preventDefault(); const t = $('sayText').value.trim(); if (t) { userSaid(t); $('sayText').value = ''; } };
}

function startCall() {
  const ws = new WebSocket(wsBase + '/relay');
  sim = { ws, buf: '', speaking: false, spokenSoFar: '', rec: null };
  ws.onopen = () => ws.send(JSON.stringify({ type: 'setup', sessionId: 'sim', customParameters: { sim: '1', key: $('code').value.trim() } }));
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.type === 'text') { sim.buf += m.token; flushSpeech(m.last); }
    if (m.type === 'end') { const wait = () => (speechSynthesis.speaking ? setTimeout(wait, 300) : hangUp()); wait(); }
  };
  ws.onclose = (e) => { if (e.code === 1008) $('micNote').textContent = 'Rejected: wrong or missing demo code.'; if (e.code === 1013) $('micNote').textContent = 'All lines busy, try again.'; if (sim?.ws === ws) hangUp(); };
  $('callBtn').textContent = '✕ Hang up'; $('callBtn').classList.add('hang');
  $('say').classList.remove('hidden');
  startMic();
}

function hangUp() {
  if (!sim) return;
  const s = sim; sim = null;
  try { s.rec && s.rec.abort(); } catch {}
  speechSynthesis.cancel();
  if (s.ws.readyState <= 1) s.ws.close();
  $('callBtn').textContent = '📞 Start call'; $('callBtn').classList.remove('hang');
  $('say').classList.add('hidden');
}

// speak complete sentences as they stream in
function flushSpeech(last) {
  const parts = sim.buf.split(/(?<=[.!?…—])\s+/);
  sim.buf = last ? '' : parts.pop();
  for (const p of (last ? parts : parts)) if (p.trim()) speak(p.trim());
}
function speak(text) {
  const u = new SpeechSynthesisUtterance(text);
  const v = speechSynthesis.getVoices().find((v) => /Samantha|Karen|Moira|Tessa|Google US English|Female/i.test(v.name));
  if (v) u.voice = v;
  u.rate = 1.08; u.pitch = 1.05;
  u.onstart = () => { sim && (sim.speaking = true); };
  u.onend = () => { if (sim) { sim.spokenSoFar += text + ' '; if (!speechSynthesis.pending) { sim.speaking = false; sim.spokenSoFar = ''; } } };
  speechSynthesis.speak(u);
}

function userSaid(text) {
  if (!sim || sim.ws.readyState !== 1) return;
  if (speechSynthesis.speaking || speechSynthesis.pending) {   // barge-in, like a real phone call
    speechSynthesis.cancel();
    sim.ws.send(JSON.stringify({ type: 'interrupt', utteranceUntilInterrupt: sim.spokenSoFar.trim(), durationUntilInterruptMs: 0 }));
    sim.speaking = false; sim.spokenSoFar = ''; sim.buf = '';
  }
  sim.ws.send(JSON.stringify({ type: 'prompt', voicePrompt: text, lang: 'en-US', last: true }));
}

function startMic() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { $('micNote').textContent = 'No speech recognition in this browser. Type instead (Chrome supports talking).'; return; }
  const rec = new SR(); rec.continuous = true; rec.interimResults = false; rec.lang = 'en-US';
  rec.onresult = (e) => {
    const r = e.results[e.results.length - 1];
    if (!r.isFinal) return;
    // ignore what the mic hears while Wren is talking (speaker echo); typing still interrupts
    if (speechSynthesis.speaking) return;
    userSaid(r[0].transcript.trim());
  };
  rec.onend = () => { if (sim && sim.rec === rec) try { rec.start(); } catch {} };
  rec.onerror = (e) => { if (e.error === 'not-allowed') $('micNote').textContent = 'Mic blocked. Type instead.'; };
  sim.rec = rec;
  try { rec.start(); $('micNote').textContent = 'Mic on. Talk to her (headphones help). Or type.'; } catch {}
}

connectLive();
initSim();
