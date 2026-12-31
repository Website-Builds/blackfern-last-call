// Blackfern: Last Call — voice server.
//   POST /voice   Twilio webhook for the phone number. Returns TwiML that connects the call
//                 to ConversationRelay (Twilio does speech-to-text and text-to-speech).
//   WS   /relay   ConversationRelay socket: caller speech in, Wren's words out. The browser
//                 call simulator speaks the same protocol.
//   WS   /live    Ranger tracker feed: map, live position, transcript.
//   GET  /        The ranger tracker page (public/).
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Game, MAP, BATTERY_SECONDS } from './game.js';
import { createClaudeBrain, createMockBrain, GREETING } from './npc.js';

const PORT = Number(process.env.PORT) || 8080;
const NPC_MODE = process.env.NPC_MODE || 'claude';
const MAX_SESSIONS = Number(process.env.MAX_SESSIONS) || 3;
const RELAY_KEY = process.env.RELAY_KEY || crypto.randomBytes(18).toString('hex'); // proves a relay socket came from our own TwiML
const DEMO_CODE = process.env.DEMO_CODE || '';          // lets non-local browsers use the call simulator
const TWILIO_AUTH_TOKEN = process.env.TWILIO_AUTH_TOKEN || '';
const PHONE_NUMBER = process.env.PHONE_NUMBER || '';
const IDLE_NUDGE_SECONDS = Number(process.env.IDLE_NUDGE_SECONDS) || 16;
const ROOT = path.dirname(fileURLToPath(import.meta.url));

// ---------- helpers ----------
const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const speechSeconds = (text) => 1.2 + text.split(/\s+/).length / 2.6;
const isLocal = (req) => {
  const a = req.socket.remoteAddress || '';
  const proxied = req.headers['x-forwarded-for'] || req.headers['cf-connecting-ip'] || req.headers['x-real-ip'];
  return !proxied && (a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1');
};
const publicHost = (req) => process.env.PUBLIC_HOST || req.headers['x-forwarded-host'] || req.headers.host;

function twilioSignatureOk(req, params) {
  if (!TWILIO_AUTH_TOKEN) return true;           // validation off until the token is configured
  const url = `https://${publicHost(req)}${req.url}`;
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join('');
  const expected = crypto.createHmac('sha1', TWILIO_AUTH_TOKEN).update(data).digest('base64');
  const got = String(req.headers['x-twilio-signature'] || '');
  return got.length === expected.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(expected));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let b = '';
    req.on('data', (c) => { b += c; if (b.length > 1e5) req.destroy(); });
    req.on('end', () => resolve(b)); req.on('error', reject);
  });
}

// ---------- HTTP ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/voice') {
    const params = Object.fromEntries(new URLSearchParams(req.method === 'POST' ? await readBody(req) : url.search));
    if (!twilioSignatureOk(req, params)) { res.writeHead(403); return res.end('bad signature'); }
    const busy = sessions.size >= MAX_SESSIONS;
    const voice = process.env.TTS_VOICE ? ` voice="${xml(process.env.TTS_VOICE)}"` : '';
    const provider = process.env.TTS_PROVIDER ? ` ttsProvider="${xml(process.env.TTS_PROVIDER)}"` : '';
    const twiml = busy
      ? `<?xml version="1.0" encoding="UTF-8"?><Response><Say>All the lines into Blackfern are busy. Try again in a minute.</Say></Response>`
      : `<?xml version="1.0" encoding="UTF-8"?><Response><Connect><ConversationRelay url="wss://${xml(publicHost(req))}/relay" welcomeGreeting="${xml(GREETING)}"${provider}${voice}><Parameter name="key" value="${xml(RELAY_KEY)}"/></ConversationRelay></Connect></Response>`;
    res.writeHead(200, { 'Content-Type': 'text/xml' });
    return res.end(twiml);
  }
  if (url.pathname === '/config.json') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ phone: PHONE_NUMBER, simulator: isLocal(req) || !!DEMO_CODE, needsCode: !isLocal(req) && !!DEMO_CODE, mode: NPC_MODE }));
  }
  if (url.pathname === '/health') { res.writeHead(200); return res.end('ok'); }
  // static
  const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
  const file = path.join(ROOT, 'public', rel);
  if (!file.startsWith(path.join(ROOT, 'public') + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
});

// ---------- tracker feed ----------
const liveWss = new WebSocketServer({ noServer: true });
const mapForClient = Object.fromEntries(Object.entries(MAP).map(([id, n]) => [id, { name: n.name, x: n.x, y: n.y, cover: n.cover, danger: !!n.danger, safe: !!n.safe, exits: Object.keys(n.exits) }]));
function broadcast(msg) {
  const s = JSON.stringify(msg);
  for (const c of liveWss.clients) if (c.readyState === 1) c.send(s);
}
liveWss.on('connection', (ws) => {
  ws.send(JSON.stringify({ type: 'map', map: mapForClient, batterySeconds: BATTERY_SECONDS, phone: PHONE_NUMBER }));
  for (const s of sessions.values()) ws.send(JSON.stringify({ type: 'call', id: s.id, caller: s.caller, state: s.game.snapshot(), transcript: s.transcript }));
});

// ---------- relay (one per phone call) ----------
const relayWss = new WebSocketServer({ noServer: true });
const sessions = new Map();

relayWss.on('connection', (ws, req) => {
  const local = isLocal(req);
  let s = null;

  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (!s) {
      if (m.type !== 'setup') return ws.close(1008, 'setup first');
      const key = m.customParameters?.key || '';
      const ok = key === RELAY_KEY || (local && m.customParameters?.sim === '1') || (DEMO_CODE && key === DEMO_CODE);
      if (!ok) { log('relay rejected: bad key'); return ws.close(1008, 'unauthorized'); }
      if (sessions.size >= MAX_SESSIONS) return ws.close(1013, 'busy');
      s = startSession(ws, m);
      return;
    }
    s.onMessage(m);
  });
  ws.on('close', () => s && s.close('hangup'));
  ws.on('error', () => s && s.close('error'));
});

function startSession(ws, setup) {
  const id = setup.callSid || setup.sessionId || 'sim-' + crypto.randomBytes(4).toString('hex');
  const sim = setup.customParameters?.sim === '1';
  const from = String(setup.from || '');
  const caller = sim ? 'browser' : (from.length > 4 ? '•••' + from.slice(-4) : 'caller');   // never publish full numbers
  const s = {
    id, caller, transcript: [], busy: false, turnId: 0, spoken: '', queuedPrompt: '', pending: [],
    cutOff: '', ended: false, lastActivity: Date.now(), inTool: false, toolEvents: [], endTimer: null,
  };
  const send = (msg) => { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); };
  const say = (role, text) => {
    const line = { role, text, t: Math.round(s.game.elapsed) };
    s.transcript.push(line);
    broadcast({ type: 'line', id, line });
  };

  s.game = new Game((ev) => {
    log(id.slice(-6), 'event', ev.kind, ev.outcome || '');
    if (s.inTool) { s.toolEvents.push(ev); return; }          // the NPC will hear it in the tool result
    s.pending.push(ev);
    if (ev.kind === 'outcome' && s.busy) interruptTurn();    // the world overrides whatever Wren was saying
    pump();
  });
  s.brain = NPC_MODE === 'mock' ? createMockBrain(() => s.game) : createClaudeBrain();

  function runTool(name, input) {
    s.inTool = true;
    let r;
    try {
      r = name === 'move' ? s.game.move(input.exit) : name === 'hide' ? s.game.hide() : name === 'look' ? s.game.look() : { ok: false, result: `Unknown tool ${name}` };
    } finally { s.inTool = false; }
    const evs = s.toolEvents.splice(0);
    if (evs.length) r = { ...r, result: r.result + ' ' + evs.map((e) => 'EVENT: ' + e.text).join(' ') };
    log(id.slice(-6), 'tool', name, JSON.stringify(input), r.ok ? 'ok' : 'refused');
    broadcast({ type: 'state', id, state: s.game.snapshot(), action: { name, input, ok: r.ok } });
    return r;
  }

  function interruptTurn(heard) {
    if (!s.busy) return;
    s.turnId++;                                // drop any tokens still arriving from the old turn
    s.brain.interrupt(heard ?? s.spoken);
  }

  async function runTurn(userText, extraNotes) {
    s.busy = true; s.spoken = '';
    const myTurn = ++s.turnId;
    const notes = [];
    if (s.cutOff) { notes.push(`(The caller talked over you. They only heard you say: "${s.cutOff}")`); s.cutOff = ''; }
    notes.push(...extraNotes);
    if (!s.game.outcome) notes.push(s.game.stateNote());
    try {
      await s.brain.turn({
        userText,
        systemNote: notes.join('\n'),
        runTool,
        onToken: (t) => { if (myTurn !== s.turnId) return; s.spoken += t; send({ type: 'text', token: t, last: false }); },
      });
    } catch (err) {
      log(id.slice(-6), 'brain error:', err?.status || '', err?.message || err);
      if (myTurn === s.turnId) {
        const fallback = " Hello? You're breaking up, I can't hear you. Say that again?";
        s.spoken += fallback; send({ type: 'text', token: fallback, last: false });
      }
    }
    const finished = myTurn === s.turnId;
    if (s.spoken.trim()) {
      say('wren', s.spoken.trim() + (finished ? '' : '—'));
      if (finished) send({ type: 'text', token: '', last: true });
    }
    s.busy = false;
    s.lastActivity = Date.now();
    if (s.game.outcome && finished && !s.pending.length) return scheduleEnd(speechSeconds(s.spoken));
    pump();
  }

  // decide what Wren does next
  function pump() {
    if (s.busy || s.ended) return;
    if (s.queuedPrompt) {
      const text = s.queuedPrompt; s.queuedPrompt = '';
      const evs = s.pending.splice(0);
      return runTurn(text, evs.map((e) => 'EVENT: ' + e.text));
    }
    if (s.pending.length) {
      const evs = s.pending.splice(0);
      return runTurn('(silence on the line)', evs.map((e) => 'EVENT: ' + e.text));
    }
  }

  function scheduleEnd(seconds) {
    if (s.endTimer) return;
    broadcast({ type: 'state', id, state: s.game.snapshot() });
    s.endTimer = setTimeout(() => {
      send({ type: 'end', handoffData: JSON.stringify({ outcome: s.game.outcome, seconds: Math.round(s.game.elapsed), moves: s.game.moves }) });
      s.close('ended');
      setTimeout(() => ws.readyState === 1 && ws.close(), 1500);
    }, Math.min(12, seconds + 1.5) * 1000);
  }

  // the caller went quiet: Wren fills the silence (but not forever)
  s.idleTimer = setInterval(() => {
    if (s.busy || s.ended || s.game.outcome) return;
    if ((Date.now() - s.lastActivity) / 1000 < IDLE_NUDGE_SECONDS) return;
    s.lastActivity = Date.now();
    s.pending.push({ kind: 'idle', text: 'The caller has been silent for a while. Check they are still there, or describe a sound, in one short line.' });
    pump();
  }, 1000);
  s.stateTimer = setInterval(() => broadcast({ type: 'state', id, state: s.game.snapshot() }), 1000);

  s.onMessage = (m) => {
    if (s.ended) return;
    switch (m.type) {
      case 'prompt': {
        const text = String(m.voicePrompt || '').slice(0, 500).trim();
        if (!text || s.game.outcome) return;
        s.lastActivity = Date.now();
        say('caller', text);
        s.queuedPrompt = s.queuedPrompt ? s.queuedPrompt + ' ' + text : text;
        if (s.busy) interruptTurn(s.spoken);     // they spoke while Wren was still thinking: answer the new words
        pump();
        break;
      }
      case 'interrupt': {
        const heard = String(m.utteranceUntilInterrupt || '');
        if (s.busy) interruptTurn(heard);        // still generating: stop it
        else if (heard) s.cutOff = heard;        // finished generating but TTS was cut: tell the NPC next turn
        break;
      }
      case 'dtmf': break;
      case 'error': log(id.slice(-6), 'relay error', m.description || ''); break;
      default: break;
    }
  };

  s.close = (why) => {
    if (s.ended) return;
    s.ended = true;
    clearInterval(s.idleTimer); clearInterval(s.stateTimer); clearTimeout(s.endTimer);
    s.game.stop();
    if (s.busy) interruptTurn('');
    if (!s.game.outcome) s.game.outcome = 'hungup';
    broadcast({ type: 'state', id, state: s.game.snapshot() });
    broadcast({ type: 'end', id, outcome: s.game.outcome });
    sessions.delete(id);
    log(id.slice(-6), 'session closed:', why, s.game.outcome);
  };

  sessions.set(id, s);
  log(id.slice(-6), 'call started', sim ? '(browser simulator)' : `(${caller})`, 'brain:', s.brain.kind, s.brain.model);
  say('wren', GREETING);
  if (sim) send({ type: 'text', token: GREETING, last: true });   // Twilio speaks the welcomeGreeting itself
  broadcast({ type: 'call', id, caller, state: s.game.snapshot(), transcript: s.transcript });
  return s;
}

server.on('upgrade', (req, socket, head) => {
  const { pathname } = new URL(req.url, 'http://x');
  const target = pathname === '/relay' ? relayWss : pathname === '/live' ? liveWss : null;
  if (!target) return socket.destroy();
  target.handleUpgrade(req, socket, head, (ws) => target.emit('connection', ws, req));
});

server.listen(PORT, () => {
  log(`Blackfern: Last Call on http://localhost:${PORT}  (brain: ${NPC_MODE})`);
  if (!process.env.PUBLIC_HOST) log('PUBLIC_HOST not set: TwiML will use the Host header of each webhook request');
  if (!TWILIO_AUTH_TOKEN) log('TWILIO_AUTH_TOKEN not set: webhook signatures are NOT being checked');
});
