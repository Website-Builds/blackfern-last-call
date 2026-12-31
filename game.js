// Blackfern: Last Call — world + rules. The server owns the truth; the NPC only
// ever sees what this file tells it, so the model can't teleport, cheat or skip.

export const MAP = {
  camp: {
    name: 'Collapsed Camp', x: 0.18, y: 0.62, cover: false,
    see: 'a torn tent, a dead campfire still smoking, my pack ripped open',
    exits: { creek: 'toward the sound of running water', ribbons: 'the orange ribbons tied on the trees', hollow: 'a dark gap between the pines' },
  },
  creek: {
    name: 'Creek Bend', x: 0.34, y: 0.78, cover: false,
    see: 'a shallow creek over flat stones, and downstream there is some kind of wooden bridge',
    exits: { camp: 'back to the camp', footbridge: 'downstream to the wooden bridge', beaver_dam: 'upstream along the muddy bank' },
  },
  ribbons: {
    name: 'Ribbon Trail', x: 0.30, y: 0.40, cover: true,
    see: 'orange trail ribbons, but some of them are cut. There is a big hollow log here I could crawl into',
    exits: { camp: 'back down to the camp', ridge: 'follow the ribbons uphill', ravine: 'a fallen log across a ravine' },
  },
  hollow: {
    name: 'The Hollow', x: 0.10, y: 0.30, cover: false, danger: true,
    see: 'a ring of white birch trees. Every trunk is scraped up high, like antlers. It smells like something died',
    exits: { camp: 'back through the pines to camp', beaver_dam: 'a narrow deer path' },
  },
  beaver_dam: {
    name: 'Beaver Dam', x: 0.24, y: 0.16, cover: true,
    see: 'a rotten beaver dam and a pond full of fog. There is a gap under the dam I could squeeze into',
    exits: { creek: 'down the muddy bank to the creek', hollow: 'the deer path into the birches', bog: 'a broken boardwalk across a bog' },
  },
  footbridge: {
    name: 'Footbridge', x: 0.52, y: 0.82, cover: false,
    see: 'an old wooden footbridge. There is a sign: TOWER, 2 MILES, with an arrow. Under the bridge there is a big drain pipe',
    exits: { creek: 'back upstream to the creek', gravel: 'the gravel path past the sign', culvert: 'down under the bridge into the drain pipe' },
  },
  culvert: {
    name: 'Drain Culvert', x: 0.50, y: 0.96, cover: true,
    see: 'inside a concrete drain pipe under the bridge. It is wet and pitch black, but nothing could see me in here',
    exits: { footbridge: 'climb back up to the bridge' },
  },
  ridge: {
    name: 'Windy Ridge', x: 0.48, y: 0.22, cover: false,
    see: 'a bare windy ridge. Way off I can see a tiny blinking red light above the trees',
    exits: { ribbons: 'back down the ribbon trail', gravel: 'slide down the loose rocks', overlook: 'a path along the cliff edge' },
  },
  overlook: {
    name: 'Cliff Overlook', x: 0.62, y: 0.08, cover: true,
    see: 'a rocky overlook. The red light is clearer, it looks like a tower. There is a crack in the rocks I could hide in',
    exits: { ridge: 'back along the cliff to the ridge' },
  },
  ravine: {
    name: 'Ravine', x: 0.44, y: 0.52, cover: false,
    see: 'a steep ravine, my shoes keep slipping. I can hear water below',
    exits: { ribbons: 'back across the log', gravel: 'climb out the far side' },
  },
  bog: {
    name: 'Blackwater Bog', x: 0.44, y: 0.06, cover: false, danger: true,
    see: 'a bog. Every step sinks. Things are floating in the water I really do not want to look at',
    exits: { beaver_dam: 'back over the boardwalk', fence: 'an old barbed wire fence line' },
  },
  fence: {
    name: 'Fence Line', x: 0.70, y: 0.24, cover: false,
    see: 'a rusted barbed wire fence with a NO TRESPASSING sign. It runs downhill',
    exits: { bog: 'back toward the bog', gate: 'follow the fence downhill' },
  },
  gravel: {
    name: 'Gravel Road', x: 0.66, y: 0.60, cover: false,
    see: 'a gravel road with old tire tracks. I can see the blinking red light over the trees now',
    exits: { footbridge: 'back to the footbridge', ridge: 'up the rock slide to the ridge', ravine: 'down into the ravine', gate: 'follow the tire tracks' },
  },
  gate: {
    name: 'Service Gate', x: 0.82, y: 0.46, cover: false,
    see: 'a rusted metal gate with a padlock. Right behind it there is a fire tower with a red light and a lit window',
    exits: { gravel: 'back along the tire tracks', fence: 'along the fence line uphill', tower: 'climb over the gate to the tower' },
  },
  tower: {
    name: 'Fire Tower', x: 0.94, y: 0.36, cover: true, safe: true,
    see: 'the fire tower. The door is open and the lights are on',
    exits: {},
  },
};

const START = 'camp', GOAL = 'tower';
const STAG_START = process.env.STAG_START || 'ravine';
export const BATTERY_SECONDS = Number(process.env.BATTERY_SECONDS) || 420;   // 7 minutes of phone battery
const STAG_STEP = Number(process.env.STAG_STEP_SECONDS) || 24;               // the stag moves every N seconds
const STAG_GRACE = Number(process.env.STAG_GRACE_SECONDS) || 40;             // ...after a grace period

function neighbors(id) { return Object.keys(MAP[id].exits); }
export function distance(a, b) {
  if (a === b) return 0;
  const seen = new Set([a]); let frontier = [a], d = 0;
  while (frontier.length) {
    d++; const next = [];
    for (const n of frontier) for (const m of neighbors(n)) {
      if (m === b) return d;
      if (!seen.has(m)) { seen.add(m); next.push(m); }
    }
    frontier = next;
  }
  return Infinity;
}
function stepToward(from, to) {
  let best = null, bd = Infinity;
  for (const n of neighbors(from)) { if (n === GOAL) continue; const d = distance(n, to); if (d < bd) { bd = d; best = n; } }
  return best || from;
}
const pick = (a) => a[Math.floor(Math.random() * a.length)];

export class Game {
  constructor(onEvent) {
    this.onEvent = onEvent;            // ({ kind, text }) => void — world events the NPC should react to
    this.hiker = START; this.stag = STAG_START; this.hidden = false;
    this.outcome = null;               // null | 'won' | 'caught' | 'battery'
    this.startedAt = Date.now(); this.lastStag = Date.now();
    this.moves = 0; this.trail = [START];
    this.warned = new Set();
    this.timer = setInterval(() => this.tick(), 1000);
  }
  stop() { clearInterval(this.timer); }
  get elapsed() { return (Date.now() - this.startedAt) / 1000; }
  get battery() { return Math.max(0, Math.round(100 * (1 - this.elapsed / BATTERY_SECONDS))); }
  get stagDistance() { return distance(this.hiker, this.stag); }

  tick() {
    if (this.outcome) return;
    const b = this.battery;
    if (b <= 0) return this.finish('battery', 'Your phone battery just died. Say ONE last broken sentence, then the line goes dead.');
    for (const level of [20, 10]) if (b <= level && !this.warned.has(level)) {
      this.warned.add(level);
      this.onEvent({ kind: 'battery', text: `Your phone is at ${b}% battery. Mention it, scared, in a few words.` });
    }
    if (this.elapsed < STAG_GRACE || (Date.now() - this.lastStag) / 1000 < STAG_STEP) return;
    this.lastStag = Date.now();
    this.moveStag();
  }

  moveStag() {
    const before = this.stagDistance;
    const hunting = Math.random() < (this.hidden ? 0.45 : 0.72);
    this.stag = hunting ? stepToward(this.stag, this.hiker) : pick(neighbors(this.stag).filter(n => n !== GOAL));
    const d = this.stagDistance;
    if (d === 0) {
      if (this.hidden && MAP[this.hiker].cover) {
        // it walks right past the hiding spot, then wanders off
        this.onEvent({ kind: 'passed', text: 'The creature is RIGHT next to your hiding spot. You hear it breathing, its antlers scrape the wood above you... then it walks away. Whisper what just happened, terrified.' });
        this.stag = pick(neighbors(this.hiker).filter(n => n !== GOAL));
        this.lastStag = Date.now() + 8000;   // a little breathing room
        return;
      }
      return this.finish('caught', 'The creature found you. It is right in front of you. Say ONE short terrified last sentence (no more than 8 words). The call ends.');
    }
    if (d === 1 && before !== 1) this.onEvent({ kind: 'near', text: 'Something huge is moving in the trees RIGHT next to you — heavy hooves, antlers cracking branches. Tell the caller in a panicked whisper and ask what to do.' });
    else if (d === 2 && before > 2) this.onEvent({ kind: 'far', text: 'You hear a long, low bellow somewhere off in the woods. It is not close yet, but it is coming. Mention it, uneasy.' });
  }

  finish(outcome, text) {
    if (this.outcome) return;
    this.outcome = outcome;
    this.stop();
    this.onEvent({ kind: 'outcome', outcome, text });
  }

  // ---- tool actions the NPC can take ----
  move(exitId) {
    if (this.outcome) return { ok: false, result: 'The call is over.' };
    const here = MAP[this.hiker];
    if (!here.exits[exitId]) {
      return { ok: false, result: `"${exitId}" is not a way out of here. Valid exits: ${Object.entries(here.exits).map(([id, d]) => `${id} (${d})`).join('; ')}.` };
    }
    this.hiker = exitId; this.hidden = false; this.moves++; this.trail.push(exitId);
    if (exitId === GOAL) {
      this.finish('won', 'You made it into the fire tower and slammed the door. You are safe. Thank the caller, crying with relief, in one or two sentences.');
      return { ok: true, result: 'You reached the fire tower. You are safe.' };
    }
    if (this.hiker === this.stag) {
      this.finish('caught', 'You walked straight into the creature. Say ONE short terrified last sentence (no more than 8 words).');
      return { ok: true, result: 'The creature is HERE.' };
    }
    return { ok: true, result: this.scene() };
  }
  hide() {
    if (this.outcome) return { ok: false, result: 'The call is over.' };
    if (!MAP[this.hiker].cover) return { ok: false, result: 'There is nowhere to hide here. You are out in the open.' };
    this.hidden = true;
    return { ok: true, result: 'You are hidden and keeping very still. Whisper from now on.' };
  }
  look() { return { ok: true, result: this.scene() }; }

  scene() {
    const n = MAP[this.hiker];
    const exits = Object.entries(n.exits).map(([id, d]) => `${id} = ${d}`).join('; ');
    return `You are at the ${n.name}. You see ${n.see}. Ways you can go: ${exits || 'none'}.`;
  }
  sounds() {
    const d = this.stagDistance;
    return d <= 1 ? 'something huge is moving right next to you' : d === 2 ? 'a low bellow somewhere off in the woods' : 'just wind and dripping trees';
  }
  stateNote() {
    return `STATE (only you can see this; never read it out): ${this.scene()} Hidden: ${this.hidden ? 'yes' : 'no'}. You hear: ${this.sounds()}. Phone battery: ${this.battery}%.`;
  }
  snapshot() {
    const d = this.stagDistance;
    return {
      hiker: this.hiker, trail: this.trail, hidden: this.hidden,
      stag: d <= 2 || this.outcome ? this.stag : null,     // the ranger map only picks up motion nearby
      stagDistance: Number.isFinite(d) ? d : null,
      battery: this.battery, elapsed: Math.round(this.elapsed), outcome: this.outcome, moves: this.moves,
    };
  }
}

// sanity: exits must be two-way (except the one-way tower)
for (const [id, n] of Object.entries(MAP)) for (const to of Object.keys(n.exits)) {
  if (to !== GOAL && !MAP[to].exits[id]) throw new Error(`map exit ${id} -> ${to} is one-way`);
}
