// Standalone native Windows consumer first-run test. No application source or account credentials.
// Runs only in the disposable public binary repository's manually dispatched smoke workflow.
import { spawnSync, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { lstat, mkdtemp, rm } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron } from 'playwright';
const check=(v,m)=>{if(!v)throw Error(m)};
const exec=promisify(execFile);
async function absent(p){try{await lstat(p);return false;}catch(e){if(e.code==='ENOENT')return true;throw e;}}
// Observe the actual OS-native TaskDialog and invoke only its Continue control. Do not
// click or open external download links, modify product code, or intercept the dialog.
const inspectDialog=String.raw`
$ErrorActionPreference='Stop'
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$match=[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ProcessIdProperty,[int]$env:OCT_QA_TARGET_PID)
$deadline=[DateTime]::UtcNow.AddSeconds(45)
do {
  $tops=[System.Windows.Automation.AutomationElement]::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children,$match)
  foreach($top in $tops){
    try {
      if($top.Current.ClassName -ne '#32770' -or $top.Current.Name -ne 'Octedits Studio'){continue}
      $all=$top.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)
      $names=@($all | ForEach-Object {$_.Current.Name})
      $joined=$names -join ' '
      if($joined -notmatch 'Video editing tools are missing' -or $joined -notmatch 'FFmpeg' -or $joined -notmatch 'Python' -or $joined -notmatch 'No tools or models are installed'){continue}
      $buttons=@($all | Where-Object {$_.Current.Name -eq 'Continue' -and $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button -and $_.Current.IsEnabled})
      if($buttons.Count -ne 1){continue}
      $buttons[0].GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
      Write-Output 'NATIVE_SETUP_GUIDANCE_VISIBLE_AND_CONTINUED'
      exit 0
    } catch { }
  }
  Start-Sleep -Milliseconds 400
} while([DateTime]::UtcNow -lt $deadline)
throw 'Expected missing-prerequisite native guidance unavailable'
`;
async function closeApp(instance){
  let timer;
  try {await Promise.race([instance.close(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('App close timed out')),15000)})]);}
  catch(e){try{instance.process().kill();}catch{}throw e;}finally{clearTimeout(timer);}
}
let app,temp,profile,profileWasAbsent=false,phase='validate runner';
try{
  check(process.platform==='win32'&&process.arch==='x64','Native x64 runner required');
  check(process.env.GITHUB_REPOSITORY==='rahilkhan77/octedits-downloads'&&process.env.GITHUB_EVENT_NAME==='workflow_dispatch'&&process.env.GITHUB_ACTIONS==='true','Dedicated disposable consumer smoke required');
  const exe=realpathSync.native(process.argv[2]);check(path.basename(exe)==='Octedits Studio.exe','Unexpected installed executable');
  const systemRoot=process.env.SystemRoot||process.env.SYSTEMROOT;check(path.isAbsolute(systemRoot||''),'Windows system folder unavailable');
  const appData=process.env.APPDATA;check(path.isAbsolute(appData||''),'Ordinary customer profile unavailable');
  profile=path.join(appData,'Octedits Studio');
  check(await absent(profile),'Unexpected existing customer profile');profileWasAbsent=true;
  temp=await mkdtemp(path.join(os.tmpdir(),'octedits-clean-startup-'));
  const env={...process.env};
  for(const k of Object.keys(env))if(/^(OCTEDITS_|ELECTRON_RUN_AS_NODE|NODE_OPTIONS|LICENSE_|DEBUG|PWDEBUG|GITHUB_TOKEN|GH_TOKEN|ACTIONS_RUNTIME_TOKEN|ACTIONS_ID_TOKEN|PATH$|PYTHON|VIRTUAL_ENV|HF_HOME$|HF_HUB_CACHE$|HUGGINGFACE_HUB_CACHE$|TRANSFORMERS_CACHE$|XDG_CACHE_HOME$)/i.test(k))delete env[k];
  const system32=path.join(systemRoot,'System32');
  env.Path=[system32,systemRoot,path.join(system32,'Wbem'),path.join(system32,'WindowsPowerShell','v1.0')].join(';');
  env.HF_HOME=path.join(temp,'hf');env.HF_HUB_CACHE=path.join(temp,'hf','hub');env.HF_HUB_OFFLINE='1';env.TRANSFORMERS_OFFLINE='1';
  phase='confirm unavailable tools';
  for(const program of ['ffmpeg.exe','ffprobe.exe','python.exe']){
    const r=spawnSync(path.join(system32,'where.exe'),[program],{env,cwd:temp,encoding:'utf8',timeout:10000,windowsHide:true});
    check(!r.error&&r.status===1,'Tool unexpectedly available on clean PATH');
  }
  phase='missing prerequisites startup';
  app=await electron.launch({executablePath:exe,env,cwd:temp,timeout:45000});
  const pid=app.process().pid;check(Number.isSafeInteger(pid)&&pid>0,'Electron process unavailable');
  const verify=await exec(path.join(system32,'WindowsPowerShell','v1.0','powershell.exe'),['-NoProfile','-NonInteractive','-Command',inspectDialog],{env:{...env,OCT_QA_TARGET_PID:String(pid)},timeout:60000,windowsHide:true,maxBuffer:8000});
  check(verify.stdout.includes('NATIVE_SETUP_GUIDANCE_VISIBLE_AND_CONTINUED'),'Native setup guidance unavailable');
  const win=await app.firstWindow({timeout:45000});
  await win.waitForURL(/^http:\/\/127\.0\.0\.1:\d+\/agents\/$/,{timeout:45000});
  const origin=new URL(win.url()).origin;
  check(await app.evaluate(({app})=>app.isPackaged),'Unexpected unpackaged app');
  check(realpathSync.native(await app.evaluate(({app})=>app.getPath('userData')))===realpathSync.native(profile),'Unexpected QA profile');
  const get=async url=>{const r=await fetch(origin+url,{signal:AbortSignal.timeout(15000)});check(r.ok,'Local editor unavailable');return r.json();};
  const state=await get('/api/license');check(state.active===false&&state.mode==='signed-out','Clean startup should remain signed out');
  const skills=await get('/api/skills');check(skills.skills?.length===9,'Editing skills unavailable');
  await win.locator('#account-panel').waitFor({state:'visible',timeout:20000});
  check(await win.locator('#start').isDisabled(),'Clean startup allowed unauthorized editing');
  check(await win.locator('#connection-panel').isHidden(),'Local engine shows connection error');
  check(await win.locator('#form-error').innerText()==='','Local engine fetch failed');
  phase='runtime diagnostics';
  await win.goto(origin+'/agents/diagnostics.html');
  await win.locator('#runtime-results').waitFor({state:'visible',timeout:45000});
  for(const label of ['FFmpeg','FFprobe','Python']){
    const row=win.locator('#runtime-dependencies .runtime-row').filter({has:win.getByText(label,{exact:true})});
    check(await row.count()===1,'Expected runtime diagnostic missing');
    const state=await row.locator('.runtime-badge').getAttribute('data-state');
    check(state==='missing'||state==='error','Missing tool falsely marked available');
    check(await row.locator('.runtime-action').isVisible(),'Missing runtime instructions');
  }
  phase='close clean startup';
  await closeApp(app);app=null;
  console.log('CUSTOMER_NATIVE_CLEAN_PATH_NO_FFMPEG_PYTHON + ACTUAL_SETUP_DIALOG + SIGNED_OUT_WORKSPACE + MISSING_DIAGNOSTICS PASS');
}catch{console.error('CUSTOMER_CLEAN_STARTUP_FAILED phase='+phase);process.exitCode=1;}
finally{
  if(app)try{await closeApp(app);}catch{process.exitCode=1;}
  // This dedicated disposable runner started with no profile. Reset only the exact
  // product-created directory to preserve the subsequent pristine licensed smoke.
  if(profileWasAbsent&&profile)try{await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:300});check(await absent(profile),'Clean profile not removed');}catch{console.error('CUSTOMER_CLEAN_STARTUP_PROFILE_RESET_FAILED');process.exitCode=1;}
  if(temp)try{await rm(temp,{recursive:true,force:true,maxRetries:5,retryDelay:300});}catch{process.exitCode=1;}
}
