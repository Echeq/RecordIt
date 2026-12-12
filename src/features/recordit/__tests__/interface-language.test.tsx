import {afterEach,describe,it,expect,jest} from '@jest/globals';
import {render,fireEvent,act} from '@testing-library/react-native';
import {InterfaceLanguageCard,SegmentedTabs} from '../components';
import {getUiLanguage,setUiLanguage,tr} from '../i18n';
import {Platform} from 'react-native';
const os=Platform.OS;
afterEach(async()=>{await act(async()=>{await setUiLanguage('en');});Object.defineProperty(Platform,'OS',{value:os,configurable:true});});
describe('interface language is independent from course data',()=>{
 it('switches immediately, persists the preference and preserves identifiers and arbitrary lesson prose',async()=>{
  Object.defineProperty(Platform,'OS',{value:'web',configurable:true});
  const values=new Map<string,string>();
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>values.set(k,v)}});
  const view=await render(<InterfaceLanguageCard/>);
  await fireEvent.press(view.getByRole('tab',{name:'中文'}));
  expect(view.getByText('界面语言')).toBeTruthy();expect(getUiLanguage()).toBe('zh');
  expect(values.get('recordit-ui-language')).toBe('zh');
  expect(tr('RecordIt')).toBe('RecordIt');expect(tr('zai-org/glm-5.3-flash')).toBe('zai-org/glm-5.3-flash');
  expect(tr('A derivative measures instantaneous change.')).toBe('A derivative measures instantaneous change.');
  await fireEvent.press(view.getByRole('tab',{name:'English'}));expect(view.getByText('Interface language')).toBeTruthy();
 });
 it('keeps long model choices and language choices in wrapping touch controls',async()=>{
  const selected=jest.fn();const view=await render(<SegmentedTabs accessibilityLabel="Chat model" value="glm" items={[{key:'glm',label:'zai-org/glm-5.3-flash'},{key:'custom',label:'Custom'}]} onChange={selected}/>);
  await fireEvent.press(view.getByRole('tab',{name:'Custom'}));expect(selected).toHaveBeenCalledWith('custom');
  expect(view.getAllByRole('tab')).toHaveLength(2);
 });
});
