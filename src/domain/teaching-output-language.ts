import type { LecturePackV3 } from './lecturepack-v3';
/** Detect an obvious whole-pack language mismatch, not a general language classifier. */
export function teachingLanguageMismatch(pack: LecturePackV3): boolean {
  const text = [pack.courseSummary.overview,
    ...pack.courseSummary.sections.map(s => s.explanation),
    ...pack.reminders.map(r => r.details),
    ...pack.classroomExamples.flatMap(e => [e.problem,e.method,...e.steps.map(s => s.explanation)]),
  ].join(' ').replace(/\$\$[\s\S]*?\$\$|\$[^$\n]*?\$/g,'');
  const han = (text.match(/\p{Script=Han}/gu) ?? []).length;
  const latin = (text.match(/[a-z]/gi) ?? []).length;
  // Allow short quotes, original technical names and bilingual terms.
  return pack.session.studyPackLanguage === 'en' ? han >= 80 && han > latin : han === 0 && latin >= 150;
}
