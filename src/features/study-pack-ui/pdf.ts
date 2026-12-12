import {Platform} from 'react-native';
import {isTeachingPack,validateLecturePack,type LecturePack} from '@/domain/lecturepack-v3';
import {renderFormula,splitMath} from './components/math-core';
import {reminderDateLabel,emphasizeReminderDate} from './reminder-date';
import {tr} from '@/features/recordit/i18n';
const escape=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const prose=(text:string)=>splitMath(text).map(part=>part.math?(renderFormula(part.text,part.display)??escape(part.text)):escape(part.text)).join('');
const p=(text:string)=>`<p>${prose(text)}</p>`;
const card=(title:string,body:string)=>`<article class="card"><h2>${prose(title)}</h2>${body}</article>`;
/** A self-contained document: teaching content only, without audio, transcript or settings. */
export function buildStudyPackHtml(pack:LecturePack):string{
  const checked=validateLecturePack(pack);if(!checked.ok)throw new Error(checked.errors.join('\n'));
  let body='';const cn=isTeachingPack(pack)?pack.session.studyPackLanguage==='zh':pack.session.targetLanguage==='zh';
  const heading=(en:string,zh:string)=>`<h1>${escape(cn?zh:en)}</h1>`;
  const title=isTeachingPack(pack)?pack.courseSummary.topic:pack.classContent.topic;
  if(isTeachingPack(pack)){
    const evidence=(basis:string)=>basis==='ai_explanation'?p(cn?'AI 辅助解释':'AI-assisted explanation'):basis==='uncertain'?p(cn?'需要核对':'Needs verification'):'';
    body+=heading('Course Summary','课程总结')+card(pack.courseSummary.topic,p(pack.courseSummary.overview));
    body+=pack.courseSummary.sections.map(s=>card(s.title,p(s.explanation)+s.commonMistakes.map(m=>p(`${cn?'易错点':'Common mistake'}: ${m}`)).join('')+evidence(s.basis))).join('');
    if(pack.courseSummary.keyConcepts.length)body+=card(cn?'核心概念':'Key concepts',pack.courseSummary.keyConcepts.map(c=>`<h3>${prose(c.term)}</h3>${p(c.explanation)}${evidence(c.basis)}`).join(''));
    body+=heading('Homework & Exam Reminders','作业与考试提醒');
    const categories={homework:cn?'作业':'Homework',exam:cn?'考试':'Exam',grading:cn?'成绩构成':'Grading',materials:cn?'学习资料':'Materials',administrative:cn?'课程安排':'Administrative'};
    body+=pack.reminders.length?pack.reminders.map(r=>card(r.title,`<p class="annotation">${categories[r.category]}${r.tentative?(cn?' · 暂定 / 待核对':' · Tentative / verify'):''}</p>`+p(r.details)+(r.date?(emphasizeReminderDate(r.category)?`<p class="reminder-date"><strong>${reminderDateLabel(r.category,cn)}${cn?'：':': '}${escape(r.date)}</strong></p>`:p(r.date)):'')+(r.percentage!==undefined?p(`${r.percentage}%`):''))).join(''):card('',p(cn?'课堂未宣布作业、考试或其他提醒。':'No homework, exams or other reminders were announced.'));
    body+=heading('Classroom Examples','课堂例题与公式');
    body+=pack.classroomExamples.length?pack.classroomExamples.map(e=>card(e.title,p(e.problem)+e.given.map(p).join('')+p(`${cn?'目标':'Goal'}: ${e.goal}`)+p(`${cn?'方法':'Method'}: ${e.method}`)+e.steps.map((s,i)=>p(`${i+1}. ${s.explanation}`)+(s.formulaLatex?`<div class="formula">${renderFormula(s.formulaLatex,true)??escape(s.formulaLatex)}</div>`:'')+evidence(s.basis)).join('')+(e.formulaLatex?`<div class="formula">${renderFormula(e.formulaLatex,true)??escape(e.formulaLatex)}</div>`:'')+(e.finalAnswer?p(`${cn?'结果':'Result'}: ${e.finalAnswer}`):'')+e.commonMistakes.map(m=>p(`${cn?'易错点':'Common mistake'}: ${m}`)).join('')+(e.uncertaintyNote?p(`${cn?'需要核对':'Needs verification'}: ${e.uncertaintyNote}`):'')+evidence(e.basis))).join(''):card('',p(cn?'未整理出可确认的课堂例题。':'No verified classroom examples are available.'));
  }else{
    body+=heading('Course Summary','课程总结')+card(pack.classContent.topic,p(pack.classContent.summary));
    body+=pack.classContent.keyPoints.map(n=>card('',p(n.text))).join('');
    if(pack.classContent.glossary.length)body+=card(cn?'术语表':'Glossary',pack.classContent.glossary.map(g=>p([g.term,g.zh,g.en,g.es].filter(Boolean).join(' · '))).join(''));
    body+=heading('Homework & Exam Reminders','作业与考试提醒');
    const notes=[...pack.important.homework,...pack.important.exams];
    body+=notes.length?notes.map(n=>card('',p(n.text)+(n.date?p(n.date):''))).join(''):card('',p(cn?'课堂未宣布作业或考试。':'No homework or exams were announced.'));
    const extras=[...pack.important.highlighted,...pack.extra];
    if(extras.length)body+=heading('Additional Notes','补充说明')+extras.map(n=>card('',p(n.text))).join('');
  }
  return `<!doctype html><html lang="${cn?'zh-CN':'en'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src 'none'"><title>${escape(title)} — RecordIt</title><style>
@page{size:A4;margin:14mm}*{box-sizing:border-box}body{margin:0;background:#F2F2F7;color:#111827;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei","Noto Sans CJK SC",Arial,sans-serif;font-size:13pt;line-height:1.65;-webkit-print-color-adjust:exact;print-color-adjust:exact}.brand{font-weight:700;color:#C05616;font-size:24pt;margin-bottom:8pt}.course{font-size:17pt;margin-bottom:22pt;overflow-wrap:anywhere}h1{color:#C05616;font-size:19pt;line-height:1.4;margin:24pt 0 12pt;break-after:avoid}h2{overflow-wrap:anywhere;color:#C05616;font-size:16pt;line-height:1.45;margin:0 0 8pt}h2:empty{display:none}h3{font-size:13pt;margin:12pt 0 4pt}p{margin:0 0 9pt;white-space:pre-wrap;overflow-wrap:anywhere;orphans:3;widows:3}.card{background:#fff;border:1px solid #ECECF1;border-radius:14pt;padding:16pt;margin-bottom:13pt;box-decoration-break:clone;-webkit-box-decoration-break:clone}.annotation{color:#C05616}.reminder-date{color:#C05616;background:#FFF7ED;border-left:3pt solid #C05616;border-radius:7pt;padding:8pt 10pt;font-weight:700;overflow-wrap:anywhere;break-inside:avoid}.formula{max-width:100%;padding:10pt 0;text-align:center;overflow-wrap:anywhere}math{font-size:1em}article h2,article h3{break-after:avoid}@media screen{body{max-width:900px;margin:auto;padding:24px}}@media print{body{padding:0}.card{box-shadow:none}}
</style></head><body><header><div class="brand">RecordIt</div><div class="course">${prose(title)}</div></header><main>${body}</main></body></html>`;
}
export interface PdfPort{exportHtml(html:string):Promise<'print'|'shared'>}
export function createPdfPort():PdfPort{
  if(Platform.OS==='web')return{async exportHtml(html){
    const page=window.open('','_blank');
    if(!page)throw new Error(tr('Allow pop-ups for RecordIt, then export the PDF again.'));
    page.opener=null;page.document.open();page.document.write(html);page.document.close();
    await page.document.fonts?.ready;
    page.focus();page.print();return 'print';
  }};
  return{async exportHtml(html){
    const printing=await import('expo-print');
    const sharing=await import('expo-sharing');
    if(!await sharing.isAvailableAsync())throw new Error(tr('Sharing is not available on this device.'));
    const result=await printing.printToFileAsync({html,width:595,height:842});
    await sharing.shareAsync(result.uri,{mimeType:'application/pdf',UTI:'com.adobe.pdf',dialogTitle:tr('Export PDF')});return 'shared';
  }};
}
export function exportStudyPackPdf(pack:LecturePack,port:PdfPort=createPdfPort()){
  return port.exportHtml(buildStudyPackHtml(pack));
}
