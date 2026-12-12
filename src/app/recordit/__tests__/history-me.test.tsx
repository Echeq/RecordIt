import {describe,it,expect,jest} from '@jest/globals';
import {render} from '@testing-library/react-native';
import MeScreen from '@/app/me';
jest.mock('expo-router',()=>({router:{push:jest.fn()}}));
describe('host profile stays independent from RecordIt',()=>{
 it('has no RecordIt identity, course counts, history links, privacy or export controls',async()=>{
  const view=await render(<MeScreen/>);
  expect(view.getByRole('header',{name:'Me'})).toBeTruthy();
  for(const copy of ['RecordIt','Sessions','Study packs','Export LecturePack','Privacy','Data retention'])expect(view.queryByText(copy)).toBeNull();
 });
});
