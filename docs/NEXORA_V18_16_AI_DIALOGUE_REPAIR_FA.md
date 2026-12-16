# NEXORA v18.16 — AI Dialogue Regression Repair

## 1. Findings from the latest test excerpt

The latest user-provided run shows four failing AI integration scenarios:

- Extending a pending task action with a linked calendar block.
- Recovering a legacy same-task calendar follow-up and affirmative confirmation.
- Resuming an ambiguous personal calendar request after a day-part clarification.
- Keeping structured dialogue state completed after a successful multi-turn task creation.

The first two failures query a task by its exact Persian title after approval. The deterministic parser normalized Persian digits in the title to ASCII digits. The task was created and the approval result was verified, but the exact-title test lookup did not match the transformed title.

The calendar-title failure used an ISO date in the same request. The title extractor's time-range pattern allowed a hyphen separator without excluding date fragments, so `MM-DD` inside `YYYY-MM-DD` could be mistaken for a time range. This polluted the extracted title and caused a lookup by the expected title to return no row.

The dialogue-state failure occurred after approval had succeeded between two chat turns. On the next follow-up, the executed action snapshot was available while processing, but the final turn no longer included that action in `pendingActions`. The state then fell back to the original write intent and was marked `needs_retry`.

## 2. Changes

### Persian title preservation
- `preserveCaseNormalize` no longer rewrites Persian/Arabic numerals in visible title text.
- Numeric parsing continues to use `normalizeDialogueText`, which normalizes numerals for interpretation.
- Title cleanup and time-range matching accept Persian, Arabic-Indic and ASCII digits.

### Calendar title extraction
- The time-range pattern accepts Persian/Arabic-Indic numerals.
- A negative lookbehind prevents matching a numeric range that starts immediately after a hyphen, avoiding ISO date fragments.
- Day-part clarification preserves the numeral glyphs in the original message while downstream date parsing still normalizes them.

### Completed dialogue continuity
- A verified executed operation is retained across a non-mutating continuation when the prior action was approved between turns.
- Its verified entity IDs remain attached to the dialogue state.
- The follow-up remains `completed` instead of being downgraded to `needs_retry`.

## 3. Regression coverage

Added/updated unit tests cover:
- Persian numeral preservation in task titles.
- Calendar title extraction when the request contains an ISO date.
- Day-part clarification without changing Persian numeral glyphs.
- A follow-up question after successful approval retaining `completed` status and the verified task ID.

## 4. Verification limits

The parser and dialogue-state paths were exercised with runtime smoke checks in the available environment. The full API integration suite was not run here because the available Node version is below the project's declared engine requirement and the PostgreSQL test database/dependencies are not available. The archive must be validated in the user's development environment before release.
