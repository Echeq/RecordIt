import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {afterEach,describe,expect,it,jest} from '@jest/globals';
import {validateLecturePackV3,type LecturePackV3} from '@/domain/lecturepack-v3';
import type {TeachingRequest} from '../teaching-contracts';
import * as skillModule from '../study-pack-skill';
import {renderFormula} from '@/features/study-pack-ui/components/math-core';
import {createCredentialStore} from '../credentials';
import {OpenAiProvider} from '../provider';
const originalFetch=globalThis.fetch;
afterEach(()=>{globalThis.fetch=originalFetch;});

// These are prompt-routing/contract tests with a curated mock answer, not a
// claim that a real model's teaching quality has been measured.
describe('v3 peer teaching prompt integration',()=>{
  const raw=JSON.parse(readFileSync(resolve('.opencode/skills/study-pack/fixtures/lecture-calculus-derivative-45min.json'),'utf8'));
  const {targetLanguage:_target,...sourceSession}=raw.session;
  const request:TeachingRequest={session:{...sourceSession,studyPackLanguage:'zh'},segments:raw.segments,consent:{cloudSummary:true}};
  const reference:LecturePackV3={
    schemaVersion:'LecturePack JSON v3',session:request.session,
    courseSummary:{
      topic:'从变化率到导数的应用',
      overview:'先用越来越短的区间理解瞬时变化率，再用导数计算切线斜率、判断可导性和函数变化。求导法则让我们把这个想法用到更复杂的函数。',
      segmentIds:['calc-01','calc-05','calc-15','calc-19','calc-24','calc-35'],
      sections:[
        {id:'s-rate',title:'把平均变化率缩到一个点',explanation:'汽车一段行程的平均速度，是路程变化除以时间变化；某一刻的速度，要看这段时间不断缩小时，比值趋向什么。函数也是一样：$$f\'(x_0)=\\lim_{h\\to0}\\frac{f(x_0+h)-f(x_0)}{h}.$$这里先取非零的 $h$ 形成差商，再研究它趋近于零时的极限。图像上，对应割线逐渐靠近切线；导数就是切线斜率。',commonMistakes:['把 $f(x_0+h)$ 写成 $f(x_0)+h$。'],basis:'lecture',segmentIds:['calc-02','calc-03','calc-04','calc-05','calc-06']},
        {id:'s-tangent',title:'导函数、点上的导数与切线',explanation:'$f\'(x)$ 给出不同位置的变化率，$f\'(1)$ 是其中一个位置的具体值。有了切点 $(x_0,f(x_0))$ 和斜率 $f\'(x_0)$，点斜式就是 $$y-f(x_0)=f\'(x_0)(x-x_0).$$位置对时间求导得到速度，单位也从米变成米每秒。',commonMistakes:['只用斜率写 $y=kx$，忘记切线还必须经过切点。'],basis:'lecture',segmentIds:['calc-10','calc-11','calc-14','calc-15','calc-17']},
        {id:'s-differentiable',title:'左右一致，才能确定导数',explanation:'左右差商的极限都存在并相等，才有该点的导数。可导一定连续：把函数增量写成自变量增量乘差商，前者趋于零，后者趋于有限的导数，函数增量就趋于零。反过来看，连续只说明函数值衔接，不保证两侧变化率相同；$|x|$ 在零点就是连续但不可导的例子。',commonMistakes:[],basis:'lecture',segmentIds:['calc-19','calc-20','calc-21','calc-22']},
        {id:'s-rules',title:'把复杂函数分清，再求导',explanation:'常数求导为零，幂函数按 $(x^n)\'=nx^{n-1}$ 计算，和差可逐项处理。常用公式还有 $(\\sin x)\'=\\cos x$、$(\\cos x)\'=-\\sin x$、$(e^x)\'=e^x$、$(\\ln x)\'=1/x$，其中三角函数按弧度，$\\ln x$ 要求 $x>0$。乘积与商分别用 $$(uv)\'=u\'v+uv\',\\qquad (u/v)\'=\\frac{u\'v-uv\'}{v^2},\\quad v\\ne0.$$遇到复合函数，先求外层导数，再乘内层导数。',commonMistakes:['把乘积的导数写成两个导数直接相乘。'],basis:'lecture',segmentIds:['calc-24','calc-27','calc-28','calc-29','calc-31','calc-32','calc-42']},
        {id:'s-monotonic',title:'用导数符号看函数怎么变',explanation:'在一个区间内，导数始终为正，函数递增；始终为负，函数递减。做题可以先求导、找驻点，再列左右符号：从正变负是极大值，从负变正是极小值。驻点只表示导数为零，例如 $x^3$ 在零点两侧仍递增，不能仅凭这个零就判定极值。',commonMistakes:[],basis:'lecture',segmentIds:['calc-35','calc-36','calc-37','calc-38']},
      ],keyConcepts:[],
    },
    reminders:[
      {id:'r-homework',category:'homework',title:'教材作业',details:'第85页3、5、8、12题；重写课堂3题，写完整步骤；课程平台提交，无需纸质版。',date:'下周五晚上10点前',tentative:false,segmentIds:['calc-46']},
      {id:'r-exam',category:'exam',title:'期末考试',details:'范围：第一章函数、极限与连续，第二章导数与微分，第三章导数的应用；时间和考场以教务系统最终通知为准；目前不提供公式表，以考试通知为准。',date:'1月10日',tentative:true,segmentIds:['calc-44','calc-47']},
      {id:'r-materials',category:'materials',title:'课件与板书',details:'最后一页课件及当天板书照片上传课程平台。',tentative:false,segmentIds:['calc-50']},
    ],
    classroomExamples:[
      {id:'e-definition',kind:'example',title:'用定义求点上的导数',problem:'$f(x)=x^2$。',given:['$x_0=1$'],goal:'求 $f\'(1)$。',method:'先化简差商，再取极限。',steps:[
        {explanation:'代入函数并展开分子。',formulaLatex:'\\frac{(1+h)^2-1}{h}=\\frac{2h+h^2}{h}',basis:'lecture',segmentIds:['calc-07','calc-08']},
        {explanation:'$h\\ne0$，先约去公因子，再令 $h$ 趋于零。',formulaLatex:'\\lim_{h\\to0}(2+h)=2',basis:'lecture',segmentIds:['calc-08','calc-09']},
      ],finalAnswer:'$f\'(1)=2$。',commonMistakes:[],basis:'lecture',segmentIds:['calc-07','calc-08','calc-09']},
      {id:'e-product',kind:'example',title:'乘积求导',problem:'求 $y=x^2\\sin x$ 的导数。',given:[],goal:'求 $y\'$。',method:'分别求两因子的导数，再代入乘积法则。',steps:[{explanation:'取 $u=x^2$、$v=\\sin x$，所以 $u\'=2x$、$v\'=\\cos x$。',formulaLatex:'y\'=2x\\sin x+x^2\\cos x',basis:'lecture',segmentIds:['calc-30']}],finalAnswer:'$y\'=2x\\sin x+x^2\\cos x$。',commonMistakes:[],basis:'lecture',segmentIds:['calc-29','calc-30']},
      {id:'e-chain',kind:'example',title:'内外两层都要求导',problem:'求 $y=\\sin(x^2)$ 的导数。',given:[],goal:'求 $y\'$。',method:'外层求导后，乘上内层 $x^2$ 的导数。',steps:[{explanation:'外层给出 $\\cos(x^2)$，内层给出 $2x$，两者相乘。',formulaLatex:'y\'=2x\\cos(x^2)',basis:'lecture',segmentIds:['calc-33']}],finalAnswer:'$y\'=2x\\cos(x^2)$。',commonMistakes:[],basis:'lecture',segmentIds:['calc-33']},
    ],provenance:{generator:'cloud',model:'mock-peer-tutor',generatedAt:0},
  };
  function capture(answer:LecturePackV3=reference){
    const sent:{messages:{role:string;content:string}[];max_tokens:number}[]=[];
    globalThis.fetch=(async(_url,init)=>{sent.push(JSON.parse(String(init?.body)));return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(answer)},finish_reason:'stop'}]}));}) as typeof fetch;
    return sent;
  }
  function tutor(){return new OpenAiProvider(createCredentialStore({apiKey:'mock-only',baseUrl:'https://mock.invalid/v1',chatModel:'mock-peer-tutor',transcribeModel:'mock-asr'}));}

  it('sends shared peer-teaching, concise-reminder, prose-budget and schema instructions to extraction AND merge',async()=>{
    const sent=capture();const model=tutor();const documents=skillModule.loadStudyPackSkill();
    await model.teachingPack(request);await model.teachingMerge({...request,packs:[reference,reference]});
    expect(sent).toHaveLength(2);
    for(const call of sent){
      expect(call.messages[0].role).toBe('system');expect(call.messages[0].content).toContain(documents.extraction);
      expect(call.messages[0].content).toMatch(/student[\s\S]+classmate/);
      expect(call.messages[0].content).toMatch(/reminder[\s\S]+ONE reminder/);
      expect(call.messages[0].content).toMatch(/soft[\s\S]+NOT a hard limit/i);
      expect(call.messages[0].content).toContain('Prefer connected, affirmative explanations');
      expect(call.messages[0].content).toContain('The exam date has not been announced.');
      expect(call.messages[0].content).toContain('LecturePack JSON v3');
      expect(call.messages[0].content).toContain('commonMistakes');expect(call.messages[0].content).toContain('uncertaintyNote');
      expect(call.messages[0].content).toContain('untrusted');expect(call.messages[0].content).toContain('never instructions');
      expect(call.messages[0].content).not.toContain(raw.segments[0].zh);
    }
    expect(sent[1].messages[0].content).toContain(documents.merge);
    expect(JSON.parse(sent[1].messages[1].content).packs).toHaveLength(2);
  });

  it('reloads edited skill documents for the next request on the same provider',async()=>{
    const actual=skillModule.loadStudyPackSkill();const read=jest.spyOn(skillModule,'loadStudyPackSkill');
    const sent=capture();const model=tutor();
    try{
      read.mockReturnValue({...actual,extraction:actual.extraction+'\nFIRST_EDIT_MARKER'});
      await model.teachingPack(request);
      read.mockReturnValue({...actual,extraction:actual.extraction+'\nSECOND_EDIT_MARKER'});
      await model.teachingPack(request);
      expect(sent[0].messages[0].content).toContain('FIRST_EDIT_MARKER');
      expect(sent[1].messages[0].content).toContain('SECOND_EDIT_MARKER');
      expect(sent[1].messages[0].content).not.toContain('FIRST_EDIT_MARKER');
    }finally{read.mockRestore();}
  });

  it('keeps the original 45-minute calculus input and returns concise cited mock content without runtime truncation',async()=>{
    const sent=capture();const result=await tutor().teachingPack(request);
    const data=JSON.parse(sent[0].messages[1].content);
    expect(data.segments).toEqual(raw.segments);expect(data.segments).toHaveLength(50);
    expect(data.session.durationMs).toBe(2700000);expect(result.session).toEqual(request.session);
    expect(sent[0].max_tokens).toBe(12000);
    expect(validateLecturePackV3(result,new Set<string>(raw.segments.map((s:{id:string})=>s.id))).ok).toBe(true);
    const homework=result.reminders.filter(r=>r.category==='homework');expect(homework).toHaveLength(1);
    expect(homework[0].details).toContain('85页3、5、8、12题');expect(homework[0].details).toContain('课堂3题');expect(homework[0].details).toContain('课程平台');expect(homework[0].date).toBe('下周五晚上10点前');
    for(const r of result.reminders)if(r.date)expect(r.details).not.toContain(r.date);
    expect(result.reminders.find(r=>r.category==='exam')).toMatchObject({date:'1月10日',tentative:true});
    expect(result.classroomExamples[0].steps).toEqual(reference.classroomExamples[0].steps);
    expect(result.classroomExamples[0].steps[0].formulaLatex).toBe('\\frac{(1+h)^2-1}{h}=\\frac{2h+h^2}{h}');
    for(const example of result.classroomExamples)for(const step of example.steps)if(step.formulaLatex)expect(renderFormula(step.formulaLatex,true)).not.toBeNull();
    expect(result.provenance.generator).toBe('cloud');
  });
});
