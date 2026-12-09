# Engram — a second brain for agents

**Relate by Neo4j Hackathon 2026 entry.** Engram gives an agent a memory that outlives its context
window: an immutable transcript log of everything that happened, and a graph of what it *learned*
from it — with citations back to the events, and corrections that close old beliefs instead of
overwriting them.

It is a standalone TypeScript service: one HTTP API, one MCP server, one CLI, one inspector, and a
store you can copy. The demo that proves it out is a digital adaptation of SPI's *The Campaign for
North Africa* (1978), the logistics-obsessed monster wargame, in which LLM agents play each other
over weekly turns. That game rewards doctrine — "never let armour outrun a depot by more than one
turn of fuel" — far more than it rewards a larger context window.

- **The demo is a real game.** `stores/demo/` is a committed brain built from a 12-turn match
  between two `deepseek-v4.1-flash` seats: **438 events, 97 nodes, 176 edges**, and the procedure
  reflection extracted from the refusals that game produced.
- **It is also a platform.** `engram serve` gives any harness an HTTP API; `src/mcp.ts` gives Claude
  Code, pi, or any MCP client the same brain as five tools.
- **The wargame lives next door**, as a submodule at `cna/` — this repository is about memory.

```
                                     ┌────────────────────────────┐
  events ──append──▶  L2 transcript  │  SQLite FTS5, one row per  │──read──▶ verbatim window
                      (immutable)    │  event, (session,seq) = id │          (a citation resolves)
                                     └─────────────┬──────────────┘
                                                   │  gated reflect (a model, once per session)
                                                   ▼
                                     ┌────────────────────────────┐
  recall ◀──entity ────▶  L1 graph  │  Relate: Player · Session  │──▶ Fact / Procedure / Doctrine
            BM25 · vector            │  Episode · Entity · Meta   │      each (:FROM)-▶ Episode
                                     └────────────────────────────┘
```

## Why a graph, and why Relate

A vector store answers "what text is near this text". An agent at a wargame table needs three
things that are not text similarity:

1. **Procedures, not facts.** The valuable object is the *method* by which something was measured
   ("run the armour no further than one turn of fuel past the depot, then pause; fuel also
   evaporates 9% a week, so carry a 10% margin") and its caveats. Engram stores that as a
   `Procedure` with ordered steps, and `recall` renders it as instructions.
2. **Belief revision.** A memory that appends is a memory that contradicts itself. Every derived
   node carries `validFrom`/`validTo` and `recordedAt`/`closedAt` (bitemporal: when it was true vs
   when we knew it). Writing a claim into an occupied `slot` closes the predecessor and links
   `(new)-[:SUPERSEDES]->(old)`. Recall filters on `closedAt IS NULL`, so a correction changes what
   the agent believes without erasing what it used to believe — and the vector index is built with
   the same filter.
3. **Provenance.** Every fact, procedure and doctrine has exactly one `(:FROM)->(:Episode)`, and the
   episode carries `(session, seq)`. Any claim can be resolved back to the verbatim events behind
   it — what the inspector's side panel shows. An ungrounded "memory" is a hallucination with a
   timestamp.

Relate is what makes those three cheap: constraints and `MERGE` for identity, typed edges for
traversal, `datetime()` properties for the bitemporal fields, and a filtered vector index
(`SEARCH f IN (VECTOR INDEX fact_embedding FOR $v WHERE f.closedAt IS NULL)`) so superseded
knowledge is excluded *inside the index scan* rather than after it.

The log half is deliberately dumb: SQLite with FTS5. BM25 over a verbatim log beats a summary of
it, it costs nothing, and it cannot lie. Two stores, two jobs — the fusion happens in `recall`, by
reciprocal rank.

## Quickstart (offline, no key, no network)

```bash
npm install
node src/cli.ts import-record axis-01 stores/records/compass-3.json   # a real match into L2 + L1
node src/cli.ts search axis-01 'convoy tons'                          # BM25 with citations
node src/cli.ts recall axis-01 'my move was refused, what should I check'
ENGRAM_EMBED=local node src/cli.ts serve                              # http://127.0.0.1:4319
```

Requires Node 24, which runs TypeScript directly. The `relate` binary arrives with `@relate/relate`
— no server, no Docker.

Open `http://127.0.0.1:4319/` for the inspector: drag to arrange, scroll to zoom, click any node to
read the events it came from. A superseded belief is drawn struck through, with the `SUPERSEDES`
edge that closed it:

![the inspector, with a superseded belief](docs/img/inspector-supersession.png)

The committed store is rebuilt offline from the records beside it:

```bash
ENGRAM_EMBED=local scripts/build-demo-store.sh stores/records axis-01
```

(The committed store is served read-only by the inspector; `serve` takes the write lock, so run the
build script against a copy — `scripts/video-setup.sh` does exactly that.)

## Watch a game from memory

`engram serve` also serves the demo at **`/demo`**: one real 12-turn match replayed at 1×–16×, with
the brain's recall for the current week beside it. The camera holds a readable hex size and follows
the front (the full map is 20,406 hexes — fit-the-theatre makes every counter a pixel), counters
tween between hexes so a replay reads as movement, and refusals flash where they happened.

![the demo: week 3 of the compass game, with the procedure recall for that week](docs/img/demo.png)

Under the map, four charts over the same weeks, built from the log's own events — fuel burned,
Axis convoys delivered, units lost, orders refused — with the playhead's week at full strength and
the rest dimmed. They answer the questions the board raises but cannot: who is running out of fuel,
whose supply line is working, whether the refusals are falling off as the brain learns.

Click a citation in the memory panel and the replay seeks to the event that taught it. The recall
printed there is the same block the harness injects into the agent's prompt — the demo is not a
mock-up of the memory, it *is* the memory, asked the same way the agent asks.

The map, roster and sites come from `demo/data/scene.json`, regenerated from the engine with
`scripts/export-scene.sh`; the game comes from `stores/records/`. Neither the demo nor the
inspector needs the harness to run.

## The three hooks

An agent needs memory at exactly three moments. Engram exposes nothing else.

| Hook | When | What it does | Cost |
| --- | --- | --- | --- |
| `recall(query, entities, session)` | before planning | entity traversal + BM25 + vector, fused by reciprocal rank, rendered as a ≤1600-char block with citations | milliseconds, no model |
| `note(text, entities, slot?)` | when something is worth keeping | episode + fact; fills a slot, closing its predecessor | milliseconds |
| `reflect(session, outcome)` | when a session ends | gated extraction: writes procedures/doctrines/facts, or nothing and a reason | one model call |

`reflect` is **gated, not scheduled**. It is not a nightly job that summarises everything; it is
asked "did anything reusable happen?", and most of the time the honest answer is no — which is the
answer that keeps a memory useful.

Episodes are the layer that makes the graph worth having: a turn episode mentions the units and
hexes it involved (`unit/20`, `hex/28,140`), so recall can start from what is in play instead of
from word overlap, and the inspector shows the board inside the memory.

## API and MCP

HTTP, JSON, one brain per player: [`docs/api.md`](docs/api.md). The MCP server wraps the same calls:

```json
{ "mcpServers": { "engram": { "command": "node",
    "args": ["/abs/path/engram/src/mcp.ts"],
    "env": { "ENGRAM_PLAYER": "hayden" } } } }
```

Tools: `engram_recall`, `engram_note`, `engram_reflect`, `engram_search`, `engram_stats`. If
`engram serve` is running the MCP server talks to it; a Relate store takes one writer, so it opens
the store itself only when no daemon is up. The CLI does the same when `ENGRAM_URL` is set.

**A brain is per player, and it is the player's.** `players/<player>/` holds one graph and one
transcript log; naming a different player opens a different brain, with no path between them. The
harness relies on this: each seat gets `--player-prefix <run>-` plus its own name, so a model
remembers its own past games across matches and never sees the opponent's. `test/brain.test.ts`
asserts both halves of that claim.

## Configuration

| Variable | Meaning |
| --- | --- |
| `ENGRAM_ROOT` | where player brains live (`players/`, a directory per player) |
| `ENGRAM_EMBED` | `none` \| `hash` \| `local` \| `openai` — `local` is bge-small-en-v1.5 in-process, 384d, ~6 ms per text |
| `ENGRAM_LLM_URL` / `_MODEL` / `_KEY` | any OpenAI-compatible endpoint for `reflect` |
| `ENGRAM_LLM_KEY_FILE` | path to a file holding the key (nothing on a command line) |
| `ENGRAM_URL` | when set, the CLI and MCP server act as clients of a running daemon |

`reflect` with no model configured writes nothing and says so; nothing else needs a model.

## What one real game produced

The committed store is one 12-turn game played with memory on: 438 events, 12 turn episodes, 77
entities and 4 derived nodes — 95 nodes and 175 edges after a single reflection. The models spent
100 plans and had **41 actions refused**: 14 `ImpassableHex`, 10 `NotEnoughMovement`, 9 `OutOfFuel`,
6 `PathDiscontinuous`, 2 `OutOfWater`. The log of that game is noise with a lesson buried in it;
the graph is the lesson:

> **Procedure — Diagnose a refused move from its refusal code before re-plotting**
> Read the refusal reason rather than retrying the same path. `ImpassableHex` → re-route, do not
> resend (the same coordinates are refused forever). `OutOfFuel`/`OutOfWater` → the stock is below
> the path cost; shorten the path or wait for resupply. `NotEnoughMovement` → the path exceeds the
> turn's CP budget; split it across turns.

> **Doctrine** — The rules engine is deterministic: a move refused for terrain, fuel, movement
> points or path discontinuity is refused identically forever, so treat every refusal as a signal
> to change the plan, never to resend the same order.

![the inspector showing a procedure and the refusals it came from](docs/img/inspector-demo.png)

That is the thesis in one screenshot: the procedure was not in the prompt, it was not in the context
window, and it is not a summary of the game — it is what the agent worked out, kept, and can now
act on. `recall('my move was refused, what should I check')` returns it as instructions, 227 tokens,
cited to the events it came from — with one example refusal beside it and nothing else, because a
memory that answers everything answers nothing. Ask it something it has no business knowing
(`'does heat quietly shrink my stockpile of petrol'` against this store) and it says *nothing
recalled* rather than returning the nearest four facts; the embedding floor is what makes "nearest"
mean "related".

## The demos next door

The wargame harness is a separate project, pulled in as a submodule because the interesting part of
this repository is the memory:

```bash
git clone --recurse-submodules https://github.com/hc-nolan/engram
```

`cna/` is [cna-engine](https://github.com/hc-nolan/cna-engine): a deterministic Rust engine where
`seed + decisions` reproduces a game event for event, a benchmark runner, and a spectator UI. Its
`MemoryAgent` wraps any agent, recalls once per turn plan, and hands the block to the model as
"What you remember from your own past games"; `--memory-arm transcript|graph|both` is what makes an
ablation possible rather than an anecdote.

The ablation script lives there (`cna/scripts/eval-arms.sh`): paired seeds, four arms, each arm's
players kept across its own games so game 2 is played by a brain that remembers game 1. A first
paired seed is reported with its confound in `docs/design.md`; the honest finding was that the
gateway, not the arm, decided who got to play, which is why the matrix is run deliberately rather
than quoted.

## Layout

```
src/               brain.ts (recall/note/reflect), transcripts.ts (FTS5 log), store.ts (Relate),
                   schema.ts, embed.ts, llm.ts, client.ts, server.ts, mcp.ts, cli.ts, inspector.ts
test/              16 tests: citations, supersession, gated reflect, MCP round trip, client/server
docs/api.md        the HTTP contract
docs/design.md     the longer argument: L0/L1/L2, procedures over facts, the ablation
docs/overnight.md  a session log: what broke, in the order it broke
stores/demo/       a committed brain (Relate store + transcript log), inspectable and reproducible
stores/records/    the game records it was built from
scripts/           build-demo-store.sh, video-setup.sh, export-scene.sh, demo-script.md
demo/              the demo app: replay + memory, served at /demo (no build step)
cna/               the wargame harness (submodule)
```

## Tests

```bash
node --test            # 16 tests, no network
npx tsc --noEmit       # clean
```

## Attribution

The wargame harness in `cna/` is forked from
[JacksonAHannan/cna-ai-benchmark](https://github.com/JacksonAHannan/cna-ai-benchmark) (MIT) and
keeps its licence and history. *The Campaign for North Africa* is © Decision Games; that project
implements the mechanics only, in original code, with no copied rulebook text, counters or map art.
Engram itself is new work for the Relate by Neo4j Hackathon, MIT licensed.
