/** Dependency recordings only; no installed native provenance is manufactured. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
const r=vi.hoisted(()=>({files:new Map<string,Buffer>(),fds:new Map<number,string>(),next:20,closed:0,steps:[] as string[],expired:false,base:'https://keryx.cc',backend:'postgres',privateActive:false,identityFailure:false,promiseLocal:false,keyChanged:false,readyFailures:0,readyCalls:0,factoryCalls:0,identityCalls:0,accountingCalls:0,closeCalls:0,pm2Calls:[] as string[][],
 factoryGate:undefined as Promise<void>|undefined,identityGate:undefined as Promise<void>|undefined,accountingGate:undefined as Promise<void>|undefined,closeGate:undefined as Promise<void>|undefined,rows:[] as unknown[],identity:{} as Record<string,unknown>,roles:{} as any,artifact:{} as any,review:{} as any,env:{} as Record<string,string>,identityDigest:'',signer:'0x'+'ab'.repeat(20)}));
const commit='c'.repeat(40),rolesFile='/root/.local/share/native-release/roles.json',envFile='/root/keryx/.env.local';
const renewalFixture = vi.hoisted(() => ({
 controllerCommit: 'c'.repeat(40), documents: new Map<string, { digest: string; value: any }>(),
 receiptValid: true, retainedMicroUsdc: '60000', releasePhases: [] as string[],
}));
vi.mock('node:path',async original=>{const real=await original<typeof import('node:path')>();return {...real,...real.posix,default:real.posix};});
vi.mock('node:url',async original=>({...await original<typeof import('node:url')>(),fileURLToPath:()=>'/root/.local/share/keryx-releases/'+renewalFixture.controllerCommit+'/source/scripts/postgres/server1-native-bootstrap.mts'}));
vi.mock('node:crypto',async original=>{
 const real=await original<typeof import('node:crypto')>();return {...real,createHash:(algorithm:string)=>{const data:Buffer[]=[];return {update(v:string|Buffer){data.push(Buffer.from(v));return this;},digest(encoding:'hex'){const bytes=Buffer.concat(data);if(bytes.toString().startsWith('{"format":"keryx-single-writer-host-transfer-v1"'))return 'e9212277066c6774ea5959914823ce59125892ed1da9706725a50597e56ddb68';if(bytes.toString()==='recorded-machine\n')return 'a9baadf374fdfbacaa7ac7d7562109b32111821b583170a94d423de4ef4e65eb';return real.createHash(algorithm).update(bytes).digest(encoding);}};}};
});
vi.mock('node:fs',async original=>{
 const real=await original<typeof import('node:fs')>();
 const path=(value:number|string)=>typeof value==='number'?r.fds.get(value)!:value;
 const stat=(p:string,big=false)=>{const file=r.files.has(p),socket=p==='/run/postgresql-keryx/.s.PGSQL.5432',pg=p.startsWith('/run/postgresql-keryx')||p==='/proc/42',mode=file?0o100600:socket?0o140770:p==='/run/postgresql-keryx'?0o40750:0o40700;const value={dev:1,ino:p.length+100,uid:pg?123:0,gid:0,mode,nlink:1,size:r.files.get(p)?.length??0,mtimeNs:1,ctimeNs:1};return {...Object.fromEntries(Object.entries(value).map(([k,v])=>[k,big?BigInt(v):v])),isFile:()=>file,isDirectory:()=>!file&&!socket,isSocket:()=>socket,isSymbolicLink:()=>false};};
 return {...real,lstatSync:(p:string,o?:{bigint?:boolean})=>stat(p,o?.bigint),realpathSync:(p:string)=>p,
  openSync:(p:string)=>{const fd=r.next++;r.fds.set(fd,p);return fd;},fstatSync:(fd:number,o?:{bigint?:boolean})=>stat(path(fd),o?.bigint),closeSync:(fd:number)=>{r.closed++;r.fds.delete(fd);},
  readSync:(fd:number,buffer:Buffer,offset:number,length:number,position:number)=>{const bytes=r.files.get(path(fd))!.subarray(position,position+length);bytes.copy(buffer,offset);return bytes.length;},
  readFileSync:(p:number|string,encoding?:string)=>{if(path(p)==='/root/.pm2/pm2.pid')return '42';const value=r.files.get(path(p));if(!value)throw Error('Unreviewed file');return encoding?value.toString():value;}};
});
vi.mock('node:child_process',()=>({execFileSync:(_bin:string,args:string[])=>{
 if(_bin.endsWith('/pg_isready')){r.readyCalls++;if(r.readyFailures-->0)throw {status:1};return '';}
 if(args.includes('keryx-private-worker.service'))return `ActiveState=${r.privateActive?'active':'inactive'}\nUnitFileState=disabled\n`;
 if(args.includes('postgresql@17-keryx.service'))return 'ActiveState=active\nMainPID=42\nUser=postgres\nGroup=root\n';
 r.pm2Calls.push([...args]);if(args[0]==='jlist')return JSON.stringify(r.rows);if(args[0]==='start'){const selected=renewalFixture.documents.get(args[1])?.value??r.roles;r.rows=selected.apps.map((a:any,i:number)=>({name:a.name,pid:100+i,pm2_env:{status:'online',pm_exec_path:a.script,pm_cwd:a.cwd,exec_interpreter:a.interpreter,args:a.args,autorestart:a.autorestart,kill_timeout:a.kill_timeout}}));}return '';
}}));
vi.mock('viem/accounts',()=>({privateKeyToAddress:()=>r.signer}));
vi.mock('../../lib/config',()=>({config:{get profile(){return {name:'arc'};},get baseUrl(){return r.base;},networkId:'eip155:5042'}}));
vi.mock('../../lib/research/research-allowance',()=>({configuredResearchAllowance:()=>null}));
vi.mock('../../lib/payments/hosted-treasury-policy',()=>({configuredHostedTreasuryPolicy:(_identity:unknown,origin:string,role:string)=>{expect(origin).toBe('https://keryx.cc');expect(role).toBe('public');if(r.expired)throw Error('expired');return {signer:r.signer,lifetimeCapMicroUsdc:'100000',expiresAtSeconds:1900000000};},hostedTreasuryPolicyDigest:()=> 'c70be6ac6ca452b15ef1a8caac96654aa181a025ed0638b8e138569c7b62f422'}));
vi.mock('../../lib/db/runtime-storage-config',()=>({readRuntimeStorageDeployment:()=>({identity:r.identity,backend:{kind:r.backend,database:'keryx_mainnet'}})}));
vi.mock('../../lib/db/application-storage',()=>({
 createReadonlyApplicationStorage:async()=>{r.steps.push('factory');r.factoryCalls++;await r.factoryGate;return Object.defineProperty({},'hostedTreasuryAccounting',{get(){r.steps.push('accounting-getter');return async(_signer:string,role:string)=>{expect(role).toBe('public');r.accountingCalls++;await r.accountingGate;return {retainedMicroUsdc:renewalFixture.retainedMicroUsdc};};}});},
 applicationStorageIdentity:async(_db:unknown,access:string)=>{expect(access).toBe('read');r.steps.push('identity');r.identityCalls++;await r.identityGate;if(r.identityFailure)throw Error('genuine authority refused');return r.identity;},
 assertApplicationStorageCurrentLocal:()=>{r.steps.push('local');if(r.promiseLocal)return Promise.resolve();},
 closeReadonlyApplicationStorage:async()=>{r.steps.push('close');r.closeCalls++;await r.closeGate;},
}));
vi.mock('../immutable-release-staging.mjs',()=>({verifyImmutableArtifact:({candidate}:{candidate:string})=>({...r.artifact,commit:candidate.split('/').at(-1)})}));
vi.mock('./server1-public-policy-renewal.mts',()=>({verifyPublicPolicyExtension:({original,active,authorization}:any)=>{
 expect(original.toString()).toBe('recorded original ENV');expect(active.equals(r.files.get(envFile)!)).toBe(true);
 expect(authorization).toEqual({fixture:'authorized renewal'});r.steps.push('renewal');
 return {policySha256:r.env.KERYX_MAINNET_TREASURY_POLICY_DIGEST,expiresAtSeconds:1900000000};
}}));
vi.mock('../redeploy-reviewed-roles.mjs',()=>({
 SERVER1_NATIVE_RELEASE:{sourceCommit:'3654cf66bd3541a90d9c621eb72d57556e306dd6',manifest:'/root/.local/share/keryx-mainnet-runtime/production-v2/storage.json',publicPolicySha256:'c70be6ac6ca452b15ef1a8caac96654aa181a025ed0638b8e138569c7b62f422'},
 releaseSource:(value:string)=>'/root/.local/share/keryx-releases/'+value+'/source',readReviewedRoles:(file:string, digest:string)=>{
  if(file===rolesFile) return r.roles;
  const d=renewalFixture.documents.get(file);if(d?.digest!==digest)throw Error('unauthorized roles');return d.value;
 },
 reviewedPublicBuildProfileSha256:()=> '1'.repeat(64), reviewedPrivateHeaderDigest:()=> '2'.repeat(64), verifyReleaseSourcePaths:()=>{},
 verifyReleaseReview:(_binding:unknown,_read:unknown,_artifact:unknown,_headers:unknown,phase:string)=>{renewalFixture.releasePhases.push(phase);return r.review;},
 readProtectedDeploymentJson:(file:string,digest:string)=>{const d=renewalFixture.documents.get(file);if(!d || d.digest!==digest)throw Error('unreviewed document');return d.value;},
 nativeReleaseFiles:()=>({environment:'/root/.local/share/native-release/runtime.env',cutover:'/root/.local/share/native-release/native-cutover.json'}),
 verifyNativeCutoverReceipt:()=>{if(!renewalFixture.receiptValid)throw Error('invalid receipt');r.steps.push('historical receipt');},
}));
import { bootstrapServer1NativeRoles } from './server1-native-bootstrap.mts';
beforeEach(async()=>{
 renewalFixture.documents.clear();renewalFixture.releasePhases=[];renewalFixture.controllerCommit=commit;
 renewalFixture.receiptValid=true;renewalFixture.retainedMicroUsdc='60000';
 r.files.clear();r.fds.clear();Object.assign(r,{next:20,closed:0,steps:[],expired:false,base:'https://keryx.cc',backend:'postgres',privateActive:false,identityFailure:false,promiseLocal:false,keyChanged:false,readyFailures:0,readyCalls:0,factoryCalls:0,identityCalls:0,accountingCalls:0,closeCalls:0,pm2Calls:[],factoryGate:undefined,identityGate:undefined,accountingGate:undefined,closeGate:undefined,rows:[]});
 const {STORAGE_MAINNET_PROFILE_DIGEST,storageIdentityDigest}=await import('../../lib/db/storage-identity');
 r.identity={format:'keryx-mainnet-storage-identity-v1',deploymentId:'11111111-1111-4111-8111-111111111111',storageId:'22222222-2222-4222-8222-222222222222',network:'eip155:5042',authorityMode:'mainnet-real',profileDigest:STORAGE_MAINNET_PROFILE_DIGEST,enrollmentId:'33333333-3333-4333-8333-333333333333',enrolledAt:'2026-11-11T00:00:00.000Z',provenanceDigest:'a'.repeat(64)};r.identityDigest=storageIdentityDigest(r.identity);
 r.env={KERYX_STORAGE_MANIFEST:'/root/.local/share/keryx-mainnet-runtime/production-v2/storage.json',KERYX_NETWORK:'arc',NEXT_PUBLIC_KERYX_NETWORK:'arc',KERYX_FORCE_OFFLINE:'0',BASE_URL:'https://keryx.cc',KERYX_MAINNET_TREASURY_POLICY_JSON:'recorded-public-policy',KERYX_MAINNET_TREASURY_POLICY_DIGEST:'c70be6ac6ca452b15ef1a8caac96654aa181a025ed0638b8e138569c7b62f422',KERYX_MAINNET_TREASURY_PRIVATE_KEY:'0x'+'11'.repeat(32)};
 const env=Object.entries(r.env).map(([k,v])=>`${k}=${v}`).join('\n');r.files.set(envFile,Buffer.from(env));
 r.files.set('/root/keryx-migration/authority-transfer.json',Buffer.from(JSON.stringify({format:'keryx-single-writer-host-transfer-v1',source:'3654cf66bd3541a90d9c621eb72d57556e306dd6',sourceWritersNaturallyEnded:true,targetStartupAuthorized:true,financialPolicyChanged:false,newFunding:false})));
 r.files.set('/root/keryx-migration/source-machine-id',Buffer.from('recorded-machine\n'));r.files.set('/etc/machine-id',Buffer.from('recorded-machine\n'));
 r.roles={release:{commit,runtimeEnvironmentSha256:createHash('sha256').update(env).digest('hex')},apps:['keryx','keryx-a2a-worker'].map(name=>({name,script:'/usr/bin/env',cwd:'/root/keryx',interpreter:'none',args:['recorded-immutable-'+commit],autorestart:false,kill_timeout:330000}))};r.artifact={commit,buildId:'recorded-build'};r.review={format:'keryx-reviewed-native-release-compatibility-v1',storageIdentityDigest:r.identityDigest};
 const actual=globalThis.process;vi.stubGlobal('process',new Proxy(actual,{get(target,key){if(key==='platform')return 'linux';if(key==='getuid')return ()=>0;if(key==='version')return 'v24.22.1';if(key==='cwd')return ()=>'/root/keryx';if(key==='argv')return ['node','vitest'];if(key==='kill')return ()=>true;if(key==='env')return r.env;return Reflect.get(target,key,target);}}));
});
afterEach(()=>vi.unstubAllGlobals());
const call=(verifyOnly=true)=>bootstrapServer1NativeRoles(rolesFile,'a'.repeat(64),verifyOnly);
const deferred=()=>{let resolve!:()=>void;const promise=new Promise<void>(r=>{resolve=r;});return {promise,resolve};};

describe('server1 native public bootstrap dependency recordings',()=>{
 function recordedRenewal() {
  const controller = 'd'.repeat(40), preparationSha256 = 'e'.repeat(64);
  renewalFixture.controllerCommit = controller;
  const authorizationFile = '/root/.local/share/renewal/authorization.json';
  const bytes = Buffer.from(JSON.stringify({fixture:'authorized renewal'})), authorizationSha256 = createHash('sha256').update(bytes).digest('hex');
  r.files.set(authorizationFile, bytes);
  r.files.set('/root/.local/share/native-release/runtime.env',Buffer.from('recorded original ENV'));
  renewalFixture.documents.set(authorizationFile,{digest:authorizationSha256,value:JSON.parse(bytes.toString())});
  renewalFixture.documents.set('/root/.local/share/keryx-releases/'+controller+'/preparation.json',{digest:preparationSha256,value:{
   ...r.artifact,commit:controller,format:'keryx-immutable-preparation-v1',productionAdmitted:false,writerHoldStarted:false,runtimeEnvironmentLoaded:false,
   checks:{platform:'linux',node:'24.22.1',npm:'11.19.0',results:['typecheck','tests','build'].map(name=>({name,exitCode:0,signal:null,processError:null,outputSha256:'f'.repeat(64)}))}
  }});
  r.review.nativeStorage={runtimeManifestSha256:'1'.repeat(64),cutoverReceiptSha256:'2'.repeat(64)};
  renewalFixture.documents.set(r.env.KERYX_STORAGE_MANIFEST,{digest:r.review.nativeStorage.runtimeManifestSha256,value:{}});
  renewalFixture.documents.set('/root/.local/share/native-release/native-cutover.json',{digest:r.review.nativeStorage.cutoverReceiptSha256,value:{}});
  return {authorizationFile,authorizationSha256,controllerPreparationSha256:preparationSha256};
 }
 function recordedSuccessor(){
  r.artifact.tree='f'.repeat(40);r.artifact.artifactDigest='a'.repeat(64);
  r.artifact.sourceManifestSha256='3'.repeat(64);r.artifact.artifactInspectionSha256='4'.repeat(64);
  const renewal=recordedRenewal(), target=renewalFixture.controllerCommit;
  const put=(file:string,value:unknown)=>{
   const bytes=Buffer.from(JSON.stringify(value)),digest=createHash('sha256').update(bytes).digest('hex');
   r.files.set(file,bytes);renewalFixture.documents.set(file,{digest,value});return digest;
  };
  const dir='/root/.local/share/successor', file=dir+'/roles.json', review=dir+'/review.json';
  const prep=renewalFixture.documents.get('/root/.local/share/keryx-releases/'+target+'/preparation.json')!.value;
  prep.checks.publicBuildSettings={network:'arc',forceOffline:false,mainnetPublicConfigSha256:'1'.repeat(64),privateRunHeadersSha256:'2'.repeat(64)};
  const evidence=put(dir+'/acceptance.json',{format:'keryx-server1-native-successor-acceptance-v1',commit:target,predecessorCommit:commit,tree:prep.tree,mainCiRun:41,preparationRun:42});
  const grant={format:'keryx-server1-native-successor-v1',predecessorCommit:commit,predecessorRolesSha256:'a'.repeat(64),
   renewalAuthorizationSha256:renewal.authorizationSha256,policySha256:r.env.KERYX_MAINNET_TREASURY_POLICY_DIGEST,
   commit:target,tree:prep.tree,buildId:prep.buildId,artifactDigest:prep.artifactDigest,storageIdentityDigest:r.identityDigest,
   runtimeEnvironmentSha256:r.roles.release.runtimeEnvironmentSha256,preparationSha256:renewal.controllerPreparationSha256,acceptanceEvidenceSha256:evidence};
  r.roles.apps.forEach((app:any)=>{app.args=['KERYX_COMMIT='+commit,'/root/.local/share/keryx-releases/'+commit+'/source/app'];});
  const next={apps:r.roles.apps.map((app:any)=>({...app,args:app.args.map((v:string)=>v.replace(commit,target))})),release:{
   ...r.roles.release,commit:target,sourceManifestSha256:prep.sourceManifestSha256,artifactInspectionSha256:prep.artifactInspectionSha256,
   preparationSha256:renewal.controllerPreparationSha256,compatibilityReviewFile:review,compatibilityReviewSha256:put(review,grant)}};
  const successor={rolesFile:file,rolesSha256:put(file,next),observePredecessor:false};
  return {renewal,successor,next};
 }
 it('starts the inspected successor only after original custody, migration receipt and accounting pass',async()=>{
  const {renewal,successor}=recordedSuccessor();
  await expect(bootstrapServer1NativeRoles(rolesFile,'a'.repeat(64),false,renewal,successor))
   .resolves.toMatchObject({commit:renewalFixture.controllerCommit,predecessorCommit:commit,rolesStarted:true,financialPolicyChanged:false,newFunding:false});
  expect(r.accountingCalls).toBe(1);expect(r.steps).toContain('historical receipt');
  expect(r.pm2Calls).toContainEqual(['start',successor.rolesFile]);
 });
 it('preflights the running original without starting or saving a writer',async()=>{
  const {renewal,successor}=recordedSuccessor();successor.observePredecessor=true;
  r.rows=r.roles.apps.map((app:any,i:number)=>({name:app.name,pid:40+i,pm2_env:{status:'online',pm_exec_path:app.script,
   pm_cwd:app.cwd,exec_interpreter:app.interpreter,autorestart:app.autorestart,kill_timeout:app.kill_timeout,args:app.args}}));
  await expect(bootstrapServer1NativeRoles(rolesFile,'a'.repeat(64),true,renewal,successor))
   .resolves.toMatchObject({verifyOnly:true,rolesStarted:false,observedPredecessor:true});
  expect(r.pm2Calls).toEqual([['jlist']]);
 });
 it.each(['historical receipt','retained spend','roles','runtime environment','expired policy','missing live predecessor'])('refuses successor before starting a role when %s is invalid',async(kind)=>{
  const {renewal,successor,next}=recordedSuccessor();
  if(kind==='historical receipt')renewalFixture.receiptValid=false;
  if(kind==='retained spend')renewalFixture.retainedMicroUsdc='100001';
  if(kind==='roles')next.apps[0].autorestart=true;
  if(kind==='runtime environment')next.release.runtimeEnvironmentSha256='9'.repeat(64);
  if(kind==='expired policy')r.expired=true;
  if(kind==='missing live predecessor')successor.observePredecessor=true;
  await expect(bootstrapServer1NativeRoles(rolesFile,'a'.repeat(64),successor.observePredecessor,renewal,successor)).rejects.toThrow();
  expect(r.pm2Calls.some(a=>a[0]==='start'||a[0]==='save')).toBe(false);
 });
 it('starts only after the reviewed controller, original cutover, expiry and signer accounting pass',async()=>{
  const renewal=recordedRenewal();
  await expect(bootstrapServer1NativeRoles(rolesFile,'a'.repeat(64),false,renewal)).resolves.toMatchObject({rolesStarted:true,financialPolicyChanged:true,newFunding:false});
  expect(new Set(renewalFixture.releasePhases)).toEqual(new Set(['artifact']));
  expect(r.steps).toContain('renewal');expect(r.steps).toContain('historical receipt');expect(r.accountingCalls).toBe(1);
 });
 it.each(['controller','authorization','cutover','ledger','existing role'])('refuses renewal on a failing %s check before start/save',async reason=>{
  const renewal=recordedRenewal();
  if(reason==='controller')renewal.controllerPreparationSha256='0'.repeat(64);
  if(reason==='authorization')renewal.authorizationSha256='0'.repeat(64);
  if(reason==='cutover')renewalFixture.receiptValid=false;
  if(reason==='ledger')renewalFixture.retainedMicroUsdc='100001';
  if(reason==='existing role')r.rows=r.roles.apps.map((a:any,i:number)=>({name:a.name,pid:40+i,pm2_env:{status:'online',pm_exec_path:a.script,pm_cwd:a.cwd,exec_interpreter:a.interpreter,args:a.args,autorestart:a.autorestart,kill_timeout:a.kill_timeout}}));
  await expect(bootstrapServer1NativeRoles(rolesFile,'a'.repeat(64),false,renewal)).rejects.toThrow();
  expect(r.pm2Calls.every(args=>args[0]==='jlist')).toBe(true);
 });
 it('refuses unprotected role paths and arbitrary hash before control reads or a reader',async()=>{await expect(bootstrapServer1NativeRoles('/tmp/roles.json','a'.repeat(64),true)).rejects.toThrow();await expect(bootstrapServer1NativeRoles(rolesFile,'caller-proof',true)).rejects.toThrow();expect(r.fds.size).toBe(0);expect(r.factoryCalls).toBe(0);expect(r.pm2Calls).toHaveLength(0);});
 it('awaits the selected identity boundary twice and closes before any start/save (recording)',async()=>{
  const result=await call(false) as {accepted:boolean;rolesStarted:boolean};expect(result).toMatchObject({accepted:true,rolesStarted:true});expect(r.identityCalls).toBe(2);expect(r.closeCalls).toBe(1);expect(r.accountingCalls).toBe(1);expect(r.steps.indexOf('identity')).toBeLessThan(r.steps.indexOf('accounting-getter'));expect(r.pm2Calls.filter(x=>x[0]==='start')).toEqual([['start',rolesFile]]);expect(r.fds.size).toBe(0);
 });
 it('verify-only retains transfer/machine checks and never starts or saves roles',async()=>{expect(await call()).toMatchObject({accepted:true,verifyOnly:true,rolesStarted:false});expect(r.pm2Calls.every(x=>x[0]==='jlist')).toBe(true);});
 it.each(['sqlite','supabase'])('refuses %s before native reader construction',async backend=>{r.backend=backend;await expect(call()).rejects.toThrow('boot refused');expect(r.factoryCalls).toBe(0);});
 it('does not inspect accounting methods when native admission refuses',async()=>{r.identityFailure=true;await expect(call()).rejects.toThrow();expect(r.steps).not.toContain('accounting-getter');expect(r.closeCalls).toBe(1);expect(r.pm2Calls).toHaveLength(0);});
 it('rejects Promise-returning local narrowing instead of treating it as proof',async()=>{r.promiseLocal=true;await expect(call()).rejects.toThrow();expect(r.accountingCalls).toBe(0);expect(r.closeCalls).toBe(1);});
 it.each(['factory','identity','accounting','close'])('rechecks expiry while %s await is delayed and drains reader',async phase=>{
  const d=deferred();if(phase==='factory')r.factoryGate=d.promise;if(phase==='identity')r.identityGate=d.promise;if(phase==='accounting')r.accountingGate=d.promise;if(phase==='close')r.closeGate=d.promise;
  const task=call(false);await vi.waitFor(()=>expect(phase==='factory'?r.factoryCalls:phase==='identity'?r.identityCalls:phase==='accounting'?r.accountingCalls:r.closeCalls).toBeGreaterThan(0));r.expired=true;d.resolve();await expect(task).rejects.toThrow();expect(r.closeCalls).toBe(1);expect(r.pm2Calls).toHaveLength(0);
 });
 it('rechecks origin and selected manifest after accounting await',async()=>{const d=deferred();r.accountingGate=d.promise;const task=call(false);await vi.waitFor(()=>expect(r.accountingCalls).toBe(1));r.base='https://other.invalid';d.resolve();await expect(task).rejects.toThrow();expect(r.closeCalls).toBe(1);expect(r.pm2Calls).toHaveLength(0);});
 it('rejects an all9 identity mismatch before inspecting accounting',async()=>{const d=deferred();r.identityGate=d.promise;const task=call(false);await vi.waitFor(()=>expect(r.identityCalls).toBe(1));r.identity={...r.identity,provenanceDigest:'f'.repeat(64)};d.resolve();await expect(task).rejects.toThrow();expect(r.accountingCalls).toBe(0);expect(r.closeCalls).toBe(1);});
 it('rejects backend mutation while identity is awaited without selecting a fallback',async()=>{const d=deferred();r.identityGate=d.promise;const task=call(false);await vi.waitFor(()=>expect(r.identityCalls).toBe(1));r.backend='sqlite';d.resolve();await expect(task).rejects.toThrow();expect(r.factoryCalls).toBe(1);expect(r.accountingCalls).toBe(0);expect(r.closeCalls).toBe(1);});
 it('rechecks the captured role key after the final reader-close await',async()=>{const d=deferred();r.closeGate=d.promise;const task=call(false);await vi.waitFor(()=>expect(r.closeCalls).toBe(1));r.env.KERYX_MAINNET_TREASURY_PRIVATE_KEY='0x'+'22'.repeat(32);d.resolve();await expect(task).rejects.toThrow();expect(r.pm2Calls).toHaveLength(0);});
 it('refuses live private worker without renewing policy or constructing a reader',async()=>{r.privateActive=true;await expect(call()).rejects.toThrow();expect(r.factoryCalls).toBe(0);expect(r.pm2Calls).toHaveLength(0);});
 it('waits only for local PostgreSQL startup, then performs one selected admission attempt',async()=>{r.readyFailures=2;await call();expect(r.readyCalls).toBe(3);expect(r.factoryCalls).toBe(1);r.identityFailure=true;await expect(call()).rejects.toThrow();expect(r.factoryCalls).toBe(2);expect(r.identityCalls).toBe(3);});
 it('does not accept readiness that completes after the fixed30s deadline',async()=>{const clock=vi.spyOn(performance,'now').mockReturnValueOnce(0).mockReturnValueOnce(1).mockReturnValueOnce(2).mockReturnValue(30001);try{await expect(call()).rejects.toThrow();expect(r.readyCalls).toBe(1);expect(r.factoryCalls).toBe(0);}finally{clock.mockRestore();}});
 it('refuses existing predecessor online definitions and never restarts/deletes them',async()=>{r.rows=[{name:'keryx',pid:88,pm2_env:{status:'online'}},{name:'keryx-a2a-worker',pid:89,pm2_env:{status:'online'}}];await expect(call(false)).rejects.toThrow();expect(r.pm2Calls.every(x=>x[0]==='jlist')).toBe(true);});
});
