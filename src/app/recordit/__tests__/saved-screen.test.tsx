import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { act, fireEvent, render, waitFor } from "@testing-library/react-native";

import { LECTURE_PACK_V2_FIXTURE } from "@/domain/__tests__/fixtures/lecture-pack-v2";
import { createMemoryRepositories } from "@/domain/memory";
import type { Repositories } from "@/domain/repositories";
import type { Segment, Session, StudyPackRecord } from "@/domain/types";
import {
  clearStudyPackRegistry,
  formatGeneratedAt,
  setLatestStudyPack,
} from "@/features/study-pack-ui";

import SavedScreen from "../saved";

const NEWER = "session-newer";
const OLDER = "session-older";
const NEWER_STARTED_AT = Date.UTC(2026, 0, 7, 9, 30);
const OLDER_STARTED_AT = Date.UTC(2025, 11, 18, 14, 0);

const mockPush = jest.fn();

/** Effects the mocked `useFocusEffect` runs again when the screen is refocused. */
const mockFocusEffects = new Set<() => void>();

/** What the mocked `getSavedStorageWarning` returns. */
let mockStorageWarning: string | null;

jest.mock("expo-router", () => ({
  useLocalSearchParams: () => ({}),
  router: {
    push: (href: unknown) => mockPush(href),
  },
  // Like the real hook, the effect runs whenever the screen is focused, which
  // includes its mount.
  useFocusEffect: (effect: () => void): void => {
    const { useEffect } = jest.requireActual<typeof import("react")>("react");
    useEffect(() => {
      mockFocusEffects.add(effect);
      effect();
      return () => {
        mockFocusEffects.delete(effect);
      };
    }, [effect]);
  },
}));

/** Runs every focus effect again, as when the user returns to the screen. */
function refocus(): void {
  for (const effect of mockFocusEffects) {
    effect();
  }
}

/** What the mocked `getSavedRepositories` resolves to. */
let mockRepositories: Promise<Repositories | null>;

// Only the repository lookup is replaced: the screen keeps the real session
// listing, date formatting and pack registry.
jest.mock("@/features/study-pack-ui", () => ({
  ...jest.requireActual<typeof import("@/features/study-pack-ui")>(
    "@/features/study-pack-ui",
  ),
  getSavedRepositories: () => mockRepositories,
}));

// The screen reads the storage warning from the module that records it.
jest.mock("@/features/session-ui/browser-repositories", () => ({
  ...jest.requireActual<
    typeof import("@/features/session-ui/browser-repositories")
  >("@/features/session-ui/browser-repositories"),
  getSavedStorageWarning: () => mockStorageWarning,
}));

/** A stopped session with every field the domain requires. */
function makeSession(overrides: Partial<Session>): Session {
  return {
    id: "session",
    startedAt: 0,
    status: "stopped",
    platform: "web",
    asrEngine: "fixture",
    targetLanguage: "en",
    packStatus: "none",
    ...overrides,
  };
}

/** A finalized transcript segment at `index` of `sessionId`. */
function makeSegment(sessionId: string, index: number): Segment {
  return {
    id: `${sessionId}-segment-${index}`,
    sessionId,
    index,
    startMs: index * 5_000,
    endMs: index * 5_000 + 5_000,
    zh: `Segment ${index}`,
    confidence: 0.9,
    source: "cloud",
    isFinal: true,
  };
}

/** The shared pack fixture, stored as a cloud-generated pack for `sessionId`. */
function cloudPack(sessionId: string): StudyPackRecord {
  const fixture = LECTURE_PACK_V2_FIXTURE;
  return {
    sessionId,
    schemaVersion: fixture.schemaVersion,
    content: {
      ...fixture,
      session: { ...fixture.session, id: sessionId },
      provenance: { ...fixture.provenance, generator: "cloud" },
    },
    generator: "cloud",
    status: "complete",
    updatedAt: NEWER_STARTED_AT,
  };
}

/**
 * A fresh in-memory repository set with two saved sessions.
 *
 * The newer session has a title, a cloud study pack and three transcript
 * lines. The older session has no title and no study pack.
 */
async function seededRepositories(): Promise<Repositories> {
  const repos = createMemoryRepositories();
  await repos.sessions.createSession(
    makeSession({
      id: NEWER,
      title: "Operating Systems: Deadlocks",
      startedAt: NEWER_STARTED_AT,
      // A minute and a half, which the row rounds to two minutes.
      durationMs: 90_000,
      packStatus: "complete",
    }),
  );
  await repos.segments.upsertSegment(makeSegment(NEWER, 0));
  await repos.segments.upsertSegment(makeSegment(NEWER, 1));
  await repos.segments.upsertSegment(makeSegment(NEWER, 2));
  await repos.studyPacks.savePack(cloudPack(NEWER));

  await repos.sessions.createSession(
    makeSession({
      id: OLDER,
      startedAt: OLDER_STARTED_AT,
      // Half a minute, which the row raises to one minute.
      durationMs: 30_000,
    }),
  );
  await repos.segments.upsertSegment(makeSegment(OLDER, 0));
  await repos.segments.upsertSegment(makeSegment(OLDER, 1));
  return repos;
}

const NEWER_SUBTITLE = `${formatGeneratedAt(NEWER_STARTED_AT)} · 2 min · 3 lines · Cloud study pack`;
const OLDER_SUBTITLE = `${formatGeneratedAt(OLDER_STARTED_AT)} · 1 min · 2 lines · No study pack yet`;

/** Test ids of the session rows, in the order the screen lists them. */
function rowTestIDs(view: Awaited<ReturnType<typeof render>>): string[] {
  return view
    .getAllByTestId(/^saved-session-/)
    .map((row) => String(row.props.testID));
}

describe("SavedScreen", () => {
  beforeEach(() => {
    mockPush.mockClear();
    clearStudyPackRegistry();
    mockRepositories = seededRepositories();
    mockStorageWarning = null;
  });

  it("lists every saved session, most recent first", async () => {
    const view = await render(<SavedScreen />);
    await view.findByTestId(`saved-session-${NEWER}`);

    expect(rowTestIDs(view)).toEqual([
      `saved-session-${NEWER}`,
      `saved-session-${OLDER}`,
    ]);
    expect(view.getByText("Operating Systems: Deadlocks")).toBeTruthy();
    // A session without a title is listed as a lecture.
    expect(view.getByText("Lecture")).toBeTruthy();
    expect(view.getByText(NEWER_SUBTITLE)).toBeTruthy();
    expect(view.getByText(OLDER_SUBTITLE)).toBeTruthy();
    // A live saved session is a row, not the former single pack card.
    expect(view.queryByTestId("saved-open-pack")).toBeNull();
  });

  it("opens the pressed session", async () => {
    const view = await render(<SavedScreen />);
    const olderRow = await view.findByTestId(`saved-session-${OLDER}`);

    fireEvent.press(olderRow);

    expect(mockPush).toHaveBeenCalledWith({
      pathname: "/recordit/session",
      params: { sessionId: OLDER },
    });
  });

  it("shows the empty state when no session is saved", async () => {
    mockRepositories = Promise.resolve(createMemoryRepositories());
    const view = await render(<SavedScreen />);

    expect(await view.findByTestId("saved-empty")).toBeTruthy();
    expect(view.queryByTestId("saved-sessions")).toBeNull();
  });

  it("shows the empty state when the saved sessions cannot be read", async () => {
    mockRepositories = Promise.resolve(null);
    const view = await render(<SavedScreen />);

    expect(await view.findByTestId("saved-empty")).toBeTruthy();
  });

  it("shows an activity indicator while the sessions load", async () => {
    // A load that never finishes keeps the screen in its loading state.
    mockRepositories = new Promise(() => undefined);
    const view = await render(<SavedScreen />);

    expect(view.getByTestId("saved-loading")).toBeTruthy();
    expect(view.queryByTestId("saved-empty")).toBeNull();
  });

  it("keeps a card for the registered demo pack above the saved sessions", async () => {
    setLatestStudyPack(LECTURE_PACK_V2_FIXTURE, "demo");
    const view = await render(<SavedScreen />);
    await view.findByTestId("saved-demo-card");

    expect(view.getByText("Demo replay pack")).toBeTruthy();
    expect(view.getByTestId("saved-demo-badge")).toBeTruthy();
    expect(view.getByTestId("saved-open-pack")).toBeTruthy();
    // The saved sessions are still listed below the demo pack.
    expect(view.getByTestId(`saved-session-${NEWER}`)).toBeTruthy();
  });

  it("lists the saved sessions again whenever the screen is focused", async () => {
    const repos = await seededRepositories();
    mockRepositories = Promise.resolve(repos);
    const view = await render(<SavedScreen />);
    await view.findByTestId(`saved-session-${OLDER}`);

    // A session is deleted while another screen is in front of this one.
    await repos.sessions.deleteSession(OLDER);
    expect(view.getByTestId(`saved-session-${OLDER}`)).toBeTruthy();

    await act(async () => {
      refocus();
    });

    // Coming back lists the sessions again, without the deleted one.
    await waitFor(() => {
      expect(view.queryByTestId(`saved-session-${OLDER}`)).toBeNull();
    });
    expect(view.getByTestId(`saved-session-${NEWER}`)).toBeTruthy();
  });

  it("shows the storage warning above the list when sessions cannot be saved", async () => {
    const warning =
      "Sessions cannot be saved in this browser: they will disappear when the page reloads.";
    mockStorageWarning = warning;
    const view = await render(<SavedScreen />);
    await view.findByTestId(`saved-session-${NEWER}`);

    expect(view.getByText(warning)).toBeTruthy();
    // The saved sessions are still listed below the warning.
    expect(view.getByTestId(`saved-session-${NEWER}`)).toBeTruthy();
  });

  it("shows no storage warning while sessions can be saved", async () => {
    const view = await render(<SavedScreen />);
    await view.findByTestId(`saved-session-${NEWER}`);

    expect(view.queryByTestId("saved-storage-warning")).toBeNull();
  });
});

describe('Saved quick deletion beside each course arrow',()=>{
 beforeEach(()=>{mockPush.mockClear();clearStudyPackRegistry();mockRepositories=seededRepositories();mockStorageWarning=null;});
 it('cancels without deleting or opening a course',async()=>{
  const repos=await mockRepositories;const view=await render(<SavedScreen/>);await view.findByTestId(`saved-session-${NEWER}`);
  await fireEvent.press(view.getByTestId(`saved-delete-${NEWER}`));expect(mockPush).not.toHaveBeenCalled();
  await fireEvent.press(view.getByTestId('saved-delete-cancel'));expect(view.queryByTestId('saved-delete-confirmation')).toBeNull();
  expect(await repos!.sessions.getSession(NEWER)).not.toBeNull();
 });
 it('deletes just the confirmed course, transcript and pack and keeps the other course',async()=>{
  const repos=await mockRepositories;const view=await render(<SavedScreen/>);await view.findByTestId(`saved-session-${NEWER}`);
  await fireEvent.press(view.getByTestId(`saved-delete-${NEWER}`));await fireEvent.press(view.getByTestId('saved-delete-confirm'));
  await waitFor(()=>expect(view.queryByTestId(`saved-session-${NEWER}`)).toBeNull());
  expect(await repos!.sessions.getSession(NEWER)).toBeNull();expect(await repos!.studyPacks.getPack(NEWER)).toBeNull();expect(await repos!.segments.listSegments(NEWER)).toEqual([]);
  expect(await repos!.sessions.getSession(OLDER)).not.toBeNull();expect(mockPush).not.toHaveBeenCalled();
 });
 it('keeps a failed deletion visible for retry',async()=>{
  const repos=await mockRepositories;const remove=jest.spyOn(repos!.sessions,'deleteSession').mockRejectedValue(new Error('storage busy'));
  const view=await render(<SavedScreen/>);await view.findByTestId(`saved-session-${NEWER}`);
  await fireEvent.press(view.getByTestId(`saved-delete-${NEWER}`));await fireEvent.press(view.getByTestId('saved-delete-confirm'));
  await view.findByText('Delete failed. Your record is still available. Try again.');expect(view.getByTestId(`saved-session-${NEWER}`)).toBeTruthy();remove.mockRestore();
 });
});
