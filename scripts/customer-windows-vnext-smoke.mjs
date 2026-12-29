// Standalone consumer smoke test: no Octedits source checkout, no credentials.
// Public logs contain stage names and ciphertext only, never approval URL or license/session data.
import assert from 'node:assert/strict';
import { createHash,createPublicKey,publicEncrypt,constants } from 'node:crypto';
import { readFile,writeFile,mkdtemp,rm,stat } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { setTimeout as pause } from 'node:timers/promises';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron } from 'playwright';
import {verifyStyledEdit} from './customer-styled-edit-smoke.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const verifierSha='75874748743c65e9471e291bcf121e9a8192d7f2faafd6aac1c45064e49065cf';
let phase='initialization',app,origin,token,loginStarted=false,temp;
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
const check=(v,m)=>{if(!v)throw Error(m)};
const api=async(route,method='GET',data,opts={})=>{
 const r=await fetch(origin+route,{method,headers:{...(token?{'x-octedits-session':token}:{}),...(data?{'content-type':'application/json'}:{}),...opts.headers},body:data?JSON.stringify(data):opts.body,signal:AbortSignal.timeout(60000)});
 check(r.ok,'API rejected request');return r.json();
};
const run=(exe,args)=>{const r=spawnSync(exe,args,{encoding:'utf8',timeout:30000,windowsHide:true,maxBuffer:8*1024*1024});check(r.status===0&&!r.error,'Local media command failed');return r.stdout};
const digestFile=async f=>hash(await readFile(f));
let success=false,revoked=false;
try {
 check(process.platform==='win32'&&process.arch==='x64','Native x64 Windows required');
 check(process.env.GITHUB_REPOSITORY==='rahilkhan77/octedits-downloads'&&process.env.GITHUB_EVENT_NAME==='workflow_dispatch','Dedicated manually dispatched consumer smoke required');
 check(/^\d{1,20}$/.test(process.env.GITHUB_RUN_ID||''),'Run ID required');
 const exe=realpathSync.native(process.argv[2]);
 check(path.basename(exe)==='Octedits Studio.exe','Unexpected installed executable');
 const base=path.join(path.dirname(exe),'resources','octedits-runtime','mcp');
 const marker=JSON.parse(await readFile(path.join(base,'release-mode.json'),'utf8'));
 assert.deepEqual(marker,{packaged:true});
 const key=createPublicKey(await readFile(path.join(base,'license-public-key.pem'),'utf8'));
 check(key.asymmetricKeyType==='ed25519'&&hash(key.export({type:'spki',format:'der'}))===verifierSha,'Wrong production public verifier');
 const handoffKey=createPublicKey({key:Buffer.from(process.env.OCTEDITS_APPROVAL_PUBLIC_KEY||'','base64'),format:'der',type:'spki'});
 check(handoffKey.asymmetricKeyType==='rsa'&&handoffKey.asymmetricKeyDetails.modulusLength>=3072,'Fresh RSA 3072+ public key required');
 temp=await mkdtemp(path.join(os.tmpdir(),'octedits-customer-smoke-'));
 const profile=path.join(process.env.APPDATA,'Octedits Studio');
 try{await stat(profile);throw Error('Unexpected existing profile');}catch(e){if(e.code!=='ENOENT')throw e;}
 phase='prerequisites';
 check(/^ffmpeg version 8\.1\.2\b/m.test(run('ffmpeg.exe',['-version'])),'Unexpected FFmpeg');
 check(/^ffprobe version 8\.1\.2\b/m.test(run('ffprobe.exe',['-version'])),'Unexpected FFprobe');
 check(/\blibx264\b/.test(run('ffmpeg.exe',['-hide_banner','-encoders'])),'Missing encoder');
 check(/\bass\b/.test(run('ffmpeg.exe',['-hide_banner','-filters'])),'Missing subtitle filter');
 const env={...process.env};
 for(const name of Object.keys(env))if(/^(OCTEDITS_|ELECTRON_RUN_AS_NODE|NODE_OPTIONS|LICENSE_|DEBUG|PWDEBUG|GITHUB_TOKEN|ACTIONS_RUNTIME_TOKEN|ACTIONS_ID_TOKEN)/i.test(name))delete env[name];
 phase='electron-launch';
 app=await electron.launch({executablePath:exe,env,timeout:45000});
 console.log('CUSTOMER_PREPARED_STAGE ELECTRON_LAUNCH_PASS');
 phase='electron-first-window';
 const win=await app.firstWindow({timeout:45000});
 console.log('CUSTOMER_PREPARED_STAGE ELECTRON_FIRST_WINDOW_PASS');
 phase='workspace-url';
 await win.waitForURL(/^http:\/\/127\.0\.0\.1:\d+\/agents\/$/,{timeout:45000});
 origin=new URL(win.url()).origin;
 console.log('CUSTOMER_PREPARED_STAGE WORKSPACE_URL_PASS');
 phase='ordinary-packaged-profile';
 check(await app.evaluate(({app})=>app.isPackaged),'Not packaged');
 check(realpathSync.native(await app.evaluate(({app})=>app.getPath('userData')))===realpathSync.native(profile),'Not ordinary customer profile');
 console.log('CUSTOMER_PREPARED_STAGE ORDINARY_PACKAGED_PROFILE_PASS');
 phase='signed-out-license';
 const initial=await api('/api/license');check(initial.active===false&&initial.mode==='signed-out','Expected signed-out');
 console.log('CUSTOMER_PREPARED_STAGE SIGNED_OUT_LICENSE_PASS');
 phase='visible-account-gate';
 // The #license text lives in the hidden Settings view. The default Home
 // view shows the real account button and signed-out connection panel.
 await win.locator('#account-button').waitFor({state:'visible',timeout:30000});
 await win.locator('#account-button-label').filter({hasText:/^Connect account$/}).waitFor({state:'visible',timeout:30000});
 await win.locator('#account-panel').waitFor({state:'visible',timeout:30000});
 console.log('CUSTOMER_PREPARED_STAGE VISIBLE_ACCOUNT_GATE_PASS');
 phase='signed-out-workspace';
 const session=await api('/api/agents/session');check(/^[a-f0-9]{64}$/.test(session.token||''),'No local session');token=session.token;
 const initialState=await api('/api/agents/state');check(initialState.license?.active===false,'Unexpected workspace entitlement');
 check(await win.locator('#start').isDisabled(),'Signed-out edit action not gated');
 check(await win.locator('#form-error').innerText()==='','Workspace fetch failed');
 console.log('CUSTOMER_SIGNED_OUT_WORKSPACE_FETCH_PASS');
 phase='licensed activation';
 const deviceName='Octedits Windows Customer QA '+process.env.GITHUB_RUN_ID;
 const first=await api('/api/license/login','POST',{deviceName,pollOnly:false});
 loginStarted=true;
 check(first?.ok===true&&first.authenticated===false&&first.mode==='pending','No pending approval');
 const url=first.approveUrl,expiry=Date.parse(first.expiresAt),end=Date.now()+150000;
 check(/^https:\/\/octedits\.com\/account\/#device=[a-f0-9]{32}$/i.test(url)&&expiry>end+15000,'Invalid bounded approval');
 const encrypted=publicEncrypt({key:handoffKey,padding:constants.RSA_PKCS1_OAEP_PADDING,oaepHash:'sha256'},Buffer.from(url,'utf8')).toString('base64');
 console.log('OWNER_APPROVAL_CIPHERTEXT '+encrypted);
 let online=false;
 while(Date.now()<end){
  await pause(4000);const p=await api('/api/license/login','POST',{deviceName,pollOnly:true});
  if(p?.ok===true&&p.authenticated===true&&p.active===true&&p.mode==='online'){online=true;break;}
  check(p?.ok===true&&p.mode==='pending'&&p.approveUrl===url&&Date.parse(p.expiresAt)===expiry,'Approval changed');
 }
 const licensed=await api('/api/license');check(online&&licensed.active===true&&['online','offline'].includes(licensed.mode),'Online activation and active cached license not verified');
 phase='licensed import and export';
 const source=path.join(temp,'source.mp4');
 run('ffmpeg.exe',['-nostdin','-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=blue:s=360x640:r=30:d=3','-an','-c:v','libx264','-pix_fmt','yuv420p','-y',source]);
 const bytes=await readFile(source),sourceSha=hash(bytes);
 const ses=await api('/api/agents/session');check(/^[a-f0-9]{64}$/.test(ses.token||''),'No session');token=ses.token;
 const imported=await api('/api/agents/import?kind=montage','POST',undefined,{headers:{'x-octedits-filename':'source.mp4','content-type':'video/mp4'},body:bytes});
 check(imported.ok===true&&imported.size===bytes.length&&path.isAbsolute(imported.path),'Import failed');
 check(await digestFile(imported.path)===sourceSha,'Import hash mismatch');
 let seq=(await api('/api/agents/sequences','POST',{title:'Customer QA',clips:[{path:imported.path,mute:true}],aspect:'portrait'})).sequence;
 check(/^seq_[a-f0-9]{32}$/.test(seq.id),'Unexpected sequence');
 const route='/api/agents/sequences/'+seq.id;
 seq=(await api(route+'/update','POST',{expectedRevision:seq.revision,operations:[{type:'trim',clipId:seq.clips[0].id,start:0,end:2},{type:'insertOverlay',overlay:{kind:'title',text:'Octedits native test',start:0,end:1,style:'bold',position:'center'}}]})).sequence;
 check(seq.clips.length===1&&seq.overlays.length===1&&Math.abs(seq.plan.duration-2)<.05,'Timeline update mismatch');
 const preview=await api(route+'/render','POST',{expectedRevision:seq.revision,preview:true});
 const full=await api(route+'/render','POST',{expectedRevision:seq.revision,preview:false});
 check(preview.preview===true&&preview.revision===seq.revision&&full.preview===false&&full.revision===seq.revision,'Render revision mismatch');
 async function media(mediaUrl,name,w,h){
  check(/^\/api\/agents\/sequence-media\/seq_[a-f0-9]{32}\/[0-9a-f-]{36}(?:\?download=1)?$/.test(mediaUrl),'Invalid local media path');
  const r=await fetch(origin+mediaUrl,{headers:{'x-octedits-session':token},signal:AbortSignal.timeout(30000)});check(r.ok&&r.headers.get('content-type')==='video/mp4','Media fetch failed');
  const f=path.join(temp,name);await writeFile(f,Buffer.from(await r.arrayBuffer()));
  const info=JSON.parse(run('ffprobe.exe',['-v','error','-show_streams','-show_format','-of','json',f]));
  const v=info.streams.find(s=>s.codec_type==='video');check(v?.codec_name==='h264'&&v.width===w&&v.height===h&&Math.abs(Number(info.format.duration)-2)<.15,'MP4 dimensions or duration mismatch');
  run('ffmpeg.exe',['-nostdin','-v','error','-xerror','-i',f,'-f','null','-']);return digestFile(f);
 }
 const p=await media(preview.mediaUrl,'preview.mp4',540,960),f=await media(full.downloadUrl,'full.mp4',1080,1920);
 check(p!==f&&await digestFile(source)===sourceSha&&await digestFile(imported.path)===sourceSha,'Source integrity or render mismatch');
 phase='actual Layercut UI recipe';
 await verifyStyledEdit({win,origin,token,temp,version:process.env.OCTEDITS_EXPECTED_VERSION});
 success=true;
} catch {console.error('CUSTOMER_SMOKE_FAILED phase='+phase);if(['electron-launch','electron-first-window','workspace-url','ordinary-packaged-profile','signed-out-license','visible-account-gate','signed-out-workspace'].includes(phase))await safeElectronState(app,'CUSTOMER_PREPARED_ELECTRON_STATE');}
finally {
 if(loginStarted&&origin){try{const out=await api('/api/license/logout','POST',{});check(out.ok===true&&out.remoteRevoked===true,'Remote revoke unconfirmed');check((await api('/api/license')).active===false,'Still licensed');revoked=true;console.log('CUSTOMER_REMOTE_DEVICE_REVOCATION PASS');}catch{console.error('REMOTE_DEVICE_REVOCATION_UNCONFIRMED');}}
 try{if(app)await app.close();}catch{success=false;}
 try{if(temp)await rm(temp,{recursive:true,force:true});}catch{success=false;}
}
if(!success||!revoked)process.exitCode=1;
else console.log('CUSTOMER_NATIVE_SIGNED_OUT + ONLINE LICENSE + IMPORT + TRIM + TITLE + PREVIEW + FULL MP4 DECODE + SOURCE INTEGRITY + REMOTE REVOCATION PASS');
