import { ulid } from "ulid";
import type {
  CaptureClarifyQuestion,
  CapturePreview
} from "../schemas/index.js";
import type { CaptureIntake } from "./extraction.js";

export const CAPTURE_SESSION_TTL_MS = 60 * 60 * 1000;

export interface CaptureSession {
  extraction_id: string;
  intake: CaptureIntake;
  preview: CapturePreview;
  questions: CaptureClarifyQuestion[];
  expires_at: number;
}

export class CaptureSessionStore {
  private sessions = new Map<string, CaptureSession>();

  create(
    intake: CaptureIntake,
    preview: CapturePreview,
    questions: CaptureClarifyQuestion[]
  ): CaptureSession {
    const now = Date.now();
    for (const [id, session] of this.sessions) {
      if (session.expires_at <= now) {
        this.sessions.delete(id);
      }
    }
    const session: CaptureSession = {
      extraction_id: ulid(),
      intake,
      preview,
      questions,
      expires_at: now + CAPTURE_SESSION_TTL_MS
    };
    this.sessions.set(session.extraction_id, session);
    return session;
  }

  update(session: CaptureSession): CaptureSession {
    session.expires_at = Date.now() + CAPTURE_SESSION_TTL_MS;
    this.sessions.set(session.extraction_id, session);
    return session;
  }

  get(id: string): CaptureSession | null {
    const session = this.sessions.get(id);
    if (!session) return null;
    if (session.expires_at <= Date.now()) {
      this.sessions.delete(id);
      return null;
    }
    return session;
  }
}
