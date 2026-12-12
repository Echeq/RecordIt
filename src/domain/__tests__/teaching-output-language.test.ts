import {describe,it,expect} from '@jest/globals';
import {teachingLanguageMismatch} from '../teaching-output-language';
import {pack} from './fixtures/teaching-pack';
describe('obvious whole-pack output language mismatch',()=>{
 it('detects predominantly Chinese prose when English was selected',()=>{
  expect(teachingLanguageMismatch({...pack,courseSummary:{...pack.courseSummary,overview:'导数是平均变化率的极限，我们先研究函数的变化，然后研究极限存在的条件。'.repeat(8)}})).toBe(true);
 });
 it('allows short source quotes and original mathematical terms in English teaching',()=>{
  expect(teachingLanguageMismatch({...pack,courseSummary:{...pack.courseSummary,overview:pack.courseSummary.overview+' The lecturer calls this 瞬时变化率. $f(x)$'}})).toBe(false);
 });
 it('detects entirely English teaching when Chinese was selected',()=>{
  expect(teachingLanguageMismatch({...pack,session:{...pack.session,studyPackLanguage:'zh'}})).toBe(true);
 });
 it('allows Chinese teaching with English technical terms',()=>{
  expect(teachingLanguageMismatch({...pack,session:{...pack.session,studyPackLanguage:'zh'},courseSummary:{...pack.courseSummary,overview:'导数描述瞬时变化率，也称 derivative。'}})).toBe(false);
 });
});
