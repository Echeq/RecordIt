import {afterEach,describe,it,expect,jest} from '@jest/globals';
import {render,fireEvent,act} from '@testing-library/react-native';
import Hub from '@/app/recordit/index';
import SettingsScreen from '@/app/recordit/settings';
import {setUiLanguage} from '../i18n';
const mockPush=jest.fn();
jest.mock('expo-router',()=>({router:{push:(...args:unknown[])=>mockPush(...args),replace:jest.fn(),canGoBack:()=>false}}));
afterEach(async()=>{await act(async()=>{await setUiLanguage('en');});mockPush.mockReset();});
describe('RecordIt navigation and Chinese interface',()=>{
 it('has record, saved, import and settings in that order on native, with working import navigation',async()=>{
  const view=await render(<Hub/>);const json=JSON.stringify(view.toJSON());
  const ids=['recordit-record-now','recordit-saved','recordit-import','recordit-settings'];
  expect(ids.map(id=>json.indexOf(id))).toEqual(ids.map(id=>json.indexOf(id)).sort((a,b)=>a-b));
  await fireEvent.press(view.getByTestId('recordit-import'));expect(mockPush).toHaveBeenCalledWith('/recordit/import');
 });
 it('updates existing hub labels immediately while preserving RecordIt',async()=>{
  const view=await render(<Hub/>);await act(async()=>{await setUiLanguage('zh');});
  expect(view.getByText('RecordIt')).toBeTruthy();expect(view.getByText('开始录音')).toBeTruthy();expect(view.getByText('已保存')).toBeTruthy();expect(view.getByText('导入转录')).toBeTruthy();expect(view.getByText('设置')).toBeTruthy();
 });
 it('offers interface language in Settings without the duplicate study-pack mode selector',async()=>{
  const original=globalThis.fetch;globalThis.fetch=(async()=>new Response(JSON.stringify({configured:false}))) as typeof fetch;
  try{const view=await render(<SettingsScreen/>);expect(view.getByTestId('interface-language-card')).toBeTruthy();expect(view.queryByText('Study Pack generation')).toBeNull();await fireEvent.press(view.getByRole('tab',{name:'中文'}));expect(view.getByText('界面语言')).toBeTruthy();expect(view.getByText('语音 → 转录')).toBeTruthy();expect(view.getByText('实时翻译与 AI 服务')).toBeTruthy();}
  finally{globalThis.fetch=original;}
 });
});
