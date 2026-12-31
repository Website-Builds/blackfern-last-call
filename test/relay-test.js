// End-to-end test: starts the server in mock mode and plays Twilio's side of ConversationRelay.
// Checks the TwiML, auth, a winning call, a call that walks into the creature, and interrupts.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import WebSocket from 'ws';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 8899, KEY = 'test-relay-key';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg) => { console.log((ok ? '  ok   ' : '  FAIL ') + msg); if (!ok) failures++; };

const srv = spawn(process.execPath, ['server.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), NPC_MODE: 'mock', RELAY_KEY: KEY, STAG_GRACE_SECONDS: '600', STAG_START: 'hollow', TWILIO_AUTH_TOKEN: '', PUBLIC_HOST: 'example.test' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let srvLog = ''; srv.stdout.on('data', (d) => (srvLog += d)); srv.stderr.on('data', (d) => (srvLog += d));

function call(params = { key: KEY }) {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/relay`, { headers: { 'x-forwarded-for': '203.0.113.9' } }); // look like Twilio, not localhost
  const said = []; let cur = '', ended = null, closed = null;
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.type === 'text') { cur += m.token; if (m.last) { said.push(cur.trim()); cur = ''; } }
    if (m.type === 'end') ended = JSON.parse(m.handoffData);
  });
  ws.on('close', (code) => (closed = code));
  const open = new Promise((r) => ws.on('open', r));
  return {
    ws, said, get ended() { return ended; }, get closed() { return closed; },
    async setup() { await open; ws.send(JSON.stringify({ type: 'setup', sessionId: 'VX1', callSid: 'CA' + Math.random().toString(16).slice(2), from: '+15550001234', to: '+15550009999', customParameters: params })); await sleep(150); },
    async say(text, wait = 5000) { const n = said.length; ws.send(JSON.stringify({ type: 'prompt', voicePrompt: text, lang: 'en-US', last: true })); for (let i = 0; i < wait / 50 && said.length === n; i++) await sleep(50); return said[said.length - 1]; },
  };
}

try {
  for (let i = 0; i < 40 && !srvLog.includes('Last Call on'); i++) await sleep(100);
  check(srvLog.includes('brain: mock'), 'server started in mock mode');

  // TwiML
  const tw = await fetch(`http://127.0.0.1:${PORT}/voice`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'CallSid=CA1&From=%2B15550001234' }).then((r) => r.text());
  check(/<Connect><ConversationRelay url="wss:\/\/example\.test\/relay"/.test(tw), 'TwiML connects to wss://PUBLIC_HOST/relay');
  check(tw.includes(`<Parameter name="key" value="${KEY}"/>`) && tw.includes('welcomeGreeting="Hello?'), 'TwiML carries relay key + welcome greeting');

  // auth
  const bad = call({ key: 'nope' }); await bad.setup(); await sleep(200);
  check(bad.closed === 1008, 'relay rejects a socket without the key');

  // winning route: camp -> creek -> footbridge -> gravel -> gate -> tower
  const win = call(); await win.setup();
  let r = await win.say('Head toward the sound of running water');
  check(/creek/i.test(r), `moved to creek: "${r}"`);
  r = await win.say('go downstream to the wooden bridge');
  check(/footbridge|bridge/i.test(r), `moved to footbridge: "${r.slice(0, 80)}"`);
  r = await win.say('take the gravel path past the sign');
  check(/gravel/i.test(r), `moved to gravel road: "${r.slice(0, 80)}"`);
  r = await win.say('follow the tire tracks');
  check(/gate/i.test(r), `moved to gate: "${r.slice(0, 80)}"`);
  r = await win.say('climb over the gate to the tower');
  check(/tower/i.test(r), `reached tower: "${r}"`);
  for (let i = 0; i < 80 && !win.ended; i++) await sleep(100);
  check(win.ended?.outcome === 'won', `call ended with handoffData outcome=won (${JSON.stringify(win.ended)})`);

  // losing route: walk into the creature's lair
  const lose = call(); await lose.setup();
  r = await lose.say('go through the dark gap between the pines');
  for (let i = 0; i < 80 && !lose.ended; i++) await sleep(100);
  check(lose.ended?.outcome === 'caught', `walking into the creature gets you caught (${JSON.stringify(lose.ended)})`);

  // nonsense + hide in the open + interrupt
  const misc = call(); await misc.setup();
  r = await misc.say('what is the capital of France');
  check(/can see/i.test(r), `unknown instruction -> describes surroundings: "${r.slice(0, 70)}"`);
  r = await misc.say('hide!');
  check(/nowhere to hide/i.test(r), `can't hide at open camp: "${r}"`);
  misc.ws.send(JSON.stringify({ type: 'interrupt', utteranceUntilInterrupt: "There's nowhere", durationUntilInterruptMs: 400 }));
  r = await misc.say('follow the orange ribbons');
  check(/ribbon/i.test(r), `still works after interrupt: "${r.slice(0, 60)}"`);
  r = await misc.say('crawl into the hollow log and hide');
  check(/hiding/i.test(r), `hides at ribbon trail: "${r}"`);
  misc.ws.close(); await sleep(300);
  check(/session closed: hangup/.test(srvLog), 'hang-up closes the session');

  // tracker feed
  const live = new WebSocket(`ws://127.0.0.1:${PORT}/live`);
  const first = await new Promise((res) => live.once('message', (d) => res(JSON.parse(d))));
  check(first.type === 'map' && Object.keys(first.map).length === 15, 'tracker feed sends the map');
  live.close();
} catch (e) {
  console.error(e); failures++;
} finally {
  srv.kill();
}
if (failures) { console.log(`\n${failures} failure(s)\n--- server log ---\n${srvLog}`); process.exit(1); }
console.log('\nall relay tests passed');
