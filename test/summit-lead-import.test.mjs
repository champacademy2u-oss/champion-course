import assert from 'node:assert/strict';
import test from 'node:test';
import '../whatsapp-bulk-core.js';
import '../preview-lead-editor-core.js';
import '../summit-lead-import.js';

const importer = globalThis.SummitLeadImport;
const header = ['ID', 'FORM_NAME', 'CREATED_TIME', 'FULL_NAME', 'PHONE_NUMBER', 'EMAIL'];
const metaRow = (id, phone, email, form = 'Main - 2027销售与营销大会', date = '2026-12-01T12:00:00+0800') =>
  [id, form, date, 'Test Person', phone, email];

test('normalizes Meta export fields and does not count unrelated or invalid rows', () => {
  const result = importer.parseRows([
    header,
    metaRow('l:100000000001', 'p:+60123456789', 'Test@Example.test'),
    metaRow('100000000002', '0124567890', 'other@example.test', '流量密码2.0'),
    metaRow('100000000003', '0124567890', 'bad@example.test', '2027营销大会', 'bad-date')
  ]);
  assert.equal(result.otherForms, 1);
  assert.equal(result.invalid, 1);
  assert.deepEqual(result.records.map(row => [row.id, row.source, row.campaignId, row.createdAt, row.phone, row.email, row.whatsappConsent]), [
    ['meta_summit_100000000001', 'Meta Lead Form', 'champ-summit-2027', '2026-12-01T04:00:00.000Z', '+60123456789', 'test@example.test', false]
  ]);
});

test('does not overwrite Website records or collapse distinct same-name contacts', () => {
  const { records } = importer.parseRows([
    header,
    metaRow('100000000001', '+60123456789', 'different@example.test'),
    metaRow('100000000002', '+60124567890', 'different2@example.test'),
    metaRow('100000000002', '+60124567890', 'different2@example.test')
  ]);
  const website = { id: 'site-1', source: 'Champ Learning Landing Page', campaignId: 'champ-summit-2027', phone: '012-3456789', email: 'site@example.test' };
  const { additions, duplicates } = importer.plan(records, [website]);
  assert.equal(duplicates, 2);
  assert.deepEqual(additions.map(record => record.id), ['meta_summit_100000000002']);
  assert.equal(website.source, 'Champ Learning Landing Page');
});

test('requires server data and skips a Meta ID created while the import is open', async () => {
  const { records } = importer.parseRows([header, metaRow('100000000001', '0123456789', 'test@example.test')]);
  const query = { get: async options => {
    assert.deepEqual(options, { source: 'server' });
    return { docs: [], metadata: { fromCache: false, hasPendingWrites: false } };
  } };
  const db = {
    collection: name => {
      assert.equal(name, 'preview_leads');
      return { where: () => query, doc: id => id };
    },
    runTransaction: callback => callback({ get: async () => ({ exists: true }), set: () => assert.fail('Overwrote a document') })
  };
  assert.deepEqual(await importer.save(db, records), { added: 0, duplicates: 1 });
  query.get = async () => ({ metadata: { fromCache: true } });
  await assert.rejects(importer.save(db, records), /云端名单未确认/);
});
