import {describe,it,expect,jest,afterEach} from '@jest/globals';
jest.mock('react-native',()=>({Platform:{OS:'web'}}));
const original=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
afterEach(()=>{if(original)Object.defineProperty(globalThis,'localStorage',original);else Reflect.deleteProperty(globalThis,'localStorage');});
describe('UI language preference survives a new app module',()=>{
 it('restores the saved Chinese interface on the next app load',async()=>{
  const values=new Map<string,string>();
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>values.set(k,v)}});
  await jest.isolateModulesAsync(async()=>{const locale=jest.requireActual<typeof import('../i18n')>('../i18n');await locale.setUiLanguage('zh');expect(locale.getUiLanguage()).toBe('zh');});
  await jest.isolateModulesAsync(async()=>{const locale=jest.requireActual<typeof import('../i18n')>('../i18n');await locale.loadUiLanguage();expect(locale.getUiLanguage()).toBe('zh');expect(locale.tr('Settings')).toBe('设置');});
 });
 it('ignores invalid stored values and reports a write failure while keeping the selected language in memory',async()=>{
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:()=> 'invalid-language',setItem:()=>{throw new Error('disabled');}}});
  await jest.isolateModulesAsync(async()=>{const locale=jest.requireActual<typeof import('../i18n')>('../i18n');await locale.loadUiLanguage();expect(locale.getUiLanguage()).toBe('en');expect(await locale.setUiLanguage('zh')).toBe(false);expect(locale.getUiLanguage()).toBe('zh');});
 });
});
