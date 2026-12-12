import {describe,it,expect,jest} from '@jest/globals';
import type {ReactElement} from 'react';
import {MathFormula} from '../components/MathFormula.web';
import {TeachingText} from '../components/TeachingText.web';
jest.mock('../components/MathFormula',()=>jest.requireActual('../components/MathFormula.web'));
const {renderToStaticMarkup}=jest.requireActual<{renderToStaticMarkup:(element:ReactElement)=>string}>('react-dom/server');
describe('web formula markup',()=>{
 it('renders orange formula headings at the heading size within a mobile-width container',()=>{
  const html=renderToStaticMarkup(<TeachingText variant="heading" text={'链式法则：$y=(3x+1)^5$ 与 $y=\\sin(x^2)$'}/>);
  expect(html).toMatch(/^<h3/);expect(html).toContain('<math');
  expect(html).not.toContain('$');expect(html).toContain('font-size:22px');expect(html).toContain('color:#C05616');
  expect(html).toContain('min-width:0');expect(html).toContain('max-width:100%');expect(html).toContain('scrollbar-width:none');
 });

 it('keeps inline math in the text flow without a miniature scroll container',()=>{
  const html=renderToStaticMarkup(<MathFormula latex="x_0"/>);
  expect(html).toContain('<math');expect(html).toContain('display:inline');expect(html).toContain('overflow:visible');expect(html).not.toContain('overflow-x:auto');
 });
 it('keeps long display formulas horizontally accessible without vertical arrow scrollbars',()=>{
  const html=renderToStaticMarkup(<MathFormula latex="\\frac{f(x+h)-f(x)}{h}" display/>);
  expect(html).toContain('overflow-x:auto');expect(html).toContain('overflow-y:hidden');expect(html).toContain('scrollbar-width:none');
 });
});
