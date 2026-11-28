# ADR 0001: Guest mode runs on a local stand-in for the REST API

Date: 2026-11-28 · Status: accepted

## Context

Visitors should be able to try DödsboGuiden without an account, with their data kept only in the browser and moved to the database only if they create an account. The whole client talks to the server through one function, `apiFetch()`, and dozens of pages and modals depend on the exact response shapes of `/api/projects/...`.

## Decision

In guest mode `apiFetch()` hands each call to `client/src/guest/localApi.ts`, which answers it from `localStorage` with the same shapes and validation as the server. Pages and modals are unchanged. Specifically:

- **Allowlist to the server.** Only sign-in/sign-up, the public contact form and quiz, and `/stats/*` reach the network in guest mode (`guestRouting.ts`). Anything else is answered locally or refused, so a new endpoint cannot leak guest data by default.
- **One source of truth for the checklist.** The adapter imports the server's `checklistTemplate.ts`, `dueDate.ts` and `onboarding.ts` directly, so a guest's checklist is identical to a real one.
- **Lazy chunk.** The adapter, including the template, is a separate ~85 kB chunk that only guests download.
- **Migration by import.** `POST /api/import/guest` recreates the guest's projects in one transaction. Its zod limits mirror `GUEST_LIMITS` in the adapter.
- **Anonymous statistics.** The `GuestStat` table holds only event type and time, behind a fail-closed Turnstile check.

## Consequences

- When an endpoint's behaviour changes, the adapter may have to change with it. `localApi.test.ts` and the E2E tests cover the main paths, but they don't prove parity for every field.
- Validation exists twice, once in the server's zod schemas and once in the adapter's hand-written checks. If they diverge, guest data can become impossible to import, so the two must be changed together.
- Server-only features (documents, invitations, notifications, reports) are explicitly refused in guest mode and shown as "create an account" prompts.

## Alternatives considered

- **Guest-specific components and state:** this would mean rewriting or forking every page, and a second UI to keep in sync.
- **Anonymous server-side accounts:** these would store guest data on the server, which the requirements rule out.
- **A service worker intercepting fetch:** the same idea, but harder to test and debug, and riskier to roll out.
