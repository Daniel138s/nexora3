# NEXORA AI Assistant — Pro Chat-first Design Handoff

## Files
- `NEXORA_AI_Assistant_01_Empty_State.svg` — primary empty/new-conversation screen; import into Figma.
- `NEXORA_AI_Assistant_02_Conversation_Approval.svg` — active conversation with a structured, approval-first AI result.
- PNG files are previews only.

## Design intent
A deliberately chat-first workspace. The conversation is the primary surface, not a dashboard. The visual language is intentionally near-monochrome: white, soft gray, graphite, with green/red reserved only for semantic status. Global navigation is reduced to a 76 px icon rail. Conversation history is opened on demand from the History control; it is not a permanent second column. The main conversation uses a readable max-width and generous whitespace.

The interface should feel calm, premium, precise, and fast. Use the existing NEXORA brand, not a visual clone of any reference product.

## Inspiration and what to borrow
Reference links:
- Motion product overview: https://www.usemotion.com/
- Motion AI productivity platform explainer: https://www.usemotion.com/help/getting-started/what-is-motion
- Linear UI refresh: https://linear.app/changelog/2026-03-12-ui-refresh
- Linear redesign introduction: https://linear.app/changelog/2024-03-20-new-linear-ui

- Motion's official product description explains its AI chat as a context-aware surface across tasks, projects, calendar events, and docs. Apply the idea as subtle connected-workspace context and inline structured results, without turning the chat landing page into a dashboard.
- Linear's UI refresh discusses consistent headers, navigation and view controls, clearer scanning, refined icons, and a quieter sidebar that lets the main content stand out. Apply this through the slim rail, restrained header, consistent icon sizing, and emphasis on conversation content.
- Do not copy logos, exact layouts, illustrations, wording, or brand assets from Motion or Linear.

## Design tokens
### Color
Use a restrained, near-monochrome palette. Avoid purple/blue gradients and decorative colored surfaces. All task-category chips and category rails use neutral gray; reserve muted green only for confirmed/healthy states and muted red only for errors.
- App background: `#FAFAFA`
- Surface: `#FFFFFF`
- Soft surface: `#F6F7F8`
- Main text: `#242735`
- Secondary text: `#777E88`
- Muted text: `#A0A5B2`
- Border: `#E8EAF0`
- Primary action: graphite `#30353C`
- Category chips and rails: neutral gray `#F3F4F5` / `#737A84`
- Selected surface: `#F1F2F4`
- Success: muted green `#20B981` (semantic only)
- Danger: muted red `#E56A78` (semantic only)

### Typography
- Font family: Inter, with system-ui / Segoe UI fallback.
- Page hero: 38 px / 700, slightly negative tracking.
- Body: 14–15 px / 400–500.
- UI labels: 10–12 px / 500–700.
- Keep Persian fallback to Vazirmatn and support true RTL layout, not merely right-aligned LTR.

### Layout
- Desktop artboard: 1600 × 1000.
- Global rail: 76 px.
- Top application bar: 70 px.
- Assistant header: 66 px.
- Main conversation max width: 896 px.
- Main composer radius: 20 px.
- Cards: 16–18 px radius; 1 px neutral border.
- Use an 8 px spacing scale wherever practical.

## Interaction and motion specification
Keep motion functional and understated; avoid decorative parallax or continuous floating effects.
- Sidebar item hover: 140–160 ms ease-out; background and icon color only.
- History drawer: 180–220 ms ease-out, slide from left with opacity; overlay at 10–14% black; trap focus; Escape closes.
- Composer focus: 160 ms; border transitions to graphite and a low-opacity 2 px neutral focus ring appears.
- Send action: button compresses to 0.98 scale for 100 ms; then show the user message and assistant streaming state.
- Assistant response: reveal in readable chunks; do not animate every character if it harms perceived latency.
- AI result card: enter with opacity + translateY(8 px) over 180 ms.
- Approve action: show loading state, then a confirmed success state only after the backend confirms success.
- Respect `prefers-reduced-motion`; disable nonessential movement.

## Product behavior requirements
1. Keep the existing backend, API contracts, auth, permissions and approval workflow intact.
2. The UI must use real workspace data. The text and schedule shown in the SVG are illustrative only.
3. The History button opens a drawer or popover; do not reintroduce a permanent conversation column.
4. The workspace context indicator must represent actual connected/available data, not hardcoded green status.
5. Empty-state prompt chips should populate the composer or submit an explicit prompt; they must not be inert.
6. The composer supports multiline input, Enter-to-send, Shift+Enter newline, attachments if currently supported, and disabled/loading states.
7. AI operations that mutate data must show a structured preview and require explicit approval. Approve only the exact pending operation shown to the user.
8. Approval buttons must reflect pending, submitting, success, and error states. Never display success before server confirmation.
9. Structured results should be responsive and readable on narrow screens; on mobile, the rail becomes a compact bottom/overlay navigation and the composer remains reachable.
10. Add complete keyboard focus states, accessible labels, and screen-reader semantics.
11. Maintain LTR English and RTL Persian; switch layout direction, message alignment, and composer tools coherently.

## Suggested component architecture
- `AssistantShell`
- `GlobalRail`
- `WorkspaceTopbar`
- `AssistantHeader`
- `ConversationHistoryDrawer`
- `ChatViewport`
- `EmptyConversationState`
- `ConversationTimeline`
- `UserMessage`
- `AssistantMessage`
- `StructuredResultCard`
- `SchedulePreviewCard`
- `ApprovalFooter`
- `MessageComposer`
- shared icon buttons, tooltips, menus, focus styles, and skeletons.

## Acceptance criteria
- The first visual priority is always the conversation and composer.
- No always-visible conversation-history column on desktop.
- Preserve the existing product behavior and API contracts.
- No fake data, nonfunctional buttons, or placeholder success states.
- Match the supplied Figma frames at 1600 × 1000, then adapt responsively.
- Verify both English LTR and Persian RTL and all loading/error/approval states.
