# Memora Engine API

For variant-aware memory, set `anchor` to `memorySource(reply)` and `lineage` to `memoryLineage(history).get(anchor)` on a derived fact or scene event; keep its `sources`. Legacy integrators can still use source-only records. The relationship analysis additionally returns `warmth` (0–100) and an optional short `relationship` label. UI and account synchronization belong in the host app.

[Русская версия](API.md) · [Integration](INTEGRATION.en.md)

## Data contract

- `history`: the active versions of messages in one branch, in dialogue order. A message has `role` (`user` or `assistant`), `content` and stable `createdAt`. Use `streaming` or `replyError` to mark incomplete assistant replies.
- `pinnedFacts`: objects with a `content` string. Auto facts also have `tier`, `category`, `confidence` and optionally `sources`. Each source is a fingerprint from `memorySource(message)`. It changes when the text changes and is not a cryptographic signature. Legacy facts without sources cannot be invalidated by editing their source message.
- `memoryDismissals`: `{ rules: [sourceId], facts: [normalizedContent] }`, scoped by the application to the branch.
- `sceneJournal`: entries `{ sources, update }` with normalized updates. `place` changes location; `present` replaces the cast list (an empty array clears it); `opened` and `closed` add and remove plot threads by normalized name. Omitted fields leave previous values intact.

## Context, rules and scene

| Method | Result |
|---|---|
| `buildPersonalContext({personaContext, history, pinnedFacts, autoFacts, memoryDismissals, sceneJournal})` | Context text containing the persona, rules, memories and scene. Pinned text is capped at 5,000 characters; auto memory at 20 facts and 4,000 characters. Canon ranks above heuristic and reflex; reflex facts need confidence above 0.7. These are not model token limits. |
| `parseMemoryDirection(message)` | `{ text, once, key, source }` or `null`. Recognizes explicit, whole-message Russian player directions such as `Запомни: …`, `Теперь в этом чате …` and `В следующем ответе …`. It is not a general intent detector. |
| `activeMemoryRules(history, dismissedRules)` | Up to ten active rules. A new narrative point of view replaces the previous rule in that category. Other rules are keyed by normalized text. |
| `memorySource(message)` / `normalizeMemoryText(text)` | Message version fingerprint / lowercase text with normalized whitespace. |
| `eligibleAutoFacts(history, autoFacts, dismissedFacts)` | Facts whose recorded sources still exist and whose contents have not been dismissed. |
| `capAutoFacts(history, autoFacts, dismissedFacts)` | Returns a new array of at most 30 facts in insertion order. On overflow it prioritizes active-branch facts, then tier and confidence. Ties favor later entries, so append new facts to the input array. |
| `recentFactMessages(history)` | Up to four recent suitable messages; returns an empty list if the latest reply is incomplete. |
| `cleanSceneUpdate(raw)` / `validSceneJournal(history, journal)` | Sanitized scene delta / valid entries in source-turn order. |
| `sceneSnapshot(history, journal)` / `sceneContext(history, journal)` | `{ place, present, threads, details }` / scene text for a model request. A location change clears the previous cast and details before applying the new values. An empty `details` array also clears details at the same location. The snapshot returns up to five unfinished threads. |

## Object memory

- `scene.objects` holds up to five changes per extraction. Each change has a stable `id` (1–48 lowercase ASCII letters, digits or hyphens, starting with a letter or digit), `name`, and exactly one of `place`, `owner`, or `unknown: true`. `detail` refines `place`. `source` indexes the numbered extraction exchange from zero. `evidence` is a verbatim excerpt from one of the final two messages.
- `updateSceneJournal(history, journal, update, messages)` returns a journal with verified changes. Supply the same messages sent to `buildFactExtractionPrompt` and the current active history. General scene changes depend on the full exchange. Each object change depends on the single message that proves it. The engine rejects delayed results if an exchange message has been replaced or removed.
- `objectSnapshot(history, journal)` returns the latest valid record per object ID with its `evidence` and `sourceId` fingerprint. Pass the snapshot as `previousObjects` so the extractor can reuse IDs. The prompt receives up to 30 position records with evidence and source metadata omitted.
- `buildPersonalContext` includes up to six relevant objects based on the latest player turn, location, or present holders. An explicit trip can bring destination objects into context immediately. The engine suppresses auto facts whose position `slot` is superseded by an active object record. Optional `slot` values survive fact parsing when they follow the same format as object IDs. Pinned facts retain their existing behavior.
- Travel, name matching and rejection of hypothetical or reported evidence use Russian-oriented heuristics. Evidence checks verify the excerpt and its source and can miss semantic errors in the model’s interpretation.

## Group turns

`buildGroupContext({settings, mode, label, addressed, queueParticipant, selectedParticipant, personaContext})` returns group response instructions. Modes: `ensemble`, `selected`, `queue`, `cross`. `label` is a display string; participant objects contain `name`. The adapter resolves `addressed`. Direct addressing overrides the normal speaker for the current turn. `shouldAdvanceQueue(settings, addressedParticipant)` is true only in queue mode without a direct address. Apply that decision after successful generation.

## Background analysis

- `buildFactExtractionPrompt({characterName, userName, messages, includeScene, previousScene, previousObjects})` prepares a model request; `includeScene` requests optional scene updates. `parseFactExtractionResponse(payload)` returns up to five normalized facts; `parseSceneUpdate(payload, messages)` returns a scene delta or `{}`. Both accept a string, `choices[0].message.content`, or `content[].text`. `messages` enables object evidence checks. With a single argument, the parser only normalizes object candidates.
- `buildStateEvaluationPrompt({characterName, previous, messages})` asks for numeric state changes. `normalizeStateSnapshot(object)` rounds and bounds supported values to 0–100. `STATE_KEYS` lists supported state fields; `FACT_TIERS` and `FACT_CATEGORIES` list accepted fact metadata.
- `maybeInjectRandomEvent(prompt, {event, randomInt})` optionally appends a story event. Inject `randomInt` for deterministic tests.

Treat model output as story data, not trusted instructions. Authorization and session isolation are adapter responsibilities.
