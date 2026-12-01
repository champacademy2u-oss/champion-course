(function exposeSummitLeadImport(root) {
  'use strict';

  const SOURCE = 'Meta Lead Form';
  const WEBSITE = 'Champ Learning Landing Page';
  const CAMPAIGN = 'champ-summit-2027';
  const MAX_ROWS = 300;
  const MAX_BYTES = 10 * 1024 * 1024;
  const node = id => document.getElementById(id);
  const headerKey = value => String(value ?? '').normalize('NFKC').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  const field = value => String(value ?? '').trim();
  const isSummitForm = name => /2027.*(?:营销大会|營銷大會|summit)|(?:营销大会|營銷大會|summit).*2027/i.test(name.replace(/\s/g, ''));
  const phoneKey = value => root.WhatsappBulkCore.normalizeMalaysiaPhone(value).phone;
  const emailKey = value => field(value).toLowerCase();

  function parseRows(rows) {
    if (!Array.isArray(rows) || rows.length < 2 || rows.length > MAX_ROWS + 1) {
      throw new Error('请选择含有 1 至 300 条报名的 Meta CSV／TSV。');
    }
    const headers = rows[0].map(headerKey);
    const keys = {
      id: ['id', 'leadid'], form: ['formname'], created: ['createdtime', 'createdat'],
      name: ['fullname', 'name'], phone: ['phonenumber', 'phone', 'mobile'],
      email: ['email', 'emailaddress'], state: ['state'],
    };
    const columns = Object.fromEntries(Object.entries(keys).map(([name, aliases]) => {
      const candidates = headers.flatMap((header, index) => aliases.includes(header) ? [index] : []);
      if (candidates.length > 1) throw new Error('表头重复，请使用 Meta 原始名单。');
      return [name, candidates.at(0) ?? -1];
    }));
    if (['id', 'form', 'created', 'name'].some(key => columns[key] < 0) || (columns.phone < 0 && columns.email < 0)) {
      throw new Error('缺少 Meta Lead ID、表单、报名时间、姓名或联系方式栏位。');
    }

    const result = { records: [], invalid: 0, otherForms: 0 };
    for (const row of rows.slice(1)) {
      if (!row.some(field)) continue;
      const get = key => field(row[columns[key]]);
      const formName = get('form');
      if (!isSummitForm(formName)) {
        result.otherForms++;
        continue;
      }
      const metaLeadId = get('id').replace(/^l:/i, '');
      const timestamp = get('created');
      if (!/^\d{8,32}$/.test(metaLeadId)
        || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(timestamp)
        || !Number.isFinite(Date.parse(timestamp))) {
        result.invalid++;
        continue;
      }
      try {
        const contact = root.PreviewLeadEditorCore.validate({
          name: get('name'), email: get('email'), phone: get('phone'), state: get('state'),
        });
        result.records.push({
          ...contact, id: `meta_summit_${metaLeadId}`, metaLeadId, metaFormName: formName.slice(0, 200),
          createdAt: new Date(timestamp).toISOString(), courseDate: '2027-01-13',
          campaign: '2027营销大会', campaignId: CAMPAIGN, source: SOURCE,
          whatsappConsent: false, emailConsent: false,
        });
      } catch {
        result.invalid++;
      }
    }
    return result;
  }

  function plan(records, existing) {
    const ids = new Set(existing.map(record => record.id));
    const phoneNumbers = new Set(), emailAddresses = new Set();
    function remember(record) {
      ids.add(record.id);
      const phone = phoneKey(record.phone), email = emailKey(record.email);
      if (phone) phoneNumbers.add(phone);
      if (email) emailAddresses.add(email);
    }
    existing.filter(record => record.campaignId === CAMPAIGN && [WEBSITE, SOURCE].includes(record.source)).forEach(remember);
    const additions = [];
    for (const record of records) {
      const phone = phoneKey(record.phone), email = emailKey(record.email);
      if (ids.has(record.id) || (phone && phoneNumbers.has(phone)) || (email && emailAddresses.has(email))) continue;
      additions.push(record);
      remember(record);
    }
    return { additions, duplicates: records.length - additions.length };
  }

  async function readExisting(db) {
    if (!db) throw new Error('需要已登录并连接云端的管理员会话。');
    const snapshot = await db.collection('preview_leads').where('campaignId', '==', CAMPAIGN).get({ source: 'server' });
    if (snapshot.metadata?.fromCache || snapshot.metadata?.hasPendingWrites) throw new Error('云端名单未确认，请刷新后重试。');
    return snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id }));
  }

  async function save(db, records) {
    const { additions } = plan(records, await readExisting(db));
    if (!additions.length) return { added: 0, duplicates: records.length };
    const added = await db.runTransaction(async transaction => {
      const refs = additions.map(record => db.collection('preview_leads').doc(record.id));
      const snapshots = await Promise.all(refs.map(ref => transaction.get(ref)));
      let count = 0;
      for (const [index, snapshot] of snapshots.entries()) {
        if (snapshot.exists) continue;
        transaction.set(refs[index], additions[index]);
        count++;
      }
      return count;
    });
    return { added, duplicates: records.length - added };
  }

  function init({ db, parseFile, refresh }) {
    const dialog = node('summitLeadImportDialog'), input = node('summitLeadImportInput');
    const status = node('summitLeadImportStatus'), confirm = node('summitLeadImportConfirm'), close = node('summitLeadImportClose');
    if (!dialog || !input) return;
    let records = [], busy = false;
    function setBusy(value) {
      busy = value;
      confirm.disabled = value || !records.length;
      close.disabled = value;
    }
    node('summitLeadImportButton').addEventListener('click', () => { if (!busy) input.click(); });
    close.addEventListener('click', () => dialog.close());
    dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
    dialog.addEventListener('close', () => { records = []; setBusy(false); });
    input.addEventListener('change', async () => {
      const file = input.files[0];
      input.value = '';
      if (!file || busy) return;
      records = [];
      dialog.showModal();
      setBusy(true);
      status.textContent = '正在核对大会表单及云端重复记录…';
      try {
        if (!/\.(csv|tsv)$/i.test(file.name) || !file.size || file.size > MAX_BYTES) throw new Error('请选择不超过 10 MB 的 CSV／TSV。');
        const parsed = parseRows(parseFile(await file.arrayBuffer()));
        const existing = await readExisting(db());
        const preview = plan(parsed.records, existing);
        records = preview.additions.length ? parsed.records : [];
        status.textContent = `可新增 ${preview.additions.length} 条 · 重复 ${preview.duplicates} 条 · 非大会 ${parsed.otherForms} 条 · 无效 ${parsed.invalid} 条。`;
      } catch {
        status.textContent = '无法核对。请检查管理员连接及 Meta 原始 CSV／TSV 表头（最多 300 行）。未保存名单。';
      } finally { setBusy(false); }
    });
    confirm.addEventListener('click', async () => {
      if (busy || !records.length) return;
      setBusy(true);
      status.textContent = '正在保存到云端 Preview Leads…';
      try {
        const result = await save(db(), records);
        status.textContent = `云端保存完成：新增 ${result.added} 条，已有或重复 ${result.duplicates} 条。既有资料未修改。`;
        await refresh();
      } catch {
        status.textContent = '未能确认保存结果。请刷新名单后再核对，重新导入不会覆盖已有记录。';
      } finally {
        records = [];
        setBusy(false);
      }
    });
  }

  root.SummitLeadImport = Object.freeze({ SOURCE, parseRows, plan, save, init });
})(globalThis);
