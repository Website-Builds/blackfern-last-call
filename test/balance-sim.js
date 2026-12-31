// Balance check: bot callers of different skill play 3000 runs each on a simulated clock.
// node test/balance-sim.js   (try STAG_START / STAG_GRACE_SECONDS / STAG_STEP_SECONDS env vars)
let now = 0; Date.now = () => now;
const { Game, MAP, distance } = await import('../game.js');
function play(spm, smart, wrong) {
  const g = new Game(() => {}); g.stop();
  let next = spm * (0.6 + Math.random() * 0.8);
  for (let t = 0; t < 600 && !g.outcome; t++) {
    now += 1000; g.tick(); if (g.outcome) break;
    if (t + 1 < next) continue;
    next = t + 1 + spm * (0.6 + Math.random() * 0.8);
    if (smart && g.stagDistance <= 1 && MAP[g.hiker].cover && !g.hidden) { g.hide(); continue; }
    if (smart && g.hidden && g.stagDistance <= 1) continue;
    const opts = Object.keys(MAP[g.hiker].exits);
    if (Math.random() < wrong) { g.move(opts[Math.floor(Math.random() * opts.length)]); continue; }
    const ranked = opts.map(o => [o, distance(o, 'tower') + (smart && o === g.stag ? 99 : 0) + (smart && distance(o, g.stag) <= 0 ? 99 : 0)]).sort((a,b)=>a[1]-b[1]);
    g.move(ranked[0][0]);
  }
  return g.outcome || 'timeout';
}
const out = [];
for (const [label, spm, smart, wrong] of [['good',18,true,0.15],['average',22,true,0.3],['careless',20,false,0.3],['lost',25,true,0.5]]) {
  const c = {}; for (let i = 0; i < 3000; i++) { now = 0; const o = play(spm, smart, wrong); c[o] = (c[o]||0)+1; }
  out.push(`${label} won ${(100*(c.won||0)/3000).toFixed(0)}% (caught ${(100*(c.caught||0)/3000).toFixed(0)}, batt ${(100*(c.battery||0)/3000).toFixed(0)})`);
}
console.log(process.env.STAG_GRACE_SECONDS, process.env.STAG_STEP_SECONDS, '|', out.join(' | '));
