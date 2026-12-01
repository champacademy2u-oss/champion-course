import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
const source = await fs.readFile(new URL('../app.js', import.meta.url), 'utf8');
const startup = source.slice(source.indexOf('async function initFromFirebase()'), source.indexOf('// ─── Real-time sync:'));
function harness() {
  const pending = [], calls = [], locks = [];
  const get = path => new Promise((resolve, reject) => pending.push({ path, resolve, reject }));
  const context = {
    initFirebase: async () => true, updateEmailAdminAuthUi() {}, _authUser: { uid: 'synthetic' },
    _db: { collection(name) { return { get: () => get(name), doc: id => ({ get: () => get(name + '/' + id) }) }; } },
    state: { leads: [] }, toast() {}, console: { error() {} },
    window: { crmAuth: { lock: async message => locks.push(message) } },
    initPerformanceFilters: () => calls.push('filters'), fillForms: () => calls.push('forms'),
    render: () => calls.push('render'), setupRealTimeSync: () => calls.push('sync')
  };
  vm.createContext(context);vm.runInContext(startup, context);
  return { pending, calls, locks, start: () => context.initFromFirebase() };
}
test('six independent startup reads begin before any one completes', async () => {
  const h = harness(), work = h.start();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(h.pending.map(p => p.path), ['leads','previews','videos','config/templates','config/zoom','config/layout']);
  assert.deepEqual(h.calls, []);
  for (const p of h.pending) p.resolve({ empty: true, exists: false });
  await work;
  assert.deepEqual(h.calls, ['filters','forms','render','sync']);
});
test('a denied startup read locks CRM without rendering partial customer data', async () => {
  const h = harness(), work = h.start();
  await new Promise(resolve => setImmediate(resolve));
  h.pending[2].reject(new Error('permission-denied'));
  for (const p of h.pending.filter((_,i) => i !== 2)) p.resolve({ empty: true, exists: false });
  await work;
  assert.deepEqual(h.calls, []);
  assert.equal(h.locks.length, 1);
});
test('enrollment report waits for lazy PDF dependencies and reports their failure', async () => {
  const begin = source.indexOf('async function generateEnrollmentPDF(courseFilter)');
  const end = source.indexOf('\n}', begin) + 2;
  let rejectLoad; const messages = [];
  const context = {
    window: { crmAuth: { loadReportLibraries: () => new Promise((_, reject) => { rejectLoad = reject; }) } },
    toast: message => messages.push(message)
  };
  vm.createContext(context);vm.runInContext(source.slice(begin,end), context);
  const work = context.generateEnrollmentPDF('all');
  assert.deepEqual(messages, []);
  rejectLoad(new Error('CDN unavailable'));
  await work;
  assert.match(messages[0], /PDF 工具载入失败/);
});
