import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';

test('login uses one dedicated REST client and initializes auth only when signing', async () => {
  const calls=[],apps=[];
  let defaultAppReads=0;
  const client={settings(value){calls.push(['settings',value.preferRest])},collection(name){
    calls.push(['collection',name]);return{doc:uid=>({set:async value=>calls.push(['grant',uid,value.role])})};
  }};
  const source=(await fs.readFile(new URL('../api/crm-session.js',import.meta.url),'utf8'))
    .replace(/^import .*;\n/gm,'').replace('export default handler;','result = handler;');
  const options={credential:{synthetic:true}};
  const context={result:null,process:{env:{}},
    admin:{apps,initializeApp(appOptions,name){assert.equal(appOptions,options);calls.push(['init',name]);const app={name,firestore:()=>client};apps.push(app);return app}},
    firebaseApp:()=>{defaultAppReads++;return{options,auth:()=>({createCustomToken:async()=>{calls.push(['sign']);return'synthetic-token'}})}},
    fieldValue:()=>({serverTimestamp:()=>0}),DEFAULT_CRM_SHARED_UID:'synthetic-uid',
    createCrmSessionHandler:dependencies=>dependencies
  };
  vm.runInNewContext(source,context);
  assert.equal(defaultAppReads,0,'an invalid or empty password does not initialize Firebase Auth');
  await context.result.repository.ensureSharedAdmin('synthetic-uid','crm_shared_admin');
  await context.result.repository.ensureSharedAdmin('synthetic-uid','crm_shared_admin');
  assert.deepEqual(calls.slice(0,2),[['init','champ-crm-login-rest'],['settings',true]]);
  assert.equal(calls.filter(c=>c[0]==='init').length,1);
  assert.equal(calls.filter(c=>c[0]==='settings').length,1);
  assert.equal(calls.filter(c=>c[0]==='grant').length,2,'no authorization result is cached');
  assert.equal(calls.some(c=>c[0]==='sign'),false);
  assert.equal(await context.result.auth.createCustomToken('synthetic-uid',{}),'synthetic-token');
});
