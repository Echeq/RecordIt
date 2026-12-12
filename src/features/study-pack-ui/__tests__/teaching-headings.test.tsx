import {describe, expect, it} from '@jest/globals';
import {render} from '@testing-library/react-native';
import {pack} from '@/domain/__tests__/fixtures/teaching-pack';
import {TeachingPackScreen} from '../components/TeachingPackScreen';
import {buildStudyPackHtml} from '../pdf';

const formulaTitle = '链式法则：$y=(3x+1)^5$';
const lesson = {
  ...pack,
  courseSummary: {
    ...pack.courseSummary,
    topic: formulaTitle,
    sections: [{...pack.courseSummary.sections[0], title: '复合函数 $y=\\sin(x^2)$'}],
    keyConcepts: [{id:'concept', term:'内层 $u=x^2$', explanation:'先识别内层函数。', basis:'lecture' as const, segmentIds:['calc-05']}],
  },
  reminders: [{id:'reminder', category:'homework' as const, title:'练习 $x^2$', details:'完成课堂练习。', tentative:false, segmentIds:['calc-05']}],
  classroomExamples: [{id:'example', kind:'example' as const, title:formulaTitle, problem:'求导。', given:[], goal:'求导数。', method:'使用链式法则。', steps:[{explanation:'外层求导，再乘内层导数。', basis:'lecture' as const, segmentIds:['calc-05']}], commonMistakes:[], basis:'lecture' as const, segmentIds:['calc-05']}],
};

describe('mathematics in teaching headings', () => {
  it('renders formulas in topic, section, concept, reminder and example headings instead of showing dollar delimiters', async () => {
    const screen = await render(<TeachingPackScreen pack={lesson} scroll={false}/>);
    expect(screen.getAllByLabelText('y=(3x+1)^5')).toHaveLength(2);
    expect(screen.getByLabelText('y=\\sin(x^2)')).toBeTruthy();
    expect(screen.getByLabelText('u=x^2')).toBeTruthy();
    expect(screen.getByLabelText('x^2')).toBeTruthy();
    expect(JSON.stringify(screen.toJSON())).not.toContain('$');
  });

  it('uses the same safe formula rendering for PDF headings and the visible course title', () => {
    const html = buildStudyPackHtml(lesson);
    const headings = [...html.matchAll(/<h[23]>([\s\S]*?)<\/h[23]>/g)].map(match=>match[1]);
    expect(headings.filter(heading=>heading.includes('<math'))).toHaveLength(5);
    expect(headings.join('')).not.toContain('$');
    expect(html).toMatch(/class="course">链式法则：<span class="katex"><math/);
  });
});
