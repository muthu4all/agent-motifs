# Agent Motifs

**Small circuits that keep AI agents honest.**

[![Agent Motifs: small circuits that keep AI agents honest](assets/og/home.png)](https://muthu4all.github.io/agent-motifs/)

A pattern catalog by **Muthukumar Subramanian** (Agentic AI Architect · [linkedin.com/in/muthu4all](https://www.linkedin.com/in/muthu4all)).

Like network motifs in biology, these are small circuits that recur because they work. Each motif names one failure AI agents keep hitting, the small piece of design that stops it, and a seeded simulation you can switch on and off to watch the difference. They sit inside any architecture, any model and any vendor's stack.

- **Site:** https://muthu4all.github.io/agent-motifs/

## The twenty-five motifs

| # | Motif | What it does |
|---|---|---|
| M1 | [Count in Code](https://muthu4all.github.io/agent-motifs/count-in-code/) | The model reads and explains. Code does every calculation someone will act on. |
| M2 | [Once-Only Key](https://muthu4all.github.io/agent-motifs/once-only-key/) | Every agent action carries a key built from the business intent. The system of record never uses a key twice. |
| M3 | [Budget Fuse](https://muthu4all.github.io/agent-motifs/budget-fuse/) | A spend and loop limit outside the agent that trips, and stays tripped until a person resets it. |
| M4 | [Read-Back](https://muthu4all.github.io/agent-motifs/read-back/) | After the agent acts, code re-reads the system of record and compares what is stored with what was meant. |
| M5 | [Quarantined Reading](https://muthu4all.github.io/agent-motifs/quarantined-reading/) | Untrusted text is read by a reader with no tools. Only structured fields cross over to the agent that acts. |
| M6 | [Sampled Approval](https://muthu4all.github.io/agent-motifs/sampled-approval/) | People review a risk-weighted sample of actions, with a floor that never reaches zero. |
| M7 | [Cheapest-Capable Router](https://muthu4all.github.io/agent-motifs/cheapest-capable-router/) | Code sends each task to the cheapest model that passed the eval for that kind of task, one tier up when unsure. |
| M8 | [Shadow Run](https://muthu4all.github.io/agent-motifs/shadow-run/) | A new version runs beside the current one on real traffic, recorded but never acted on, until the comparison says go. |
| M9 | [Replayable Receipt](https://muthu4all.github.io/agent-motifs/replayable-receipt/) | Every action writes one receipt (inputs, tools, versions, decision, owner) that anyone can replay weeks later. |
| M10 | [Two-Key Action](https://muthu4all.github.io/agent-motifs/two-key-action/) | High-stakes actions need the agent's key and a different person's, on its own channel. The system of record counts the keys. |
| M11 | [Stale-Data Guard](https://muthu4all.github.io/agent-motifs/stale-data-guard/) | Every fact carries an as-of time and a source. Code checks its age, refreshes or holds, and every answer says "as of". |
| M12 | [Context Pack](https://muthu4all.github.io/agent-motifs/context-pack/) | A team's assistants load one shared, versioned pack of meanings, decisions and owners; old-version work gets flagged. |
| M13 | [Plan Checkpoint](https://muthu4all.github.io/agent-motifs/plan-checkpoint/) | The agent writes its plan as data. Code checks it before it runs and checks every step after; a failed step halts and replans. |
| M14 | [Fallback Ladder](https://muthu4all.github.io/agent-motifs/fallback-ladder/) | When a model or provider fails, the agent steps down a ladder declared in advance, and every answer says which rung gave it. |
| M15 | [Pressure Valve](https://muthu4all.github.io/agent-motifs/pressure-valve/) | The slow system of record says how much it can take. A valve in code in front of it, a bounded queue and a rate limit, makes agents wait or sets low-priority work aside instead of flooding it. |
| M16 | [Staggered Return](https://muthu4all.github.io/agent-motifs/staggered-return/) | When a provider or system comes back after an outage, the agents don't all retry at once. They back off with jitter, stop after a budget, and a gateway lets the work back in on a ramp. |
| M17 | [Hedged Step](https://muthu4all.github.io/agent-motifs/hedged-step/) | Every step in a chain of model and tool calls gets a deadline from one time budget. Independent steps run at once, a slow read gets a second copy and the first answer wins, and when time runs out the agent says what it has. |
| M18 | [Express Lane](https://muthu4all.github.io/agent-motifs/express-lane/) | Work for AI agents is sorted by size before it queues. Quick questions get a lane with reserved capacity; long jobs get a capped lane, cut into chunks, so they can't stand in front of everyone. |
| M19 | [Fair Share](https://muthu4all.github.io/agent-motifs/fair-share/) | Every customer, team or agent fleet gets its own share of the shared limits, with a little burst. Idle capacity is lent to whoever has work, and one tenant's surge is throttled at its own quota, never everybody's. |
| M20 | [Bounded Fan-Out](https://muthu4all.github.io/agent-motifs/bounded-fan-out/) | Before an orchestrator agent delegates, it declares the fan-out: how many sub-agents at once, how deep, one budget for the whole tree, and when enough answers are back. The answer names what's missing. |
| M21 | [Version-Checked Write](https://muthu4all.github.io/agent-motifs/version-checked-write/) | Every save carries the version of the record it read. If someone changed the record while the agent was thinking, the save is refused, and the agent reads again and decides again. No lock is held while the model thinks. |
| M22 | [Undo Plan](https://muthu4all.github.io/agent-motifs/undo-plan/) | Before a run starts, every action is classed undoable, compensable or irreversible by its widest side effect. Undoable ones run, compensable ones journal their undo first, irreversible ones wait for a person. |
| M23 | [Step Journal](https://muthu4all.github.io/agent-motifs/step-journal/) | The agent's code writes down each outside action before it happens and the result after. A step with an intent and no result is unknown, not failed: after a crash or a silence, code asks the other system before acting again, and what can't be checked goes to a person. |
| M24 | [Fenced Lease](https://muthu4all.github.io/agent-motifs/fenced-lease/) | A worker claims a task for a limited time and gets a number that goes up with every claim. Each action carries the number, and the system that acts refuses a lower one than it has seen. A worker that paused too long can't undo its successor's work. |
| M25 | [Tenant Wall](https://muthu4all.github.io/agent-motifs/tenant-wall/) | Each customer gets its own search index, memory, saved answers and key, opened by who signed in. A lookup that forgets to say whose data it wants stops with an error, instead of finding everyone's. |

M15–M20 form a fifth family, **Keep it flowing**: what happens when the old system-design words (backpressure, thundering herd, tail latency, head-of-line blocking, hot partition, fan-out) meet a client that never gets tired of retrying.

M21–M24 form a sixth family, **Keep the record true**: what the agent leaves in the system of record stays right when other people write to it too, when a run crashes halfway, and when a whole run has to be taken back.

**Companion page:** [System words for AI agents](https://muthu4all.github.io/agent-motifs/system-words/): twelve classic words, each in one sentence, re-explained for AI agents and linked to the motif that answers it, plus six words the AI era added.

Every number the simulations produce is illustrative.

## License

- Text and figures: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). See [`LICENSE`](LICENSE).
- Simulation code: MIT. See [`LICENSE-CODE`](LICENSE-CODE).

## Contributing

Know a failure that keeps coming back, or a motif that should be here? Open an issue or start a thread in Discussions. This repository is generated from the Atlas source; changes are made there and published here.

## Part of the Architecture Atlas

Named, specified architectures for the agent era, by Muthukumar Subramanian: https://muthu4all.github.io/

| | | |
|---|---|---|
| [The Compile-Once Enterprise](https://muthu4all.github.io/compile-once-enterprise/) | The LLM builds, code runs: models build tested programs once, plain code runs them | [repo](https://github.com/muthu4all/compile-once-enterprise) |
| [Proven Autonomy](https://muthu4all.github.io/proven-autonomy/) | An AI agent's freedom, proven per task from verified outcomes, scoped and revocable | [repo](https://github.com/muthu4all/proven-autonomy) |
| [Proof Before Price](https://muthu4all.github.io/proof-before-price/) | Buy AI on a working preview scored against hidden tests, with the price read last | [repo](https://github.com/muthu4all/proof-before-price) |
| [Load-Bearing](https://muthu4all.github.io/load-bearing/) | Survey existing apps before AI agents lean on them: ten checks, one verdict, a scanner and a Handover Pack | [repo](https://github.com/muthu4all/load-bearing) |
| [LIFT](https://muthu4all.github.io/lift-standard/) | An open standard for bringing AI into existing applications: Look, Identify, Fit, Tend, with a board record and 16 templates | [repo](https://github.com/muthu4all/lift-standard) |
| [The Legend](https://muthu4all.github.io/legend/) | Every concept in the Atlas, one address each: agents, patterns, architecture and system design, with a classic and an agent view |  |

If this is useful to you, a star on the repo helps other people find it. Questions, critiques and real-world cases are welcome in [Discussions](https://github.com/muthu4all/agent-motifs/discussions).
