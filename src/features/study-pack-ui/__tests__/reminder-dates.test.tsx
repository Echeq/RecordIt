import {describe,expect,it} from '@jest/globals';
import {render,within} from '@testing-library/react-native';
import {pack} from '@/domain/__tests__/fixtures/teaching-pack';
import {TeachingPackScreen} from '../components/TeachingPackScreen';
import {buildStudyPackHtml} from '../pdf';
import type {LecturePackV3} from '@/domain/lecturepack-v3';

function lesson(language:'zh'|'en'):LecturePackV3{
 return {...pack,session:{...pack.session,studyPackLanguage:language},reminders:[
  {id:'hw',category:'homework',title:'Exercises',details:'Page 85, questions 3 and 5.',date:'next Friday, 22:00',tentative:false,segmentIds:['calc-05']},
  {id:'exam',category:'exam',title:'Final exam',details:'Chapters 1–3.',date:'June 12, 09:00',tentative:true,segmentIds:['calc-05']},
  {id:'materials',category:'materials',title:'Slides',details:'Download the slides.',date:'next Monday',tentative:false,segmentIds:['calc-05']},
  {id:'pending',category:'exam',title:'Another exam',details:language==='zh'?'考试日期尚未公布。':'The exam date has not been announced.',tentative:true,segmentIds:['calc-05']},
 ]};
}

describe('homework deadlines and exam dates',()=>{
 it.each(['zh','en'] as const)('highlights announced dates with readable %s labels and preserves tentative status',async(language)=>{
  const screen=await render(<TeachingPackScreen pack={lesson(language)} scroll={false}/>);
  const homework=screen.getByTestId('reminder-date-hw');const exam=screen.getByTestId('reminder-date-exam');
  const homeworkText=within(homework).getByText(`${language==='zh'?'提交截止：':'Submission deadline: '}next Friday, 22:00`);
  within(exam).getByText(`${language==='zh'?'考试时间：':'Exam date: '}June 12, 09:00`);
  expect(homework).toHaveStyle({backgroundColor:'#FFF7ED',borderLeftColor:'#C05616'});
  expect(homeworkText).toHaveStyle({fontWeight:'700',color:'#C05616',fontSize:18});
  expect(screen.getAllByText(language==='zh'?'考试 · 暂定 / 待核对':'exam · Tentative / verify')).toHaveLength(2);
 });
 it('shows an explicitly pending exam as a brief fact without fabricating a highlighted date',async()=>{
  const screen=await render(<TeachingPackScreen pack={lesson('zh')} scroll={false}/>);
  expect(screen.getByText('考试日期尚未公布。')).toBeTruthy();
  expect(screen.queryByTestId('reminder-date-pending')).toBeNull();
  expect(screen.queryByTestId('reminder-date-materials')).toBeNull();
  expect(screen.getByText('next Monday')).toBeTruthy();
 });
 it.each(['zh','en'] as const)('keeps the same highlighted dates, labels and safe escaping in the %s PDF',language=>{
  const source=lesson(language);const input={...source,reminders:source.reminders.map((r,i)=>i===0?{...r,date:'Friday <10:00> & later'}:r)};
  const html=buildStudyPackHtml(input);
  const badges=[...html.matchAll(/<p class="reminder-date">([\s\S]*?)<\/p>/g)].map(match=>match[1]);
  expect(badges).toHaveLength(2);
  expect(badges[0]).toContain(language==='zh'?'提交截止：':'Submission deadline: ');
  expect(badges[0]).toContain('Friday &lt;10:00&gt; &amp; later');
  expect(badges[1]).toContain(language==='zh'?'考试时间：':'Exam date: ');
  expect(html).toContain('.reminder-date{');expect(html).toContain('background:#FFF7ED');
 });
});
