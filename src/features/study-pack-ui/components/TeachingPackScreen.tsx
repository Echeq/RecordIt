import {ScrollView,Text,View,StyleSheet} from 'react-native';
import type {LecturePackV3,Evidence} from '@/domain/lecturepack-v3';
import {Card,spacing} from '@/ui';
import {reminderDateLabel,emphasizeReminderDate} from '../reminder-date';
import {MathFormula} from './MathFormula';
import {TeachingText} from './TeachingText';
import {teachingBody,teachingHeading,teachingTheme} from '../teaching-theme';
function EvidenceLabel({basis,cn}:{basis?:Evidence['basis'];cn:boolean}){
 if(basis==='ai_explanation')return <Text style={styles.annotation}>{cn?'AI 辅助解释':'AI-assisted explanation'}</Text>;
 if(basis==='uncertain')return <Text style={styles.annotation}>{cn?'需要核对':'Needs verification'}</Text>;
 return null;
}
/** Teaching content only; session actions and provider metadata live above the tabs. */
export function TeachingPackScreen({pack,scroll=true}:{pack:LecturePackV3;scroll?:boolean}){
 const cn=pack.session.studyPackLanguage==='zh';
 const categories={homework:'作业',exam:'考试',grading:'成绩构成',materials:'学习资料',administrative:'课程安排'};
 const content=<>
  <Text accessibilityRole="header" style={styles.groupHeading}>{cn?'课程总结':'Course Summary'}</Text>
  <Card style={styles.card}><TeachingText variant="heading" text={pack.courseSummary.topic}/><TeachingText text={pack.courseSummary.overview}/></Card>
  {pack.courseSummary.sections.map(section=><Card key={section.id} style={styles.card}>
   <TeachingText variant="heading" text={section.title}/><TeachingText text={section.explanation}/>
   {section.commonMistakes.map((m,i)=><TeachingText key={i} text={`${cn?'易错点':'Common mistake'}: ${m}`}/>)}
   <EvidenceLabel basis={section.basis} cn={cn}/>
  </Card>)}
  {pack.courseSummary.keyConcepts.length>0&&<Card style={styles.card}>
   <Text style={styles.heading}>{cn?'核心概念':'Key concepts'}</Text>
   {pack.courseSummary.keyConcepts.map(concept=><View key={concept.id} style={styles.concept}><TeachingText variant="term" text={concept.term}/><TeachingText text={concept.explanation}/><EvidenceLabel basis={concept.basis} cn={cn}/></View>)}
  </Card>}
  <Text accessibilityRole="header" style={styles.groupHeading}>{cn?'作业与考试提醒':'Homework & Exam Reminders'}</Text>
  {pack.reminders.length===0&&<Card style={styles.card} testID="pack-reminders-empty"><Text style={styles.body}>{cn?'课堂未宣布作业、考试或其他提醒。':'No homework, exams or other reminders were announced.'}</Text></Card>}
  {pack.reminders.map(reminder=><Card key={reminder.id} style={styles.card}>
   <Text style={styles.annotation}>{cn?categories[reminder.category]:reminder.category}{reminder.tentative?(cn?' · 暂定 / 待核对':' · Tentative / verify'):''}</Text>
   <TeachingText variant="heading" text={reminder.title}/><TeachingText text={reminder.details}/>
   {reminder.date&&(emphasizeReminderDate(reminder.category)?<View testID={`reminder-date-${reminder.id}`} style={styles.deadline}>
    <Text style={styles.deadlineText}>{reminderDateLabel(reminder.category,cn)}{cn?'：':': '}{reminder.date}</Text>
   </View>:<Text style={styles.body}>{reminder.date}</Text>)}
   {reminder.percentage!==undefined&&<Text style={styles.body}>{reminder.percentage}%</Text>}
  </Card>)}
  <Text accessibilityRole="header" style={styles.groupHeading}>{cn?'课堂例题与公式':'Classroom Examples'}</Text>
  {pack.classroomExamples.length===0&&<Card style={styles.card} testID="pack-examples-empty"><Text style={styles.body}>{cn?'未整理出可确认的课堂例题。':'No verified classroom examples are available.'}</Text></Card>}
  {pack.classroomExamples.map(example=><Card key={example.id} style={styles.card}>
   <TeachingText variant="heading" text={example.title}/><TeachingText text={example.problem}/>
   {example.given.map((given,i)=><TeachingText key={i} text={given}/>)}
   <TeachingText text={`${cn?'目标':'Goal'}: ${example.goal}`}/><TeachingText text={`${cn?'方法':'Method'}: ${example.method}`}/>
   {example.steps.map((step,i)=><View key={i} style={styles.step}><TeachingText text={`${i+1}. ${step.explanation}`}/>{step.formulaLatex&&<MathFormula latex={step.formulaLatex} display/>}<EvidenceLabel basis={step.basis} cn={cn}/></View>)}
   {example.formulaLatex&&<MathFormula latex={example.formulaLatex} display/>}
   {example.finalAnswer&&<TeachingText text={`${cn?'结果':'Result'}: ${example.finalAnswer}`}/>}
   {example.commonMistakes.map((m,i)=><TeachingText key={i} text={`${cn?'易错点':'Common mistake'}: ${m}`}/>)}
   {example.uncertaintyNote&&<TeachingText text={`${cn?'需要核对':'Needs verification'}: ${example.uncertaintyNote}`}/>}
   <EvidenceLabel basis={example.basis} cn={cn}/>
  </Card>)}
 </>;
 return scroll?<ScrollView showsVerticalScrollIndicator={false} style={{flex:1}} contentContainerStyle={styles.content}>{content}</ScrollView>:<View style={styles.content}>{content}</View>;
}
const styles=StyleSheet.create({
 content:{padding:20,paddingBottom:32,gap:spacing.lg},card:{minWidth:0,gap:10,padding:20,backgroundColor:'#FFFFFF'},
 body:teachingBody,heading:teachingHeading,groupHeading:{...teachingHeading,fontSize:24,lineHeight:32,marginTop:8},
 deadline:{backgroundColor:teachingTheme.wash,borderLeftWidth:3,borderLeftColor:teachingTheme.accent,borderRadius:10,paddingVertical:10,paddingHorizontal:12,minWidth:0},
 deadlineText:{...teachingBody,color:teachingTheme.accent,fontWeight:'700',flexShrink:1},
 annotation:{...teachingBody,color:teachingTheme.accent},concept:{gap:6,marginTop:8},step:{gap:8,marginTop:6},
});
