import {beforeEach,describe,expect,it,jest} from '@jest/globals';
import {fireEvent,render,waitFor,within} from '@testing-library/react-native';
import {createMemoryRepositories} from '@/domain/memory';
import type {Repositories} from '@/domain/repositories';
import type {ImportRun} from '@/features/transcript-import/transcript-import';
import {pack} from '@/domain/__tests__/fixtures/teaching-pack';
import SessionScreen from '../session';
let mockRepos:Repositories;
let mockImportRun:ImportRun|undefined;
let mockShareFailure=false;
jest.mock('expo-router',()=>({router:{push:()=>undefined,back:()=>undefined,replace:()=>undefined,canGoBack:()=>false},useLocalSearchParams:()=>({sessionId:'calculus',tab:'pack'})}));
jest.mock('@/features/study-pack-ui/saved-repositories',()=>({getSavedRepositories:async()=>mockRepos}));
jest.mock('@/features/transcript-import/transcript-import',()=>({
 ...jest.requireActual<typeof import('@/features/transcript-import/transcript-import')>('@/features/transcript-import/transcript-import'),
 getImportRun:()=>mockImportRun,
 saveImportRun:async(run:ImportRun)=>{mockImportRun=run;},
}));
jest.mock('@/features/study-pack-ui/export',()=>({
 ...jest.requireActual<typeof import('@/features/study-pack-ui/export')>('@/features/study-pack-ui/export'),
 createExpoExportPort:()=>({writeTempJson:async()=>'/tmp/export.json',share:async()=>{if(mockShareFailure)throw new Error('Temporary export failure');}}),
}));
jest.mock('@/features/study-pack-ui/pdf',()=>({exportStudyPackPdf:async()=>{if(mockShareFailure)throw new Error('Temporary export failure');return 'print';}}));
async function seed(withPack=true){
 mockRepos=createMemoryRepositories();
 await mockRepos.sessions.createSession({...pack.session,targetLanguage:'en',studyPackLanguage:'zh',status:'stopped',packStatus:withPack?'complete':'failed'});
 await mockRepos.segments.upsertSegment({id:'calc-05',sessionId:'calculus',index:0,startMs:0,endMs:1000,zh:'导数是瞬时变化率，也就是平均变化率的极限。',confidence:1,isFinal:true,source:'mock'});
 if(withPack)await mockRepos.studyPacks.savePack({sessionId:'calculus',schemaVersion:pack.schemaVersion,content:{...pack,session:{...pack.session,studyPackLanguage:'zh' as const}},status:'complete',generator:'cloud',updatedAt:10});
 mockImportRun={sessionId:'calculus',sourceSessionId:'original',fileName:'calculus.json',importedAt:1,status:'failed',elapsedMs:54600,error:'Old schema failure',mapping:{}};
}
beforeEach(async()=>{mockShareFailure=false;await seed();});
describe('teaching session presentation and successful recovery',()=>{
 it('places exports immediately after Basic and shows clean course content without source-time links or repeated provider copy',async()=>{
  const view=await render(<SessionScreen/>);await view.findByText('课程总结');
  const actions=view.getByTestId('session-pack-actions');
  const labels=within(actions).getAllByRole('button').map(b=>b.props.accessibilityLabel);
  expect(labels.indexOf('Export PDF')).toBe(labels.indexOf('Generate On-device Basic')+1);
  expect(view.queryByLabelText('Export JSON')).toBeNull();
  expect(view.queryByLabelText('Export transcript')).toBeNull();
  expect(view.queryByText('Save as PDF in the print dialog.')).toBeNull();
  expect(view.queryByLabelText(/Jump to transcript/)).toBeNull();
  expect(view.queryByText(/Cloud generation sends/)).toBeNull();
  expect(view.queryByText(/Cloud AI Study Pack/)).toBeNull();
  expect(view.queryByText('Old schema failure')).toBeNull();
  expect(view.getByTestId('pack-reminders-empty')).toBeTruthy();
  expect(view.getByTestId('pack-examples-empty')).toBeTruthy();
  await fireEvent.press(view.getByRole('tab',{name:'Transcript'}));
  expect(view.getByLabelText('Export transcript')).toBeTruthy();
 });
 it('clears stored failure details after successful generation of the same session',async()=>{
  await seed(false);const view=await render(<SessionScreen/>);
  await view.findByText('Old schema failure');
  await fireEvent.press(view.getByRole('button',{name:'Generate On-device Basic'}));
  await view.findByText('课程总结');
  expect(view.queryByText('Old schema failure')).toBeNull();
  expect(mockImportRun?.error).toBeUndefined();expect(mockImportRun?.status).toBe('basic');
  expect((await mockRepos.studyPacks.getPack('calculus'))?.status).toBe('complete');
 });
 it('removes the current export error after the next export succeeds',async()=>{
  const view=await render(<SessionScreen/>);await view.findByText('课程总结');
  mockShareFailure=true;await fireEvent.press(view.getByLabelText('Export PDF'));
  await view.findByText('Temporary export failure');
  mockShareFailure=false;await fireEvent.press(view.getByLabelText('Export PDF'));
  await waitFor(()=>expect(view.queryByText('Temporary export failure')).toBeNull());
 });
});
