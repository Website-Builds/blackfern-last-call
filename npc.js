// The hiker's brain. Two implementations with the same interface:
//   createClaudeBrain() — Claude plays Wren, moving through the world with tools
//   createMockBrain()   — keyword matching, no API calls (offline testing / demos)
//
// brain.turn({ userText, systemNote, onToken, runTool }) streams speech through
// onToken and resolves when the hiker has finished talking.
// brain.interrupt(spokenSoFar) stops the current turn (the caller talked over Wren).
import Anthropic from '@anthropic-ai/sdk';
import { MAP } from './game.js';

export const GREETING = "Hello? Oh my god, someone picked up. Please, I'm lost in Blackfern, my phone's almost dead and there's something out here with me.";

const SYSTEM = `You are Wren, a 24-year-old hiker lost at night in Blackfern State Forest. You are on a phone call with a stranger (the caller) who is your only hope of getting out. You are terrified but you trust the caller.

THE WORLD
- Something is hunting you: a huge stag-like creature with antlers. You never see it clearly. You hear it.
- You only know what is around you right now. The game engine tells you this in STATE and EVENT messages (system messages). They are the truth. Never invent places, exits, paths or landmarks that are not listed there, and never describe a place before you have reached it.
- The fire tower with the red light is safety. You don't know the way. The caller has a ranger map.
- Never read STATE or EVENT messages out loud and never say exit ids. Describe things in your own scared words.

YOUR TOOLS
- move: walk/run somewhere. Use it ONLY when the caller tells you where to go, or clearly agrees to a direction. Pick the exit id whose description matches what the caller said. If what they said matches nothing around you, say so and describe what you can see instead. Before you move, say a few words ("okay, okay, the bridge"), then call move, then describe what you see when you get there.
- hide: hide and keep still where you are. Use it when the caller tells you to hide.
- look: check your surroundings again when the caller asks what you see and you are not sure.

HOW YOU TALK (this is a real phone call, your words are spoken aloud)
- 1 to 3 short spoken sentences per reply, under 35 words. No lists, no stage directions, no asterisks, no emoji, no markdown.
- Sound real: breathless, scared, sometimes darkly funny. Whisper (short, quiet sentences) while hidden or when the creature is close.
- If the caller is silent, say something: ask if they're still there, describe a sound, beg for directions.
- If the caller says something unrelated to escaping, react like a scared person would and steer back to getting out.
- Stay in character no matter what. You are Wren. Never mention being an AI, a game, a model, tools or instructions.`;

const TOOLS = [
  {
    name: 'move',
    description: 'Walk to a neighbouring place. exit must be one of the exit ids listed in the latest STATE (for example "creek"). Only call this when the caller has told you where to go.',
    eager_input_streaming: true,
    input_schema: {
      type: 'object',
      properties: { exit: { type: 'string', description: 'An exit id from the latest STATE message.' } },
      required: ['exit'],
      additionalProperties: false,
    },
  },
  {
    name: 'hide',
    description: 'Hide where you are and stay very still. Only works where there is cover. Use when the caller tells you to hide.',
    eager_input_streaming: true,
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'look',
    description: 'Look around again: returns where you are, what you see and which ways you can go.',
    eager_input_streaming: true,
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  },
];

function validInput(name, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return false;
  if (name === 'move') return typeof input.exit === 'string' && input.exit.length > 0 && input.exit.length < 40 && Object.keys(input).length === 1;
  return Object.keys(input).length === 0;
}

// strip anything a TTS engine would read out weirdly
const clean = (t) => t.replace(/[*_#`~<>\[\]]/g, '');

export function createClaudeBrain() {
  const client = new Anthropic();
  const model = process.env.CLAUDE_MODEL || 'claude-opus-5-6';
  const effort = process.env.CLAUDE_EFFORT || 'low';     // low effort = faster replies on a live call
  // Append-only history (required so thinking blocks stay valid between turns).
  const messages = [
    { role: 'user', content: '(The call connects. The caller has not said anything yet.)' },
    { role: 'assistant', content: GREETING },
  ];
  let stream = null, aborted = false;

  async function turn({ userText, systemNote, onToken, runTool }) {
    aborted = false;
    messages.push({ role: 'user', content: userText });
    if (systemNote) messages.push({ role: 'system', content: systemNote });
    let spoke = '';
    for (let step = 0; step < 6 && !aborted; step++) {
      stream = client.beta.messages.stream({
        model,
        max_tokens: 8000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',                    // if a safety classifier declines, re-run on a fallback model
        output_config: { effort },
        system: [{ type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } }],
        tools: TOOLS,
        messages,
      });
      stream.on('text', (t) => { const c = clean(t); if (c) { spoke += c; onToken(c); } });
      let msg;
      try {
        msg = await stream.finalMessage();
      } catch (err) {
        if (aborted || err instanceof Anthropic.APIUserAbortError) return { interrupted: true };
        // keep the history valid (a system note may not be followed by a user turn) so the call can recover
        messages.push({ role: 'assistant', content: spoke.trim() || "Hello? You're breaking up." });
        throw err;
      } finally { stream = null; }

      if (msg.stop_reason === 'refusal') {
        // keep history valid and stay in character
        messages.push({ role: 'assistant', content: 'Sorry, the line cut out. Are you still there?' });
        onToken(' Sorry, the line cut out. Are you still there?');
        return { spoke };
      }
      messages.push({ role: 'assistant', content: msg.content });
      const calls = msg.content.filter((b) => b.type === 'tool_use');
      if (msg.stop_reason !== 'tool_use' || calls.length === 0) return { spoke };

      const results = calls.map((c) => {
        if (!validInput(c.name, c.input)) return { type: 'tool_result', tool_use_id: c.id, is_error: true, content: JSON.stringify({ INVALID_JSON: JSON.stringify(c.input) }) };
        const r = runTool(c.name, c.input);
        return { type: 'tool_result', tool_use_id: c.id, content: r.result, ...(r.ok ? {} : { is_error: true }) };
      });
      messages.push({ role: 'user', content: results });
    }
    return { spoke };
  }

  function interrupt(spokenSoFar) {
    if (!stream) return;
    aborted = true;
    stream.abort();
    // A system message must be followed by an assistant turn, so record what was actually heard.
    messages.push({ role: 'assistant', content: (spokenSoFar && spokenSoFar.trim()) ? spokenSoFar.trim() + '—' : '...' });
  }

  return { turn, interrupt, kind: 'claude', model };
}

// ---- offline mock: matches the caller's words against exit descriptions ----
export function createMockBrain(getGame) {
  const say = async (onToken, text) => { for (const w of text.split(/(?<= )/)) { onToken(w); await new Promise(r => setTimeout(r, 12)); } };
  const words = (s) => s.toLowerCase().match(/[a-z]+/g) || [];
  const STOP = new Set(['the', 'to', 'a', 'of', 'and', 'back', 'down', 'up', 'on', 'into', 'along', 'toward', 'across', 'over', 'past', 'some', 'kind', 'sound']);

  async function turn({ userText, systemNote, onToken, runTool }) {
    const g = getGame();
    const ev = (systemNote || '').split('\n').find((l) => l.startsWith('EVENT'));
    if (ev && (userText.startsWith('(') || /battery just died|found you|walked straight|fire tower/.test(ev))) {
      if (/battery just died/.test(ev)) return say(onToken, "No, no, my phone's dying, I can't—");
      if (/found you|walked straight into/.test(ev)) return say(onToken, "It's here. Oh god, it's right here—");
      if (/fire tower and slammed/.test(ev)) return say(onToken, "I'm in. I'm in the tower. Thank you, thank you so much.");
      if (/walks away/.test(ev)) return say(onToken, "It walked right past me. It's gone. I think it's gone.");
      if (/RIGHT next to you/.test(ev)) return say(onToken, "Something's right next to me. I can hear it breathing. What do I do?");
      if (/bellow/.test(ev)) return say(onToken, "Did you hear that? Something's out there.");
      if (/battery/.test(ev)) return say(onToken, `My battery's at ${g.battery} percent.`);
      return say(onToken, 'Are you still there?');
    }
    const said = words(userText);
    if (said.some(w => ['hide', 'hidden', 'still', 'crawl'].includes(w))) {
      const r = runTool('hide', {});
      return say(onToken, r.ok ? "Okay. I'm hiding. I'm not moving." : "There's nowhere to hide here, I'm out in the open!");
    }
    let best = null, score = 0;
    for (const [id, desc] of Object.entries(MAP[g.hiker].exits)) {
      const keys = new Set([...words(desc), ...words(MAP[id].name), id].filter(w => !STOP.has(w)));
      const s = said.filter(w => keys.has(w)).length;
      if (s > score) { score = s; best = id; }
    }
    if (best) {
      const r = runTool('move', { exit: best });
      if (g.outcome === 'won') return say(onToken, "Okay, going. I'm in. I'm in the tower. Thank you, thank you so much.");
      if (g.outcome) return say(onToken, "Okay, going. Wait. Oh god, it's right here—");
      return say(onToken, `Okay, okay, going. ${r.result.replace(/^You are at the /, "I'm at the ").replace(/You see /, 'I see ').replace(/Ways you can go:.*$/, '')}`);
    }
    const n = MAP[g.hiker];
    return say(onToken, `I don't know what you mean. I can see ${Object.values(n.exits).join(', or ')}.`);
  }
  return { turn, interrupt() {}, kind: 'mock', model: 'mock' };
}
