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
$pidUnderTest=[int]$env:OCT_QA_TARGET_PID
$anchor=[IntPtr]::Zero
if($env:OCT_QA_TARGET_HWND -match '^[1-9]\d{0,18}$'){$anchor=[IntPtr]([long]$env:OCT_QA_TARGET_HWND)}
# Query only visible native HWNDs belonging to the explicitly launched app process.
# Capture a boolean/count summary, never window text, paths, URLs or environment values.
try {
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Text;
using System.Runtime.InteropServices;
public static class OctNativeWindow {
  public delegate bool EnumProc(IntPtr h,IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f,IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h,EnumProc f,IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumThreadWindows(uint thread,EnumProc f,IntPtr p);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h,uint command);
  [DllImport("user32.dll")] static extern IntPtr GetLastActivePopup(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,StringBuilder b,int max);
  [DllImport("user32.dll",CharSet=CharSet.Unicode,EntryPoint="SendMessageTimeoutW",ExactSpelling=true)] static extern IntPtr GetMsg(IntPtr h,uint m,UIntPtr wp,StringBuilder lp,uint flags,uint timeout,out UIntPtr result);
  [DllImport("user32.dll",EntryPoint="SendMessageTimeoutW",ExactSpelling=true)] static extern IntPtr SendMsg(IntPtr h,uint m,UIntPtr wp,IntPtr lp,uint flags,uint timeout,out UIntPtr result);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  public static bool IsOwned(IntPtr h,uint expected){uint p;GetWindowThreadProcessId(h,out p);return p==expected;}
  public static IntPtr[] Tops(uint p){var a=new List<IntPtr>();EnumWindows((h,x)=>{if(IsOwned(h,p)&&IsWindowVisible(h))a.Add(h);return a.Count<32;},IntPtr.Zero);return a.ToArray();}
  public static IntPtr[] ThreadTops(IntPtr root,uint p){var a=new List<IntPtr>();uint owner;uint thread=GetWindowThreadProcessId(root,out owner);if(owner==p&&thread!=0)EnumThreadWindows(thread,(h,x)=>{if(IsOwned(h,p)&&IsWindowVisible(h))a.Add(h);return a.Count<32;},IntPtr.Zero);return a.ToArray();}
  public static IntPtr[] Popups(IntPtr root,uint p){var a=new List<IntPtr>();if(IsOwned(root,p)){foreach(IntPtr h in new IntPtr[]{GetLastActivePopup(root),GetWindow(root,6)}){if(h!=IntPtr.Zero&&h!=root&&IsOwned(h,p)&&IsWindowVisible(h)&&!a.Contains(h))a.Add(h);}}return a.ToArray();}
  public static IntPtr[] Children(IntPtr root,uint p){var a=new List<IntPtr>();EnumChildWindows(root,(h,x)=>{if(IsOwned(h,p)&&IsWindowVisible(h))a.Add(h);return a.Count<256;},IntPtr.Zero);return a.ToArray();}
  public static string Class(IntPtr h){var b=new StringBuilder(128);GetClassName(h,b,b.Capacity);return b.ToString();}
  public static string Text(IntPtr h){var b=new StringBuilder(8192);UIntPtr r;GetMsg(h,13,new UIntPtr((uint)b.Capacity),b,2,100,out r);return b.ToString();}
  public static bool Click(IntPtr root,IntPtr button){UIntPtr r;SetForegroundWindow(root);return SendMsg(button,0x00F5,UIntPtr.Zero,IntPtr.Zero,2,2500,out r)!=IntPtr.Zero;}
}
'@
}catch{Write-Output 'NATIVE_DIALOG_MONITOR_ERROR code=WIN32_INIT';exit 2}
$uia=$false
try{Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes;$uia=$true}catch{ }
function Test-Closed([IntPtr]$window){
  $stop=[DateTime]::UtcNow.AddSeconds(5)
  do{if(![OctNativeWindow]::IsWindowVisible($window) -or ![OctNativeWindow]::IsOwned($window,[uint32]$pidUnderTest)){return $true};Start-Sleep -Milliseconds 100}while([DateTime]::UtcNow -lt $stop)
  return $false
}
function Test-UiaClosed($element){
  $stop=[DateTime]::UtcNow.AddSeconds(5)
  do {
    try{if($element.Current.IsOffscreen){return $true}}
    catch{if($_.Exception -is [System.Windows.Automation.ElementNotAvailableException] -or $_.Exception.InnerException -is [System.Windows.Automation.ElementNotAvailableException]){return $true};return $false}
    Start-Sleep -Milliseconds 100
  }while([DateTime]::UtcNow -lt $stop)
  return $false
}
$sameSession='unknown'
try{$sameSession=([int]([System.Diagnostics.Process]::GetCurrentProcess().SessionId -eq [System.Diagnostics.Process]::GetProcessById($pidUnderTest).SessionId)).ToString()}catch{}
$anchorOwned=0;$anchorVisible=0;$maxThread=0;$maxPopup=0;$maxUiaRoot=0
$deadline=[DateTime]::UtcNow.AddSeconds(45)
$maxTop=0;$maxNative=0;$seenHeading=0;$seenFF=0;$seenPy=0;$seenNoInstall=0;$maxContinue=0;$uiaErrors=0;$invokeErrors=0;$fixedProductCode='none'
function Write-Context{
  Write-Output ('NATIVE_DIALOG_CONTEXT same_session='+$sameSession+' anchor_owned='+$anchorOwned+' anchor_visible='+$anchorVisible+' thread='+$maxThread+' popup='+$maxPopup+' uia_root='+$maxUiaRoot)
}
function Write-Scan{
  Write-Output ('NATIVE_DIALOG_SCAN top='+$maxTop+' native='+$maxNative+' heading='+$seenHeading+' ffmpeg='+$seenFF+' python='+$seenPy+' no_install='+$seenNoInstall+' continue='+$maxContinue+' uia_errors='+$uiaErrors+' invoke_errors='+$invokeErrors+' product_code='+$fixedProductCode)
}
$phase='ENUM_TOP'
try {
do {
  $phase='ENUM_TOP'
  $tops=@([OctNativeWindow]::Tops([uint32]$pidUnderTest))
  $maxTop=[Math]::Max($maxTop,$tops.Count)
  $phase='ANCHOR'
  $threadTops=@();$popups=@()
  if($anchor -ne [IntPtr]::Zero -and [OctNativeWindow]::IsWindow($anchor) -and [OctNativeWindow]::IsOwned($anchor,[uint32]$pidUnderTest)){
    $anchorOwned=1
    if([OctNativeWindow]::IsWindowVisible($anchor)){$anchorVisible=1}
    $threadTops=@([OctNativeWindow]::ThreadTops($anchor,[uint32]$pidUnderTest))
    $popups=@([OctNativeWindow]::Popups($anchor,[uint32]$pidUnderTest))
  }
  $maxThread=[Math]::Max($maxThread,$threadTops.Count);$maxPopup=[Math]::Max($maxPopup,$popups.Count)
  $phase='CLASSIFY'
  $byHandle=@{}
  foreach($candidate in @($tops+$threadTops+$popups)){if([OctNativeWindow]::Class($candidate) -eq '#32770' -or [OctNativeWindow]::Class($candidate) -match 'TaskDialog'){$byHandle[$candidate.ToInt64()]=$candidate}}
  # Independent UIAutomation desktop-root discovery, still scoped to the
  # inspector-verified main PID, visible native class and concrete native HWND.
  $phase='UIA_ROOT';$uiaByHandle=@{}
  if($uia){
    try{
      $condition=[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ProcessIdProperty,[int]$pidUnderTest)
      $roots=[System.Windows.Automation.AutomationElement]::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children,$condition)
      foreach($root in $roots){
        if($uiaByHandle.Count -ge 32){break}
        try{
          $info=$root.Current
          if($info.ProcessId -ne $pidUnderTest -or $info.IsOffscreen -or $info.ControlType -ne [System.Windows.Automation.ControlType]::Window -or ($info.ClassName -ne '#32770' -and $info.ClassName -notmatch 'TaskDialog') -or $info.NativeWindowHandle -eq 0){continue}
          $nativeValue=[System.BitConverter]::ToUInt32([System.BitConverter]::GetBytes([int]$info.NativeWindowHandle),0)
          $candidate=[IntPtr]([long]$nativeValue)
          if([OctNativeWindow]::IsWindow($candidate) -and ![OctNativeWindow]::IsOwned($candidate,[uint32]$pidUnderTest)){continue}
          $uiaByHandle[$candidate.ToInt64()]=$root;$byHandle[$candidate.ToInt64()]=$candidate
        }catch{$uiaErrors++}
      }
    }catch{$uiaErrors++}
  }
  $maxUiaRoot=[Math]::Max($maxUiaRoot,$uiaByHandle.Count)
  $native=@($byHandle.Values)
  $maxNative=[Math]::Max($maxNative,$native.Count)
  foreach($h in $native){
    $phase='READ_WIN32'
    $winVisible=[OctNativeWindow]::IsWindow($h) -and [OctNativeWindow]::IsOwned($h,[uint32]$pidUnderTest) -and [OctNativeWindow]::IsWindowVisible($h)
    $pieces=@();$winButtons=@();$uiButtons=@();$ui=$null
    if($winVisible){
      $children=@([OctNativeWindow]::Children($h,[uint32]$pidUnderTest))
      $pieces=@([OctNativeWindow]::Text($h))+@($children|ForEach-Object{[OctNativeWindow]::Text($_)})
      $winButtons=@($children | Where-Object {[OctNativeWindow]::Class($_) -eq 'Button' -and [OctNativeWindow]::IsWindowEnabled($_) -and ([OctNativeWindow]::Text($_).Replace('&','').Trim()) -eq 'Continue'})
    }
    $phase='READ_UIA'
    if($uia){
      try{
        $ui=if($uiaByHandle.ContainsKey($h.ToInt64())){$uiaByHandle[$h.ToInt64()]}else{[System.Windows.Automation.AutomationElement]::FromHandle($h)}
        if($ui.Current.ProcessId -ne $pidUnderTest -or $ui.Current.IsOffscreen){$ui=$null}else{
          $uiPieces=@();$all=$ui.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)
          foreach($element in $all){
            if($element.Current.ProcessId -ne $pidUnderTest -or $element.Current.IsOffscreen){continue}
            $uiPieces+=@($element.Current.Name)
            if(($element.Current.Name.Replace('&','').Trim()) -eq 'Continue' -and $element.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button -and $element.Current.IsEnabled){$uiButtons+=@($element)}
          }
          $pieces+=$uiPieces
        }
      }catch{$uiButtons=@();$ui=$null;$uiaErrors++}
    }
    $phase='INSTRUCTIONS'
    $joined=$pieces -join ' '
    if($joined -match '\bOCT-D(?:0[1-9]|1[01])\b'){$fixedProductCode=$matches[0]}
    $heading=$joined -match 'Video\s+editing\s+tools\s+are\s+missing'
    $ff=$joined -match 'FFmpeg\s*:\s*install'
    $py=$joined -match 'Python\s*:\s*install'
    $noinst=$joined -match 'No\s+tools\s+or\s+models\s+are\s+installed'
    $seenHeading=[Math]::Max($seenHeading,[int]$heading);$seenFF=[Math]::Max($seenFF,[int]$ff);$seenPy=[Math]::Max($seenPy,[int]$py);$seenNoInstall=[Math]::Max($seenNoInstall,[int]$noinst)
    $maxContinue=[Math]::Max($maxContinue,[Math]::Max($winButtons.Count,$uiButtons.Count))
    # Same real native window, all required guidance, unique Continue action.
    if(!$heading -or !$ff -or !$py -or !$noinst -or $uiButtons.Count -gt 1 -or $winButtons.Count -gt 1){continue}
    $phase='CONTINUE'
    if($uiButtons.Count -eq 1 -and $null -ne $ui){
      try{
        $uiButtons[0].GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
        # A failed Win32 visibility query cannot prove dismissal. Use a
        # previously visible HWND, or independent UIA unavailable/offscreen.
        if(($winVisible -and (Test-Closed $h)) -or (Test-UiaClosed $ui)){Write-Context;Write-Scan;Write-Output 'NATIVE_SETUP_GUIDANCE_VISIBLE_AND_CONTINUED via=UIA';exit 0}
        Write-Context;Write-Scan;Write-Output 'NATIVE_DIALOG_MONITOR_ERROR code=UIA_NOT_DISMISSED';exit 4
      }catch{$invokeErrors++}
    }
    if($winVisible -and $winButtons.Count -eq 1){
      if([OctNativeWindow]::Click($h,$winButtons[0])){if(Test-Closed $h){Write-Context;Write-Scan;Write-Output 'NATIVE_SETUP_GUIDANCE_VISIBLE_AND_CONTINUED via=WIN32';exit 0};Write-Context;Write-Scan;Write-Output 'NATIVE_DIALOG_MONITOR_ERROR code=WIN32_NOT_DISMISSED';exit 4}
      $invokeErrors++
    }
  }
  Start-Sleep -Milliseconds 250
}while([DateTime]::UtcNow -lt $deadline)
$phase='SUMMARY';Write-Context;Write-Scan
}catch{
  $kind=if($_.Exception -is [System.Management.Automation.MethodInvocationException]){'METHOD'}elseif($_.Exception -is [System.Management.Automation.RuntimeException]){'RUNTIME'}else{'OTHER'}
  Write-Context;Write-Scan;Write-Output ('NATIVE_DIALOG_MONITOR_ERROR code=SCAN_EXCEPTION phase='+$phase+' kind='+$kind);exit 5
}
exit 3
`;
function safeDialogOutput(value){
  const lines=String(value||'').split(/\r?\n/);
  for(const line of lines){
    if(/^(?:NATIVE_SETUP_GUIDANCE_VISIBLE_AND_CONTINUED via=(?:UIA|WIN32)|NATIVE_DIALOG_MONITOR_ERROR code=(?:WIN32_INIT|UIA_NOT_DISMISSED|WIN32_NOT_DISMISSED)|NATIVE_DIALOG_MONITOR_ERROR code=SCAN_EXCEPTION phase=(?:ENUM_TOP|ANCHOR|CLASSIFY|UIA_ROOT|READ_WIN32|READ_UIA|INSTRUCTIONS|CONTINUE|SUMMARY) kind=(?:METHOD|RUNTIME|OTHER)|NATIVE_DIALOG_CONTEXT same_session=(?:[01]|unknown) anchor_owned=[01] anchor_visible=[01] thread=\d{1,3} popup=\d{1,3} uia_root=\d{1,3}|NATIVE_DIALOG_SCAN top=\d{1,3} native=\d{1,3} heading=[01] ffmpeg=[01] python=[01] no_install=[01] continue=\d{1,3} uia_errors=\d{1,6} invoke_errors=\d{1,6} product_code=(?:none|OCT-D(?:0[1-9]|1[01])))$/.test(line.trim()))console.log(line.trim());
  }
}
function safeMonitorExit(error){
  const exit=Number.isSafeInteger(error?.code)&&error.code>=1&&error.code<=255?error.code:'unknown';
  const raw=String(error?.stderr||'').slice(0,8000);
  const kind=/Cannot bind argument|ParameterBinding/i.test(raw)?'BINDING':/null-valued expression|InvokeMethodOnNull/i.test(raw)?'NULL':/No overload|MethodCountCouldNotFindBest/i.test(raw)?'OVERLOAD':/Method invocation failed|MethodInvocationException/i.test(raw)?'METHOD':/ParserError|Unexpected token|ParseException/i.test(raw)?'PARSE':raw.trim()?'UNCLASSIFIED':'NONE';
  console.log('NATIVE_DIALOG_COMMAND_EXIT code='+exit+' error_kind='+kind);
}
async function mainIdentity(instance){
  const deadline=Date.now()+10000;let result=null,timer;
  while(Date.now()<deadline){
    try{
      result=await Promise.race([
        instance.evaluate(({BrowserWindow})=>{
          const windows=BrowserWindow.getAllWindows().filter(w=>!w.isDestroyed());
          const main=windows.find(w=>w.isVisible())||windows[0];
          const b=main?main.getNativeWindowHandle():null;
          return {pid:process.pid,hwnd:b?.length===8?b.readBigUInt64LE(0).toString():''};
        }),
        new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('identity-timeout')),2000);})
      ]);
    }catch{/* retry bounded identity only */}
    finally{clearTimeout(timer);}
    if(Number.isSafeInteger(result?.pid)&&result.pid>0&&/^[1-9]\d{0,18}$/.test(result.hwnd))return result;
    await new Promise(resolve=>setTimeout(resolve,200));
  }
  check(Number.isSafeInteger(result?.pid)&&result.pid>0,'Electron main process identity unavailable');
  return {pid:result.pid,hwnd:''};
}
// Bounded counts/categories only; never print a URL, path, session, title or raw Electron error.
async function safeElectronState(instance,label){
 if(!instance)return;
 let timer;
 try{
  const result=await Promise.race([
   instance.evaluate(({app,BrowserWindow})=>{
    const windows=BrowserWindow.getAllWindows().filter(w=>!w.isDestroyed());
    const urls=windows.map(w=>w.webContents.getURL());
    return {ready:app.isReady(),packaged:app.isPackaged,windows:windows.length,visible:windows.filter(w=>w.isVisible()).length,shell:urls.filter(u=>u.startsWith('data:text/html')).length,workspace:urls.filter(u=>/^http:\/\/127\.0\.0\.1:\d+\/agents\/$/.test(u)).length};
   }),
   new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('state-timeout')),5000);})
  ]);
  if(result&&typeof result.ready==='boolean'&&typeof result.packaged==='boolean'&&['windows','visible','shell','workspace'].every(k=>Number.isSafeInteger(result[k])&&result[k]>=0))
   console.log(label+' ready='+result.ready+' packaged='+result.packaged+' windows='+result.windows+' visible='+result.visible+' shell='+result.shell+' workspace='+result.workspace);
 }catch{console.log(label+' unavailable');}
 finally{clearTimeout(timer);}
}
const classifyError=e=>e?.killed===true||/timeout|timed out/i.test(String(e?.name)+' '+String(e?.message))?'timeout':e?.code==='ENOENT'?'not-found':e?.code==='EPERM'||e?.code==='EACCES'?'access-denied':typeof e?.code==='number'?'command-failed':/closed|exited|terminated/i.test(String(e?.message))?'process-or-window-closed':'check-failed';
function step(marker){console.log('CUSTOMER_CLEAN_STAGE '+marker);}
async function closeApp(instance){
  let timer;
  try {await Promise.race([instance.close(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('App close timed out')),15000)})]);}
  catch(e){try{instance.process().kill();}catch{}throw e;}finally{clearTimeout(timer);}
}
let app,temp,profile,profileWasAbsent=false,nativePassed=false,phase='validate runner';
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
  step('TOOLS_ABSENT_PASS');
  phase='electron-launch';step('ELECTRON_LAUNCH_START');
  app=await electron.launch({executablePath:exe,env,cwd:temp,timeout:45000});
  const launchPid=app.process().pid;check(Number.isSafeInteger(launchPid)&&launchPid>0,'Electron process unavailable');step('ELECTRON_LAUNCH_PASS');
  phase='main-process-identity';
  const identity=await mainIdentity(app);
  console.log('CUSTOMER_CLEAN_NATIVE_IDENTITY pid_match='+String(launchPid===identity.pid)+' hwnd_available='+String(Boolean(identity.hwnd)));
  phase='native-dialog';step('NATIVE_DIALOG_SCAN_START');
  const ps=Buffer.from(inspectDialog,'utf16le').toString('base64');
  check(ps.length<=31500,'Native monitor command exceeds safe Windows command length');
  try{
    const verify=await exec(path.join(system32,'WindowsPowerShell','v1.0','powershell.exe'),['-NoProfile','-NonInteractive','-STA','-EncodedCommand',ps],{env:{...env,OCT_QA_TARGET_PID:String(identity.pid),OCT_QA_TARGET_HWND:identity.hwnd},timeout:65000,windowsHide:true,maxBuffer:8000});
    safeDialogOutput(verify.stdout);
    nativePassed=/^NATIVE_SETUP_GUIDANCE_VISIBLE_AND_CONTINUED via=(?:UIA|WIN32)$/m.test(verify.stdout.replace(/\r/g,''));
  }catch(e){safeDialogOutput(e.stdout);safeMonitorExit(e);}
  if(nativePassed)step('NATIVE_DIALOG_PASS');
  else{
    step('NATIVE_DIALOG_NOT_VERIFIED');
    await safeElectronState(app,'CUSTOMER_CLEAN_ELECTRON_STATE');
    // Keep proving the actual clean signed-out workspace/diagnostics for
    // triage, but never turn these into a passing mandatory native gate.
  }
  phase='electron-first-window';
  const win=await app.firstWindow({timeout:45000});step('ELECTRON_FIRST_WINDOW_PASS');
  phase='workspace-url';
  await win.waitForURL(/^http:\/\/127\.0\.0\.1:\d+\/agents\/$/,{timeout:45000});step('WORKSPACE_URL_PASS');
  const origin=new URL(win.url()).origin;
  phase='ordinary-packaged-profile';
  check(await app.evaluate(({app})=>app.isPackaged),'Unexpected unpackaged app');
  check(realpathSync.native(await app.evaluate(({app})=>app.getPath('userData')))===realpathSync.native(profile),'Unexpected QA profile');
  step('ORDINARY_PACKAGED_PROFILE_PASS');phase='license-and-skills';
  const get=async url=>{const r=await fetch(origin+url,{signal:AbortSignal.timeout(15000)});check(r.ok,'Local editor unavailable');return r.json();};
  const state=await get('/api/license');check(state.active===false&&state.mode==='signed-out','Clean startup should remain signed out');
  const skills=await get('/api/skills');check(skills.skills?.length===9,'Editing skills unavailable');
  step('LICENSE_AND_SKILLS_PASS');phase='workspace-gates';
  await win.locator('#account-panel').waitFor({state:'visible',timeout:20000});
  check(await win.locator('#start').isDisabled(),'Clean startup allowed unauthorized editing');
  check(await win.locator('#connection-panel').isHidden(),'Local engine shows connection error');
  check(await win.locator('#form-error').innerText()==='','Local engine fetch failed');
  step('WORKSPACE_GATES_PASS');phase='runtime-diagnostics';
  await win.goto(origin+'/agents/diagnostics.html');
  await win.locator('#runtime-results').waitFor({state:'visible',timeout:45000});
  for(const label of ['FFmpeg','FFprobe','Python']){
    const row=win.locator('#runtime-dependencies .runtime-row').filter({has:win.getByText(label,{exact:true})});
    check(await row.count()===1,'Expected runtime diagnostic missing');
    const state=await row.locator('.runtime-badge').getAttribute('data-state');
    check(state==='missing'||state==='error','Missing tool falsely marked available');
    check(await row.locator('.runtime-action').isVisible(),'Missing runtime instructions');
  }
  step('RUNTIME_DIAGNOSTICS_PASS');phase='close-clean-startup';
  await closeApp(app);app=null;
  console.log('CUSTOMER_CLEAN_WORKSPACE_AND_DIAGNOSTICS_PASS native_dialog_pass='+String(nativePassed));
  if(nativePassed)console.log('CUSTOMER_NATIVE_CLEAN_PATH_NO_FFMPEG_PYTHON + ACTUAL_SETUP_DIALOG + SIGNED_OUT_WORKSPACE + MISSING_DIAGNOSTICS PASS');
  else{console.error('CUSTOMER_CLEAN_STARTUP_FAILED phase=native-dialog reason=not-verified');process.exitCode=1;}
}catch(e){console.error('CUSTOMER_CLEAN_STARTUP_FAILED phase='+phase+' reason='+classifyError(e));process.exitCode=1;}
finally{
  if(app)try{await closeApp(app);}catch{process.exitCode=1;}
  // This dedicated disposable runner started with no profile. Reset only the exact
  // product-created directory to preserve the subsequent pristine licensed smoke.
  if(profileWasAbsent&&profile)try{await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:300});check(await absent(profile),'Clean profile not removed');}catch{console.error('CUSTOMER_CLEAN_STARTUP_PROFILE_RESET_FAILED');process.exitCode=1;}
  if(temp)try{await rm(temp,{recursive:true,force:true,maxRetries:5,retryDelay:300});}catch{process.exitCode=1;}
}
