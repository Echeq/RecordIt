import type {
  ConsentRecord,
  Job,
  Segment,
  SegmentTranslation,
  Session,
  StudyPackRecord,
} from "../types";

export function copySession(session: Session): Session {
  return { ...session };
}

export function copyConsent(record: ConsentRecord): ConsentRecord {
  return { ...record, scopes: [...record.scopes] };
}

export function copySegment(segment: Segment): Segment {
  return { ...segment };
}

export function copyTranslation(
  translation: SegmentTranslation,
): SegmentTranslation {
  return { ...translation };
}

export function copyStudyPack(record: StudyPackRecord): StudyPackRecord {
  return {
    ...record,
    content: JSON.parse(JSON.stringify(record.content)) as StudyPackRecord["content"],
  };
}

export function copyJob(job: Job): Job {
  return { ...job };
}
