import {useState,useRef} from 'react';
import {Text,View} from 'react-native';
import type {LecturePack} from '@/domain/lecturepack-v3';
import {PrimaryButton} from '@/features/recordit/components';
import {tr,useUiLanguage} from '@/features/recordit/i18n';
import {exportStudyPackPdf} from '../pdf';
export function PdfExportButton({pack,disabled=false}:{pack:LecturePack;disabled?:boolean}){
  useUiLanguage();const [status,setStatus]=useState('idle');const [error,setError]=useState('');const active=useRef(false);
  const run=async()=>{if(active.current)return;active.current=true;setError('');setStatus('busy');try{setStatus(await exportStudyPackPdf(pack));}catch(e){setStatus('error');setError(e instanceof Error?e.message:tr('PDF export failed. Please try again.'));}finally{active.current=false;}};
  return <View style={{gap:8}}>
    <PrimaryButton testID="export-pdf" accessibilityLabel={tr('Export PDF')} label={status==='busy'?'Exporting…':status==='print'?'Print window opened':status==='shared'?'Exported':'Export PDF'} onPress={()=>{void run();}} disabled={disabled||status==='busy'}/>
    {error!==''&&<Text accessibilityRole="alert" style={{fontSize:16,lineHeight:24,color:'#B91C1C'}}>{tr(error)}</Text>}
  </View>;
}
