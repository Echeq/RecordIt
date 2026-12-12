import { UniqueConstraintError } from "../errors";
import type { SessionRepository, SessionUpdate } from "../repositories";
import type { Session } from "../types";
import { copySession } from "./clone";

/** In-memory session repository. */
export class MemorySessionRepository implements SessionRepository {
  constructor(private readonly onDelete?: (id: string) => Promise<void>) {}
  private readonly sessions = new Map<string, Session>();

  async createSession(session: Session): Promise<Session> {
    if (this.sessions.has(session.id)) {
      throw new UniqueConstraintError("sessions.id");
    }
    this.sessions.set(session.id, copySession(session));
    return copySession(session);
  }

  async getSession(id: string): Promise<Session | null> {
    const session = this.sessions.get(id);
    return session === undefined ? null : copySession(session);
  }

  async updateSession(id: string, patch: SessionUpdate): Promise<Session> {
    const existing = this.sessions.get(id);
    if (existing === undefined) {
      throw new Error(`Session not found: ${id}`);
    }
    const merged: Session = { ...existing, ...patch, id };
    this.sessions.set(id, copySession(merged));
    return copySession(merged);
  }

  async listSessions(): Promise<readonly Session[]> {
    return [...this.sessions.values()]
      .sort((left, right) =>
        left.startedAt === right.startedAt
          ? left.id.localeCompare(right.id)
          : left.startedAt - right.startedAt,
      )
      .map(copySession);
  }

  async deleteSession(id: string): Promise<void> {
    await this.onDelete?.(id);
    this.sessions.delete(id);
  }
}
