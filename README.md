# Homing

Personal memory routing and canonization engine.

Homing turns conversational context into durable, structured memory. It classifies incoming content, routes it through a policy-driven spindle, and promotes approved candidates into a canonical memory vault.

## What It Does

- **Classifies** incoming content from sessions, continuity notes, and field captures
- **Routes** candidates through lanes (green / yellow / red) based on policy
- **Canonizes** approved memories into a structured vault
- **Deduplicates** via SHA-256 content hashing
- **Tracks** every promotion and retraction in auditable event logs

## Core Modules

| File | Purpose |
|------|---------|
| `src/homing.ts` | Core memory note operations and vault I/O |
| `src/homing-spindle.ts` | Policy engine — classify, lane, action |
| `src/homing-sessions.ts` | Session-scoped candidate extraction |
| `src/homing-promotion.ts` | Promotion pipeline (candidate → canon) |

## The Spindle

The spindle is the policy layer between raw content and long-term memory. Every candidate gets classified against `homing-policy-001`:

- **Green / auto_promote** — explicit save triggers (`"save to homing"`, `"from now on"`, etc.)
- **Yellow / queue_review** — strong but ambiguous signal, held for human review
- **Red / lock** — rejected or flagged as temporary

Source boundaries: `codex-prompt`, `continuity`, `field`.

## Usage

```bash
npm install
npx tsx src/homing-spindle.ts
```

## Tests

```bash
npm test
```

## License

MIT
