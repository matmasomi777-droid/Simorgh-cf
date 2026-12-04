/* ═══════════════════════════════════════════════════════════════════════════
 *  آزمونِ ۱۱۰۱: «کلاینت پیش از آماده‌شدنِ تونل رفت»
 *  ───────────────────────────────────────────────────────────────────────────
 *  سناریوی واقعی که در تولید ۱۱۰۱ می‌داد و در تست‌های قبلی دیده نمی‌شد:
 *
 *    کلاینت VPN وصل می‌شود، ۱۰۱ می‌گیرد، و بعد از چند ثانیه (بی‌پاسخ ماندن،
 *    سوئیچِ شبکه روی موبایل، یا تسلیم شدنِ کلاینت) قطع می‌کند — *قبل* از این‌که
 *    سرور پیامِ اولش را بفرستد و پایپ‌لاین آماده شود.
 *
 *  در آن پنجره، لیسنرِ close/error روی سوکت سوار نشده بود؛ رویداد از دست
 *  می‌رفت، `server.close()` هرگز صدا زده نمی‌شد و درخواست تا ابد باز می‌ماند.
 *  مستنداتِ کلاودفلر همین را یکی از دو علتِ ۱۱۰۱ می‌داند:
 *    «WebSocket connections never closed — missing server.close() in the
 *     'close' event handler» → «The script will never generate a response».
 *
 *  این آزمون همان پنجره را می‌زند و سه چیز را می‌خواهد:
 *    ۱) هیچ درخواستی ۱۱۰۱/۵۰۰ نشود (isolate زنده بماند)
 *    ۲) شمارنده‌ی wsGone در /health بالا برود (یعنی سوکت واقعاً بسته شد)
 *    ۳) سهمیه‌ی اتصال آزاد شود (کاربر در /api/state اتصالِ فعال نداشته باشد)
 *
 *  اجرا:  node tests-manual/early-close-1101.cjs [base]
 * ═══════════════════════════════════════════════════════════════════════════ */
const http = require('http');
const crypto = require('crypto');

const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const HOST = BASE.replace(/^https?:\/\//, '').split(':')[0];
const PORT = Number(BASE.split(':').pop()) || 8787;

let fail = 0;
const ok = (c, label, extra) => {
  console.log((c ? '  ✓ ' : '  ✗ ') + label + (extra ? '  → ' + extra : ''));
  if (!c) fail++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const get = (path, headers) => new Promise((resolve) => {
  const req = http.request({ host: HOST, port: PORT, path, method: 'GET', timeout: 15000, headers: headers || {} }, (res) => {
    let b = '';
    res.on('data', (d) => { b += d; });
    res.on('end', () => resolve({ status: res.statusCode, body: b }));
  });
  req.on('timeout', () => { req.destroy(); resolve({ status: 0, body: 'timeout' }); });
  req.on('error', (e) => resolve({ status: 0, body: String(e.message) }));
  req.end();
});

const post = (path, body) => new Promise((resolve) => {
  const data = JSON.stringify(body);
  const req = http.request({
    host: HOST, port: PORT, path, method: 'POST', timeout: 15000,
    headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) },
  }, (res) => {
    let b = '';
    res.on('data', (d) => { b += d; });
    res.on('end', () => { let j = null; try { j = JSON.parse(b); } catch (e) {} resolve({ status: res.statusCode, body: b, j }); });
  });
  req.on('timeout', () => { req.destroy(); resolve({ status: 0 }); });
  req.on('error', () => resolve({ status: 0 }));
  req.write(data);
  req.end();
});

/** اتصال + ۱۰۱ + قطع در فاصله‌ی `afterMs` (بدونِ فرستادنِ هیچ داده‌ای) */
function earlyClose(afterMs, ip) {
  return new Promise((resolve) => {
    const key = crypto.randomBytes(16).toString('base64');
    const req = http.request({
      host: HOST, port: PORT, path: '/', method: 'GET',
      headers: {
        Connection: 'Upgrade', Upgrade: 'websocket',
        'Sec-WebSocket-Key': key, 'Sec-WebSocket-Version': '13',
        'cf-connecting-ip': ip,
      },
    });
    let done = false;
    const finish = (o) => { if (!done) { done = true; resolve(o); } };
    req.on('upgrade', (res, socket) => {
      const upgraded = res.statusCode === 101;
      setTimeout(() => { try { socket.destroy(); } catch (e) {} finish({ upgraded, closed: true }); }, afterMs);
    });
    req.on('response', (res) => {
      /* اگر ارتقا نداد، همان کدِ وضعیت را برگردان — ۱۱۰۱/۵۰۰ باید دیده شود */
      let b = '';
      res.on('data', (d) => { b += d; });
      res.on('end', () => finish({ upgraded: false, status: res.statusCode, body: b.slice(0, 120) }));
    });
    req.on('error', (e) => finish({ upgraded: false, err: String(e.message) }));
    req.setTimeout(15000, () => { req.destroy(); finish({ upgraded: false, err: 'timeout' }); });
    req.end();
  });
}

(async () => {
  console.log('هدف: ' + BASE + '\n');

  const h0 = await get('/health');
  ok(h0.status === 200, 'شروع: /health سالم است', 'status=' + h0.status);
  let c0 = {};
  try { c0 = JSON.parse(h0.body).counters || {}; } catch (e) {}
  ok(typeof c0.wsClosed === 'number' && typeof c0.wsGone === 'number',
    'شمارنده‌های wsClosed/wsGone در /health هستند', 'wsClosed=' + c0.wsClosed + ' • wsGone=' + c0.wsGone);

  const login = await post('/api/login', { password: process.env.PANEL_PASS || 'simorgh' });
  const token = login.j && login.j.token;
  ok(!!token, 'ورود به پنل', 'status=' + login.status);
  let uuid = '';
  if (token) {
    const st = await get('/api/state', { authorization: 'Bearer ' + token });
    try { uuid = (JSON.parse(st.body).users[0] || {}).uuid || ''; } catch (e) {}
    ok(!!uuid, 'UUIDِ کاربر خوانده شد', uuid || '—');
  }

  /* ── ۶ قطعِ زودهنگام در پنجره‌های مختلف ──
     ۰ms  = بلافاصله بعد از ۱۰۱ (بدترین حالت: پایپ‌لاین هنوز ساخته نشده)
     ۵۰/۱۵۰/۳۰۰ms = همان پنجره‌ی await boot + dial */
  const delays = [0, 0, 50, 150, 300, 300];
  let upgraded = 0;
  for (let i = 0; i < delays.length; i++) {
    const r = await earlyClose(delays[i], '203.0.113.' + (10 + i));
    if (r.upgraded) upgraded++;
    else ok(false, 'قطعِ زودهنگام #' + (i + 1) + ' ارتقا نگرفت', JSON.stringify(r).slice(0, 140));
  }
  ok(upgraded === delays.length, 'همه‌ی اتصال‌های کوتاه‌عمر ۱۰۱ گرفتند (نه ۱۱۰۱/۵۰۰)', upgraded + '/' + delays.length);

  /* چند ثانیه صبر: اگر سوکت‌ها بسته نشده باشند، همین‌جا معلوم می‌شود */
  await sleep(2500);

  const h1 = await get('/health');
  ok(h1.status === 200, 'بعد از قطع‌های زودهنگام: /health سالم است (isolate نمرده)', 'status=' + h1.status);
  let c1 = {};
  try { c1 = JSON.parse(h1.body).counters || {}; } catch (e) {}
  /* هستهٔ آزمون: هر ۶ سوکت باید توسطِ نگهبان بسته شده باشند. اگر لیسنرِ
     close دیر سوار شود، بعضی‌شان هیچ‌وقت بسته نمی‌شوند و این عدد کمتر می‌شود
     — همان چیزی که در تولید ۱۱۰۱ می‌داد. */
  ok((c1.wsClosed || 0) - (c0.wsClosed || 0) >= delays.length,
    'همه‌ی قطع‌ها دیده و سوکت بسته شد (wsClosed)',
    'wsClosed=' + c1.wsClosed + ' (قبلی ' + c0.wsClosed + ')');
  console.log('    قطع‌های پیش از آماده‌شدنِ پایپ‌لاین (wsGone): ' + ((c1.wsGone || 0) - (c0.wsGone || 0)) + ' از ' + delays.length);

  /* سهمیه آزاد شده؟ کاربر نباید اتصالِ فعال داشته باشد */
  if (token && uuid) {
    const st = await get('/api/state', { authorization: 'Bearer ' + token });
    let u = null;
    try { u = (JSON.parse(st.body).users || []).find((x) => x.uuid === uuid); } catch (e) {}
    const active = u ? Number(u.activeIPCount || 0) : -1;
    ok(active === 0, 'سهمیه‌ی اتصال آزاد شد (بدونِ اتصالِ یتیم)', 'activeIPCount=' + active);
  }

  /* درخواستِ عادیِ پنل بعد از همه‌ی این‌ها */
  const p = await get('/panel');
  ok(p.status === 200 && p.body.length > 1000, 'پنل بعد از قطع‌های زودهنگام باز می‌شود', 'status=' + p.status + ' • ' + p.body.length + ' بایت');

  const h2 = await get('/health');
  let diag = {};
  try { diag = JSON.parse(h2.body); } catch (e) {}
  ok(h2.status === 200, 'پایان: /health سالم است', 'status=' + h2.status);
  console.log('    خطاهای مهارشده: ' + (diag.errors || 0) + (diag.lastError ? ' • آخرین: ' + diag.lastError.where + ' — ' + String(diag.lastError.msg).slice(0, 140) : ''));

  console.log('\n' + (fail ? fail + ' مورد شکست ✗' : 'همه سالم — پنجره‌ی «کلاینت رفت» بسته است ✓'));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FATAL: ' + ((e && e.stack) || e)); process.exit(1); });
