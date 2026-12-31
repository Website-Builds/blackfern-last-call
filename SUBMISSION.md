# Devpost submission — Blackfern: Last Call

**Hackathon:** Twilio Voice AI Hackathon (twilio.devpost.com). **Track:** Voice-First NPCs.
**Deadline:** around Jan 25–26, 2027 according to a third-party listing. **Check the real date and the rules on Devpost before you rely on this.**

---

## Before you submit (only you can do these)

- [ ] Register for the hackathon on Devpost and accept its rules.
- [ ] Create a Twilio account, buy a number, and accept the AI/ML features addendum (see README, "Put it on a real phone number").
- [ ] Create Anthropic credentials (`ant auth login`, or an API key stored in your host's secret settings, never in chat or in the repo).
- [ ] Deploy (Render: connect the repo, and `render.yaml` does the rest), set `PUBLIC_HOST`, `TWILIO_AUTH_TOKEN` and `PHONE_NUMBER`, point the number at `https://PUBLIC_HOST/voice`, then call it and win once.
- [ ] Record a demo video (≤3 min, check the rule): screen-record the tracker while you play a call on speakerphone. Show one escape and one death. Upload it to YouTube as public or unlisted, as the rules require.
- [x] Push the repo to GitHub as public (done: https://github.com/Website-Builds/blackfern-last-call).
- [ ] Fill in the links below and paste each section into Devpost.

---

## Project name
Blackfern: Last Call

## Tagline
A horror game you play by phone: talk a lost hiker out of a haunted forest before her battery dies.

## Inspiration
Horror works best when you can't see the monster. A phone call is the most frightening interface there is: you hear breathing, branches snapping, someone whispering *it's right next to me*, and you can't do anything except talk. We wanted an NPC you can only reach with your voice, in a world she really has to move through.

## What it does
You call a real phone number. Wren picks up. She's lost in Blackfern State Forest at night with seven minutes of battery, and something with antlers is hunting her. You have the ranger map and she doesn't. You guide her by voice, landmark by landmark ("follow the orange ribbons", "get under the bridge and hide"), to the fire tower.

- Wren is fully voiced and improvised. She panics, whispers when the creature is near, makes dark jokes, and gets confused when you're vague.
- She can only act through game tools (`move`, `hide`, `look`) validated by a server-side world of 15 locations, so she can't teleport or invent paths.
- The creature runs on its own clock, hunting by shortest path. If you hide her in the right spot, it walks right past her and you hear it through her.
- You can talk over her like a real call. She stops, knows what you actually heard, and answers what you just said.
- A live ranger tracker page shows her position, trail, nearby motion, battery and transcript, for an audience or for a second player who reads the map.

## How we built it
- **Twilio Programmable Voice + ConversationRelay** handle the call, speech-to-text and streaming text-to-speech. `/voice` returns TwiML that connects to our WebSocket and passes a per-deployment key as a `<Parameter>`.
- **Claude** plays Wren through the Anthropic SDK: streaming replies (tokens go straight into ConversationRelay as they arrive), a manual tool loop for `move`, `hide` and `look`, low effort for phone-call latency, and server-side refusal fallbacks so she never goes silent.
- **A deterministic game engine** (`game.js`) owns the truth: map, creature AI, battery, win and loss. World events (a bellow in the distance, hooves right next to you, battery at 10%) are injected into the conversation as operator system messages, so Wren reacts to them in character and never reads them out.
- **Turn-taking:** barge-in aborts the in-flight generation, records what the caller actually heard, and answers the new words. If you go quiet, Wren fills the silence. When the game ends, we wait for her last line, then send `end` with the outcome as handoff data.
- **Ranger tracker:** a canvas map over a live WebSocket feed. It also includes a browser call simulator that speaks the same relay protocol, which is how we tested without dialling.

## Challenges we ran into
- Keeping a language model honest about space. We only tell Wren where she is and what's adjacent, the tools reject impossible moves, and she has to say "there's no path like that, I can see…".
- Interrupts with a streaming tool loop: aborting mid-turn while keeping the conversation history valid.
- Pacing: the creature needs to be a threat without making the game unwinnable. Our first layout looked scary but the creature only ever chased from behind, so skill barely mattered. A bot-player simulation showed it, and moving its lair to the middle of the forest fixed it.

## Accomplishments we're proud of
- A language-model character that can't cheat the map. Every move goes through the rules engine.
- Real difficulty. We balanced the creature with a simulation of 3,000 runs per skill level: a careful caller escapes about 59% of the time, a careless one about 38%, and a caller who keeps getting lost about 20%.
- An end-to-end test that plays Twilio's side of ConversationRelay (TwiML, auth, win, death, barge-in, hang-up). It runs without any accounts.

## What we learned
Voice changes everything about NPC design. Replies must be short, sounds matter more than descriptions, and silence is a game mechanic.

## What's next
Multiple callers guiding the same hiker. New forests and new things in them. A "ranger dispatch" mode where you get a different stranger's call each night.

## Built with
twilio, conversationrelay, programmable-voice, claude, anthropic, node.js, websockets, canvas

## Links
- Call it: `<your Twilio number>`
- Live tracker: `https://<PUBLIC_HOST>/`
- Code: https://github.com/Website-Builds/blackfern-last-call
- Demo video: `<YouTube link>`
