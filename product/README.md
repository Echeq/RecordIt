# Product

> Product requirements document for the hackathon submission; the product itself is not defined yet.

## Status

Scaffolding only. No features are implemented and no product decisions have been made. This document records the fixed constraints of the submission and the questions that must be answered once a product idea is chosen.

## Hackathon category

Campus Product — a product built from the perspective of university students' needs.

## Target platform

Hustoday, the HUST campus app by Bingyan Studio.

The code is framework-agnostic, so it can be ported into Hustoday later. There is no existing integration with Hustoday today, and this document does not claim one.

## Data source

Bingyan Open Platform, REST base `https://open.bingyan.net/v1` (platform site: https://open.bingyan.net).

Authentication is a Bearer token supplied through the `BINGYAN_API_KEY` environment variable. The key is used server-side only and must never be exposed to a client.

Domains the platform exposes: courses, schedule, hot, wiki, badminton, notifications, profile.

This list is factual about what the platform offers. It does not mean the product will consume every domain; the subset actually used will be chosen together with the product idea.

## Not yet defined

- Users: not yet defined.
- Problem: not yet defined.
- Features: not yet defined.
- Success metrics: not yet defined.

These will be written only when a real idea exists. Nothing in this document should be read as a product decision.

## Open questions

1. Which campus pain point does this solve, and for whom at HUST?
2. Which student segment is the primary user, and what do they do today without this product?
3. Which Bingyan domains does the product consume, and why is each one necessary?
4. What is the single demo-able end-to-end flow that can be shown at the hackathon?
5. How does the product embed into Hustoday, and which entry point and surface does it use (tab, card, notification)?
6. What observable signal during the demo proves success, and how is it measured?
7. What is explicitly out of scope for the hackathon build?

## Optional artifacts

Per the submission rules, these artifacts are optional and will be added only when real content exists:

- `product/user-flow.md` — user flow diagram.
- `product/prototype/` — prototype and UI mockups.

Neither exists yet.
