# Bingyan Hackathon Skeleton

> Repository skeleton for a hackathon submission: the product itself is not defined yet.

## Purpose

This repository is the starting point for a hackathon project. It holds the constraints of the submission, a small framework-agnostic TypeScript scaffold for calling the Bingyan Open Platform, and the product document. Implementation will be added after the product idea is defined.

## Hackathon category

Campus Product — a product built from the perspective of university students' needs.

## Target platform

Hustoday, the HUST campus app by Bingyan Studio.

The code here is intentionally framework-agnostic so it can be ported into Hustoday later. No integration with Hustoday exists today, and none is claimed.

## Data source

Bingyan Open Platform (https://open.bingyan.net).

- REST base URL: `https://open.bingyan.net/v1`
- Authentication: Bearer token sent as `Authorization: Bearer $BINGYAN_API_KEY`

The key is server-side only. It must never be committed to this repository or embedded in a client app. Copy `.env.example` to `.env` and fill in your own key locally.

## Prerequisites

- Node.js 18 or newer
- npm
- Git
- Optional: the `bingyan` CLI, for discovering campus API capabilities:

  ```sh
  curl -fsSL https://open.bingyan.net/install.sh | sh
  ```

## Project structure

```text
.
├── .env.example
├── .gitignore
├── README.md
├── package-lock.json
├── package.json
├── tsconfig.json
├── product/
│   └── README.md
└── src/
    ├── README.md
    ├── bingyan/
    │   ├── client.ts
    │   └── types.ts
    ├── config.ts
    └── index.ts
```

The optional submission artifacts (user flow and prototypes) do not exist yet.

## Run and verify

From the repository root:

```sh
npm install
npm run typecheck
```

`npm run typecheck` runs `tsc --noEmit` against the strict settings in `tsconfig.json`.

## Documentation

- [Product requirements](product/README.md)
- [Implementation notes](src/README.md)
