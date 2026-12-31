# Blackfern: Last Call

**A horror game you play by phone.** Call a real number. A hiker named Wren picks up. She's lost in Blackfern State Forest at night, her phone has seven minutes of battery left, and something with antlers is hunting her. You have the ranger map and she doesn't. Talk her to the fire tower.

There are no buttons and no menus. You only use your voice.

- **Wren is a voice-first NPC.** Claude plays her, and Twilio ConversationRelay turns your speech into text and her replies into speech, streamed token by token. She panics, whispers when the creature is close, and jokes darkly. She gets lost if you give her vague directions.
- **The world is real and the server owns it.** Wren can only act through three tools, `move`, `hide` and `look`, all checked against a 15-location map. She can't teleport, invent a path or skip ahead. If you say "go left" and there is no left, she tells you what she *can* see.
- **The creature moves on its own clock.** It hunts by shortest path and wanders sometimes. If it walks past her hiding spot, you hear it happen through her. Being in the open when it arrives ends the call.
- **Barge-in works.** Talk over her and she stops, remembers what you actually heard, and answers your new words.
- **A live ranger tracker** (the web page) shows her position, her trail, motion near her, battery and the transcript in real time. It's for spectators or a second player who reads the map out loud.

```
caller ──phone──▶ Twilio ──ConversationRelay (speech⇄text)──▶ wss /relay ──▶ Game (world, creature, battery)
                                                                   │                ▲
                                                                   ▼                │ tools: move / hide / look
                                                              Claude (Wren) ────────┘
                                                                   │
                                                     ws /live ──▶ ranger tracker page
```

## Run it locally (no accounts needed)

```bash
npm install
npm run mock        # keyword-matching brain, no API calls
```

Open http://localhost:8080 and press **Start call**. In Chrome you can talk with your mic. Headphones help. You can also type. `npm test` runs a scripted end-to-end test that plays Twilio's side of the protocol.

## Play it with Claude

```bash
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
npm start
```

The browser call simulator works on localhost. Model and speed are set with `CLAUDE_MODEL` (default `claude-opus-5-6`) and `CLAUDE_EFFORT` (default `low`, which keeps the latency phone-friendly). Requests opt into server-side refusal fallbacks (`fallbacks: "default"`), so a declined turn is retried on a fallback model instead of going silent.

## Put it on a real phone number

1. **Host it** somewhere with a public HTTPS address that supports WebSockets: Render (`render.yaml` included), Fly, Railway, or `cloudflared tunnel --url http://localhost:8080` for a quick test. Set `PUBLIC_HOST` to that hostname.
2. **Twilio:** buy a voice-capable number. In the Console, accept the AI/ML features addendum (ConversationRelay needs it). Point the number's **A call comes in** webhook to `https://PUBLIC_HOST/voice` (HTTP POST).
3. Set `TWILIO_AUTH_TOKEN` so `/voice` rejects requests that aren't signed by Twilio, and set `PHONE_NUMBER` so the tracker shows it.
4. Call the number.

## Configuration

| Variable | Default | What it does |
|---|---|---|
| `NPC_MODE` | `claude` | `claude` or `mock` |
| `CLAUDE_MODEL` / `CLAUDE_EFFORT` | `claude-opus-5-6` / `low` | Wren's brain |
| `PUBLIC_HOST` | request Host header | Hostname Twilio connects back to (`wss://PUBLIC_HOST/relay`) |
| `TWILIO_AUTH_TOKEN` | — | Enables webhook signature checks |
| `PHONE_NUMBER` | — | Shown on the tracker |
| `TTS_PROVIDER` / `TTS_VOICE` | ConversationRelay defaults | Wren's voice |
| `MAX_SESSIONS` | `3` | Concurrent calls |
| `DEMO_CODE` | — | Lets non-local browsers use the call simulator (with the code) |
| `BATTERY_SECONDS` | `420` | Length of a run |
| `STAG_START` | `ravine` | Where the creature starts |
| `STAG_GRACE_SECONDS` / `STAG_STEP_SECONDS` | `40` / `24` | When the creature starts moving and how often |
| `IDLE_NUDGE_SECONDS` | `16` | Wren speaks up if you go quiet |

Keep keys in your host's secret settings or your shell, never in the repo.

## Files

- `game.js`: the map, the creature, the battery and the rules. This is the truth.
- `npc.js`: Wren. A Claude brain (streaming, tool loop, interrupt handling) and an offline mock.
- `server.js`: the TwiML webhook, the ConversationRelay socket, turn-taking, and the tracker feed.
- `public/`: the ranger tracker and the browser call simulator.
- `test/relay-test.js`: an end-to-end test (TwiML, auth, win, loss, interrupts, hang-up).
- `test/balance-sim.js`: bot callers of different skill levels, 3,000 runs each, to tune the difficulty (careful caller wins ~59%, careless ~38%).

## License

MIT
