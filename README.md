## Current architecture — v18.94.0 / Goal Conversations No Longer Blow the Context Budget

A short goal request («میخواهم برای زندگیم هدف بزارم و بزارمش توی برنامه‌ام»)
could fail with HTTP 413 `AI_CONTEXT_TOO_LARGE` ("This AI request contains
too much context") because the persisted dialogue state inlined the
**full goal plan** into every later turn of the conversation — a maximal
plan is ~190k chars by schema limits, on top of the ~85k base prompt +
tool schemas. Two fixes: the dialogue-state prompt context now carries a
compact `planSummary` (title, deadline, counts, milestone titles — never
task descriptions; the authoritative plan stays in the Planner draft) with
capped id lists collected slots/answers, and the assembled chat prompt is
fitted to the gateway ceiling before the first model call
(`fitChatPromptToBudget`: optional evidence dropped first, relevant next,
required segments truncated, base prompt always kept, with a reserve for
tool-round growth). The 413 remains only as a last-resort backstop.
Regression-tested end-to-end: a seeded ~190k-char persisted plan that
reproduced the exact 413 now returns HTTP 200.

## Previous architecture — v18.93.0 / The Agent Understands and Acts Itself

The deterministic regex/keyword semantic policy is gone. The model now owns
interpretation, tool selection/chaining and clarification on every
substantive turn: conversation understanding always runs, the full 55-tool
catalog (24 reads / 31 writes) is always offered (blocked inferred/
hypothetical writes still see core reads only), and a cue-free broad
prefetch seeds each turn with open work, calendar horizon, goals/projects,
routines and progress. Two new tools let the agent manage its own approval
queue in-chat — `approve_pending_action` / `reject_pending_action` (with
`list_pending_actions` returning args) — so corrections chain naturally
(list → reject the mistitled action → recreate correctly) instead of
server-side regex surgery. The server keeps only safety: auth/scope, Zod
validation, grounded ids/dates/titles (a model title may now be grounded in
user wording, the understanding slot, or prior tool results), locks/expiry/
version/audit/dedupe, approval gating for non-explicit turns, and honest
outcomes. Residual audit removed the recall-question regex, keyword-driven
calendar-attachment arg shaping and pending-context keyword gating;
remaining regexes are validation/normalization/safety only (relative-date
normalization, title grounding, stall promises). One product fix: manual
exact-time task-linked calendar blocks now honor the user's explicit time
outside default availability, like every other manual booking path.
Verified: full API unit suite 1272 passed (3 pre-existing benchmark
mismatches unchanged), `ai.test.ts` rewritten agent-style 98/98, schedule/
my-work/routines/goals integration green, and the exact user transcript
E2E (ask time → ask name → «ورزش32» → «تایید میدم بذار تو برنامم») creates
exactly one executed 21:00×20min routine. See
`NEXORA_V18_93_AGENT_FIRST_FA.md`.

## Previous architecture — v18.92.0 / Explicit Commands Execute End-to-End

Explicit user directives now run to completion in the same turn instead of
ending in a second approval round-trip: deterministic write sites and
model-called writes on explicit `workspace_change`/explicit-understanding
turns execute through the exact approval path (locks, expiry, version
checks, audit) immediately, failures are reported honestly, and identical
actions executed within two minutes are deduplicated. Approval answers
(«تایید میدم بذارش تو برنامم») fall through to the agent loop instead of
deterministic blockers re-asking the title/time-range; routine titles are
recovered from dialogue slots/history across turns; stall detection covers
approval-promise phrasing («به محض اینکه تأیید بدی ثبت می‌شود»); the model
may only create a task whose title is grounded in the user's own words; the
full-catalog input ceiling is 240k chars; planning prefetch widens the
calendar horizon to 50 blocks; the Toolbox prompt instructs
analyze-before-proposing with chained tools.

## Previous architecture — v18.91.0 / Whole-Project Tool Coverage, Agent-First

The toolbox now covers the whole product: 53 registered tools (24 reads, 29 approval-gated writes) — tasks, calendar, goals with Key Results and milestones (create/update/delete), projects, routines, documents, team, reminders, goal-plan drafts (list + apply), pending approval actions, focus sessions, and notifications. Every work turn offers the complete catalog (`CHAT_TOOL_CATALOG`, kept in sync with the registry by tests), so the agent itself understands the request and picks/chains tools by intent and the tools' own descriptions — the user never needs keyword phrasing for a capability to exist. Deterministic code now only guards safety: auth/workspace scope, Zod validation, write approval, and domain gates that decide whether a turn qualifies for the deterministic task fast path or required-tool forcing (previously these keyed on "create_task is offered", which the full catalog broke by making it always true — goal/reminder/draft turns were hijacked into task creation, and good model replies were replaced with title clarifications; both are now gated on the understood task domain + workspace_change intent). Blocked (inferred/hypothetical) writes still expose reads only — now the expanded 21-tool core read set. Verified end-to-end with a scripted GapGPT-compatible provider and colloquial Persian absent from any regex: reminder («یادم بنداز…») prepared create_reminder; direct goal creation prepared create_goal; «چیا منتظر تأیید منه؟» read list_pending_actions; «همون برنامه رو اجرا کن» prepared apply_goal_plan; focus start prepared create_focus_session; notifications listed via list_notifications; v18.90 routine/schedule and v18.89 five-turn goal sequences still pass — all HTTP 200. Full API unit suite: 1171 passed (3 pre-existing benchmark mismatches unchanged from v18.90.0); `tsc` clean. See `NEXORA_V18_91_AGENT_COVERAGE_FA.md`.

## Previous architecture — v18.90.0 / Agent-First Tool Selection

Tool exposure no longer depends on keyword roulette. The model now sees the full read catalog (all 16 pure read tools) on every workspace turn so it can discover facts and resolve ids itself; deterministic selections only narrow the turn when the action is fully specified (the low-cost single-purpose write paths stay intact, and unconfirmed-write blocking is unchanged). Goal-relevant turns keep a real goal toolbox (list_goals, goal_intelligence, calendar/tasks reads, propose_goal_plan when a deadline is known and no draft exists, propose_schedule/commit_schedule once applied) instead of the previous empty selection. Every tool description was upgraded so the agent understands each capability: when to use it, when not to, what it returns, and how its outputs chain into other tools (list/search ids into mutations, proposalId+scenarioId into commit_schedule, goal-plan draft into Planner application then scheduling). The conversation-understanding prompt gained a capability map (domains to actions) and colloquial Persian mappings, and understanding-driven selection now adds member lookup for assignees and routine creation for recurring-activity schedules. Both chat system prompts gained an explicit Toolbox section: choose by intent, read first to resolve ids, compose tools in one turn, never invent ids/dates. Verified end-to-end (real migrated DB + scripted GapGPT-compatible provider): colloquial routine request («یه عادت ورزش شبانه می‌خوام…») prepared a create_routine approval action; colloquial scheduling («کارام رو بچین که فردا انجامشون بدم», no calendar keyword) reached propose_schedule; the five-turn goal sequence still generates its draft — all HTTP 200, no server errors. Targeted unit suites 249/249 (14 files); API `tsc` clean. See `NEXORA_V18_90_AGENT_TOOLS_FA.md`.

## Previous fix — v18.89.0 / Goal Plans Actually Generate (No More Stall Promises)

The assistant could end a turn with "I am now preparing your plan… please wait a moment" and nothing ever happened. Root-cause chain, all fixed: (1) «تا آخر تابستان» was not parsed as a deadline, so the persisted goal had no target date; (2) answering "۱ ساعت هر روز" did not trigger plan generation, leaving the model with no tools — only a promise; (3) the colloquial follow-up «برنامم رو بچینی و توی تقویم باشه» matched no goal pattern (possessive stem is برنام+م, not برنامه+م), so scheduling-relevant goal context was dropped; (4) the forced `propose_goal_plan` tool choice stayed on for every round, so after a successful draft the model either re-created drafts or failed the required-tool check with a 502; (5) replies that merely promise imminent work were accepted as final answers when no write tool was required. Fixes: season-end deadlines (آخر تابستان → Sep 22) in `extractGoalDuration`; capacity answers complete goal prerequisites and trigger generation; possessive/colloquial planning follow-ups and one-word skill answers («مبتدی») join the active-goal chain and persist `currentSkillLevel`; forced goal-plan tool only until the first success; a one-shot stall-repair round (`replyLooksLikeStallPromise`) makes promise-only replies act or answer substantively, with an honest localized fallback; anti-stall prompt rule in the lite/full chat prompts; trailing «باید چی کار کنم» classified as instructional guidance deterministically. Verified end-to-end (real migrated DB + scripted GapGPT-compatible provider): the exact five-turn sequence now creates the goal-plan draft at the goal turn (deadline 2027-09-22 from «تا آخر تابستان»), accepts level/capacity answers, and answers the calendar follow-up with the real draft status — HTTP 200 throughout, no server errors. Targeted unit suites 198/198; API `tsc` clean. See `NEXORA_V18_89_GOAL_PLAN_FA.md`.

## Previous fix — v18.88.0 / Readable Chat Answers (Persian Lists Render as Lists)

Assistant answers felt like walls of text because the safe Markdown renderer only recognized Western digits (`\d`) for ordered-list markers — Persian-numbered items (`۱.` `۲.`) and Arabic-Indic ones (`١.` `٢.`) fell through to plain paragraphs. The renderer now accepts `[0-9\u0660-\u0669\u06F0-\u06F9]` markers everywhere (block detection + list parsing), folds wrapped continuation lines into the current list item instead of breaking the list, and tags the markdown container `dir="auto"` so RTL answers get correct list indentation/markers. List CSS gained breathing room (28px inline padding, 7px item rhythm, quiet semibold markers). The lite and full chat system prompts also gained an additive formatting rule: polished-chat structure — short opening line, blank lines between parts, headings for major sections, numbered/bulleted lists for steps/options, bold only for lead-ins, no walls of text. New render tests cover Persian/Arabic-Indic/Western lists and continuations (3/3 pass); prompt tests still pass (6/6). See `NEXORA_V18_88_READABLE_FA.md`.

## Previous frontend fix — v18.87.0 / One-Shot Auto-Retry for Transient Proxy 500s

Reproduced the reported "Summarize my active project…" send end-to-end (real migrated DB, active project + task created): both turns return HTTP 200 with no server errors on current code. The recurring UI symptom — localized "unexpected response (HTTP 500)" with NO requestId suffix — means the response never came from the API (envelope errors always carry `requestId` since v18.84): it is the web proxy's HTML 500 while the API process is momentarily unreachable, e.g. tsx-watch restarting after a pull/build (`prisma generate` rewrites client files, which the watcher treats as changes). To neutralize exactly this transient, `submit` now auto-retries once after 1.5s when the failure is a 5xx `UNKNOWN`/`INTERNAL_ERROR` and no saved reply exists; it shows a localized "connection hiccuped; retrying…" notice meanwhile. Safety: the user row is persisted before provider I/O and the backend dedupes pending-turn retries (`isRetryingPendingTurn`), so the retry cannot duplicate the message; aborts and second failures fall through to the existing error banner. Regenerate is unchanged. Stable `npm run build && npm run start` mode (v18.86) still recommended. See `NEXORA_V18_87_AUTORETRY_FA.md`.

## Previous backend fix — v18.86.0 / Production Build Repaired (0 Type Errors)

`npm run build` in `apps/api` failed on 4 pre-existing type errors (hidden until now because `tsx` dev mode does not typecheck), which forced watch-mode operation — and watch restarts are exactly what produced momentary proxy HTTP 500s in the web UI. Fixes: (1) two `AiDraft` queries ordered by `updatedAt`, a column the model does not have (schema has only `createdAt`/`appliedAt`) — they now order by `createdAt desc` (same lookup semantics: newest applied goal-plan drafts first, then matched by `scheduleProposalId`); at runtime under tsx these would have thrown Prisma validation errors when the goal-schedule paths executed. (2) `workspace-context.ts` calendar branches typed their empty (`includeCalendar === false`) result as the full-model `ReturnType`, so `block.task`/`event.connection` did not exist on the union — the empty branches now use `Prisma.ScheduleBlockGetPayload`/`CalendarExternalEventGetPayload` with the exact select shapes the queries return. `tsc --project tsconfig.build.json` now exits 0 and emits `dist/` cleanly; targeted unit tests pass (116/116). Stable mode is now available: `npm run build && npm run start` (no watch restarts mid-conversation). See `NEXORA_V18_86_BUILD_FIX_FA.md`.

## Previous frontend — v18.85.0 / Expanded Labeled Sidebar

Per user preference (screenshot supplied), the v18.79 76px icon rail is reverted to a full 248px labeled sidebar: NEXORA wordmark, labeled navigation rows with a soft full-width active pill, the Workspaces section with the selected workspace check, Invite teammates row, the More menu, and the account row with name/email copy and logout — restoring the monochrome v24 styling underneath by undoing each v25 rail override in a new v18.85 section of `product-refresh-v25.css`. The chat history drawer offset was realigned from 76px to the 248px sidebar width (it already drops to 0 at ≤1100px). Topbar (workspace switcher, ⌘K search) and all v18.80–v18.84 backend/frontend robustness fixes are unchanged; accessible names are preserved (visible labels now match the aria-labels). See `NEXORA_V18_85_SIDEBAR_FA.md`.

## Previous diagnostic — v18.84.0 / Request IDs in Chat Errors

Reproduced the reported Persian planning sentence end-to-end on the current code (real migrated DB, mock provider): turn 1 and turn 2 in the same conversation both complete with HTTP 200 SSE — no 500 anywhere in the pure pipeline or the DB-backed chat flow. The remaining explanation for a persistent "unexpected response (HTTP 500)" in the UI is a stale API process serving pre-v18.80 code (envelope `INTERNAL_ERROR` on turn-2-sensitive paths), which the new frontend maps to that message. To make this self-diagnosing: `ApiError` now carries the server `requestId` (from the error envelope and from SSE error events), and the unexpected-response message appends it (`· <requestId>`) so it can be matched against the API log line `"requestId"`/`"Unhandled error"`. The API boot log line already prints `applicationVersion` via `runtimeInfo()` — after restarting the API it must read the current version. See `NEXORA_V18_84_DIAGNOSIS_FA.md`.

## Previous backend fix — v18.83.0 / Turn-Boundary Degradation

Follow-up to the v18.80 audit: the first send of the reported Persian planning sentence now answers conversationally, but the second send in the same conversation could still 500 — the remaining unprotected pre-stream points are all turn-2-sensitive (they only do real work when prior dialogue state/actions exist). `processConversationTurn` now degrades each of them independently with a warning log instead of failing the turn: loading the previous dialogue state (→ continue with none), loading pending-action rows (→ continue without them), deriving/persisting the "processing" dialogue state (→ continue with the previous state; the lease heartbeat still protects the turn), and deriving the failed-turn state (moved inside its guarded try). User-turn persistence and user-context loading stay critical; the controller's structured conversion (v18.80) covers anything else. Note: these backend fixes only take effect after restarting the API process — a still-running old process keeps serving pre-audit code. Targeted unit tests pass (113/113); API `tsc` shows only the 4 pre-existing errors. See `NEXORA_V18_83_TURN_BOUNDARY_FA.md`.

## Previous frontend — v18.82.0 / Professional Polish Pass

The repaired layout still felt amateur next to the supplied Figma, so the chat surface got a full polish pass: full-bleed canvas (the generic 30px/54px page frame and inset-card shell are removed under the chat page; header is frosted white with blur), the conversation column widened to the handoff's 896px (thread + composer), quieter user bubbles (20px radius soft rectangle, max 72% width, 15px/1.8), calmer assistant text rhythm (15.5px/1.78 for FA+EN), a premium thinking indicator (graphite sparkle avatar chip + label + trailing soft-pulse dots, replacing the bouncing dots), a layered-shadow composer with a neutral graphite focus ring, refined send/disabled states, a pulsing busy status dot, welcome-card hover lift, dark-mode mirrors, reduced-motion coverage, and removal of the rail's stray edge indicator dash. See `NEXORA_V18_82_POLISH_FA.md`.

## Previous frontend fix — v18.81.0 / Chat Shell Grid Repair

The v18.79 Pro redesign turned conversation history into a fixed slide-over drawer, but `.nx-chat-shell` still declared the legacy `264px minmax(0,1fr)` grid. With the sidebar out of grid flow, the main column auto-placed into the 264px track and the entire chat surface (header, thread, composer) collapsed into a narrow strip on desktop. The shell grid is repaired: the main column always owns the flexible track, the workspace-context panel keeps its 320px column on desktop (`has-context`, ≥981px) and stays a fixed overlay on small screens, mobile main spans both legacy rows, and composer toolbar controls no longer squeeze/wrap (`flex: none`, nowrap). The rail active indicator was nudged inside the rail edge. See `NEXORA_V18_81_LAYOUT_FIX_FA.md`.

## Previous fix — v18.80.0 / Chat Robustness Audit (no more bare HTTP 500)

Systematic audit of every point that could fail a chat turn before the first token, fixed principledly instead of per-message: (1) all seven auxiliary context sources in `completeChat` (workspace summary, memories, situation, prefetch, thread/cross-conversation recall, project snapshot) now degrade independently to "no context" with a warning log instead of rejecting the whole turn; (2) the goal-draft context query is wrapped the same way; (3) the chat controller converts any unexpected pre-stream error into a structured `503 AI_PROVIDER_ERROR` (known AppErrors pass through; originals are logged with stacks) so clients never receive a bare/non-JSON 500; (4) `server.ts` logs `unhandledRejection`/`uncaughtException` and keeps serving instead of dying silently — a dead API process made the web proxy answer HTML 500s for every message, which is exactly the reported symptom; (5) the web client maps every chat failure to a localized, layer-specific message (server unreachable / AI service unavailable / unexpected server response with HTTP status) in both send and regenerate paths. Conversation-understanding and gateway provider failures were already fail-safe and remain covered by tests (143 targeted unit tests pass; API `tsc` shows only the 4 pre-existing errors). See `NEXORA_V18_80_CHAT_ROBUSTNESS_FA.md`.

## Previous frontend — v18.79.0 / Pro Chat-First Redesign

Implements the supplied Pro design handoff (`NEXORA_PRO_DESIGN_HANDOFF.md`): 76px icon rail (tooltips + preserved accessible names, secondary sections moved to the topbar/avatar), drawer-free shell with a 66px assistant header (identity + real Ready/Working status, History pill, workspace-context toggle, overflow menu), conversation history as an on-demand slide-over drawer (search autofocus, overlay, Escape/outside-click close — no permanent column), 896px conversation width, boxed composer with toolbar row (context pill, attach, mic, send), and a centred empty state ("Your workspace, moving forward.") with a real-data status strip (workspace/Projects/Calendar/Tasks from actual query states, never hardcoded) and functional prompt cards. Near-monochrome tokens (`#FAFAFA` canvas, graphite `#30353C`, green/red semantic only), functional motion only (hover 140–160ms, drawer/menu entrances, send press), `prefers-reduced-motion` respected. All previous fixes (v18.71–v18.78) preserved. See `NEXORA_V18_79_PRO_REDESIGN_FA.md`.

## Previous frontend fix — v18.78.0 / Actionable Server-Unreachable Errors

Chat failures caused by an unreachable API (down/restarting, proxy errors) no longer surface as the opaque English "Something went wrong. Please try again." The API client now converts transport failures (initial fetch and mid-stream drops) into a typed `NETWORK_ERROR` ApiError (user aborts still pass through), keeps the HTTP status in body-less error fallbacks, and the assistant page maps unreachable-server errors to a localized, actionable message in both `submit` and `regenerateLastResponse`. See `NEXORA_V18_78_NETWORK_ERROR_FA.md`.

## Previous backend fix — v18.77.0 / Planning Asks Answered Conversationally

Fixed open-ended life-goal planning questions ("I want to set a goal for my life and plan — what should I do?") being replaced by the canned "the execution tool did not return a valid action" failure. Explicit-action handling (bounded retry + canned failure) now applies to planning turns only when a specific tool is required that round (`requiredToolName`); vague planning asks with no goal/deadline details yet keep the model's conversational guidance. `isClarifyingQuestion` also accepts a question anywhere in the reply, not only at the end. Regression integration test covers the exact Persian sentence. See `NEXORA_V18_77_PLANNING_REPLY_FIX_FA.md`.

## Previous backend fix — v18.76.0 / Whole-Day Today Summaries

"Summarize my most important tasks for today…" now covers the whole day: personal today+task requests also read My Work calendar (today's classes, blocks and routine occurrences), the calendar prefetch window for today requests spans from yesterday (timezone-safe start-of-day stand-in) to +2 days instead of now→+7d, and the lite system prompt instructs the model to group overdue tasks separately and never label them "upcoming". The reported date follows the account timezone (e.g. Asia/Tehran), which remains a profile setting. See `NEXORA_V18_76_TODAY_SUMMARY_FA.md`.

## Previous frontend fix — v18.75.0 / Double-Send Guard

Fixed the composer sending a message twice (e.g. after picking the "Today's priorities" suggestion). The send guard relied on `chat.isPending` React state, which only flips on a later render, so two invocations in the same tick could both pass and create duplicate conversations/messages; additionally the welcome exit animation briefly mounted both composers. `submit` and `regenerateLastResponse` now share a synchronous `submitInFlightRef` lock, and the welcome screen unmounts instantly (no exit animation) so only one composer exists at a time. See `NEXORA_V18_75_DOUBLE_SEND_FIX_FA.md`.

## Previous backend fix — v18.74.0 / Lease Reclaim Not Reset by Retries

Hardening of the v18.73 lease reclaim: `acquireDialogueLease` no longer upserts the dialogue-state row on an existing conversation (create-if-missing only, ignoring the create race via P2002). Previously a failed acquire attempt could still refresh `@updatedAt`, resetting the 2‑minute stale clock on every retry so an orphaned lease never became reclaimable while the user kept retrying. Now `updatedAt` changes only on real owner activity (claim, save, heartbeat, release), so an orphaned lease becomes reclaimable 2 minutes after the interrupted turn's last activity regardless of retry attempts. See `NEXORA_V18_74_LEASE_RETRY_FIX_FA.md`.

## Previous backend fix — v18.73.0 / Orphaned Dialogue Lease Reclaim

Fixed "This conversation is already processing another message" sticking after an interrupted turn (e.g. restarting the API mid-stream orphaned the conversation lease for its full 15‑minute TTL). The dialogue lease TTL is now 4 minutes with a 30‑second heartbeat (`startDialogueLeaseHeartbeat`) extending it during long turns, and `acquireDialogueLease` reclaims an unexpired-but-untouched lease (no row change for 2 minutes) via a compare-and-swap update — checked before any write so failed attempts cannot keep an orphan looking alive. Regression tests cover the stale check and the takeover against the integration lease test. See `NEXORA_V18_73_LEASE_FIX_FA.md`.

## Previous frontend — v18.72.0 / Chat Spacing Fixes

Spacing pass from the v18.71 screenshot review: the composer caption is now one centred line (hint with dictation tools adjacent) instead of hint pinned left / tools pinned right across the full 768px column; turn rhythm tightened (28px gaps, more air under the header); the conversation list ends cleanly with bottom padding, a soft fade at the viewport edge and a solid footer rows tuck under; the app rail gained scroll-end breathing room so expanded More items never kiss the account divider, with slightly tighter section spacing. See `NEXORA_V18_72_SPACING_FA.md`.

## Previous backend fix — v18.71.0 / Today-Summary False-Empty Fix

Fixed a bug where "Summarize my most important tasks for today based on due dates and priority" made the assistant claim it had no access to an empty task list. The deterministic chat prefetch treated ranking wording ("most important", "based on priority") as a `priority=high` filter; with no high-priority tasks the injected slice was empty. Prefetch now filters by priority only on explicit wording ("high-priority"/"urgent"), fetches a wider unfiltered candidate set for ranking/summary requests, and retries any empty priority-filtered task slice without the filter (with an explanatory note) so a filtered-empty result can never be reported as an empty or inaccessible list. Regression tests cover the exact reported sentence in English and Persian. See `NEXORA_V18_71_TODAY_SUMMARY_FIX_FA.md`.

## Previous frontend — v18.70.0 / Professional Sidebars

Both sidebars were redesigned to a calm monochrome standard (new `product-refresh-v24.css` layer plus a conversation-rail polish in `chat-motion.css`): the app rail is now soft `#f9f9f9` with 36px rows, neutral-grey selection instead of lavender, a black brand mark, ghost invite/workspace rows without boxes or multi-colour chips, a rotating More chevron, and scrollbars that stay invisible until hover (the stray horizontal scrollbar is gone). The conversation rail got tighter rows, cleaner group headings, a hairline footer divider, and the same invisible-until-hover scrollbar. Dark mode mirrors everything on `#171717`. See `NEXORA_V18_70_SIDEBARS_FA.md`.

## Previous frontend — v18.69.0 / ChatGPT-Exact Empty State

The empty-chat layout was rebuilt properly: instead of absolutely positioning the composer over the welcome screen (which overlapped the suggestion pills), the composer now lives in the normal flow — heading, composer, then suggestion pills below it, grouped and centred exactly like ChatGPT's new-chat screen; once a conversation starts it returns to the bottom via a conditional render (with refocus). Full-bleed was also hardened by resetting `.app-content` width caps (`max-width: none`) under `.app-main:has(.nx-chat-page)`, removing the remaining framed-card margins. See `NEXORA_V18_69_CHAT_EXACT_FA.md`.

## Previous frontend — v18.68.0 / Chat Full-Bleed Polish

The chat page no longer renders as a floating card inside the app padding: it now fills the main area edge-to-edge (height from the topbar to the viewport bottom, radius/shadow removed) exactly like ChatGPT. Dictation options in the caption row became subtle ghost text buttons instead of loose pills, scrollbars are invisible until hovered, the selected conversation is clearly differentiated, and the header title gained a selector-style chevron. See `NEXORA_V18_68_CHAT_FULLBLEED_FA.md`.

## Previous frontend — v18.67.0 / Chat Professional Polish

Follow-up polish on the ChatGPT-style chat from real usage: the global textarea focus ring no longer draws a box inside the pill composer, dictation options (language + auto-send) moved out of the pill into the caption row so the composer is just `+`, text, mic and send, and the empty-chat screen now groups the heading, suggestion pills and composer together in the centre (ChatGPT new-chat layout) instead of pinning the composer to the bottom over a void. Header, sidebar selection and shell shadow were also cleaned up. See `NEXORA_V18_67_CHAT_POLISH_FA.md`.

## Previous frontend — v18.66.0 / ChatGPT-Style Chat

The assistant chat now follows the ChatGPT visual language exactly: assistant answers are plain flowing text in a narrow centred column (no bubbles, avatars or name/time labels), user messages sit in a soft grey pill bubble on the inline-end side, the composer is a single pill with a `+` new-chat button, ghost mic button and a black circular send button (grey when disabled), and a floating scroll-to-bottom button appears when you scroll up. The conversation sidebar is minimal (plain titles, hover highlight), the welcome screen is a large centred heading with suggestion pills, and Markdown renders ChatGPT-style — spacious headings, clean bordered tables, dark code blocks, and GitHub-style task lists with circular checkboxes. Subtle Motion springs remain for entrances and micro-interactions. See `NEXORA_V18_66_CHATGPT_STYLE_FA.md`.

## Previous frontend — v18.65.0 / Chat Voice Dictation + Amplified Motion

Voice dictation from the v18.62 assistant branch was ported into the redesigned chat: a mic button in the composer with a pulsing recording ring, live loudness bars, a Persian-first language switch (persisted), optional auto-send, an interim-transcript status line, and localized error messages (the button only appears in secure contexts with Web Speech support). Motion was also amplified: bouncy spring entrances with overshoot for messages and cards, a rotating conic ring and float loop on the welcome orb, animated ambient gradient blobs, staggered context cards, and prompt chips that collapse with an animated height transition once typing starts. See `NEXORA_V18_65_CHAT_VOICE_MOTION_FA.md`.

## Previous frontend — v18.64.0 / Chat Motion Redesign

The assistant chat page (`/assistant`) was fully redesigned with motion-driven micro-interactions: spring-animated message entrances, staggered welcome prompt cards, an animated conversation switch indicator, a floating glass composer with focus glow, a sliding workspace-context panel, and a pulsing streaming orb. A new scoped stylesheet (`apps/web/src/app/chat-motion.css`, namespace `.nx-chat-*`) replaces the layered legacy overrides for this page, with full RTL support, dark-theme variants, responsive layouts, and `prefers-reduced-motion` handling. No data logic changed — sending, streaming, history, rename/delete, regeneration, and action approval all behave exactly as before. See `NEXORA_V18_64_CHAT_REDESIGN_FA.md`.

## Previous backend — v18.63.0 / AI Daily Cost Budget Cap

Each subscription plan can now cap a user's recorded AI spend per day (UTC) via `Plan.dailyAiCostMicrosUsd` (micro-USD; `0` = unlimited), optionally tightened by the platform ceiling `AI_USER_DAILY_COST_BUDGET_USD` (default `0` = off). When plan limits are enforced (`ENFORCE_PLAN_LIMITS=true`), the effective cap is the smallest positive value and is checked atomically at reservation time against already-recorded spend; exceeding it returns `429 AI_DAILY_COST_BUDGET_EXCEEDED` without consuming a request slot. Because spend is recorded after each provider call completes, one in-flight request may overshoot the cap by its own cost. Crossing `AI_COST_BUDGET_WARNING_PERCENT` (default 80) logs an `ai.cost_budget.warning` event, and `GET /billing/me` reports `usage.aiCostBudget` (`capMicrosUsd`, `percentUsed`, `warning`, `warningPercent`, `enforced`; `null` when no cap applies). Apply migration `20261224120000_plan_daily_ai_cost_cap` before deployment. See `NEXORA_V18_63_AI_COST_BUDGET_FA.md`.

## Previous backend — v18.60.0 / Phase 60.1

Agent Center model calls are now correlated to their durable `AgentRun` mission id. The AI cost baseline reports mission counts, pricing coverage and average recorded cost per completed mission. This is an observability-only change: model routing, prompts, tools, memory and execution behavior are unchanged. Apply migration `20261218100000_agent_run_ai_usage_correlation` before deployment. See `NEXORA_V18_60_PHASE60_BRAIN_FOUNDATION_FA.md`.

## Previous backend cleanup — v18.57.4 / Phase 57.1.4

The API runtime is GapGPT-only (MockProvider remains test-only). Unused Anthropic, Gemini, Groq and OrcaRouter adapters, their ENV settings, diagnostics and provider-only dependencies/tests were removed. The generic provider contract, AI Gateway, model-profile routing, usage metering and circuit breaker remain. Five unused chat re-export files were removed. Vitest discovers colocated source tests, and production builds exclude test files. See `NEXORA_V18_57_4_RELEASE_NOTES_FA.md`, `NEXORA_V18_57_4_INSTALL_FA.md` and `NEXORA_V18_57_4_BACKEND_AUDIT_FA.md`.

## Opt-in Automatic Scheduling (v18.33.6 / Phase 56)

NEXORA can now automatically place newly created personal tasks and tasks assigned to the user into a safe calendar slot, using the existing unified planner. The preference is off by default and can be enabled in Settings → Planning rules. Existing blocks are never moved. If no safe slot is available, the task remains unscheduled and an in-app notification explains why. For local development, keep the API, web app and background worker running in separate terminals; start the worker with `npm --prefix apps/api run dev:worker`. See `NEXORA_V18_33_6_INSTALL_FA.md` and `docs/PHASE56_OPT_IN_AUTOMATIC_SCHEDULING_FA.md`.

## Environment & Test Runner Reliability Repair (v18.33.5)

The API Prisma/Vitest configs now resolve `apps/api/.env` from their own file locations, and Vitest forcibly uses the dedicated `TEST_DATABASE_URL` in both the parent process and test workers. This prevents a local development database URL from leaking into destructive tests. Typecheck/build scripts now specify their tsconfig explicitly, and focused unit/integration test scripts are available. No Prisma schema, migration, production AI provider, or frontend changes were made. See `docs/NEXORA_V18_33_5_ENV_AND_TEST_FIX_FA.md` for Windows setup and verification commands.

## PostgreSQL Transaction Query Serialization (v18.33.3 / Phase 54.5)

Task creation and update no longer hydrate the full nested task relation graph on the Prisma interactive-transaction connection. The write transaction returns the committed task identifier and dependency facts; the response graph is loaded after commit through the pooled Prisma client. The Task + Calendar path retains dependency validation and atomic task/block creation. This targets the remaining `pg` warning observed after v18.33.2. No Prisma migration, npm dependency, frontend change, or provider change was added. Full local PostgreSQL integration tests are required to confirm the warning is gone. See `NEXORA_V18_33_3_RELEASE_NOTES_FA.md`.

## PostgreSQL Transaction Query Serialization (v18.33.2 / Phase 54.4)

All eight parallel-query groups that used the same Prisma interactive-transaction client are now sequential across Routine, Task + Calendar, Schedule Policy, Schedule, and My Work. Transaction boundaries, user locks, calendar conflict checks, and query filters are preserved. This addresses the `pg` warning about calling `client.query()` while another query is already executing. No Prisma migration, npm dependency, frontend change, or provider change was added. See `NEXORA_V18_33_2_RELEASE_NOTES_FA.md`.

## Calendar & Recurring Routine Reliability (v18.33.1 / Phase 54.3)

Recurring meal requests (lunch, breakfast, dinner) now route to a single approved personal Routine in both Chat and Agent Center. When the selected time has already passed today, the routine begins on the next local day instead of attempting to create a past calendar block. Failed approvals refresh the pending-action list, preventing repeated submissions of stale actions. Schedule and workspace test fixtures now use stable local-time anchors. No Prisma migration or npm dependency was added. See `NEXORA_V18_33_1_RELEASE_NOTES_FA.md`.

```powershell
npm --prefix apps/api test -- tests/unit/chat-action-guards.test.ts tests/unit/chat-action-planner.test.ts tests/unit/chat-context-router.test.ts
npm --prefix apps/api test -- tests/integration/ai.test.ts tests/integration/agent-runs.test.ts tests/integration/schedule.test.ts tests/integration/workspaces.test.ts
```

---

## Intelligent Context & Token Optimization (v18.33.0 / Phase 54.2)

- Adaptive soft budgets for history, prefetch and relevant memories.
- Active clarification chains and the latest user message are preserved.
- A compact prompt is used only for one allowlisted read-only tool with no active dialogue context.
- Prompt attribution reports component sizes without logging prompt content. Provider-reported token usage remains authoritative.
- Offline check: `npm --prefix apps/api run ai:context:check`.
- Full details: `docs/PHASE54_2_INTELLIGENT_CONTEXT_TOKEN_OPTIMIZATION_FA.md`.

## Benchmark & Routing Hardening (v18.32.1 / Phase 54.1)

The chat response language now follows the latest user turn when it is clear, while short names/times inherit the previous assistant language and saved UI locale remains unchanged. Added an offline `ai:pricing:check` command to inspect real Fast/Balanced/Reasoning provider chains and unpriced models without provider calls or database access. The root `.env.example` documents the full deployment configuration, while `apps/api/.env.example` provides the local GapGPT-only profile. See `NEXORA_V18_32_1_RELEASE_NOTES_FA.md` and `docs/PHASE54_1_BENCHMARK_ROUTING_HARDENING_FA.md`.

```powershell
npm --prefix apps/api test -- tests/unit/chat-language.test.ts tests/unit/env.test.ts tests/unit/ai-model-pricing.test.ts tests/integration/ai.test.ts
npm --prefix apps/api run ai:pricing:check
npm --prefix apps/api run typecheck
npm --prefix apps/api test
npm --prefix apps/api run build
npm --prefix apps/web run build
```

---

## Adaptive Model Routing & Token Efficiency (v18.32.0 / Phase 54)

NEXORA chat now classifies requests into `fast`, `balanced`, and `reasoning` profiles, applies profile-aware output budgets and history selection, and uses a compact action prompt only for safe first-turn create flows. Optional `AI_CHAT_FAST_MODEL`, `AI_CHAT_BALANCED_MODEL`, and `AI_CHAT_REASONING_MODEL` values override the primary provider model; if unset, the current model remains unchanged. The live conversation benchmark now marks simple task and recurring-routine paths as deterministic pre-provider guards, so those cases do not incur unnecessary model calls. No frontend or Prisma migration changes are included. See `NEXORA_V18_32_0_RELEASE_NOTES_FA.md`, `docs/PHASE54_ADAPTIVE_MODEL_ROUTING_FA.md`, and `NEXORA_BACKEND_COMMERCIAL_PRODUCT_ROADMAP_FA.txt`.

```powershell
npm --prefix apps/api run typecheck
npm --prefix apps/api test -- tests/unit/chat-model-routing.test.ts tests/unit/chat-action-guards.test.ts tests/unit/ai-conversation-quality-benchmark.test.ts tests/unit/chat-context-router.test.ts tests/unit/ai-gateway.test.ts
npm --prefix apps/api test
npm --prefix apps/api run build
npm --prefix apps/web run build
```

---

## Conversational benchmark reliability & verified task assignment (v18.31.1 / Phase 53.1)

Version 18.31.1 fixes the two failures exposed by the first real GapGPT smoke run. An incomplete English task request such as `Create a task for me.` is kept on the production deterministic clarification path and is not force-routed to `create_task`. Task assignment now performs a targeted name lookup in the current turn, resolves the requested teammate against the successful `list_workspace_members` transcript and replaces model-supplied IDs with the unique verified workspace-member UUID; stale, truncated, ambiguous or unverified member results block the write proposal. A short follow-up name (such as `Maya`) is resolved only when it answers an active assignment clarification. Assignment member reads stay in the visible tool transcript instead of hidden prefetch, and the server sends only the matching member sample to the model. The benchmark now separates provider cases from deterministic guards, records server-normalized fields, and fixes the AiUsageResult/AiUsageFailure TypeScript narrowing errors. No frontend, API contract, Prisma migration or npm dependency changed. See `NEXORA_V18_31_1_RELEASE_NOTES_FA.md` and `docs/PHASE53_1_BENCHMARK_RELIABILITY_FA.md`.

```powershell
npm --prefix apps/api run typecheck
npm --prefix apps/api test -- tests/unit/task-assignee-resolution.test.ts tests/unit/ai-conversation-quality-benchmark.test.ts tests/unit/chat-context-router.test.ts tests/unit/chat-prefetch.test.ts
npm --prefix apps/api test -- tests/integration/ai.test.ts
npm --prefix apps/api run ai:benchmark:conversation -- --live --suite=smoke
```

## Live conversational quality benchmark (v18.31.0 / Phase 53)

NEXORA now includes an opt-in live-provider benchmark that uses the production chat prompt, registered tool schemas and the configured provider chain. It checks Persian/English tool-call sequences, argument grounding, clarification behavior, provider attempts, tokens, latency and configured pricing. Read tools use synthetic fixtures; write tools are captured but never executed. No database rows or usage events are written. Live provider calls may be billable; use `--suite=smoke` first.

```powershell
# Offline preflight only; no provider call
npm --prefix apps/api run ai:benchmark:conversation

# Live smoke benchmark; provider calls may be billable
npm --prefix apps/api run ai:benchmark:conversation -- --live --suite=smoke
```

This phase also prevents a new task assigned to a teammate from incorrectly receiving `update_task`, and expands deterministic detection for named-task completion so lookup is forced before mutation. The full suite also covers task deletion/completion, exact-time task+calendar creation and calendar moves. See `docs/PHASE53_LIVE_CONVERSATIONAL_QUALITY_BENCHMARK_FA.md`.

## Calendar follow-up and team assignment repair (v18.30.3)

Version 18.30.3 fixes the runtime cause behind the three calendar follow-up 500s reported after v18.30.2: calendar parsing now receives resolved conversation text rather than a `ChatMessage[]`. Pending calendar arguments are typed safely when obsolete date hints are removed. Task creation with teammate assignment now exposes and requires a workspace member lookup before creating the task, preventing guessed assignee IDs and preserving the correct create flow. No frontend source or database migration changed. Syntax, router and parser smoke checks passed; full typecheck, Vitest and production builds still require local verification. See `NEXORA_V18_30_3_RELEASE_NOTES_FA.md`.

## Conversational action repair (v18.30.2)

Version 18.30.2 repairs the remaining local-test failures reported after v18.30.1: colloquial Task creation now has deterministic priority over false-positive calendar cues; pending-action edits use an atomic conditional update serialized with approval on the same action row; a missing calendar-block reference can be recovered only from one planned block linked to the already verified task; and short answers remain attached to multi-clause Persian clarification questions. No frontend source or database migration changed. Full Vitest/typecheck/build still require local verification. See `NEXORA_V18_30_2_RELEASE_NOTES_FA.md`.

## Conversational action follow-up hotfix (v18.30.1)

Version 18.30.1 hardens the v18.30 chat fixes against four failures found in the first local Vitest run. Colloquial generic task creation is separated from standalone study/focus calendar blocks; short time answers after a verified calendar/routine clarification remain attached to the verified entity; and pending-action argument updates now use a shared transaction and user mutation lock so edits cannot race approval. No frontend or database migration change is included. Full Vitest/typecheck/build still need to be verified on the local environment. See `NEXORA_V18_30_1_RELEASE_NOTES_FA.md`.

## v18.30.3 test-contract follow-up

The full local API test run reported 893/894 passing tests. The only failure was a stale hard-coded application version in `ai-gateway.test.ts`; the test now imports the central `NEXORA_AI_VERSION` constant used by `AiGateway.runtimeInfo()`. This is a test-only correction and does not change runtime behavior. See `NEXORA_V18_30_3_TEST_CONTRACT_FIX_FA.md`.

## Conversational action integrity (v18.30.0)

Version 18.30.0 fixes high-impact AI follow-up failures: cancelling an unapproved task creation now rejects the exact pending action; pronoun-based time edits update the same pending action or the exact verified calendar block; task/calendar moves remain approval-gated and do not create duplicate blocks; and recurring personal calendar requests can be prepared as conflict-aware routines. Routine time edits regenerate future occurrences, and archiving a routine stops future blocks while preserving history. The recurring-routine path explicitly explains that it creates calendar routine occurrences rather than independent task records. Regression coverage was added for the reported Persian conversation patterns. See `NEXORA_V18_30_RELEASE_NOTES_FA.md`.

# NEXORA

An AI-powered work management platform for individuals and teams. NEXORA is being rebuilt toward a Motion-level product experience: shared workspaces, project and task management, intelligent scheduling, team capacity, knowledge documents and AI-assisted execution.

```
apps/api   Express + TypeScript + Prisma + PostgreSQL
apps/web   Next.js 16 + React 19 + Tailwind 4 + TanStack Query
docs/      product, architecture, API, database, AI and scaling specifications
```

Runtime processes: API (HTTP), Agent Worker (durable missions), Scheduler (reminders/push).
A root `package.json` provides convenience scripts; each app retains its own lockfile and dependencies. The production process boundaries and scaling limits are documented in `docs/SCALING_ARCHITECTURE_FA.md`; the AI Gateway, provider adapters, token/context budgets and tool safety are documented in `docs/AI_ARCHITECTURE_FA.md`; usage quota and token/cost metering are described in `docs/AI_USAGE_METERING_FA.md`. The source review is in `docs/STRUCTURE_REVIEW_FA.md`; the backend reliability audit is in `docs/BACKEND_AUDIT_REFACTOR_FA.md`. The Motion-level backend direction, API contract and database migration notes are in `docs/MOTION_BACKEND_REBUILD_FA.md`, `docs/MOTION_API_CONTRACT.md` and `docs/MOTION_DATABASE_NOTES.md`. The v8 completion scope and new endpoint contracts are in `docs/BACKEND_V8_COMPLETION.md` and `docs/API_V8.md`; verification limitations and the required local test sequence are in `docs/V8_VERIFICATION_REPORT.md`.

## AI observability patch (v18.29.1)

Version 18.29.1 repairs the integration-test fixtures for the required `gatewayRequestId`, adds end-to-end regression coverage proving that separate chat turns receive distinct `conversationTurnId` values, verifies that primary/fallback attempts share one Gateway id while incrementing `attemptNumber`, and makes the Baseline report explicitly explain when its window contains no correlated chat turns. No database migration or frontend change is required. See `NEXORA_V18_29_1_RELEASE_NOTES_FA.md`.

## AI observability and cost accounting (v18.29)

Version 18.29 records every real provider attempt independently, correlates model calls to a Gateway request and user-facing chat turn, separates provider-reported tokens from estimates, and supports per-provider/model pricing through `AI_MODEL_PRICING_JSON`. The Baseline report now reads the actual configured provider chain and shows correlation, pricing and error coverage. See `NEXORA_V18_29_RELEASE_NOTES_FA.md` and `docs/AI_USAGE_METERING_FA.md`.

## Persistent dialogue follow-up efficiency (v18.28)

A read-only follow-up that refers to a task whose `create_task` action has already executed
now skips the extra structured conversation-understanding request. The normal answer still
receives the persisted dialogue context, and only registered read-mode tools can be exposed.
Explicit write requests continue through the approval-gated action flow. See
`NEXORA_V18_28_RELEASE_NOTES_FA.md` for the change and validation status.

The browser only talks to the web app's own origin. Next.js forwards `/api/v1/*` to the API
(see `apps/web/next.config.ts`), so there is no CORS and the HttpOnly refresh cookie just works.

## AI chat and calendar stabilization (v18.20)

Version 18.20 fixes the runtime error in deterministic timed-task creation that caused chat requests to fail before creating their approval action. A task with an exact start/end range is again treated as a calendar commitment and creates its Task plus linked ScheduleBlock through one atomic approval. Legacy conversations can recover a unique Task ID from their executed create-task action when no durable dialogue-state row exists, allowing the assistant to prepare only the missing calendar block without creating a duplicate. TypeScript exact-optional-property errors are fixed, while strict Goal Plan milestone/task date validation is retained. No migration or frontend change is required. See `NEXORA_V18_20_RELEASE_NOTES_FA.md` for the change list and verification limits.


## Frontend design refresh (v12)

The web app follows the supplied NEXORA Light Premium design kit across Overview, My Tasks, Calendar, Projects (Kanban), AI Assistant and Team. Version 12 refines the shared shell, typography, spacing, responsive behavior and page surfaces; adds drag-and-drop task status changes on the project board; and connects the Team workload table to next-seven-day availability and calendar-capacity calculations from the API. The views remain data-driven rather than static screenshots. The six editable SVG references are included in `design-reference/NEXORA_UI_Design_Kit/`. See `FRONTEND_V12_RELEASE_NOTES_FA.md` and `docs/FRONTEND_DESIGN_REFRESH_V12_FA.md` for scope and verification notes.

## Frontend interaction refresh (v13)

Version 13 addresses the two interaction issues reported from the running app: the New Task dialog is rebuilt as a structured, sectioned form with project/assignee selection and a sticky action footer; the AI Assistant becomes a conversation-first workspace with formatted assistant replies, streaming states, conversation history, prompt suggestions, reviewable actions and a live project/deadline context panel. Existing API contracts are retained; task assignment uses the `assigneeId` field already supported by the API. New PNG design references are included alongside the editable SVG kit. See `FRONTEND_V13_RELEASE_NOTES_FA.md` and `docs/FRONTEND_V13_INTERACTION_REFRESH_FA.md` for scope and verification notes.

## AI assistant and core UX refresh (v14)

Version 14 focuses on a more dependable AI workspace: users can stop a response, retry an interrupted turn without duplicating the user message, regenerate the latest safe response, copy replies, search/rename/delete conversation history, and inspect pending action arguments before approval. The workspace context panel reports live API availability rather than hard-coded connection badges. The top-bar search now searches tasks, projects and documents and deep-links to the selected result. The API changes require no database migration. See `FRONTEND_V14_RELEASE_NOTES_FA.md` and `docs/FRONTEND_V14_AI_UX_REFRESH_FA.md`.

## AI intelligence and token-efficiency refresh (v16)

Version 16 improves intent routing without adding a separate model call, keeps assistant-generated wording out of user-intent classification, makes planning tools read-only by default, preserves query-specific tools when only part of a request can be prefetched, and compacts workspace data before sending it to the model. Output budgets adapt to short, normal and detailed requests; chat usage logs now distinguish provider-reported from estimated token counts. No database migration or new dependency is required. See `NEXORA_AI_INTELLIGENCE_V16_RELEASE_NOTES_FA.md` and `docs/PHASE33_AI_INTELLIGENCE_AND_TOKEN_EFFICIENCY_FA.md`.

## Phase 2 — Advanced Planning Intelligence

The Phase 2 architecture audit is recorded in [`docs/PHASE2_ARCHITECTURE_AUDIT_FA.md`](docs/PHASE2_ARCHITECTURE_AUDIT_FA.md). It identifies the current unified-planning foundation, remaining gaps in capacity, rescheduling, OKR, team intelligence and project risk, and the staged implementation order. The audit is not a claim that Phase 2 is implemented.

## Persistent dialogue intelligence (v18.9)

Version 18.9 adds a versioned PostgreSQL dialogue-state record separate from the human-readable conversation history. It preserves the original intent, verified entity references, collected slots, missing fields, last clarification question, pending approval identity, timezone and workspace scope. Follow-up turns can restore the original request when older messages have fallen outside the bounded history window. A database lease serializes requests for the same conversation across API replicas; the assistant message and final state revision commit atomically. Incomplete state expires after 24 hours, completed/idle state after 7 days, and expired state is physically pruned after 30 additional days. The HTTP contract is unchanged. Apply migration `20261206100000_persistent_ai_dialogue_state` before deploying. Legacy `{ messages: [...] }` requests remain supported but do not persist dialogue state. See `docs/NEXORA_PHASE_2B_PERSISTENT_DIALOGUE_INTELLIGENCE_FA.md` for design and verification limitations.

## AI provider resilience (v18.8)

Version 18.8 adds a provider-and-model-scoped circuit breaker to the AI Gateway. Repeated availability failures open a provider circuit; after a cooldown, only one half-open probe is admitted. A successful probe closes the circuit, while stale in-flight results cannot close a newer open circuit. Failover classification distinguishes provider availability failures from cancellation, oversized context and malformed model output. If every configured provider is open, NEXORA skips the provider calls and does not reserve a model-request quota unit. The breaker is process-local, not distributed across API/worker replicas. No database migration or new dependency is required. See `docs/PHASE_AI_PROVIDER_RESILIENCE_FA.md` for implementation details and verification limits.

## AI action orchestration and backend reliability (v18.7)

Version 18.7 connects explicit Persian/English task and calendar commands to deterministic server-side action planning, so routine writes do not depend on a model deciding whether to emit a function call. Task creation with a calendar block is prepared as one approval action; standalone calendar blocks are also supported. The parser preserves new titles and the latest date in same-time follow-ups, handles Persian day-parts and user timezones, and asks rather than guessing when a range is ambiguous. Calendar move/delete commands resolve verified internal schedule blocks before preparing a write, preserve local clock times, and refuse ambiguous or external-event targets. Natural-language approval is accepted only after the latest assistant turn explicitly requests final approval and is scoped to the action IDs shown in that turn. Identical pending writes are reused during a short retry window. The AI Gateway now fails over when a provider ignores a required function call; provider-specific forced tool-call behavior remains encapsulated in the adapter. Run `npm --prefix apps/api run ai:diagnose:tools` to verify function-calling support for configured providers. Explicit user-selected schedule times may be outside default work hours while overlap, future-time and capacity safeguards remain active. No database migration or frontend change is required. See `docs/NEXORA_V18_7_AI_ACTION_ORCHESTRATION_FA.md` for details and verification limits.

## AI calendar block management (v18.6)

Version 18.6 exposes the existing internal calendar block update and delete APIs as approval-gated AI tools. The chat router now distinguishes a calendar move from deletion (including Persian phrasing such as «از تقویم حذفش کن بزارش برای پس فردا»), requires a verified calendar read before mutation, resolves the target against returned `schedule_block` records, and refuses ambiguous or external-event targets. Date-only moves preserve the original local start/end times in the user's IANA timezone. Moving a block updates linked task dates only when those fields exactly mirrored the original block; deleting a block never deletes its task and clears mirrored task scheduling fields. Pending action IDs are recovered across the conversation rather than from only the latest assistant action message. No database migration or frontend change is required. See `docs/NEXORA_V18_6_CALENDAR_BLOCK_MUTATIONS_FA.md` for scope and verification limits.

## AI task + calendar atomic execution (v18.5)

Version 18.5 repairs the multi-turn flow where a user creates a timed task and then asks to add that same task to the calendar. The chat now restores the latest pending task action from conversation metadata, reuses its title and exact time range, and extends the same approval action instead of losing context or creating a duplicate. The `create_task` tool supports an optional `calendarBlock`; on approval, task creation and the linked schedule block are written in one Prisma transaction, with conflict, daily-capacity and dependency checks. An explicitly user-selected time may fall outside default working hours (e.g. weekend study), while overlap, past-time and daily-capacity safeguards remain enforced. Any failure rolls back both records. The time guard no longer silently interprets a bare 6–7 range as 12–13 when the user says «ظهر», and blank provider responses receive an explicit fallback. No database migration is required. See `docs/NEXORA_V18_5_TASK_CALENDAR_ATOMIC_FLOW_FA.md` for implementation details and verification limits.

## AI chat execution reliability repair (v18.4)

Version 18.4 fixes the chat execution path behind task creation and calendar scheduling. Colloquial Persian task commands such as «می‌تونی برام تسک بسازی؟» and «تسک بزار برای مطالعه» now route to `create_task`; short title answers remain attached to the original request across multiple clarification turns; a completed write is not retried into a duplicate pending action; failed tool calls are no longer reported as successfully used; and new-topic history selection is now applied to the actual model payload. Ambiguous 12-hour ranges require an AM/PM clarification before any write, while the user's local date/time and timezone are included in model context. Task start/end windows are validated before creation and update. No database migration is required. See `docs/NEXORA_V18_4_AI_EXECUTION_RELIABILITY_FIX_FA.md` for the change list and verification limits.

## Reliability and unified AI planning upgrade (v18.3)

Version 18.3 routes AI task discovery, calendar inspection and schedule proposals through the user-wide **My Work** scope: personal tasks plus team tasks assigned to the authenticated user. AI schedule proposals now persist a short-lived proposal and are applied through the same snapshot-revalidated My Work commit path used by the product API. The planner respects prerequisite dependencies by scheduling unfinished prerequisites first and leaving dependents unscheduled when prerequisites cannot be placed. Situational awareness now aggregates personal and assigned-team workload and counts the union of internal and external calendar commitments. Guest users are blocked from editing or deleting task comments, expired AI approvals and schedule proposals are closed by the scheduler, and production startup requires commercial plan limits to be enabled. Apply the new Prisma migration before deploying. See `docs/NEXORA_V18_3_RELIABILITY_UPGRADE_FA.md` for the change list and verification limits.

## AI Agent 2.0 — structured multi-step execution (v18.3)

Agent Center now supports validated execution plans with visible dependencies, a durable `waiting_input` state that accepts a clarification and resumes the same mission, one write proposal per approval cycle, post-approval verification guidance, and per-mission round/tool-call/clarification budgets. The Agent Center frontend displays the plan and the clarification form in the same mission timeline. Apply Prisma migration `20261205093000_agent_waiting_input_status` and keep the separate Agent Worker running. Configure `AI_AGENT_MAX_TOOL_ROUNDS`, `AI_AGENT_MAX_TOTAL_TOOL_CALLS` and `AI_AGENT_MAX_CLARIFICATIONS` to tune bounded execution. See `docs/AI_AGENT_2_DELIVERY_FA.md`.

## AI execution upgrade (v18.2)

Version 18.2 connects natural-language task and calendar requests to real approval-gated tools. Chat can now prepare task creation and calendar writes, distinguish existing-task scheduling from creating a new task, search tasks by title, and use the adaptive scheduler before preparing calendar blocks. A new **Agent Center** page exposes persisted multi-step missions with a live execution timeline, approval review and resume-after-approval behavior. The Agent Worker must be running for queued missions to progress. No database migration is required. See `docs/NEXORA_V18_2_AI_EXECUTION_UPGRADE_FA.md` for details and verification limits.

## Motion-level backend rework

The existing Express 5 + TypeScript backend is intentionally retained. The new core adds multi-tenant Personal/Team Workspaces, member invitations and roles, workspace-scoped Projects and Tasks, assignees, subtasks, dependencies, labels, comments, document revisions, activity feed, team analytics, workspace-aware AI actions/agent runs and user-specific scheduling of assigned team tasks.

For workspace-scoped API calls, the client sends `X-Workspace-Id`. If omitted, the API resolves the caller's Personal Workspace. The server verifies membership on every request; a workspace id is never trusted merely because it was supplied by the browser or AI model. Guests are read-only. See `docs/MOTION_API_CONTRACT.md` and `docs/API_V8.md` for endpoints and `docs/MOTION_DATABASE_NOTES.md` for migration invariants.

Backend v8 adds Google/Microsoft Calendar OAuth and event sync, recurring tasks, project milestones and Gantt-ready timeline data, a transactional workflow outbox/runner, a workspace notification inbox, and AI tools that can inspect timelines and propose recurring tasks. This is a substantial core completion, not a claim of full Motion parity. Provider push webhooks/delta sync, meeting transcription, advanced Gantt baselines, full semantic document search, attachments/storage, public API/webhooks and workspace seat-based billing remain separately scoped work.

## Run it locally

Prerequisites: Node.js 22.22.2 or newer, Docker (for PostgreSQL). The repository has separate lockfiles for `apps/api` and `apps/web`; install dependencies from the repository root with `npm --prefix apps/api ci` and `npm --prefix apps/web ci` (there is no root `package-lock.json`).

```powershell
# 1) Database  (project root)
docker compose up -d

# 2) API environment and dependencies (from repository root)
Copy-Item apps/api/.env.example apps/api/.env
notepad apps/api/.env      # set JWT_ACCESS_SECRET and GAPGPT_API_KEY
# If using this repo's fresh Docker PostgreSQL, change password dan to postgres
# in BOTH DATABASE_URL and TEST_DATABASE_URL; existing local PostgreSQL may keep dan.
cd apps/api
npm ci
npx prisma migrate deploy
npx prisma generate
npm run dev

# 3) Agent Worker (new terminal, from project root)
npm run dev:worker

# 4) Scheduler (new terminal, from project root)
npm run dev:scheduler

# 5) Web (new terminal, from project root)
cd apps/web
# No .env.local is required for local development; API_ORIGIN defaults to http://localhost:4000.
npm ci
npm run dev
```

Open http://localhost:3000, create an account, and explore **Agent Center** or **AI planner**.
For local development, `apps/api/.env.example` is the dedicated GapGPT-only template: `AI_PROVIDER=gapgpt`, `GAPGPT_MODEL=gpt-5.6-terra`, and an empty `AI_FALLBACK_PROVIDERS` value. Replace `GAPGPT_API_KEY` and generate a private `JWT_ACCESS_SECRET` before starting the API. No Gemini, Groq, Anthropic or OrcaRouter credentials are configured in this local template, and no fallback provider will be attempted. The root `.env.example` remains the full deployment reference for Docker Compose and future provider configurations. API keys must remain in `apps/api/.env` and must never be placed in the Web environment or committed to source control. The Web app needs no `.env.local` for the default local setup; if you override its API origin, put only `API_ORIGIN` in `apps/web/.env.local`. The mock provider is reserved for tests.
See `NEXORA-PHASE31-GAPGPT-INTEGRATION-FA.md` for setup, tool-calling diagnostics and data disclosure.

## Motion-level backend migration

Use Node.js `>=22.22.2` (the API package engine requirement) and PostgreSQL. The workspace migration is `apps/api/prisma/migrations/20261202120000_motion_workspace_core`; the v8 completion migration is `apps/api/prisma/migrations/20261202140000_backend_completion_core`. Back up any existing database before applying them. It creates Personal Workspaces for existing users and moves their existing projects, tasks, AI conversations/actions/runs, reminders and focus sessions into those workspaces. It also adds PostgreSQL trigger guards and a partial unique index. Test the migration on a restored database copy before production.

```powershell
cd apps/api
npm ci
npx prisma validate
npx prisma migrate deploy
npx prisma generate
npm run typecheck
npm test
```

Workspace-scoped calls send `X-Workspace-Id`; without it, the API resolves the caller's Personal Workspace. The Next.js frontend now uses the workspace-aware shell and the six-screen commercial UI refresh described in `docs/FRONTEND_DESIGN_REFRESH_V11_FA.md`. See `docs/MOTION_BACKEND_REBUILD_FA.md`, `docs/MOTION_API_CONTRACT.md` and `docs/MOTION_DATABASE_NOTES.md`.

## AI conversational quality benchmark (Phase 53)

Run the offline router/dialogue preflight without calling a provider:

```powershell
npm --prefix apps/api run ai:benchmark:conversation
```

Run the opt-in live-provider smoke suite (tool calls are observed only; write tools are never executed):

```powershell
npm --prefix apps/api run ai:benchmark:conversation -- --live --suite=smoke
```

Use `--suite=full` for task deletion/completion and calendar-move scenarios. Live provider calls may be billable. The benchmark does not write to the database or persist usage events. See `docs/PHASE53_LIVE_CONVERSATIONAL_QUALITY_BENCHMARK_FA.md`.

## Tests

```powershell
cd apps/api; npm test                      # all tests, needs PostgreSQL (uses the nexora_test database)
cd apps/web; npm run typecheck             # types
cd apps/web; npm run test:smoke            # renders every page against a RUNNING API with a real user
```

## What is in the product today

| Area | Features |
|---|---|
| Auth | Register, login, silent refresh (rotating refresh token), logout, logout everywhere, change password, delete account; personal workspace auto-provisioning |
| Workspace & teams | Personal/team workspaces, invitations, membership roles, owner transfer, guest read-only access, activity feed, workspace labels |
| Team analytics & search | Workspace overview, project/task status, overdue and due-soon risk, completion trend, focus metrics, member workload/capacity and workspace-scoped global search |
| Knowledge | Workspace documents with structured JSON content and revision history |
| Overview | Next milestone, today's focus, stats, goal progress, recent projects |
| Tasks | Workspace-scoped filters, assignees, priority (including urgent), due/start dates, subtasks, dependencies, labels, comments, search, edit and pagination |
| Projects | Workspace-scoped create/edit/archive/delete, project owner, priority, dates, per-project task list, project milestones and Gantt-ready timeline API |
| Goals | Create/edit, health (on track / at risk / overdue), milestones with tasks, pause/complete/abandon, AI re-plan |
| Calendar | Day/week/month planner, schedule blocks, conflict detection, adaptive scheduling, Google/Microsoft OAuth sync, external event CRUD and external-event conflict checks |
| AI planner | Clarifying questions, plan draft, edit everything, apply (one transaction), assistant chat with approve/reject for every change |
| Agent Center | Persisted mission runs, ordered execution timeline, registered tool calls, approval-gated write actions, run history, cancellation and resume after approval |
| Automation & Inbox | Workspace workflow triggers/actions with durable outbox and run history; per-user inbox, unread counts and read state |
| Focus & reminders | Workspace-scoped focus/break timer and reminders; team task links are restricted to the assigned member; server-side expiry completion and Web Push; recurring task definitions and generated occurrences |
| Daily assistant | Timezone-aware morning briefings and evening reviews, workload insights, priorities, routine progress and saved briefing history |
| Adaptive planning (Phase 6) | Learns focus windows from rated sessions, calibrates estimates from linked focus time, considers energy/focus demand, respects task prerequisites and offers explainable proposals before commit |
| Settings | Name, timezone, language, week start, reminders, morning/evening briefing times, push devices, weekly availability, daily work capacity and planning buffer |

## Planning experience update

The calendar now supports three connected views over the same saved schedule:

- **Day:** an hourly timeline across the full 24 hours. Select an hour to create a block pre-filled with that date and start time.
- **Week:** compare all seven days, see scheduled blocks and completion progress, and jump straight into a day.
- **Month:** scan the month at a glance, open any date in the daily timeline, or add a block directly from a date cell.

The view selector, previous/next navigation, and Today action work across all three modes. Scheduled time, completion, and missed-block counts summarize the selected range. All dates are calculated in the account timezone; block writes continue to use the API's overlap checks, and the existing auto-scheduler and task/project integrations remain in place.

## Hardening updates included in this archive

- Draft plans are read and revalidated inside the apply transaction, using current dates and task state.
- Concurrent draft edits cannot overwrite a draft after it has been applied or rejected.
- AI write actions use a distinct `executing` state; they are no longer labelled successful before the tool returns successfully.
- The Planner shows saved pending/running AI actions after a page refresh, with approve/reject controls for pending actions.
- New integration coverage checks stale-draft rejection and persisted action-state listing.

## Personal planning rules (Phase 2)

Users can now configure a daily work cap (1–16 hours; default 6 hours) and a scheduling buffer (0–120 minutes; default 10 minutes) in Settings. These values are persisted in `UserPreference` and passed into the deterministic auto-scheduler. Existing calendar commitments count against the work cap, and the configured buffer is reserved around existing events and between generated focus blocks. Weekly availability remains configurable in the existing editor.

When updating an existing checkout, run these commands from `apps/api` before starting the API:

```powershell
npx prisma migrate deploy
npx prisma generate
```

The migration adds database defaults and range constraints, so existing users keep the Phase 1 behavior without needing to re-enter preferences. See `docs/PHASE2_PERSONAL_PLANNING_FA.md` for details.

## Agent Center execution model

The Agent Center is a first execution layer over the existing NEXORA tool registry. It can inspect tasks, goal/workload progress and proposed schedules. Mutations such as creating/updating tasks or creating projects are queued as approvals; the run pauses until all actions in that tool-call round are approved or rejected, then resumes with the real action results. Run history and timeline steps are persisted in PostgreSQL.

Endpoints are mounted under `/api/v1/ai`:

- `POST /runs` — start a mission with `{ "objective": "Review my workload and recommend next steps" }`.
- `GET /runs` — list recent runs with pagination and an optional status filter.
- `GET /runs/:id` — fetch one run, ordered timeline and associated approval actions.
- `POST /runs/:id/cancel` — cancel a queued, active or approval-paused run.

**Execution model:** missions are persisted in PostgreSQL and dispatched by the separate `worker.ts` process, not by the HTTP API process. Worker claims use an atomic status transition and stale interrupted runs are closed without replaying uncertain side effects. An in-flight model call is not automatically replayed after a crash; external side effects still need explicit idempotency/reconciliation before broader integrations are added. Run `npm run dev:worker` alongside the API during local development.

## Connecting a real model later

To switch providers, only `apps/api/.env` needs changing. For Gemini free-tier access:

```env
AI_PROVIDER=gemini
GEMINI_API_KEY=your-key-from-google-ai-studio
GEMINI_MODEL=gemini-3.1-flash-lite
GEMINI_PROXY_URL=socks5://127.0.0.1:10808
```

`GEMINI_PROXY_URL` is used only by Gemini. The example assumes a local SOCKS5
listener on port `10808` (commonly V2RayN); for an HTTP CONNECT listener use
`http://127.0.0.1:10808`. Leave it unset to connect directly. The Gemini model
is always read from `GEMINI_MODEL`, independently of `AI_MODEL`.

Anthropic is also supported if you have a separate Anthropic API key. For local setup, use the Claude
model ID shown as `active` by your account's Models API response. The API package includes
`npm run ai:diagnose:anthropic` to verify text generation and tool calling before using Agent Center.

The model never touches the database. Plans are validated before they are shown, edits are validated again,
and chat tools that change data become pending actions that only run after you press Approve.


## Realistic auto-scheduling (Phase 1)

The auto-scheduler respects the account's local-time availability and existing calendar commitments. It applies a default daily work limit of 360 minutes, reserves 10 minutes around existing events and between proposed blocks, splits long tasks when possible, marks overdue or impossible tasks as unscheduled, and explains why a task could not fit. The review dialog displays planned work, remaining capacity and an expandable daily overview. Proposals are still review-only until explicitly committed. See `docs/PHASE1_CAPACITY_ENGINE_FA.md` for implementation details and test notes.


### Routines & habits

The Routines page supports recurring daily, weekly, and monthly habits. Apply database changes with `npx prisma migrate deploy` in `apps/api`, then regenerate Prisma Client with `npx prisma generate`. See `docs/PHASE3_ROUTINES_HABITS_FA.md` for the Persian setup guide.


## Focus timer and reminders (Phase 4)

The **Focus & reminders** workspace adds persisted focus/short-break/long-break sessions, task-linked focus blocks, pause/resume/complete/abandon actions, recent focus history, and user-created time-based reminders. Reminder records are stored in PostgreSQL and can be snoozed, dismissed, or cancelled. If the user grants browser notification permission and has the authenticated NEXORA app open, a lightweight client monitor checks due reminders every 30 seconds; a workspace-level focus monitor also completes expired sessions even after navigating away from the Focus page. The existing `remindersEnabled` preference is respected.

**Phase 4 scope note:** the original foreground-only reminder behavior is retained as a fallback for devices without a Push subscription. Phase 5, documented below, adds server-side completion for expired timers and Web Push delivery while the app tab is closed. Browser notifications require HTTPS (or localhost) and user permission.

When updating an existing checkout, run from `apps/api`:

```powershell
npx prisma migrate deploy
npx prisma generate
```

The migration creates `Reminder` and `FocusSession`. For tests, `npm test` in `apps/api` requires the configured PostgreSQL test database. The new unit and integration coverage is in `tests/unit/focus-time.test.ts` and `tests/integration/focus-reminders.test.ts`. See `docs/PHASE4_FOCUS_REMINDERS_FA.md` for the Persian setup guide.


## Daily assistant and background notifications (Phase 5)

The **Daily assistant** page combines the user's current workload, due and overdue tasks, calendar blocks, routines, completed focus time and nearby goal deadlines into a single daily view. Its suggestions are deterministic and data-based in this phase; they are not generated by an external LLM. Morning briefings and evening reviews can be scheduled in the account timezone, saved to PostgreSQL and marked as read.

Background notifications use the browser Push API, a root-scope service worker and VAPID application-server keys. Configure `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and a real `VAPID_SUBJECT` in `apps/api/.env`; generate a pair once with `node scripts/generate-vapid-keys.mjs` from `apps/api`. Keep the private key out of source control and use the same key pair across all API instances. The user must enable notifications for each device from Settings → Device notifications. Production requires HTTPS.

The separate Scheduler process checks due work every 30 seconds and stores push deliveries in a durable PostgreSQL queue with unique dedupe keys, row-level claiming, stale-lock recovery and exponential retry. Queue queries skip already-queued items to avoid starvation during high-volume periods. Reminder jobs are invalidated when a user snoozes, reschedules, dismisses or completes the reminder; the scheduler re-checks current reminder and notification preferences immediately before sending. Keep the Scheduler process running continuously. Push endpoint validation is allow-listed to common browser providers to reduce SSRF exposure. Install the Phase 5 migration and regenerate Prisma Client before starting the updated services:

```powershell
cd apps/api
npm install
npx prisma migrate deploy
npx prisma generate
```

See `docs/PHASE5_SMART_ASSISTANT_FA.md` for the Persian setup guide, VAPID setup and operational notes. The Phase 5 integration tests require the configured PostgreSQL test database.


## Adaptive planning (Phase 6)

The adaptive planner is a conservative, deterministic learning layer over the existing scheduler (it does not require an external LLM). Users can rate completed focus sessions from 1–5 and record interruptions. The profile groups those observations by the account timezone and only uses a time window after at least three rated sessions have been recorded there. Unknown windows remain neutral.

Tasks can declare required energy, required focus, whether the work can be split, and up to 20 prerequisite tasks. The API validates that dependencies belong to the same user, rejects self/circular dependencies, serializes graph edits per account, prevents deletion of prerequisites still needed by open tasks, and excludes blocked tasks from auto-scheduling until their prerequisites are completed. The schedule proposal explains estimate adjustments and blocked tasks; it is still review-only until the user commits it.

Duration calibration is intentionally cautious: it needs at least three completed tasks in the same demand category, and it uses only focus sessions linked to those tasks that started before task completion. The result is tracked focus time, not an assumed measure of every minute spent on a task; untracked work should not be inferred. Corrections are shrunk toward the user's original estimate and clamped to avoid extreme changes. The profile uses a rolling 180-day observation window.

To update an existing checkout, back up PostgreSQL first, then run in `apps/api`:

```powershell
npm install
npx prisma migrate deploy
npx prisma generate
```

See `docs/PHASE6_ADAPTIVE_PLANNING_FA.md` for the setup guide and the data required before personalization becomes reliable.


## Visual experience refresh (Phase 7)

The web app now uses a more cohesive NEXORA visual system: a deep-ink workspace sidebar, softer neutral canvas, consistent card and button surfaces, clearer page headers, responsive mobile navigation, and a redesigned overview dashboard focused on the next milestone, today's schedule, progress metrics and recent projects. The refresh is presentation-only; it does not require a database migration or changes to API keys. Keep your existing `.env` and `.env.local` files. See `docs/PHASE7_VISUAL_REFRESH_FA.md` for the Persian change log and verification notes.

## Adaptive visual experience (Phase 8)

The web app now has a consistent warm-minimal interface across the overview, planning, calendar, tasks, projects, goals, routines, focus, assistant, agent, settings and authentication screens. The workspace navigation stays in deep midnight blue, while the content surfaces adapt between warm daylight and calm midnight palettes. Users can select **Automatic** (follows the device appearance), **Light** or **Dark** from the top bar; the choice is persisted locally and updates the whole app. The overview dashboard has been redesigned around a photographic workspace hero, quick actions, real account metrics, today's schedule, goals and projects. Shared cards, buttons, tabs, form fields and page headers use a consistent surface system, and page/card transitions respect `prefers-reduced-motion`.

The photo hero uses a remote Unsplash image with a CSS gradient fallback. No database migration or API changes are required. Keep the existing API and web environment files. See `docs/PHASE8_VISUAL_SYSTEM_FA.md` for the Persian design notes and image credit.


## Central AI architecture

All product model calls are routed through `apps/api/src/modules/ai/gateway.ts`. The gateway applies per-process FIFO concurrency control, bounded queue length, feature-specific output-token budgets, tool-call limits, and privacy-safe latency/usage logs. Chat, Agent, goal clarification, goal planning, and re-planning use this same entry point. Provider adapters remain interchangeable behind the `AiProvider` contract. See `docs/AI_ARCHITECTURE_FA.md` for the design and the remaining requirements before multi-replica production deployment.

## AI provider: GapGPT

Phase 31 adds GapGPT Chat Completions as a provider for the existing NEXORA AI Gateway. Configure `AI_PROVIDER=gapgpt`, `GAPGPT_API_KEY`, `GAPGPT_BASE_URL`, and `GAPGPT_MODEL` in `apps/api/.env`, then run `npm run ai:diagnose:gapgpt` from `apps/api`. The model supplies language and tool-call decisions; NEXORA continues to own Agent orchestration, tools, memory, approvals and scheduling. See `NEXORA-PHASE31-GAPGPT-INTEGRATION-FA.md` for details.

For OrcaRouter, see `docs/ORCAROUTER_SETUP_FA.md` and configure `AI_PROVIDER=orcarouter`, `ORCAROUTER_API_KEY`, `ORCAROUTER_BASE_URL`, and `AI_MODEL` in `apps/api/.env`.


## Environment configuration

For local API/Worker/Scheduler processes, copy `apps/api/.env.example` to `apps/api/.env`; this file intentionally configures GapGPT only and leaves failover disabled. For Production Compose, use the root `.env.example` as the full deployment reference, copy it to `apps/api/.env.production`, and replace every placeholder, local URL and database setting. Never copy API provider keys into the Web environment. See `NEXORA_V18_33_0_NEXT_STEPS_FA.md` for the current local setup sequence and `docs/PHASE54_1_BENCHMARK_ROUTING_HARDENING_FA.md` for routing details.

## Production deployment topology

The HTTP API, Agent Worker and time-based Scheduler run as separate processes. The production container setup is in `docker-compose.production.yml`; deployment notes and scale constraints are in `docs/SCALING_ARCHITECTURE_FA.md`. The production compose file intentionally starts one API and one Scheduler replica as a conservative default. The current API rate limiter uses an atomic PostgreSQL-backed shared store, so rate-limit counters are consistent across API replicas; horizontal scaling still requires load testing, connection-pool sizing and database-capacity review.

Prepare `apps/api/.env.production` from the single root `.env.example`, replace all secrets, production URLs, database settings and provider settings, then run from the repository root:

```powershell
docker compose --env-file apps/api/.env.production -f docker-compose.production.yml up -d --build
```

Only the Web service is published on port 3000; put it behind a TLS reverse proxy or managed ingress for public deployment. PostgreSQL remains private to the compose network.

## Backend account security

The latest backend phase adds email verification, password recovery, device-session management, and a PostgreSQL-backed shared rate limiter. See `docs/ACCOUNT_SECURITY_PHASE3_FA.md` for endpoints and deployment configuration.

## Commercial backend phase

The commercial backend adds plan entitlements, subscription records, account roles/status, user billing APIs and protected admin APIs. See [`docs/COMMERCIAL_BACKEND_PHASE_FA.md`](docs/COMMERCIAL_BACKEND_PHASE_FA.md) for endpoint contracts, plan limit semantics, the first-admin bootstrap procedure, migration/test commands and the explicit payment-provider limitations. A live payment processor is not connected yet.


## Web account, billing and administration experience

The web app includes registration and email verification, password recovery, signed-in device management, a plan and usage page, and a protected administration console. Online payment checkout is intentionally disabled until a payment provider is selected. See `docs/FRONTEND_COMPLETION_FA.md` for the current route map, API integration notes and verification limitations.


## نقشه راه تجاری بک‌اند

برای اهداف جامع محصول، معماری هدف، هوش مصنوعی، برنامه‌ریزی شخصی، Workspace تیمی، امنیت، Billing، Admin، مقیاس‌پذیری و معیارهای پذیرش تجاری، فایل `NEXORA_BACKEND_COMMERCIAL_PRODUCT_ROADMAP_FA.txt` را ببینید.
