# Sango Master Thread Archive (`af3e8633-85b3-4247-90f7-28d05052fbb3`)

Full sanitized conversation transcript (every user prompt, assistant reply, thinking trace, tool call, and tool result) plus companion architecture/audit artifacts, archived so future Sango agent swarms can study decisions, taste, gotchas, and implementation history.

## Summary

- **Date span:** `2026-11-26T03:43:09Z` → `2026-12-26T19:30:57Z`
- **Total transcript entries:** `40,296` lines (`67.57 MB` sanitized)
- **User prompts:** `996` (indexed in [`user_prompts_index.md`](./user_prompts_index.md))
- **Assistant replies (with text):** `1,687`
- **Architecture & audit artifacts:** `6` files in [`artifacts/`](./artifacts/)

## Chunks (GitHub-safe `< 12 MB` JSONL)

| File | Lines | Size | Step Range | UTC Time Range |
| :--- | ---: | ---: | :--- | :--- |
| `transcript.part-01.jsonl` | 6,887 | 11.00 MB | `0`–`6893` | `2026-11-26T03:43` → `2026-11-28T19:22` |
| `transcript.part-02.jsonl` | 5,896 | 11.00 MB | `6894`–`12787` | `2026-11-28T19:22` → `2026-11-30T16:08` |
| `transcript.part-03.jsonl` | 6,397 | 11.00 MB | `12788`–`19183` | `2026-11-30T16:08` → `2026-12-05T19:19` |
| `transcript.part-04.jsonl` | 6,833 | 10.99 MB | `19184`–`26015` | `2026-12-05T19:19` → `2026-12-07T19:26` |
| `transcript.part-05.jsonl` | 6,658 | 11.00 MB | `26016`–`32670` | `2026-12-07T19:26` → `2026-12-15T18:08` |
| `transcript.part-06.jsonl` | 6,678 | 11.00 MB | `32671`–`39344` | `2026-12-15T18:08` → `2026-12-18T14:45` |
| `transcript.part-07.jsonl` | 947 | 1.58 MB | `39345`–`40291` | `2026-12-18T14:46` → `2026-12-26T19:30` |

## Companion Artifacts (`artifacts/`)

- [`audit_509cf82_triage.md`](./artifacts/audit_509cf82_triage.md) (10.5 KB)
- [`grammar_corpus_backend_spec.md`](./artifacts/grammar_corpus_backend_spec.md) (28.0 KB)
- [`immersiontube_overhaul_plan.md`](./artifacts/immersiontube_overhaul_plan.md) (7.3 KB)
- [`learning_proposal.md`](./artifacts/learning_proposal.md) (9.0 KB)
- [`sango_ui_audit_consolidation.md`](./artifacts/sango_ui_audit_consolidation.md) (9.5 KB)
- [`seeder_overhaul_plan.md`](./artifacts/seeder_overhaul_plan.md) (53.5 KB)

## Quick Swarm Search Recipes

```bash
# 1. Browse user prompts & taste/decisions fast:
rg -i "arena|grammar|forge|washi" docs/history/master-thread/user_prompts_index.md

# 2. Pull a specific step_index from its chunk:
jq 'select(.step_index == 39827)' docs/history/master-thread/transcript.part-07.jsonl

# 3. Extract all user requests and final assistant replies:
jq -r 'select(.type=="USER_INPUT" or (.type=="PLANNER_RESPONSE" and (.content // "") != "")) | "[\(.step_index) \(.type)] \(.content)"' docs/history/master-thread/transcript.part-*.jsonl
```

## Security & Redaction

All local credentials, API keys, OAuth/Bearer tokens, Cloudflare tunnel tokens, Engine PINs, session cookies, and home IPv6 addresses were scrubbed prior to commit.
