import type {Reminder} from '@/domain/lecturepack-v3';

export function reminderDateLabel(category:Reminder['category'],chinese:boolean):string{
 if(category==='homework')return chinese?'提交截止':'Submission deadline';
 if(category==='exam')return chinese?'考试时间':'Exam date';
 return chinese?'时间':'Date';
}
export function emphasizeReminderDate(category:Reminder['category']):boolean{
 return category==='homework'||category==='exam';
}
