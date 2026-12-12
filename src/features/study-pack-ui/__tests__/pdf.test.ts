import {describe,it,expect,jest} from '@jest/globals';
import {pack} from '@/domain/__tests__/fixtures/teaching-pack';
import {LECTURE_PACK_V2_FIXTURE} from '@/domain/__tests__/fixtures/lecture-pack-v2';
import {buildStudyPackHtml,exportStudyPackPdf,createPdfPort} from '../pdf';
import {Platform} from 'react-native';
describe('study-pack PDF layout and export',()=>{
 it('renders v3 teaching content as a self-contained, escaped printable document',()=>{
  const html=buildStudyPackHtml({...pack,courseSummary:{...pack.courseSummary,topic:'<script>test</script>',overview:'中文内容与公式 $x^2$'}});
  expect(html).toContain('&lt;script&gt;');expect(html).not.toContain('<script>');expect(html).toContain('中文内容');expect(html).toContain('<math');
  expect(html).toContain('#C05616');expect(html).toContain('Course Summary');expect(html).toContain('Homework &amp;');
  expect(html).not.toMatch(/apiKey|Authorization|audioPath|calc-05/);
 });
 it('exports a legacy v2 pack without losing notes or glossary',()=>{
  const html=buildStudyPackHtml(LECTURE_PACK_V2_FIXTURE);
  expect(html).toContain(LECTURE_PACK_V2_FIXTURE.classContent.topic);
  expect(html).toContain('RecordIt');
 });
 it('keeps PDF content in the selected pack language',()=>{
  const html=buildStudyPackHtml({...pack,session:{...pack.session,studyPackLanguage:'zh' as const}});
  expect(html).toContain('课程总结');expect(html).toContain('作业与考试提醒');expect(html).toContain('课堂例题与公式');
 });
 it('passes only the printable HTML to the export boundary',async()=>{
  const exportHtml=jest.fn<(...args:string[])=>Promise<'shared'>>().mockResolvedValue('shared');
  await expect(exportStudyPackPdf(pack,{exportHtml})).resolves.toBe('shared');expect(exportHtml).toHaveBeenCalledTimes(1);
 });
 it('opens only the generated printable document on web and reports print status, not a claimed download',async()=>{
  const original=Platform.OS;Object.defineProperty(Platform,'OS',{value:'web',configurable:true});
  const write=jest.fn();const print=jest.fn();const popup={opener:{},document:{open:jest.fn(),write,close:jest.fn(),fonts:{ready:Promise.resolve()}},focus:jest.fn(),print};
  const originalWindow=globalThis.window;Object.defineProperty(globalThis,'window',{configurable:true,value:{open:()=>popup}});
  try{await expect(createPdfPort().exportHtml('<html>RecordIt</html>')).resolves.toBe('print');expect(write).toHaveBeenCalledWith('<html>RecordIt</html>');expect(print).toHaveBeenCalledTimes(1);expect(popup.opener).toBeNull();}
  finally{Object.defineProperty(Platform,'OS',{value:original,configurable:true});Object.defineProperty(globalThis,'window',{value:originalWindow,configurable:true});}
 });
});
