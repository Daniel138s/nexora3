# NEXORA — Persian / English UI foundation

This update adds a persistent application-language layer for Persian (`fa`) and English (`en`).

## What changed

- Added `LanguageProvider` with persistent locale storage (`nexora-locale`).
- Sets the document `lang` and `dir` attributes and exposes a small translation helper.
- Added a quick language toggle to the authenticated workspace top bar.
- The top-bar toggle also persists the locale to `/users/me/preferences`, so the API's existing locale-aware AI prompts use the same language.
- The Settings language preference now controls the application UI as well as AI response language.
- Added RTL layout rules for the workspace shell, sidebar, top bar, navigation, form controls and chat content.
- Added Persian translations for the workspace navigation, common page headings, Planner, Assistant chat and key Agent Center controls.
- Uses Persian-friendly system font fallbacks (Vazirmatn / IRANSansX / Tahoma) without requiring a remote font request.
- Keeps the existing light/dark theme and all existing API / Groq integrations.

## How to use

1. Start the API and web app as usual.
2. Sign in and use the `فا / EN` button in the top bar, or open Settings → Preferences.
3. Select فارسی or English. The selection is saved in browser storage and the authenticated user's preferences.
4. New AI conversations, Planner drafts and Agent missions use the saved server-side locale. Existing messages are not translated retroactively.

## Notes

This is the localization foundation and first UI pass. The shared shell, navigation, common headings and primary AI surfaces are localized. Several feature-specific forms, empty states, validation messages and historical labels in Tasks, Goals, Projects, Calendar, Focus and Routines still contain English copy and should be migrated to translation keys in the next pass. RTL direction is applied globally, with additional layout overrides for the workspace shell.
