# Bingyan TypeScript scaffold

> Implementation notes for the TypeScript scaffold in `src/`: what each file owns, how a request flows from environment variables to a typed API call, and how to extend or port it.

## Architecture

The scaffold is deliberately small. It is framework-agnostic and uses the native `fetch` implementation only; there is no HTTP library, no ORM, no bundler-specific code and no runtime dependency beyond Node's built-ins.

| Path | Owns |
| --- | --- |
| `src/config.ts` | Environment loading. Exports `BingyanConfig`, `MissingApiKeyError`, `loadConfig`, `API_KEY_ENV_VAR`, `API_BASE_URL_ENV_VAR` and `DEFAULT_API_BASE_URL`. Reads `BINGYAN_API_KEY` and the optional `BINGYAN_API_BASE_URL`, trims both and strips trailing slashes from the base URL. |
| `src/bingyan/types.ts` | Transport-level types only: `HttpMethod`, `QueryValue`, `QueryParams`, `RequestOptions`, `ApiErrorShape` and `ApiResult`. No product or domain models live here. |
| `src/bingyan/client.ts` | `BingyanClient`, `BingyanApiError` and `BingyanClientOptions`. Builds the URL and query string, attaches headers, serializes JSON bodies, parses responses and turns every non-2xx response into a `BingyanApiError`. |
| `src/index.ts` | Public entry point. Exports `createClient` and `CreateClientOptions` and re-exports the config, client and type symbols above. Importing it has no side effects; the API key is read only when `createClient()` runs without an explicit config. |
| `package.json` | Private CommonJS package named `bingyan-hackathon`. Holds the `typecheck` script and two dev dependencies (`typescript`, `@types/node`). There is no `dependencies` block. |
| `tsconfig.json` | Strict TypeScript targeting ES2022 with `module: commonjs`, `moduleResolution: node`, `types: ["node"]`, `noEmit: true` and `skipLibCheck: true`. Only `src` is included. |

Data flow for one call:

1. `loadConfig(process.env)` reads `BINGYAN_API_KEY`; a missing or whitespace-only value throws `MissingApiKeyError`.
2. The base URL is taken from `BINGYAN_API_BASE_URL` when set, otherwise from `DEFAULT_API_BASE_URL` (`https://open.bingyan.net/v1`).
3. `createClient()` builds a `BingyanClient` with that `BingyanConfig`.
4. A caller-facing function invokes `client.get`, `post`, `put`, `patch`, `delete` or `request` with a path, query parameters and an optional JSON body.
5. The client calls the injected `fetchImpl` (the global `fetch` by default), parses the body, returns it typed as the caller's `T`, or throws `BingyanApiError` with the status and parsed body.

## Conventions

- Strict TypeScript, no implicit `any`, no `@ts-ignore`. The compiler settings in `tsconfig.json` are the contract.
- Zero runtime dependencies. `package.json` lists only dev dependencies; anything added at runtime must be justified before it is merged.
- English identifiers, comments and commit messages.
- Errors are typed classes (`MissingApiKeyError`, `BingyanApiError`), not thrown strings and not bare `Error` instances.
- Never log, serialize, echo or persist the API key. The key lives in `BingyanConfig` and in the `Authorization` header only.
- One client call site per feature module. A module owns its paths and types; expose a small function that returns domain data rather than leaking `BingyanClient` to callers.

## Bingyan API integration

- Base URL: `https://open.bingyan.net/v1`, overridable with `BINGYAN_API_BASE_URL`.
- Authentication: `Authorization: Bearer $BINGYAN_API_KEY`.
- Headers: `Accept: application/json` on every request; `Content-Type: application/json` is added when a body is present.
- Non-2xx responses are surfaced as `BingyanApiError` with `status` and `body`, plus a message derived from `message`, `error`, `detail` or the raw text.
- The key is read from the environment. It must never be embedded in a browser or mobile client and must never be committed to the repository. Any browser- or mobile-facing use requires a server-side proxy that holds the key.
- No automatic retries, no caching and no request logging are built in; a `signal` can be passed through `RequestOptions` for cancellation.

The CLI on this machine reports seven platform domains. They are listed here as capabilities, not as a claim that the product uses all of them:

| Domain | Operation IDs reported by `bingyan catalog` |
| --- | --- |
| `courses` | `searchCourses`, `getCourseDetail`, `listHotCourses`, `listCompletedCourses`, `listCourseFavorites`, `addCourseFavorite`, `deleteCourseFavorite`, `getCourseReview`, `createCourseReview`, `deleteCourseReview`, `listMyCourseReviews`, `replyCourseReview`, `deleteCourseReply` |
| `schedule` | `listScheduleTerms`, `getScheduleTerm`, `listScheduleDays` |
| `hot` | `listHotPosts`, `searchHotPosts`, `getHotPublisher`, `listHotComments`, `listHotReplies`, `createHotComment`, `deleteHotComment`, `listHotFavorites`, `addHotFavorite`, `deleteHotFavorite`, `listHotFollowing`, `listHotFollowingPosts`, `followHotPublisher`, `unfollowHotPublisher` |
| `wiki` | `searchWiki`, `getWikiPage`, `listWikiCategories`, `listWikiCollections`, `listWikiComments`, `createWikiDownloadURL`, `listWikiFavorites`, `addWikiFavorite`, `deleteWikiFavorite` |
| `badminton` | `listBadmintonMatches`, `getBadmintonMatch`, `applyBadmintonMatch`, `leaveBadmintonMatch`, `listMyBadmintonMatches` |
| `notifications` | `listNotifications`, `createNotification`, `deleteNotifications` |
| `profile` | `getProfile` |

Discovery commands, run locally and read-only:

```sh
bingyan catalog                 # capability index, including domains and operation IDs
bingyan catalog --domain courses
bingyan <domain> --help         # commands within a domain
bingyan schema <operationId>    # method, path, parameters, scopes, rate limits
```

`bingyan guide` additionally notes that an API key created on the platform carries only the scopes chosen at creation time, and that keys are read from `BINGYAN_API_KEY` and sent as a Bearer token.

## Adding a module

1. Create a folder under `src/`, for example `src/courses/`, with an `index.ts` entry point for the module's public surface.
2. Add the minimal types the module needs. Put transport shapes in `src/bingyan/types.ts` only if they are shared; module-specific response types stay in the module folder.
3. Call the client from one place in that folder, for example a `searchCourses(client, keyword)` function that builds `query` and returns a typed result. Do not construct `fetch` calls directly.
4. Keep zero runtime dependencies. Reuse `BingyanClient` rather than adding an HTTP or validation library.
5. Check the work with `npm run typecheck` before opening a pull request.

A minimal module call looks like this:

```ts
import type { BingyanClient } from "../bingyan/client";

// The concrete response type comes from `bingyan schema searchCourses`.
export function searchCourses(
  client: BingyanClient,
  keyword: string,
): Promise<unknown> {
  return client.get("/courses/search", {
    query: { keyword },
  });
}
```

The path excludes the `/v1` prefix because it is already part of the base URL. Field names in real responses come from `bingyan schema <operationId>`; replace `unknown` with the documented shape instead of guessing it.

## Porting into Hustoday

The scaffold is plain TypeScript with no framework coupling. To port it:

1. Copy `src/bingyan/` (client and types) and `src/config.ts` into the Hustoday codebase, adjusting relative imports to match that repository's layout.
2. Keep the same environment contract: `BINGYAN_API_KEY` in the server environment, `BINGYAN_API_BASE_URL` only if a non-default endpoint is required.
3. Replace any module-level `createClient()` call with the host application's own initialization point so that the key is resolved once per process.
4. Do not copy the key into source, a config file, a client bundle or a build artifact.

Hustoday's internal stack is unknown, so this scaffold makes no assumption about its build tool, module system, framework, test runner or deployment target. Nothing in `src/` imports a framework, and `src/index.ts` is usable from any CommonJS-compatible TypeScript project. No existing Hustoday integration is claimed here.

## Verification

From the repository root:

```sh
npm install
npm run typecheck
```

`npm run typecheck` runs `tsc --noEmit` over `src` with the strict settings in `tsconfig.json`; a clean exit means the scaffold and any added modules type-check. When the CLI is installed, `bingyan catalog` and `bingyan schema <operationId>` are the read-only way to confirm real paths, parameters and scopes before writing a module.
