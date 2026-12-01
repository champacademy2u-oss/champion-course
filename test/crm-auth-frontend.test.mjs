import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const root = new URL('../', import.meta.url);
const read = path => readFile(new URL(path, root), 'utf8');

async function loginPage({ fetchLogin, exchangeToken, tokenClaims, scripts } = {}) {
  const classes = new Set(['crm-auth-pending']);
  const bodyClasses = {
    add: name => classes.add(name),
    remove: (...names) => names.forEach(name => classes.delete(name))
  };
  const timers = new Map();
  const tokenReads = [];
  let nextTimer = 0;
  let submit;
  let tokenListener;
  const scriptNodes = [];
  const elements = {
    crmAuthGate: { setAttribute() {} },
    crmAuthForm: { addEventListener(_event, handler) { submit = handler; } },
    crmAuthPassword: { value: '', focus() {}, select() {} },
    crmAuthSubmit: {},
    crmAuthStatus: { classList: { toggle() {} } },
    crmAuthBadge: {},
    crmLogoutButton: { addEventListener() {} }
  };
  const user = {
    async getIdTokenResult(forceRefresh) {
      tokenReads.push(forceRefresh);
      return { claims: tokenClaims ?? {
        admin: true, role: 'crm_shared_admin', auth_time: Math.floor(Date.now() / 1000),
        firebase: { sign_in_provider: 'custom' }
      } };
    }
  };
  const auth = {
    currentUser: null,
    async setPersistence() {},
    onAuthStateChanged(handler) {
      queueMicrotask(() => handler(this.currentUser));
      return () => {};
    },
    onIdTokenChanged(handler) { tokenListener = handler; },
    async signInWithCustomToken() {
      await exchangeToken?.();
      this.currentUser = user;
      return { user };
    },
    async signOut() { this.currentUser = null; }
  };
  const firebaseAuth = Object.assign(() => auth, { Auth: { Persistence: { SESSION: 'session' } } });
  const firebase = { auth: firebaseAuth, initializeApp: () => ({}) };
  const window = {
    CRM_APP_SCRIPTS: scripts,
    FIREBASE_CONFIG: {},
    firebase,
    setTimeout(handler) {
      nextTimer += 1;
      timers.set(nextTimer, handler);
      return nextTimer;
    },
    clearTimeout(timer) { timers.delete(timer); },
    setInterval() {}
  };
  runInNewContext(await read('crm-auth.js'), {
    window,
    firebase,
    document: {
      getElementById: id => elements[id],
      createElement() {
        const handlers = {};
        return { addEventListener(event, handler) { handlers[event] = handler; }, remove() {},
          finish(event = 'load') { handlers[event](); } };
      },
      body: { classList: bodyClasses, appendChild(script) { scriptNodes.push(script); } }
    },
    navigator: {},
    AbortController,
    fetch: fetchLogin ?? (async () => ({ ok: true, json: async () => ({ customToken: 'test-token' }) }))
  });
  await new Promise(resolve => setImmediate(resolve));
  return {
    auth, classes, tokenReads, elements, scriptNodes, window,
    tokenEvent(user = auth.currentUser) { return tokenListener(user); },
    expireScripts() { for (const handler of [...timers.values()]) handler(); },
    submit() {
      elements.crmAuthPassword.value = 'test-input';
      return submit({ preventDefault() {} });
    },
    expireLogin() {
      const active = [...timers.entries()];
      assert.equal(active.length, 1);
      const [[timer, handler]] = active;
      timers.delete(timer);
      handler();
    }
  };
}

test('a fresh sign-in checks Firebase claims without refreshing the new token', async () => {
  const page = await loginPage();
  await page.submit();
  assert.deepEqual(page.tokenReads, [false]);
  assert.equal(page.classes.has('crm-auth-ready'), true);
  assert.equal(page.elements.crmAuthPassword.value, '');
});

test('a fresh token without administrator claims does not open CRM', async () => {
  const page = await loginPage({ tokenClaims: { admin: true } });
  await page.submit();
  assert.equal(page.classes.has('crm-auth-ready'), false);
  assert.equal(page.auth.currentUser, null);
});

test('a stalled password request times out and the form can retry', async () => {
  let attempts = 0;
  const page = await loginPage({ fetchLogin: async (_url, { signal }) => {
    attempts += 1;
    if (attempts > 1) return { ok: true, json: async () => ({ customToken: 'test-token' }) };
    return new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  } });

  const pending = page.submit();
  page.expireLogin();
  await pending;
  assert.match(page.elements.crmAuthStatus.textContent, /超时/);
  assert.equal(page.elements.crmAuthSubmit.disabled, false);
  assert.equal(page.classes.has('crm-auth-ready'), false);
  await page.submit();
  assert.equal(page.classes.has('crm-auth-ready'), true);
});

test('a stalled Firebase exchange reports timeout and cannot unlock CRM after the deadline', async () => {
  let finishExchange;
  let exchanges = 0;
  const page = await loginPage({ exchangeToken: () => {
    exchanges += 1;
    if (exchanges > 1) return;
    return new Promise(resolve => { finishExchange = resolve; });
  } });
  const pending = page.submit();
  await new Promise(resolve => setImmediate(resolve));
  page.expireLogin();
  assert.match(page.elements.crmAuthStatus.textContent, /超时/);
  assert.equal(page.classes.has('crm-auth-ready'), false);
  await page.submit();
  assert.equal(exchanges, 1);
  finishExchange();
  await pending;
  assert.equal(page.classes.has('crm-auth-ready'), false);
  assert.equal(page.auth.currentUser, null);
  await page.submit();
  assert.equal(page.classes.has('crm-auth-ready'), true);
});

test('a temporary server failure is not reported as an incorrect password', async () => {
  const page = await loginPage({
    fetchLogin: async () => ({ status: 504, ok: false, json: async () => ({}) })
  });
  await page.submit();
  assert.doesNotMatch(page.elements.crmAuthStatus.textContent, /密码不正确/);
  assert.match(page.elements.crmAuthStatus.textContent, /暂时无法/);
  assert.equal(page.classes.has('crm-auth-ready'), false);
});

test('token-change validation does not force another refresh or request loop', async () => {
  const page = await loginPage();
  await page.submit();
  for (let i = 0; i < 3; i++) await page.tokenEvent();
  assert.deepEqual(page.tokenReads, [false, false, false, false]);
  assert.equal(page.classes.has('crm-auth-ready'), true);
});

test('login starts all ordered core downloads together and skips PDF tools', async () => {
  const page = await loginPage({ scripts: { classic: ['sdk.js', 'helpers.js', 'app.js'], reports: ['pdf.js'] } });
  assert.equal(page.scriptNodes.length, 0, 'no business scripts before authentication');
  const pending = page.submit();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(page.scriptNodes.map(s => s.src), ['sdk.js', 'helpers.js', 'app.js']);
  assert.ok(page.scriptNodes.every(s => s.async === false), 'dependency execution order is retained');
  assert.equal(page.classes.has('crm-auth-ready'), false);
  page.scriptNodes.forEach(script => script.finish());
  await pending;
  assert.equal(page.classes.has('crm-auth-ready'), true);
  assert.equal(page.scriptNodes.length, 3, 'PDF CDN latency cannot block login');
  const report1 = page.window.crmAuth.loadReportLibraries();
  const report2 = page.window.crmAuth.loadReportLibraries();
  assert.equal(page.scriptNodes.length, 4, 'concurrent exports share one library load');
  page.scriptNodes[3].finish();
  await Promise.all([report1, report2]);
});

test('missing administrator claims never load business scripts', async () => {
  const page = await loginPage({ tokenClaims: {}, scripts: { classic: ['app.js'] } });
  await assert.rejects(page.window.crmAuth.loadReportLibraries(), /请先登入/);
  await page.submit();
  assert.equal(page.scriptNodes.length, 0);
  assert.equal(page.classes.has('crm-auth-ready'), false);
});

test('a stalled essential script leaves CRM hidden and gives a refresh action', async () => {
  const page = await loginPage({ scripts: { classic: ['slow.js'] } });
  const pending = page.submit();
  await new Promise(resolve => setImmediate(resolve));
  page.expireScripts();
  await pending;
  assert.equal(page.classes.has('crm-auth-ready'), false);
  assert.match(page.elements.crmAuthStatus.textContent, /超时/);
  assert.equal(page.elements.crmAuthSubmit.textContent, '刷新后重试');
});

test('an unavailable core dependency fails closed', async () => {
  const page = await loginPage({ scripts: { classic: ['missing.js'] } });
  const pending = page.submit();
  await new Promise(resolve => setImmediate(resolve));
  page.scriptNodes[0].finish('error');
  await pending;
  assert.equal(page.classes.has('crm-auth-ready'), false);
  assert.equal(page.auth.currentUser, null);
  assert.match(page.elements.crmAuthStatus.textContent, /载入失败/);
});

test('CRM business scripts load only after the authentication gate', async () => {
  const [html, auth] = await Promise.all([read('index.html'), read('crm-auth.js')]);

  assert.match(html, /<body class="crm-auth-pending">/);
  assert.match(html, /id="crmAuthGate"/);
  assert.match(html, /id="crmAuthPassword"[^>]*type="password"/);
  assert.match(html, /window\.CRM_APP_SCRIPTS/);
  assert.doesNotMatch(html, /<script src="\.\/app\.js/);
  assert.doesNotMatch(html, /<script src="[^\"]*(?:firebase-firestore|firebase-storage|html2canvas|html2pdf)/);
  assert.match(html, /classic:[\s\S]*firebase-firestore-compat\.js/);
  assert.ok(html.indexOf('crm-auth.js') > html.indexOf('firebase-auth-compat.js'));

  assert.match(auth, /signInWithCustomToken\(data\.customToken\)/);
  assert.match(auth, /Auth\.Persistence\.SESSION/);
  assert.match(auth, /claims\?\.admin === true && token\.claims\?\.role === "crm_shared_admin"/);
  assert.match(auth, /sign_in_provider !== "custom"/);
  assert.doesNotMatch(auth, /MAX_SHARED_SESSION_SECONDS|sessionAge > MAX_SHARED_SESSION_SECONDS/);
  assert.match(auth, /now - authTime < -MAX_CLOCK_SKEW_SECONDS/);
  assert.match(auth, /credentials: "omit"/);
  assert.match(auth, /cache: "no-store"/);
  assert.match(auth, /serviceWorker\.register\("\.\/sw\.js"\)/);
});

test('signed-out and expired sessions fail closed and remove browser copies', async () => {
  const [app, auth] = await Promise.all([read('app.js'), read('crm-auth.js')]);

  assert.doesNotMatch(app, /signInAnonymously/);
  assert.doesNotMatch(app, /enablePersistence/);
  assert.doesNotMatch(app, /Auth\.Persistence\.LOCAL/);
  assert.doesNotMatch(app, /serviceWorker\.register/);
  assert.doesNotMatch(app, /\blocalStorage\b/);
  assert.equal((app.match(/autoLoadBackupFromServer\s*\(/g) || []).length, 1, 'backup helper must never be called');
  assert.match(app, /crmSessionStorage = window\.sessionStorage/);
  assert.match(app, /window\.crmAuth\?\.lock/);

  assert.match(auth, /localStorage\.clear\(\)/);
  assert.match(auth, /sessionStorage\.clear\(\)/);
  assert.match(auth, /deleteDatabase\(name\)/);
  assert.match(auth, /auth\?\.signOut\(\)/);
  assert.match(auth, /window\.location\.reload\(\)/);
});

test('the shared password is never embedded in public source', async () => {
  const files = await Promise.all([
    read('index.html'),
    read('crm-auth.js'),
    read('app.js'),
    read('sw.js')
  ]);
  const source = files.join('\n');
  assert.doesNotMatch(source, /CRM_SHARED_LOGIN_PASSWORD\s*=\s*["'][^"']+["']/);
  assert.doesNotMatch(source, /password\s*:\s*["'][^"']+["']/);
});


test('login diagnostics keep only numeric duration, status and safe timing headers', async () => {
  const page = await loginPage({ fetchLogin: async () => ({ ok: true, status: 200,
    headers: { get: () => 'rate_limit;dur=2.0, total;dur=3.0' },
    json: async () => ({ customToken: 'test-token' }) }) });
  await page.submit();
  const metrics = page.window.__CRM_LOGIN_METRICS;
  assert.equal(typeof metrics.requestMs, 'number');
  assert.equal(metrics.httpStatus, 200);
  assert.equal(metrics.serverTiming, 'rate_limit;dur=2.0, total;dur=3.0');
  assert.doesNotMatch(JSON.stringify(metrics), /test-token|test-input/);
});
