// Diagnostic helper for real licensed UI recipe; no private source or credentials.
// This module is not a product patch. Execute only with exact verified customer binary.
import {readFile,writeFile,mkdir,copyFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {setTimeout as pause} from 'node:timers/promises';
import path from 'node:path';
const hash=b=>createHash('sha256').update(b).digest('hex');
const check=(v,m)=>{if(!v)throw Error(m)};
function command(program,args,limit=120000){
 const r=spawnSync(program,args,{encoding:'utf8',timeout:limit,windowsHide:true,maxBuffer:8*1024*1024});
 check(r.status===0&&!r.error,'Fixture media tool failed');return r.stdout;
}
export async function verifyStyledEdit({win,origin,token,temp,version}){
 const wav=path.join(temp,'original-qa-narration.wav'),source=path.join(temp,'original-qa-source.mp4');
 // SAPI speaks our own text, no music, personal footage, or third-party media.
 const ps="$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Speech; $v=New-Object System.Speech.Synthesis.SpeechSynthesizer; try {$v.SetOutputToWaveFile($env:OCT_QA_WAV); $v.Speak('The first step to a cleaner video is a clear idea. Capture your own footage. Keep the story simple. Then shape the rhythm, the words, and the motion.')} finally {$v.Dispose()}";
 const voice=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',ps],{env:{...process.env,OCT_QA_WAV:wav},encoding:'utf8',timeout:60000,windowsHide:true});
 check(voice.status===0&&!voice.error,'Windows speech fixture generation failed');
 const filter="gradients=s=540x960:r=30:c0=0x111928:c1=0x4747ef:c2=0xea4b86:n=3:type=radial:speed=0.012,drawbox=x=60:y=180:w=420:h=580:color=0xffffff@0.12:t=3";
 command('ffmpeg.exe',['-nostdin','-v','error','-f','lavfi','-i',filter,'-i',wav,'-shortest','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','-movflags','+faststart','-y',source]);
 const sourceSha=hash(await readFile(source));
 let existing;
 async function state(){
  const response=await fetch(origin+'/api/agents/state',{headers:{'x-octedits-session':token},signal:AbortSignal.timeout(15000)});
  check(response.ok,'Agent state unavailable');return response.json();
 }
 const before=await state();check(before.license?.active===true,'No valid local license');
 existing=new Set((before.tasks||[]).map(x=>x.id));
 // This is the actual UI path, not a direct engine invocation.
 await win.locator('#brief').waitFor({state:'visible',timeout:30000});
 await win.locator('#start').waitFor({state:'visible',timeout:15000});
 check(await win.locator('#form-error').innerText()==='','Workspace fetch/error state');
 await win.locator('#import-file').setInputFiles(source,{timeout:30000});
 await win.waitForFunction(()=>document.querySelector('#import-status')?.textContent.startsWith('Imported'),{},{timeout:60000});
 await win.locator('.style-card[data-skill="layercut"]').click({timeout:30000});
 check(await win.locator('#skill').inputValue()==='layercut','Layercut style not selected');
 await win.locator('#brief').fill('Create a polished vertical Layercut video. Keep the original speech, readable animated captions and restrained graphic emphasis.');
 check(await win.locator('#start').isEnabled(),'Direct edit action unavailable');
 await win.locator('#start').click();
 let task;
 const started=Date.now();
 while(Date.now()-started<6*60*1000){
  const s=await state();task=(s.tasks||[]).find(t=>!existing.has(t.id)&&t.provider==='local')||(s.tasks||[]).find(t=>!existing.has(t.id));
  if(task&&['review','failed','cancelled','interrupted'].includes(task.state))break;
  await pause(3000);
 }
 check(task?.state==='review'&&task.preview,'Layercut native review not completed');
 check(task.skill==='layercut'&&task.plan?.skill==='layercut','Unexpected recipe selected or planned');
 check(await win.locator('#preview').isVisible(),'Styled preview not visible');
 await win.getByRole('button',{name:/Approve.*export/i}).click({timeout:30000});
 const approval=Date.now();
 while(Date.now()-approval<6*60*1000){
  task=(await state()).tasks.find(t=>t.id===task.id);
  if(task&&['completed','export_failed','failed','cancelled','interrupted'].includes(task.state))break;
  await pause(3000);
 }
 check(task?.state==='completed'&&task.export,'Layercut native export not completed');
 check(await win.getByRole('link',{name:'Download MP4'}).isVisible(),'Actual download action missing');
 check(/^[a-z0-9_-]{1,64}$/i.test(task.id),'Unexpected task ID');
 const route=await win.getByRole('link',{name:'Download MP4'}).getAttribute('href');
 check(route==='/api/agents/media/'+task.id+'/export?download=1'||route==='/api/agents/media/'+task.id+'/export/0?download=1','Unexpected export path');
 const result=await fetch(origin+route,{headers:{'x-octedits-session':token},signal:AbortSignal.timeout(60000)});
 check(result.ok&&result.headers.get('content-type')==='video/mp4','Actual export media response unavailable');
 const out=path.join(temp,'layercut-qa.mp4');const b=Buffer.from(await result.arrayBuffer());check(b.length>10000,'Rendered MP4 implausibly small');await writeFile(out,b);
 const info=JSON.parse(command('ffprobe.exe',['-v','error','-show_streams','-show_format','-of','json',out]));
 const v=info.streams.find(s=>s.codec_type==='video'),a=info.streams.find(s=>s.codec_type==='audio');
 check(v?.codec_name==='h264'&&v.width===1080&&v.height===1920&&a&&Number(info.format.duration)>2,'Output media shape/audio invalid');
 command('ffmpeg.exe',['-nostdin','-v','error','-xerror','-i',out,'-f','null','-']);
 check(hash(await readFile(source))===sourceSha,'Original source mutated');
 check(hash(b)!==sourceSha,'Export is source bytes');
 console.log('CUSTOMER_STYLED_EDIT_UI_PASS version='+version+' recipe=layercut duration='+Number(info.format.duration).toFixed(3)+' video='+v.width+'x'+v.height+' audio='+a.codec_name+' export_sha256='+hash(b));
 if(process.env.OCTEDITS_QA_PUBLIC_SYNTHETIC_ARTIFACT==='1'){
  const target=path.join(process.env.RUNNER_TEMP,'octedits-public-synthetic-proof');await mkdir(target,{recursive:false});await copyFile(out,path.join(target,'Layercut.mp4'));
 }
 return {duration:Number(info.format.duration),outputSha256:hash(b)};
}
