import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';
import * as Core from '../customer-receipts-core.js';
import { createReceiptService } from '../lib/customer-receipts-api.js';
import { CloudReceiptError } from '../customer-receipts-client.js';
import { pageSvg, receiptLayout } from '../customer-receipts-document.js';
const decode = text => String(text).replace(/&(amp|lt|gt|quot|#39);/g, (_, key) => ({amp:'&',lt:'<',gt:'>',quot:'"','#39':"'"})[key]);
function harness(defaultSignature = '') {
  const records=new Map(),numbers=new Map(),counters=new Map(),events=new Map(),nodes=new Map(),actions=new Map(),pdfs=[],operations=[];let writes=0,dropNext=false,readsFail=false;
  const service=createReceiptService({repository:{
    async list(){return{receipts:[...records.values()].map(value=>structuredClone(value)),cursor:''}},async get(id){if(readsFail)throw new Error('network');return structuredClone(records.get(id))},
    async transact(id,work){const pending=[];const result=await work({current:structuredClone(records.get(id)),counter:async year=>counters.get(year)||{sequence:0},number:async key=>numbers.get(key),reserveNumber:(key,value)=>pending.push(()=>numbers.set(key,structuredClone(value))),setCounter:(year,value)=>pending.push(()=>counters.set(year,structuredClone(value))),put:value=>pending.push(()=>records.set(id,structuredClone(value)))});for(const put of pending)put();if(pending.length)writes++;return result}
  }});
  const node = id => {
    if(nodes.has(id))return nodes.get(id);
    const n={id,value:'',textContent:'',disabled:false,hidden:false,open:false,rows:[],dataset:{},classList:{add(){},toggle(){}},addEventListener(type,fn){events.set(id+':'+type,fn)},showModal(){this.open=true},close(){this.open=false},focus(){},remove(){},append(){},click(){},querySelectorAll(selector){if(id==='crItems'&&selector==='[data-cr-item]')return this.rows;if(id==='crItems'&&selector.includes('remove'))return this.rows.map(row=>row.remove);if(id==='crDialog'&&selector==='button')return[...new Set([...actions.values(),...['crSave','crIssue','crVoid','crPdf'].map(node)])];if(id==='crDialog'&&selector.includes('close'))return[action('close')];return[]}};
    let html='';Object.defineProperty(n,'innerHTML',{get:()=>html,set(value){html=value;if(id==='crItems'){n.rows=[...value.matchAll(/<div class="cr-item" data-cr-item>([\s\S]*?)<\/div>/g)].map((match,index)=>{const fields=new Map();for(const key of ['description','qty','unitPrice']){const regex=key==='description'?/data-cr-field="description"[^>]*>([\s\S]*?)<\/textarea>/:new RegExp('data-cr-field="'+key+'" value="([^"]*)"');fields.set(key,{value:decode(match[1].match(regex)?.[1]||'')})}return{remove:{disabled:false,dataset:{cr:'remove',index:String(index)}},querySelector:selector=>fields.get(selector.match(/"([^"]+)"/)[1])}})}}});nodes.set(id,n);return n;
  };
  function action(kind){if(actions.has(kind))return actions.get(kind);const mapped={new:'crNew',issue:'crIssue',void:'crVoid',pdf:'crPdf'},a=mapped[kind]?node(mapped[kind]):node('action-'+kind);a.dataset.cr=kind;actions.set(kind,a);return a;}
  for(const kind of ['new','refresh','close','issue','void','pdf','retry','reconcile','add','note'])action(kind);
  const root=node('root');root.querySelector=selector=>node(selector.slice(1));
  class CloudReceipts {async list(){return(await service.list()).receipts}async get(id){return service.get(id)}async mutate(kind,body){operations.push(structuredClone(body));const record=await service.mutate(kind,structuredClone(body),'qa');if(dropNext){dropNext=false;throw new CloudReceiptError('网络中断，结果未确认。')}return record}}
  const win={CUSTOMER_RECEIPTS_CONFIG:{apiBaseUrl:'https://api.invalid'},confirm:()=>true,prompt:()=> '测试作废原因',jspdf:{jsPDF:{}}};
  const scope=vm.createContext({...Core,CloudReceipts,pageSvg,receiptLayout,LOGO_DATA:'data:image/jpeg;base64,AA',SIGNATURE_DATA:defaultSignature,receiptPdf:async(record,options)=>{pdfs.push({...structuredClone(record),signatureData:options.signatureData});return{output:()=>new Blob(['synthetic'])}},Image:class{constructor(){this.naturalWidth=600;this.naturalHeight=180}set src(value){this.onload()}},window:win,location:{hash:''},crypto,URL,Blob,console,setTimeout:(fn,ms)=>{const timer=setTimeout(fn,ms);timer.unref();return timer},document:{getElementById:id=>id==='customerReceiptsView'?root:node(id),createElement:()=>({click(){},remove(){}}),body:{append(){}}}});
  const source=fs.readFileSync(new URL('../customer-receipts.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');vm.runInContext(source,scope);
  const click=async kind=>{const a=action(kind);await events.get('root:click')({target:{closest:()=>a}})};
  const fill=async()=>{
    node('crCustomer').value='QA 虚构客户';node('crDate').value='2026-11-20';node('crItems').rows[0].querySelector('[data-cr-field="description"]').value='中文演示课程';node('crItems').rows[0].querySelector('[data-cr-field="unitPrice"]').value='88.88';events.get('crForm:input')({});
  };
  return {scope,win,node,root,records,pdfs,operations,click,fill,action,get writes(){return writes},set dropNext(value){dropNext=value},set readsFail(value){readsFail=value},async open(){await win.CustomerReceipts.open()},async save(){await events.get('crForm:submit')({preventDefault(){}})},async openRecord(id){const a={dataset:{cr:'open',id},disabled:false};await events.get('root:click')({target:{closest:()=>a}})}};
}
test('the real UI opens and cancels without writing; input is escaped in its preview',async()=>{
  const u=harness();await u.open();await u.click('new');assert.ok(u.node('crDialog').open);assert.equal(u.writes,0);await u.fill();u.node('crCustomer').value='<img onerror="bad">';await u.node('crForm');u.scope.document.getElementById('crCustomer').value='<img onerror="bad">';
  await u.save();assert.equal(u.writes,1);assert.match(u.node('crPreview').innerHTML,/&lt;img onerror=&quot;bad&quot;&gt;/);assert.doesNotMatch(u.node('crPreview').innerHTML,/<img onerror/);await u.click('close');assert.equal(u.node('crDialog').open,false);assert.equal(u.writes,1);
  const fresh=harness();await fresh.open();await fresh.click('new');await fresh.click('close');assert.equal(fresh.writes,0);
});
test('save and issue through the actual UI preserve company details and lock issued fields',async()=>{
  const u=harness();await u.open();await u.click('new');await u.fill();await u.save();assert.equal(u.writes,1);assert.match(u.node('crDialogStatus').textContent,/已保存到云端/);await u.click('issue');
  const record=[...u.records.values()][0];assert.equal(record.status,'issued');assert.deepEqual(record.company,Core.COMPANY);assert.equal(record.totalCents,8888);assert.equal(u.node('crFields').disabled,true);assert.equal(u.node('crSave').hidden,true);assert.equal(u.node('crVoid').hidden,false);assert.match(u.node('crDialogTitle').textContent,/OR-2026-/);
});
test('a lost UI save response retains the exact operation and retry recovers without duplicate writes',async()=>{
  const u=harness();await u.open();await u.click('new');await u.fill();u.dropNext=true;await u.save();
  assert.equal(u.writes,1);assert.equal(u.node('crFields').disabled,true);assert.equal(u.node('crRecovery').hidden,false);assert.doesNotMatch(u.node('crDialogStatus').textContent,/已保存到云端/);await u.click('close');assert.equal(u.node('crDialog').open,true);
  await u.click('retry');assert.equal(u.writes,1);assert.equal(u.records.size,1);assert.deepEqual(u.operations[0],u.operations[1]);assert.equal(u.node('crFields').disabled,false);assert.match(u.node('crDialogStatus').textContent,/已保存到云端/);
});
test('the actual UI exports a current void status and blocks stale formal downloads on network failures',async()=>{
  const u=harness();await u.open();await u.click('new');await u.fill();await u.click('issue');await u.click('void');await u.click('pdf');assert.equal(u.pdfs.at(-1).status,'void');assert.match(u.node('crDialogStatus').textContent,/VOID/);
  u.readsFail=true;await u.click('pdf');assert.equal(u.pdfs.length,1);assert.doesNotMatch(u.node('crDialogStatus').textContent,/PDF 已生成/);
});
test('unpriced notes and removal through the actual UI maintain the exact sum',async()=>{
  const u=harness();await u.open();await u.click('new');await u.fill();await u.click('note');const row=u.node('crItems').rows[1];row.querySelector('[data-cr-field="description"]').value='课程说明，不另收费';await u.save();assert.equal([...u.records.values()][0].totalCents,8888);assert.equal([...u.records.values()][0].items[1].amountCents,null);
});
test('type selection automatically changes labels and numbering and never combines invoice totals with collected receipts',async()=>{
  const u=harness();await u.open();await u.click('new');await u.fill();u.node('crDocumentType').value='invoice';await u.click('issue');const invoice=[...u.records.values()][0];assert.equal(invoice.type,'invoice');assert.equal(invoice.number,'INV-2026-000001');assert.match(u.node('crPreview').innerHTML,/>INVOICE</);assert.equal(u.node('crAmountHint').textContent,'填写本次开单金额');
  assert.match(u.node('crMetrics').innerHTML,/Original Receipt · 已收款<\/span><strong>RM 0.00/);assert.match(u.node('crMetrics').innerHTML,/Invoice · 开单金额<\/span><strong>RM 88.88/);assert.equal(u.node('crNumber').value,'');assert.equal(u.node('crNumber').textContent,'INV-2026-000001');
});
test('an original signature image reaches the live preview and PDF renderer without becoming a customer record field',async()=>{
  const u=harness();await u.open();await u.click('new');await u.fill();const signature='data:image/png;base64,AA';await u.win.CustomerReceipts.setSignature(signature);assert.ok(u.node('crPreview').innerHTML.includes(signature));await u.save();assert.equal('signatureData' in [...u.records.values()][0],false);await u.click('pdf');assert.equal(u.pdfs.at(-1).signatureData,signature);await assert.rejects(u.win.CustomerReceipts.setSignature('data:image/svg+xml;base64,AA'),/原签名/);
});
test('the approved default signature is automatically used without selecting or uploading it for each document',async()=>{
  const signature='data:image/png;base64,AA',u=harness(signature);await u.open();assert.match(u.node('crSignatureStatus').textContent,/默认金色签名/);await u.click('new');await u.fill();assert.ok(u.node('crPreview').innerHTML.includes(signature));await u.click('pdf');assert.equal(u.pdfs.at(-1).signatureData,signature);u.node('crDocumentType').value='invoice';await u.save();await u.click('pdf');assert.equal(u.pdfs.at(-1).type,'invoice');assert.equal(u.pdfs.at(-1).signatureData,signature);
});

test('receipt export waits for lazy PDF tools and shows a load failure without a false download', async () => {
  const u=harness();await u.open();await u.click('new');await u.fill();
  let rejectLoad;
  u.win.crmAuth={loadReportLibraries:()=>new Promise((_,reject)=>{rejectLoad=reject})};
  const pending=u.click('pdf');
  assert.equal(u.pdfs.length,0);
  rejectLoad(new Error('PDF 工具载入失败，请刷新页面后重试。'));
  await pending;
  assert.equal(u.pdfs.length,0);
  assert.match(u.node('crDialogStatus').textContent,/载入失败/);
});
