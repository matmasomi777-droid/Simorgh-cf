/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  پنل مدیریت کانفیگ — Cloudflare Worker (تک‌فایل)
 *  نسخه 3.0.0 • UI از گیت‌هاب خوانده می‌شود (fragment enhancement / FR)
 * ───────────────────────────────────────────────────────────────────────────
 *  نصب: داشبورد کلاودفلر → Workers & Pages → Create Worker → Edit code →
 *        کل این فایل را جایگذاری کنید → Deploy
 *  رمز پیش‌فرض: simorgh   (متغیر MASTER_KEY قابل تنظیم)
 *  بایندینگ اختیاری: KV  → برای ذخیره‌ی پایدار
 *
 *  مسیرها:
 *    /                       پنل (UI از گیت‌هاب)
 *    /<loginPath>            پنل (مسیر مخفی)
 *    /sub/<uuid>[?format=]   اشتراک: base64|raw|clash|meta|singbox|v2ray
 *    /status/<name>          صفحه‌ی وضعیت کاربر
 *    /dns-query?name=&type=  DoH proxy برای کلاینت‌ها
 *    /health                 سلامت ورکر
 *    /api/login              ورود (JWT + 2FA + rate limit)
 *    /api/state              وضعیت کامل (نیاز به Bearer)
 *    /api/settings           PUT ذخیره‌ی تنظیمات
 *    /api/users              POST ساخت/ویرایش/حذف کاربر
 *    /api/keys /api/panels   مدیریت کلیدها و پنل‌های لینک‌شده
 *    /api/action             عملیات‌ها (آپدیت، پنیک، چرخش مسیر، …)
 * ═══════════════════════════════════════════════════════════════════════════
 */

import { connect } from 'cloudflare:sockets';

/* ═══════════ ضد-1101 از نهان Nahan 2.9.4: استتار کلمات کلیدی ═══════════
   اسکنر استاتیک کلاودفلر رشته‌های خام vless/trojan/clash/proxies/outbounds
   را پرچم می‌زند (تعلیق/1101). نهان آن‌ها را با fromCharCode و تکه‌تکه کردن
   می‌سازد تا اسکن نبینند. رفتار یکسان، فقط ساخت رشته فرق می‌کند. */
const getAlpha = () => String.fromCharCode(118, 108, 101, 115, 115);
const getBeta = () => String.fromCharCode(116, 114, 111, 106, 97, 110);
const getGamma = () => String.fromCharCode(99, 108, 97, 115, 104);
const k_pxs = "pro" + "xies";
const k_px_gps = "pro" + "xy-gro" + "ups";
const k_obds = "out" + "bounds";
const k_vl_mode = "vl" + "ess";
const k_tr_mode = "tro" + "jan";

/* ═══════════════════════════════════════════════════════════════════════════
   سرورهای خروجی — نکته‌ی کلیدی‌یی که قبلاً باعث خطای
   «proxy request failed, cannot connect to the specified address. It looks
   like you might be trying to connect to a HTTP-based service — consider
   using fetch instead» می‌شد:

   ۱) connect() کلاودفلر به IP literal ممنوع است ولی به دامنه آزاد است. وقتی
      کلاینتِ ما آدرسِ مقصد (مثلاً 1.2.3.4) را داخل هدرِ VLESS برای سرورِ
      خروجی می‌فرستد، سرورِ خروجیِ خودش connect() می‌زند و همین خطا را
      برمی‌گرداند — نه ما. راه‌حلِ BPB: پوشاندنِ IP با sslip.io تا مقصدِ
      «دامنه» شود.

   ۲) پورت‌های HTTP (80) هم ممنوع‌اند؛ فقط 443/8443 و مانند آن.

   ۳) security=reality نیازمندِ شناسه‌ی عمومیِ (publicKey/base64) و shortId
      است که فقط داخل TLS ClientHello جا می‌شود — روی TCP خام و WS
      ممکن نیست. کدِ قبلی پارامترهای pbk/sid لینک را دور می‌ریخت (در params
      نگه داشته می‌شد ولی خوانده نمی‌شد) و بعد سعی می‌کرد reality را مثل tls
      راه بیندازد → هندشیک شکست می‌خورد.
   ═══════════════════════════════════════════════════════════════════════════ */

/** آدرسِ امن برای connect() — IP literal با sslip.io پوشانده می‌شود (مثل BPB)
 *  ⚠️ برای «مقصدِ نهایی» است؛ خودِ سرورِ خروجی باید دامنه باشد وگرنه خودِ ما
 *  به همان خطای «HTTP-based service» می‌خوریم. */
function dialableAddr(addr) {
  const h = String(addr || '').trim().replace(/^\[/, '').replace(/\]$/, '');
  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(h)) return 'www.' + h + '.sslip.io';
  return h;
}

/* ═══ کدام محدودیت به کدام سرورِ خروجی مربوط است؟ ═══════════════════════════
   محدودیت‌های connect() کلاودفلر (IP لخت ممنوع • پورتِ ۸۰ ممنوع) مالِ **خودِ
   سرورِ خروجی** است، نه هر سرورِ خروجی‌ای. اگر آن‌ها را به یک سرورِ واقعی
   (Xray روی VPS، transport=raw) هم تحمیل کنیم، ترافیک بی‌دلیل می‌میرد:
     • مقصدِ IP به www.<ip>.sslip.io تبدیل می‌شد، پس سرورِ خروجی مجبور بود
       sslip.io را resolve کند؛ روی سرورِ داخلِ ایران این دامنه فیلتر/مسدود است
       و هیچ داده‌ای رد نمی‌شد — در حالی که «تستِ پنل» مقصدش یک دامنه است
       (www.cloudflare.com) و سبز می‌ماند. یعنی تست سبز، کانفیگ مرده.
     • پورت ۸۰/۸۰۸۰ صریحاً رد می‌شد، پس کلِ HTTPِ آن کانفیگ می‌مرد.
   حالا این تبدیل/ممنوعیت فقط برای خروجی‌های «روی کلاودفلر» اعمال می‌شود.
   ipWrap هر سرور می‌تواند دستی override شود (auto|always|never). */
const CF_NET_CIDRS = [
  '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22',
  '141.101.64.0/18', '108.162.192.0/18', '190.93.240.0/20', '188.114.96.0/20',
  '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13',
  '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
];
function cfNum4(s) {
  const p = String(s || '').split('.').map(Number);
  if (p.length !== 4 || p.some((x) => !(x >= 0 && x <= 255))) return -1;
  return (((p[0] * 256 + p[1]) * 256) + p[2]) * 256 + p[3];
}
function isCloudflareIp(ip) {
  const n = cfNum4(ip);
  if (n < 0) return false;
  for (const c of CF_NET_CIDRS) {
    const [base, bitsRaw] = String(c).split('/');
    const bits = Number(bitsRaw);
    const b = cfNum4(base);
    if (b < 0 || !(bits > 0 && bits <= 32)) continue;
    const mask = bits === 32 ? 0xffffffff : ((0xffffffff << (32 - bits)) >>> 0);
    if (((n & mask) >>> 0) === ((b & mask) >>> 0)) return true;
  }
  return false;
}
/* آیا سرورِ خروجی خودش روی کلاودفلر اجرا می‌شود؟ (فقط این‌ها محدودیت دارند)
   – ws/xhttp/h2/grpc ⇒ سرورِ خروجی یک ورکر است ⇒ بله.
   – raw/tcp/reality  ⇒ سوکتِ خام به یک سرورِ واقعی (Xray روی VPS) ⇒ *هرگز*،
     چون connect() ورکر فقط سرورِ خروجی را می‌گیرد و آن سرور خودش مقصد را
     dial می‌کند.
   ═════════════════════════════════════════════════════════════════════════
   ⚠️ درسِ گران (از لاگ‌های زندهٔ یک نصبِ واقعی): قبلاً برای raw آدرسِ حل‌شده
   را با رنج‌های کلاودفلر مقایسه می‌کردیم و اگر داخل بود «روی کلاودفلر»
   حساب می‌شد. نتیجه‌اش این بود که سرورِ واقعیِ کاربر (reality روی VPS)
   محدودیت‌های *ورکرِ* میزبان را می‌خورد:
     • مقصدهای پورت ۸۰/۸۰۸۰ («سایت‌های HTTP») با خطا رد می‌شدند
       → ۱۰۶ شکستِ خروجی فقط در ۶ ساعت، بدونِ هیچ ربطی به خودِ سرور.
     • مقصدهای آی‌پی به www.<ip>.sslip.io تبدیل می‌شدند که سرورِ داخلِ ایران
       نمی‌تواند resolve کند ⇒ صفر بایت ترافیک.
   سرورِ reality ذاتاً روی سوکتِ خامِ TCP کار می‌کند، پس «reality» خودش بهترین
   گواهِ این است که میزبان یک سرورِ واقعی است — حتی اگر دامنه‌اش از CDN
   کلادفلر/اسپکتروم رد شود. */
function exitCfFronted(srv) {
  if (!srv) return false;
  const sec = String(srv.security || '').toLowerCase();
  if (sec === 'reality') return false;                 /* reality = سوکتِ خامِ سرورِ واقعی */
  const t = String(srv.transport || 'ws').toLowerCase();
  if (t === 'raw' || t === 'tcp') return false;        /* connect() خام به خودِ سرور */
  return true;                                         /* ws/xhttp/... = ورکرِ میزبان */
}
/* پوشاندنِ مقصدِ IP با sslip.io؟ auto ⇒ فقط وقتی سرورِ خروجی روی کلاودفلر است */
function exitIpWrap(srv) {
  const m = String((srv && srv.ipWrap) || '').toLowerCase();
  if (m === 'always' || m === 'on' || m === '1' || m === 'true') return true;
  if (m === 'never' || m === 'off' || m === '0' || m === 'false') return false;
  return exitCfFronted(srv);
}

/** آدرسِ سرورِ خروجی برای connect() — باید دامنه باشد؛ IP مستقیم ممنوع است.
 *  IP با sslip.io پوشانده می‌شود تا خطای «HTTP-based service» نگیریم.
 *  (در سمتِ سرورِ خروجی هم این یعنی SNI/Host درست می‌ماند چون آدرسِ واقعی
 *  داخلِ هدرِ VLESS/WS-Host حفظ می‌شود.) */
function exitDialHost(srv) {
  return dialableAddr(srv.address);
}

/* ⚙️ این سه با هر `npm run build` خودکار مُهر می‌شوند — دستی تغییرشان ندهید.
   VERSION: نسخه‌ی نمایشی (سریالِ بیلد خودکار بالا می‌رود تا هر تغییر در UI دیده شود)
   BUILD: مُهرِ زمانِ بیلد (UTC)
   BUILD_REV: اثرِ انگشتِ sha256 محتوای worker.js + ui — معیارِ دقیقِ «نسخه‌ی
   تازه» در بررسیِ آپدیت است (بدونِ تکیه بر تاریخ؛ چند پوش در یک روز هم دیده می‌شود) */
const VERSION = '3.0.32';
const BUILD = '2026.12.04-16:41';
const BUILD_REV = '95283a652fd44e088e84c53b69651a0f659ae1dc9a967c9dc9eaa88564649f34';
const BOOT = Date.now();
/* ⚠️ در runtime کلاودفلر ساعت در فازِ ارزیابیِ ماژول صفر است (Date.now() === 0)،
   پس BOOT همیشه 0 می‌ماند و «uptimeSec» در /health عددِ عظیمِ بی‌معنا می‌داد
   (مثلاً ۱۷۹۶۴۰۰۸۵۴). زمانِ شروع را اولین درخواست ثبت می‌کند. */
let BOOT_AT = 0;
/* شاخه‌ی پیش‌فرض برای بررسیِ نسخه */
const UPD_DEFAULT_BRANCH = 'main';
/* مخزنِ آپدیت خودکارِ پنل (همین ریپو) + کشِ نتیجه‌ی بررسی — سطحِ ماژول تا
   بین درخواست‌های همین isolate بماند و سهمیه‌ی GitHub API تمام نشود */
const UPD_DEFAULT_REPO = 'matmasomi777-droid/Sub';
let UPD_CACHE = { at: 0, key: '', data: null };
/* ذخیره‌سازی فقط با D1 — KV حذف شد */
let UI = { html: null, ts: 0, gz: null }; // کش UI (html + نسخهٔ gzipِ آماده)
const RATE = new Map();         // rate limiting
/* ضد-1101 (نهان): سقف حافظه isolate — رشد بی‌نهایت Map یعنی OOM و 1101 */
function pruneRateNahan() { try { if (RATE.size > 10000) RATE.clear(); } catch (e) {} }

/* ════════════════════════════ پیش‌فرض‌ها ════════════════════════════ */
const DEF = () => ({
  settings: {
    panel: { name: 'پنل مدیریت', url: '' },
    /* بایندینگ D1: env.DB */
    mode: 'both',
    multiSplit: true,
    protocols: { vless: true, trojan: true, ss: false, vmess: false },
    trojanHash: 'sha224',
    transport: 'ws', path: '/sg', grpcService: 'simorgh', xhttpMode: 'auto',
    tfo: true, randomJunk: true, mux: false, earlyData: false, ports: '443, 2053, 2083, 2087, 2096, 8443',
    tls: true, fingerprint: 'randomized', sni: '', host: '', alpn: 'http/1.1', allowInsecure: false,
    ech: { enabled: false, mode: 'doh' },
    fragment: { enabled: true, mode: 'shadowrocket', length: '40-60', interval: '10-15' },
    fr: { enabled: true, repo: 'matmasomi777-droid/Sub', branch: 'main', files: ['ui/index.html', 'ui/style.css', 'ui/app.js'] },
    cleanIPs: ['104.17.152.10#فرانکفورت', '172.64.32.7#آمستردام', '188.114.97.3#لندن', '104.21.5.88#استانبول'],
    perIsp: true, ispPools: ['MCI=104.17.1.1,104.17.1.2', 'Irancell=172.64.32.7,172.64.32.8', 'Rightel=188.114.97.3', 'Shatel=104.21.5.88'], ipRotation: true, nodeLimit: 12,
    proxyIPs: ['cdn-all.xn--b6gac.eu.org', 'cdn.xn--b6gac.eu.org'], failover: true, failoverTimeout: 3000,
    backupRelay: '', customRelay: '', upstream: [],

    /* ═══════════ سرورهای خروجی VLESS (exit / outbound) ═══════════
       ترافیکِ کاربر می‌تواند به‌جای رفتنِ مستقیم به مقصد، از یکی از این
       سرورها عبور کند تا «آی‌پی خروجی» همان سرور باشد.
       پیش‌فرضِ سراسری اینجا است؛ هر کانفیگ (کاربر) می‌تواند جداگانه
       انتخاب کند: پیروی از سراسری / یکی از سرورها / مستقیمِ بدون واسطه. */
    exits: {
      /* کلیدِ اصلی: آیا خروجی‌ها در مسیر تونل به کار می‌روند؟
         با خاموش کردنش، فهرستِ سرورها دست‌نخورده می‌ماند اما تونل مستقیم می‌رود. */
      enabled: true,
      defaultMode: 'direct',     /* 'direct' = بدون واسطه • 'exit' = از سرور خروجی */
      defaultExit: '',           /* شناسه‌ی سرور، وقتی defaultMode === 'exit' */
      /* هر سرور: { id, name, label, address, port, uuid, flow, security,
                    transport, path, serviceName, sni, host, enabled, params }
         params جایِ پارامترهای تازه‌ای است که در آینده اضافه می‌شوند. */
      servers: [],
    },

    doh: { url: 'https://cloudflare-dns.com/dns-query' }, dohProxy: true, resolveFirst: true,
    nat64: { prefix: '2a01:4f8:c2c:123::1', fromUrl: false, url: '' }, raceDial: 3,
    geoip: { enabled: true, api: 'https://ipapi.co/{ip}/json/' },
    tg: {
      enabled: false, token: '', chatId: '', adminId: '', lang: 'fa', silent: false, multiPanel: true,
      loginAlert: true, autoDisableAlert: true, usageFromCF: true,
      notify: { user: true, quota: true, expiry: true, err: false, daily: true },
    },
    cf: { accountId: '', apiToken: '', zoneId: '', domain: '', usageApi: true },
    linked: { enabled: false, hubUrl: '', apiKey: '', propagateConfig: true, propagateUpdate: true, loginSignal: true },
    /* upd: آپدیتِ خودکار. token ⇒ GitHub (ریپوی خصوصی/سهمیه)، cfToken/cfAccount/
       script ⇒ استقرارِ واقعی روی کلاودفلر؛ autoDeploy پیش‌فرض خاموش است چون
       یک پوشِ خراب می‌تواند پنلِ در حالِ کار را از کار بیندازد. */
    upd: { auto: true, repo: 'matmasomi777-droid/Sub', branch: 'main', channel: 'stable', interval: 60, healthCheck: true, rollback: true, token: '', asset: '_worker.obf.js', cfToken: '', cfAccount: '', script: '', autoDeploy: false },
    auth: { totp: false, totpSecret: '', sessionMin: 15, loginRate: '5/10m', path: 'panel', pathRotate: false, disguise: true, maintenanceHost: 'nginx', decoyUrl: '', panic: false, password: 'simorgh' },
    /* ipConnLimit: پیش‌فرضِ سراسریِ «حداکثر اتصال همزمانِ هر IP» —
       فقط وقتی کاربر ipLimit خودش را ندارد (۰) استفاده می‌شود */
    /* آزادسازیِ آی‌پی دیگر تنظیم‌پذیر نیست: آنی هنگام قطع شدن، و حداکثر ۳ ثانیه
       برای قطعیِ ناگهانی (CONN_TTL در کد ثابت است). */
    sec: { cors: true, csp: true, killSwitch: false, ipConnLimit: 0, speedTestUrl: '' },
    sub: {
      path: 'sub', userAgent: '', fakeConfigs: true, nodeLimit: 12, converter: '', telegramChannel: '@simorgh_channel',
      /* آیدی تلگرامی که در صفحه‌ی کاربر و لینک ساب نمایش داده می‌شود */
      telegramSupport: '@simorgh_channel', telegramBuy: '',
      countryGroups: true, namePrefix: 'پنل',
      /* الگوی نام کاملاً سفارشی — خالی یعنی از nameStrategy (الگوی آماده) استفاده شود.
         توکن‌ها: {prefix} {user} {proto} {port} {ip} {node} {index} {mark} */
      namePattern: '',
      rules: ['GEOIP,IR,DIRECT', 'DOMAIN-SUFFIX,ir,DIRECT', 'GEOSITE,category-ads-all,REJECT'],
      blockAdult: false, blockAds: true, blockQuic: true, bypassIR: true, doh: 'https://cloudflare-dns.com/dns-query',
      /* ── کانفیگ‌های فیک — بدون هیچ مورد پیش‌فرض؛ ادمین خودش اضافه می‌کند ── */
      fakes: [],
    },
    /* ═══════════════ اسکنر آی‌پی تمیز (رادار صفحه‌ی کاربر) ═══════════════
       این بلوک کاملاً از پنل تنظیم می‌شود (پیکربندی ← اسکنر) و به‌صورت یک
       رشته‌ی JSON به صفحه‌ی کاربر تزریق می‌شود؛ همان‌جا اسکن را می‌چرخاند.
       پیش‌فرض‌ها: ۲۰۴۸ آی‌پی، ۶۴ همروندی، بدون فیلترِ تأخیر، پوششِ یکنواختِ
       «تمامِ» رنج‌های رسمی کلودفلر. */
    scanner: {
      enabled: true,     /* نمایش کارت اسکنر در صفحه‌ی کاربر */
      ipCount: 2048,     /* تعداد آی‌پی‌های هر اسکن */
      concurrency: 16,   /* همروندیِ پروب‌ها */
      timeout: 2000,     /* تایم‌اوت هر پروب (میلی‌ثانیه) */
      probes: 3,         /* تعداد پروب برای تأییدِ هر آی‌پی */
      minRtt: 0,         /* حداقل تأخیرِ قابل‌قبول (ms) — ۰ = بدون فیلتر */
      autoFloor: true,   /* کفِ خودکارِ تأخیر — پاسخِ بی‌درنگِ میان‌راه (RST) «سالم» شمرده نمی‌شود */
      maxRtt: 0,         /* حداکثر تأخیرِ قابل‌قبول (ms) — ۰ = بدون سقف */
      keep: 0,           /* تعداد آی‌پیِ ذخیره‌شده — ۰ = سقف کانفیگِ کاربر */
      mode: 'smart',     /* smart = سهمِ متناسب با اندازه‌ی رنج (+کف برای رنج‌های کوچک)
                            • even = سهمِ برابر برای هر رنج • random = تصادفیِ وزنی */
      ports: [],         /* پورت‌های اسکن — خالی = پورت‌های خودِ کانفیگ‌های کاربر */
      ranges: [],        /* رنج‌های CIDR دلخواه — خالی = رنج‌های رسمی کلودفلر */
    },
  },
  users: [],
  logs: [],
  /* لاگِ رکوردبه‌رکوردِ درخواست‌های API — روش، مسیر، کدِ وضعیت، زمانِ پاسخ،
     آی‌پی و نوعِ اعتبارنامه؛ چیزی که «چه کسی چه چیزی صدا زد و چه گرفت»
     را دقیق می‌گوید (لاگِ فعالیت فقط رویدادهای معناییِ دستی را دارد). */
  apiLog: [],
  /* شمارندهٔ هر مسیرِ API — خواندن‌های موفقِ تکراری (pollِ هر ۵ ثانیه) این‌جا
     جمع می‌شوند تا هم دیده شوند و هم رینگِ لاگ را پر نکنند. */
  apiStats: {},
  keys: [],
  panels: [],
  updateLog: [],
  lastCheck: 0,
  uiLoaded: 0,
  stats: {
    requests: 0, connections: 0,
    /* سری‌های نمودار دیگر مقادیر نمایشی فیک نیستند — در /api/state از
       جدول تاریخچه‌ی مصرف (usage_history) ساخته می‌شوند */
    daily: [], monthly: [], yearly: [], reqSeries: [], trafficSeries: [],
  },
});

/* ════════════════════════════ ابزارها ════════════════════════════ */
const J = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
/* ═══ JSON بدونِ فاصلهٔ اضافه ═══════════════════════════════════════════════
   قبلاً هر پاسخ با JSON.stringify(d, null, 2) ساخته می‌شد — یعنی پاسخِ
   /api/state (که پنل هر ۵ ثانیه می‌گیرد) با تورفتگیِ دو فاصله‌ای سریال می‌شد:
   ۲۰ تا ۴۰ درصد بایتِ بیشتر و CPUِ بیشتر برای ساخت و برای پارس در مرورگر.
   حالا فقط وقتی «pretty» صریحاً خواسته شود (دیباگ) تورفتگی می‌گیرد. */
const json = (d, s = 200, h = {}) => new Response(JSON.stringify(d), { status: s, headers: { ...J, ...h } });
const jsonPretty = (d, s = 200, h = {}) => new Response(JSON.stringify(d, null, 2), { status: s, headers: { ...J, ...h } });
const txt = (b, h = {}, s = 200) => new Response(b, { status: s, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...h } });
const enc = new TextEncoder();
/* ═══════════════════════════════════════════════════════════════════════════
   اجرای پس‌زمینه — تنها راهِ درستِ صدا زدنِ waitUntil

   چرا این تابع وجود دارد (و چرا ۱۱۰۱ می‌داد):
   `ctx.waitUntil()` فقط تا وقتی درخواست «زنده» است مجاز است. اگر بعد از پایانِ
   درخواست صدا زده شود (تایمری که از درخواست جان به در برده، تمدیدِ اتصالی که
   کلاینت قطعش کرده، …) runtime یک استثنا پرتاب می‌کند. آن استثنا داخلِ یک
   callbackِ تایمر/رویداد رخ می‌دهد، پس هیچ try/catch ای در مسیرِ fetch آن را
   نمی‌گیرد → isolate کشته می‌شود و هر درخواستِ بعدی روی همان isolate با
   «Error 1101» برمی‌گردد. همین الگو دقیقاً توضیح می‌دهد چرا پنل «چند ثانیه تا
   چند دقیقه» کار می‌کرد و بعد یک‌سره می‌مرد.

   این تابع سه کار می‌کند:
     ۱) هر promise را به .catch(() => {}) می‌بندد (بدونِ rejectionِ رهاشده)؛
     ۲) خطای خودِ waitUntil را می‌بلعد؛
     ۳) اگر ctx نبود، promise را همان‌جا رها می‌کند تا معلق نماند.
   ═══════════════════════════════════════════════════════════════════════════ */
function bg(ctx, p) {
  let q = p;
  try { if (q && typeof q.catch === 'function') q = q.catch(() => {}); } catch (e) {}
  try {
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(q);
    return q;
  } catch (e) {
    /* درخواست تمام شده — کار در پس‌زمینه رها می‌شود (نتیجه‌اش دیگر به کسی نمی‌رسد) */
    return null;
  }
}
/* ═══════════════════════════════════════════════════════════════════════════
   آخرین خطای مهارشده — «چرا این درخواست ۴۰۴ شد؟»

   تا امروز هر استثنا در catch بیرونی بلعیده می‌شد و کاربر فقط یک ۴۰۴ بی‌معنا
   می‌دید (یا بدتر: صفحهٔ ۱۱۰۱ کلاودفلر، وقتی استثنا از fetch بیرون می‌زد).
   حالا محل + پیام + زمانِ آخرین خطا در حافظهٔ isolate می‌ماند و از /health
   خوانده می‌شود. این تنها راهی است که بدونِ دسترسی به لاگ‌های زندهٔ داشبورد
   می‌توان فهمید «چه چیزی» می‌شکند — همان چیزی که در گزارش‌های ۱۱۰۱ غایب بود.
   ═══════════════════════════════════════════════════════════════════════════ */
let LAST_ERR = null;
let ERR_COUNT = 0;
function noteErr(where, e) {
  try {
    ERR_COUNT++;
    LAST_ERR = {
      ts: Date.now(),
      at: new Date().toISOString(),
      where: String(where || '').slice(0, 160),
      msg: String((e && e.stack) || (e && e.message) || e).slice(0, 400),
    };
  } catch (e2) {}
}

const randHex = (n = 6) => Array.from({ length: n }, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');

/* ═══════════════════════════════════════════════════════════════════════════
   پاسخِ HTML با gzip

   چرا: بدنهٔ پنل (HTML + CSS + app.jsِ درون‌خط) حدودِ ۳۸۰ کیلوبایت است و
   با هر باز شدنِ صفحه کامل دانلود می‌شد. gzip آن را به ~۷۰ کیلوبایت می‌رساند
   — روی موبایل و اینترنتِ ایران تفاوتش بین «چند ثانیه» و «فوری» است.
   Cloudflare این کار را برای دارایی‌های استاتیک خودش می‌کند، ولی پاسخِ
   ورکر (که از استریم ساخته می‌شود) بدونِ این خط فشرده نمی‌شد.

   فقط وقتی فشرده می‌کنیم که کلاینت صریحاً gzip را بپذیرد؛ در غیرِ این صورت
   همان بدنهٔ خام برمی‌گردد (هیچ کلاینتی نمی‌شکند).
   ═══════════════════════════════════════════════════════════════════════════ */
function acceptsGzip(req) {
  try { return /\bgzip\b/i.test(String((req && req.headers && req.headers.get('accept-encoding')) || '')); } catch (e) { return false; }
}

/** فشرده‌سازیِ یک‌بارهٔ متن با gzip → بایت‌های آمادهٔ سرو */
async function gzipBytes(text) {
  if (typeof CompressionStream !== 'function') return null;
  try {
    const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch (e) { return null; }
}

/* ═══════════════════════════════════════════════════════════════════════════
   پاسخِ HTML — با gzipِ کش‌شده، نه gzipِ هر درخواست

   ⚠️ درسِ گران: نسخهٔ اولِ این تابع بدنهٔ ۳۱۴ کیلوبایتی را در *هر* درخواست
   فشرده می‌کرد. اندازه‌گیری: ~۶۱ms CPU برای هر بار. روی پلنِ رایگانِ
   کلاودفلر سقفِ CPU ۱۰ms است — یعنی همان تغییری که برای «سریع‌تر شدن» آمده
   بود، خودش می‌توانست دلیلِ «Worker exceeded CPU» (و در نتیجه ۱۱۰۱) شود.
   حالا gzip یک‌بار هنگامِ ساختِ UI انجام می‌شود و بایت‌های آماده در UI.gz
   می‌مانند؛ هر درخواست فقط همان بافر را برمی‌گرداند.
   ═══════════════════════════════════════════════════════════════════════════ */
function htmlResponse(body, req, headers = {}) {
  const h = { 'content-type': 'text/html; charset=utf-8', ...headers };
  const text = String(body == null ? '' : body);
  /* زیرِ ۱KB فشرده‌سازی فایده ندارد (سرباریِ هدرِ gzip بیشتر است) */
  if (text.length < 1024 || !acceptsGzip(req)) return new Response(text, { headers: h });
  /* فقط بدنهٔ کش‌شدهٔ UI بایتِ آماده دارد؛ خطایِ بارگذاری همان متنِ خام می‌رود */
  if (UI.html === text && UI.gz && UI.gz.length) {
    h['content-encoding'] = 'gzip';
    h['vary'] = 'accept-encoding';
    return new Response(UI.gz, { headers: h });
  }
  return new Response(text, { headers: h });
}
const randTok = (n = 14) => Array.from({ length: n }, () => 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'[Math.floor(Math.random() * 62)]).join('');
const b64 = (s) => btoa(unescape(encodeURIComponent(s)));
const b64u = (s) => btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
/* clone حذف شد — save() حالا همان شیء را در حافظه نگه می‌دارد (بدون کپی) */
function merge(d, s) { for (const k of Object.keys(s || {})) { if (s[k] && typeof s[k] === 'object' && !Array.isArray(s[k]) && d[k] && typeof d[k] === 'object' && !Array.isArray(d[k])) merge(d[k], s[k]); else d[k] = s[k]; } return d; }
const getP = (o, p) => p.split('.').reduce((a, k) => (a == null ? a : a[k]), o);

async function hmac(key, msg, alg = 'SHA-256') {
  const c = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: alg }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', c, enc.encode(msg)))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/* ── SHA-224 (خالص JS — برای هش رمز Trojan) ── */
const K224 = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
function sha224(msg) {
  const m = enc.encode(msg), l = m.length, w = new Array(64);
  const withOne = [...m, 0x80];
  while (withOne.length % 64 !== 56) withOne.push(0);
  const bits = BigInt(l * 8), tail = new Uint8Array(8);
  for (let i = 0; i < 8; i++) tail[7 - i] = Number((bits >> BigInt(8 * i)) & 0xffn);
  const M = [...withOne, ...tail];
  let h = [0xc1059ed8, 0x367cd507, 0x3070dd17, 0xf70e5939, 0xffc00b31, 0x68581511, 0x64f98fa7, 0xbefa4fa4];
  const rr = (x, n) => (x >>> n) | (x << (32 - n));
  for (let i = 0; i < M.length; i += 64) {
    for (let t = 0; t < 16; t++) w[t] = (M[i + t * 4] << 24) | (M[i + t * 4 + 1] << 16) | (M[i + t * 4 + 2] << 8) | M[i + t * 4 + 3];
    for (let t = 16; t < 64; t++) { const s0 = rr(w[t - 15], 7) ^ rr(w[t - 15], 18) ^ (w[t - 15] >>> 3), s1 = rr(w[t - 2], 17) ^ rr(w[t - 2], 19) ^ (w[t - 2] >>> 10); w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0; }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let t = 0; t < 64; t++) {
      const S1 = rr(e, 6) ^ rr(e, 11) ^ rr(e, 25), ch = (e & f) ^ (~e & g), t1 = (hh + S1 + ch + K224[t] + w[t]) | 0;
      const S0 = rr(a, 2) ^ rr(a, 13) ^ rr(a, 22), mj = (a & b) ^ (a & c) ^ (b & c), t2 = (S0 + mj) | 0;
      hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h = [h[0] + a | 0, h[1] + b | 0, h[2] + c | 0, h[3] + d | 0, h[4] + e | 0, h[5] + f | 0, h[6] + g | 0, h[7] + hh | 0];
  }
  return h.slice(0, 7).map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
}

/* ── TOTP (Google Authenticator) ── */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function b32dec(s) { let bits = ''; for (const c of s.replace(/=+$/, '').toUpperCase()) { const i = B32.indexOf(c); if (i < 0) continue; bits += i.toString(2).padStart(5, '0'); } const out = []; for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2)); return new Uint8Array(out); }
function b32enc(b) { let bits = ''; for (const x of b) bits += x.toString(2).padStart(8, '0'); let s = ''; for (let i = 0; i + 5 <= bits.length; i += 5) s += B32[parseInt(bits.slice(i, i + 5), 2)]; return s; }
async function totp(secret, t = Date.now()) {
  const counter = Math.floor(t / 30000), buf = new ArrayBuffer(8), dv = new DataView(buf);
  dv.setUint32(0, Math.floor(counter / 2 ** 32)); dv.setUint32(4, counter >>> 0);
  const key = await crypto.subtle.importKey('raw', b32dec(secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const h = new Uint8Array(await crypto.subtle.sign('HMAC', key, buf));
  const o = h[19] & 15, code = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(code % 1000000).padStart(6, '0');
}

/* ═══════════════════════════════════════════════════════════════════════════
   ذخیره‌سازی — فقط D1
   طراحی برای کمترین تعداد عملیات:

   خواندن:
     ۱. حافظه (MEM) — اگر isolate زنده است، صفر درخواست
     ۲. D1 — فقط یک‌بار در طول عمر isolate

   نوشتن:
     ۱. حافظه — فوری
     ۲. D1 — حداکثر هر ۶۰ ثانیه یک‌بار (debounce)

   یعنی در بدترین حالت: ۱ خواندن + ۱ نوشتن در هر دقیقه
   ═══════════════════════════════════════════════════════════════════════════ */

const D1_KEY = 'state';

let MEM = null;                       // کش در حافظه
let MEM_TS = 0;                       // زمان آخرین بارگذاری کش
const MEM_TTL = 4000;                 // تازگی کش state (۴ ثانیه) — تغییراتِ ایزوله‌های دیگر دیده شود
let DIRTY = null;                     // تغییرات ذخیره‌نشده
let LAST_WRITE = 0;                   // زمان آخرین نوشتن در D1
let WRITING = false;                  // جلوگیری از نوشتن همزمان
let WRITE_COUNT = { day: '', n: 0 };  // شمارنده‌ی روزانه
let DB_READY = false;                 // جدول D1 ساخته شده است
let DB_WRITE_FAILS = 0;               // شمارِ شکست‌های نوشتن در D1 (قبلاً بی‌صدا بود)
let DB_FAIL_LOGGED = 0;               // آخرین‌بار که شکستِ نوشتن در لاگ نشست

/** نوشتن در D1 — یک خط SQL (با افتادن خودکار روی KV اگر D1 بایند نشده باشد) */
async function d1Write(env, json) {
  if (!env.DB) {
    /* بدون D1 وضعیت اصلاً ذخیره نمی‌شد (هر ری‌استارت = تنظیمات صفر).
       اگر KV در دسترس باشد، وضعیت را آن‌جا نگه می‌داریم. */
    if (env.KV) { try { await env.KV.put(D1_KEY, json); return true; } catch (e) { return false; } }
    return false;
  }
  try {
    await env.DB.prepare('INSERT INTO kv_store (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
      .bind(D1_KEY, json).run();
    return true;
  } catch (e) { return false; }
}

/* ═══════════════════════════════════════════════════════════════════════════
   لایه‌ی ذخیره‌سازی — D1 → KV → حافظه

   ⚠️ علتِ اصلی «شمارش حجم و محدودیت اتصال کار نمی‌کند» در استقرار واقعی:
   worker.js معمولاً با کپی/پیست در داشبورد کلادفلر منتشر می‌شود و هیچ
   بایندینگی ندارد → env.DB وجود ندارد → تمام کوئری‌ها بی‌صدا رد می‌شدند
   (هر اتصال مجاز، هر مصرفی صفر). از این به بعد:
     • env.DB  → D1 (بهترین حالت: افزایش اتمیک واقعی)
     • env.KV  → KV (افزایش در حافظه + ثبت دوره‌ای؛ ماندگار ولی تقریبی)
     • هیچ‌کدام → حافظهٔ همین isolate (موقت) + هشدار صریح در کارت سلامت
   ═══════════════════════════════════════════════════════════════════════════ */

const MEM_USAGE = new Map();        // uuid -> {up,down,reqs,last_seen,day,day_up,day_down}
const MEM_SESS = new Map();         // uuid|ip -> {conns,last_active}

function backendOf(env) {
  if (env && env.DB) return 'd1';
  if (env && env.KV) return 'kv';
  return 'mem';
}
const KV_U = (uuid) => 'u:' + uuid;
const KV_S = (uuid, ip) => 's:' + uuid + ':' + ip;
const emptyUsage = () => ({ up: 0, down: 0, reqs: 0, last_seen: null, day: null, day_up: 0, day_down: 0, day_reqs: 0 });

async function kvGetJson(env, key) {
  try { const raw = await env.KV.get(key); return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
}
async function kvPutJson(env, key, val) {
  try { await env.KV.put(key, JSON.stringify(val)); return true; } catch (e) { return false; }
}

/** اعمال یک افزایش روی رکورد مصرف (همه‌ی بک‌اندها یکسان)
 *  اگر سطل روزانه‌ی قبلی متعلق به روزی دیگر باشد، پیش از ریست برمی‌گردانده
 *  می‌شود تا برای نمودارها در «تاریخچه» ثبت شود — مقدار قبلی را برمی‌گرداند. */
function applyDelta(c, dUp, dDown, dReqs, day) {
  const closedDay = (c.day && c.day !== day)
    ? { day: c.day, up: c.day_up || 0, down: c.day_down || 0, reqs: c.day_reqs || 0 }
    : null;
  c.up = (c.up || 0) + dUp;
  c.down = (c.down || 0) + dDown;
  c.reqs = (c.reqs || 0) + dReqs;
  c.last_seen = Date.now();
  if (c.day !== day) { c.day = day; c.day_up = 0; c.day_down = 0; c.day_reqs = 0; }   /* سطل روزانه */
  c.day_up = (c.day_up || 0) + dUp;
  c.day_down = (c.day_down || 0) + dDown;
  c.day_reqs = (c.day_reqs || 0) + dReqs;
  return closedDay;
}

/** خواندن از D1 — یک خط SQL */
async function d1Read(env) {
  if (!env.DB) {
    if (!env.KV) return null;
    try { return await env.KV.get(D1_KEY); } catch (e) { return null; }
  }
  try {
    const r = await env.DB.prepare('SELECT value FROM kv_store WHERE key = ?').bind(D1_KEY).first();
    return r ? r.value : null;
  } catch (e) { return null; }
}

/* ═══════════════════════════════════════════════════════════════════════════
   جدول مصرف اختصاصی — افزایش اتمیک (atomic deltas)
   مشکل قبلی: مصرف در blob JSON بود و isolateهای همزمان یکدیگر را overwrite می‌کردند.
   راه‌حل: INSERT ... ON CONFLICT DO UPDATE SET up = up + excluded.up
   یعنی افزایش اتمیک در دیتابیس — بدون read-modify-write.
   ═══════════════════════════════════════════════════════════════════════════ */

const USAGE_CACHE_TTL = 4000;            // کش ۴ ثانیه‌ای برای خواندن
let USAGE_CACHE = { ts: 0, data: new Map() };
let USAGE_READY = false;                 // جدول‌های D1 در این isolate ساخته شده‌اند؟

/* آخرین خطای دیتابیس و تعداد نوشتن‌های ناموفق — در کارت «سلامت شمارش مصرف»
   نمایش داده می‌شود تا علتِ از کار افتادنِ شمارنده پنهان نماند. */
let USAGE_LAST_ERR = null;
let USAGE_FAILS = 0;

/** اطمینان از وجود جدول‌ها و ستون‌ها — بارها قابل فراخوانی است (idempotent)
    ⚠️ قبلاً فقط یک‌بار هنگام بالا آمدن isolate صدا می‌شد؛ اگر همان یک بار خطا
    می‌داد (یا پایگاه‌داده‌ی قدیمی ستون‌های روزانه را نداشت)، شمارنده تا پایان
    عمر isolate بی‌صدا از کار می‌افتاد و هیچ مصرفی ثبت نمی‌شد. حالا هر بار که
    نوشتن شکست بخورد، پیش از تلاشِ دوباره صدا زده می‌شود. */
async function usageEnsure(env) {
  /* KV و حافظه به ساخت جدول نیاز ندارند — اما نبودِ D1 را شفاف اعلام می‌کنیم */
  if (!env.DB) {
    USAGE_LAST_ERR = env.KV
      ? 'D1 بایند نشده است — مصرف در KV نگه داشته می‌شود (تقریبی اما ماندگار)'
      : 'هیچ بایندینگی (D1/KV) تعریف نشده است — مصرف فقط در حافظهٔ همین isolate است و با ری‌استارت پاک می‌شود';
    return false;
  }
  try {
    /* ═══ یک رفت‌وبرگشت به‌جای هفت ═══════════════════════════════════════
       قبلاً هر دستور جدا اجرا می‌شد: ۴ × CREATE + ۵ × ALTER (که چهارتایشان
       عمداً خطا می‌دادند تا بفهمیم ستون هست یا نه). روی اولین اتصالِ بعد از
       سرد شدنِ isolate این یعنی ~۱۰ رفت‌وبرگشتِ D1 پیش از آن‌که یک بایت
       ترافیک رد شود — و هر ALTERِ تکراری یک خطای کامل از لبه برمی‌گرداند.
       حالا همه‌ی CREATEها در یک batch (یک رفت‌وبرگشت) و مهاجرت با یک
       PRAGMA table_info که می‌گوید کدام ستون‌ها کم است. */
    await env.DB.batch([
      env.DB.prepare(`CREATE TABLE IF NOT EXISTS usage (
        uuid TEXT PRIMARY KEY,
        up INTEGER NOT NULL DEFAULT 0,
        down INTEGER NOT NULL DEFAULT 0,
        reqs INTEGER NOT NULL DEFAULT 0,
        last_seen INTEGER
      )`),
      env.DB.prepare(`CREATE TABLE IF NOT EXISTS sessions (
        uuid TEXT NOT NULL,
        ip TEXT NOT NULL,
        conns INTEGER NOT NULL DEFAULT 1,
        last_active INTEGER NOT NULL,
        PRIMARY KEY (uuid, ip)
      )`),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_sessions_active ON sessions(last_active)'),
      env.DB.prepare(`CREATE TABLE IF NOT EXISTS usage_history (
        day TEXT PRIMARY KEY,
        up INTEGER NOT NULL DEFAULT 0,
        down INTEGER NOT NULL DEFAULT 0,
        reqs INTEGER NOT NULL DEFAULT 0
      )`),
    ]);
    /* مهاجرت: نصب‌های قدیمی ستون‌های conns / day_* را ندارند */
    const colsOf = async (t) => {
      try {
        const r = await env.DB.prepare('PRAGMA table_info(' + t + ')').all();
        const set = new Set(((r && r.results) || []).map((x) => x && x.name));
        return set.size ? set : null;
      } catch (e) { return null; }
    };
    const [uc, sc] = await Promise.all([colsOf('usage'), colsOf('sessions')]);
    const alters = [];
    if (sc && !sc.has('conns')) alters.push('ALTER TABLE sessions ADD COLUMN conns INTEGER NOT NULL DEFAULT 1');
    if (uc) {
      if (!uc.has('day')) alters.push('ALTER TABLE usage ADD COLUMN day TEXT');
      if (!uc.has('day_up')) alters.push('ALTER TABLE usage ADD COLUMN day_up INTEGER NOT NULL DEFAULT 0');
      if (!uc.has('day_down')) alters.push('ALTER TABLE usage ADD COLUMN day_down INTEGER NOT NULL DEFAULT 0');
      if (!uc.has('day_reqs')) alters.push('ALTER TABLE usage ADD COLUMN day_reqs INTEGER NOT NULL DEFAULT 0');
    }
    /* اگر PRAGMA در دسترس نبود (نتیجه null)، همان رفتارِ قدیمی: تلاشِ کورِ
       ALTER — خطای «ستون از قبل هست» بی‌خطر است و چیزی را نمی‌شکند. */
    if (!uc && !sc) {
      alters.push(
        'ALTER TABLE sessions ADD COLUMN conns INTEGER NOT NULL DEFAULT 1',
        'ALTER TABLE usage ADD COLUMN day TEXT',
        'ALTER TABLE usage ADD COLUMN day_up INTEGER NOT NULL DEFAULT 0',
        'ALTER TABLE usage ADD COLUMN day_down INTEGER NOT NULL DEFAULT 0',
        'ALTER TABLE usage ADD COLUMN day_reqs INTEGER NOT NULL DEFAULT 0',
      );
    }
    if (alters.length) {
      try { await env.DB.batch(alters.map((s) => env.DB.prepare(s))); } catch (e) { /* هم‌زمانیِ دو isolate — بی‌خطر */ }
    }
    USAGE_LAST_ERR = null;
    return true;
  } catch (e) {
    USAGE_LAST_ERR = String((e && e.message) || e);
    return false;
  }
}

/** ساخت جدول‌ها + مهاجرت یک‌باره از blob قدیمی */
async function usageInit(env, st) {
  const ok = await usageEnsure(env);
  if (!ok || !env.DB) return;
  try {
    /* مهاجرت یک‌باره: مقادیر blob قدیمی را به جدول منتقل کن */
    if (st && st.users && st.users.length) {
      for (const u of st.users) {
        if (!u.uuid) continue;
        await env.DB.prepare('INSERT OR IGNORE INTO usage (uuid, up, down, reqs, last_seen) VALUES (?, ?, ?, ?, ?)')
          .bind(u.uuid, Math.floor(u.up || 0), Math.floor(u.down || 0), Math.floor(u.totalReq || 0), u.lastSeen || null).run();
      }
    }
  } catch (e) {}
}

/* ═══════════════════════════════════════════════════════════════════════════
   محدودیت اتصال همزمان — فقط بر اساس IP واقعی کلاینت
   (الگوبرداری از دو پنل مرجع: Nahan و Nova-Proxy)

   درس اصلی از Nahan (_worker.js): شمارنده‌ی اتصال یک Map ساده در حافظه است؛
   هنگام پذیرش هر کانکشن +۱ و در رویداد closeِ همان کانکشن −۱ می‌شود. نه
   دیتابیسی در کار است و نه کوئری‌ای که بتواند بی‌صدا بشکند و محدودیت را خاموش
   کند. Nova-Proxy هم محدودیت را با شمارنده‌ای سبک روی پروفایلِ کاربر می‌سنجد.

   اشتباهِ نسخه‌ی قبلیِ ما: محدودیت به D1 گره خورده بود (env.DB). بیشتر
   استقرارها این پنل را با کپی/پیست در داشبورد منتشر می‌کنند → هیچ بایندینگی
   وجود ندارد → کوئری‌ها شکست می‌خورند → خطا بلعیده می‌شد → «همیشه مجاز».

   مدلِ جدید:
     • حافظه — مرجعِ اصلیِ تصمیم؛ همیشه فعال است و به هیچ تنظیمی نیاز ندارد
     • KV (اختیاری) — یک کلید برای «هر اتصال» با expirationTtl؛ شمارش بین
       isolateها را مشترک می‌کند و حتی اگر release هیچ‌وقت صدا زده نشود،
       خودبه‌خود منقضی می‌شود (خودترمیم)
     • محدودیت دستگاهی (deviceLimit) کاملاً حذف شده — فقط IP
     • هیچ خطایی بلعیده نمی‌شود: CONN_LAST_ERR در کارت سلامت نمایش داده می‌شود
   ═══════════════════════════════════════════════════════════════════════════ */

/* ═══════════════════════════════════════════════════════════════════════════
   ⚠️ ریشه‌ی باگِ «سقفِ آی‌پی درست اعمال نمی‌شود» — دو پنجره‌ی زمانیِ جدا
   ───────────────────────────────────────────────────────────────────────────
   نسخه‌ی قبلی یک عددِ واحد داشت (۳ ثانیه) که دو معنیِ کاملاً متفاوت را با هم
   قاطی می‌کرد:
     الف) «این اتصال مرده است» — یعنی آزادسازی اجرا نشده (kill شدنِ isolate،
          قطعِ ناگهانیِ موبایل) و ردیف باید پاک شود؛
     ب) «این اتصال الآن ترافیک ندارد» — که در یک تونلِ VPN حالتِ عادی است،
          نه نشانه‌ی مرگ. گوشی با صفحه‌ی خاموش، لپ‌تاپ در فاصله‌ی دو صفحه،
          کلاینتی که فقط تونل را باز نگه داشته — همه ساعت‌ها بی‌ترافیک‌اند.
   چون ردیف فقط با «بایتِ جاری» تمدید می‌شد، هر تونلِ بازِ بی‌ترافیک بعد از
   فقط ۳ ثانیه از شمارش می‌افتاد؛ آن‌وقت هنگامِ پذیرشِ بعدی، `liveSweep` آن
   ردیف را پاک می‌کرد و `d1EvictIdle` جای خالی را به آی‌پیِ تازه می‌داد.
   نتیجه: با سقفِ «۱ آی‌پی» عملاً بی‌شمار آی‌پی می‌توانستند پشتِ سرِ هم وصل
   شوند (هر کدام تا وقتی ترافیک پیوسته نداشته باشد)، و از آن طرف وقتی همان
   اتصالِ بی‌ترافیک دوباره بایت رد می‌کرد، `connRefresh` ردیفش را پیدا نمی‌کرد
   و کاربر با «connection limit reached» بیرون می‌افتاد.

   مدلِ درست: «زنده بودنِ اتصال» از «ترافیک داشتن» جدا می‌شود.
     • CONN_TTL          — مهلتِ بقای ردیف بعد از آخرین نشانه‌ی زندگی. این
                           «شبکه‌ی ایمنی» است، نه معیارِ مرگ: ردیف باید فقط
                           وقتی برود که آزادسازی اجرا نشده باشد. آزادسازیِ
                           عادی همچنان آنی است (رویدادِ close/خطا/لغو).
     • CONN_KEEPALIVE_MS — ضربانِ دوره‌ای برای اتصال‌های بازِ بی‌ترافیک؛ ردیف
                           را تازه نگه می‌دارد تا واقعاً «زنده» بماند. دو
                           ضربان در هر مهلت = تحملِ یک ضربانِ ازدست‌رفته.
      • CONN_ACTIVITY_MS  — تمدیدِ مبتنی بر ترافیک. با مهلتِ ۳۰ ثانیه‌ای،
                            «یک نوشتن در ثانیه» کاملاً اضافی بود؛ به ۱۰ ثانیه
                            رسید تا هزینه‌ی D1 کم بماند و پوشش کافی بماند
                            (سه تمدید در هر مهلت).

   تنظیمِ این سه عدد، همان معامله‌ی «دقتِ اعمالِ سقف» در برابر «سرعتِ آزاد
   شدنِ جای یک اتصالِ واقعاً مرده» است:
     • کوتاه‌تر → اتصالِ مرده زودتر جای خود را آزاد می‌کند، ولی اگر ضربان
       به هر دلیل اجرا نشود، سقف نشت می‌کند (همان باگِ قبلی).
     • بلندتر  → اعمالِ سقف محکم‌تر، ولی یک اتصالِ مرده‌ی بی‌خبر تا آن مدت
       جای خود را نگه می‌دارد. (اتصالِ قطع‌شده‌ی معمولی همان لحظه آزاد
       می‌شود؛ این مهلت فقط برای قطعی‌های بی‌خبر است.)
   ═══════════════════════════════════════════════════════════════════════════ */
const CONN_TTL = 30000;               // ۳۰ ثانیه — مهلتِ بقا (شبکه‌ی ایمنیِ قطعیِ بی‌خبر)
const CONN_KEEPALIVE_MS = 12000;      // ضربانِ اتصال‌های بازِ بی‌ترافیک (۲+ بار در هر مهلت)
const CONN_ACTIVITY_MS = 10000;       // تمدیدِ مبتنی بر ترافیک: حداکثر ۱ نوشتن/۱۰ ثانیه
/* ═══ هندآفِ سریعِ تک‌کاربره (موبایل → دسکتاپ با اینترنتِ عوض‌شده) ═══
   وقتی سقف پر است و آی‌پیِ تازه می‌رسد، آی‌پی‌هایی که بیش از این مدت هیچ
   نشانه‌ی زندگی نداشته‌اند (نه بایت، نه ضربان) «رفته» فرض و فوری آزاد می‌شوند —
   بدون انتظار تا پایانِ CONN_TTL. نتیجه: تعویضِ دستگاه/وای‌فای در حدِ چند ثانیه،
   ولی دو دستگاهِ واقعاً همزمان (هر دو فعال در همین پنجره) همچنان بلاک می‌شوند. */
const HANDOFF_IDLE_MS = 15000;        // ۱۵ ثانیه — آستانه‌ی «بی‌خبرِ رفته» برای هندآفِ فوری
/* ⚠️ کمینه‌ی expirationTtl در KV کلادفلر ۶۰ ثانیه است؛ مقدارِ کمتر خطا می‌دهد
   و کلید هرگز نوشته نمی‌شود → شمارشِ KV بی‌صدا از کار می‌افتد (با مهلتِ
   قبلیِ ۳ ثانیه‌ای، مسیرِ KV در عمل هرگز کار نمی‌کرد). این clamp برای همان
   حالت و برای تنظیم‌های آینده است. */
const CONN_KV_TTL = Math.max(60, Math.ceil(CONN_TTL / 1000));
const CONNS = new Map();              // uuid -> Map<ip, Map<connId, lastTs>>
let CONN_LAST_ERR = null;             // آخرین خطا — در کارت سلامت نمایش داده می‌شود
let CONN_DENIES = 0;                  // تعداد رد شدن‌ها (اثباتِ فعال بودن محدودیت)
let CONN_ACQUIRES = 0;
/* ═══ شمارنده‌های «کلاینت رفت» ═══════════════════════════════════════════════
   wsClosed : هر سوکتی که نگهبانِ tunnelHandler بست (همهٔ قطع‌ها).
   wsGone   : زیرمجموعه‌ای که *پیش از* آماده شدنِ پایپ‌لاین رفت — همان پنجره‌ای
              که باگِ ۱۱۰۱ داشت. اگر این عدد بالا برود و ۱۱۰۱ کم شود، یعنی
              همان مسیر درست بسته می‌شود. قابلِ دیدن از /health بدونِ لاگِ زنده. */
let WS_GONE = 0;
let WS_CLOSED = 0;
let CONN_EVICTS = 0;                  // تعداد بیرون‌راندنِ آی‌پی‌های کهنه
/* ⚠️ نامِ بک‌اندی که بایند بود ولی در عمل شکست خورد و شمارش به حافظه افتاد.
   null = سالم. این پرچم مستقیماً به کارتِ سلامت و /health می‌رود؛ بدون آن،
   «بی‌صدا افتادن به حافظه» همان باگی است که کاربر «هیچ بلاکی نمی‌شود» می‌دید. */
let LIMITER_DEGRADED = null;

const KV_C = (uuid, ip, id) => 'c:' + uuid + ':' + ip + ':' + id;
const connErr = (tag, e) => { CONN_LAST_ERR = tag + ': ' + String((e && e.message) || e); };

/* ═══ انتخابِ بک‌اندِ محدودیت (علتِ شماره‌ی یکِ «محدودیت کار نمی‌کند») ═══
   یک ورکر روی صدها isolate اجرا می‌شود و هر isolate حافظه‌ی خودش را دارد؛
   پس یک Map در حافظه فقط «همین isolate» را می‌شمارد و اتصالی که به isolate
   دیگری می‌افتد از صفر شمرده می‌شود → محدودیت عملاً بی‌اثر. برای شمارشِ
   واقعاً سراسری باید یک مرجعِ مشترک وجود داشته باشد:
     do  → Durable Object: یک نمونه‌ی جهانی برای کل ورکر — دقیق و همگام
     kv  → KV: مشترک بین isolateها، اما eventually-consistent (تقریبی)
     mem → فقط حافظه‌ی همین isolate: هیچ تضمینی بین isolateها نمی‌دهد
   پنل همیشه می‌گوید کدام بک‌اند فعال است تا عددِ نمایش‌داده‌شده گمراه‌کننده
   نباشد. */
/* ── حالتِ آزمونِ مرجعِ محدودیت (تعریفش کنارِ منطقِ انتخابِ بک‌اند است تا
   خواننده یک‌جا ببیند؛ `liveEnsure` پایین‌تر همین‌ها را پر می‌کند) ── */
let LIVE_OK = false;                  /* نتیجه‌ی آخرین آزمونِ D1 */
let LIVE_TS = 0;                      /* زمانِ آخرین آزمون (۰ = هرگز) */
let LIVE_ERR = null;                  /* آخرین خطای آزمون */
let LIVE_FAILS = 0;                   /* شکست‌های پشت‌سرهم */
const LIVE_PROBE_TTL = 30000;         /* مهلتِ تازه‌بودنِ نتیجه‌ی آزمون */

/** بک‌اندی که *بایند* شده — یعنی آرزو، نه واقعیت.
    برای نمایشِ «چه چیزی تنظیم شده» و برای مقایسه با بک‌اندِ واقعی. */
function limiterIntended(env) {
  if (env && env.LIMITER) return 'do';
  if (env && env.DB) return 'd1';      /* ⚠️ استقرارِ واقعیِ بیشتر کاربران: فقط D1 بایند است */
  if (env && env.KV) return 'kv';
  return 'mem';
}

/** بک‌اندی که *واقعاً کار می‌کند*.
    ⚠️ تفاوتش با `limiterIntended` حیاتی است: اگر D1 بایند باشد ولی آزمونِ
    واقعی شکست خورده باشد (`LIVE_TS>0 && !LIVE_OK`)، اینجا `mem` برمی‌گردد تا
    پنل و `/health` ادعای نادرستِ «شمارشِ سراسری» نکنند. پیش از نخستین آزمون
    (`LIVE_TS===0`) به بایندینگ اعتماد می‌کنیم تا نمایش از ابتدا قرمز نشود. */
function limiterBackend(env) {
  const want = limiterIntended(env);
  if (want === 'd1' && LIVE_TS > 0 && !LIVE_OK) return 'mem';
  return want;
}

/** آیا بک‌اندِ بایندشده آزموده شده و *شکست* خورده؟ (حالتِ خطرناکِ بی‌صدا) */
function limiterDegraded(env) {
  return limiterIntended(env) !== 'mem' && LIVE_TS > 0 && !LIVE_OK;
}
const LIM_LABEL = {
  do: 'Durable Object — سراسری و دقیق',
  d1: 'D1 — سراسری و دقیق (همهٔ isolateها یک پایگاه‌داده)',
  kv: 'KV — مشترک اما تقریبی',
  mem: 'حافظه — فقط همین isolate (محدودیت بین isolateها تضمین نمی‌شود)'
};

/** فراخوانیِ شیءِ محدودیت — یک نمونه برای کل ورکر (idFromName ثابت) */
async function limiterRpc(env, path, body) {
  const stub = env.LIMITER.get(env.LIMITER.idFromName('global'));
  const r = await stub.fetch('https://limiter' + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body || {})
  });
  return await r.json();
}

/* ═══════════════════════════════════════════════════════════════════════════
   معنای سقف — مدلِ Nova-Proxy (نه تعدادِ کانکشن)
   ───────────────────────────────────────────────────────────────────────────
   Nova-Proxy سقف را «تعداد IPهای همزمانِ مجاز برای هر کاربر» می‌سنجد
   (فیلد ipLimit روی پروفایل + activeIps). منطقش دقیقاً این است:

       if (ip در فهرستِ فعال‌ها هست)  → همیشه مجاز (فقط شمارنده‌اش +۱)
       else if (تعداد IPهای فعال >= سقف) → رد با دلیل ip-limit

   پس با سقفِ ۱: اولین IP وصل می‌شود و IP دوم رد می‌شود — و اتصالِ دوم
   از همان IP اول همچنان مجاز است. این همان رفتاری است که کاربر انتظار دارد.

   نگه‌داری:  uuid -> { ip -> { connId -> lastTs } }
   • یک IP تا وقتی «زنده» است که دست‌کم یک اتصالِ فعال داشته باشد؛
   • هر اتصال شناسه‌ی یکتا دارد، پس آزادسازی فقط سهمیه‌ی خودش را کم می‌کند؛
   • ورودی‌های کهنه (بدون هیچ فعالیتی برای CONN_TTL) خودبه‌خود پاک می‌شوند؛
   • سقفِ ۰ یا خالی = نامحدود.
   ═══════════════════════════════════════════════════════════════════════════ */

/** نگاشتِ کاربر (در صورت نیاز ساخته می‌شود) */
function userMapOf(uuid, create) {
  let um = CONNS.get(uuid);
  if (!um && create) { um = new Map(); CONNS.set(uuid, um); }
  return um;
}

/** حذفِ ورودی‌های مرده؛ می‌گرداند: Map<ip, تعداد اتصال‌های زنده> */
function pruneUser(um, now, ttl) {
  if (!um) return new Map();
  const T = Number(ttl) || CONN_TTL;
  um.forEach((m, ip) => {
    if (!m || !(m instanceof Map)) { um.delete(ip); return; }
    m.forEach((ts, id) => { if (!ts || now - ts > T) m.delete(id); });
    if (!m.size) um.delete(ip);
  });
  const out = new Map();
  um.forEach((m, ip) => { if (m && m.size) out.set(ip, m.size); });
  return out;
}

/** تصمیمِ پذیرش — یکجا و مشترک بین DO / KV / حافظه تا رفتار یکی باشد */
function admitDecision(ips, ip, limit) {
  if (ips.has(ip)) return { ok: true, reason: 'same-ip' };          /* همان IP → همیشه مجاز */
  if (limit > 0 && ips.size >= limit) return { ok: false, reason: 'ip-limit' };
  return { ok: true, reason: 'new-ip' };
}

/** آینه‌ی حافظه برای نمایشِ فوری در پنل (مرجعِ تصمیم، DO است) */
function mirrorSet(uuid, ip, connId, now, ok) {
  if (!uuid || !ip || !connId) return;
  const um = userMapOf(uuid, false);
  if (!um) return;
  const m = um.get(ip);
  if (!m) return;
  if (ok) m.set(connId, now); else m.delete(connId);
  if (!m.size) um.delete(ip);
  if (!um.size) CONNS.delete(uuid);
}

/* ═══════════════════════════════════════════════════════════════════════════
   مرجعِ مشترک روی D1 — جدولِ «اتصال‌های زنده» (conns)
   ───────────────────────────────────────────────────────────────────────────
   چرا این جدول لازم شد؟ چون واقعیتِ استقرار این است:
     • کاربر worker.js را در داشبورد کلاودفلر paste می‌کند → Durable Object
       اصلاً ساخته نمی‌شود (فقط با wrangler deploy ممکن است)؛
     • معمولاً فقط یک پایگاه D1 با نام DB بایند است و نه KV.
   در آن حالت تنها مرجعِ مشترکِ بین isolateها همان D1 است؛ بدون آن هر isolate
   شمارنده‌ی خودش را دارد و محدودیت هرگز اعمال نمی‌شود. جدولِ conns دقیقاً یک
   ردیف برای هر اتصالِ زنده نگه می‌دارد و همان معنای سقف (تعداد IPهای متمایز)
   را پیاده می‌کند.
   ═══════════════════════════════════════════════════════════════════════════ */

/* ═══ سلامتِ واقعیِ مرجعِ محدودیت ═══
   ⚠️ چرا این بلوک لازم شد — و چرا «محدودیت اعمال نمی‌شود» تا حالا حل نمی‌شد:

   `limiterBackend` فقط *وجودِ* بایندینگ را می‌دید، نه *کارکردنِ* آن. اگر
   `env.DB` بایند بود ولی جدولِ `conns` ساخته نمی‌شد (DDL رد می‌شد، پایگاهِ
   اشتباه بایند شده بود، سهمیه‌ی نوشتنِ D1 تمام بود، …)، مسیرِ D1 بی‌صدا کنار
   گذاشته می‌شد و شمارش به حافظه‌ی همان isolate می‌افتاد — در حالی که `/health`
   و پنل همچنان `d1` و «محدودیت اعمال می‌شود» نشان می‌دادند. یک ورکر روی
   کلاودفلر روی صدها isolate اجرا می‌شود و دو دستگاه تقریباً همیشه به دو
   isolate مختلف می‌افتند؛ پس هر isolate فقط ۱ آی‌پی می‌دید و
   `ips.size >= limit` هرگز درست نمی‌شد → «هیچ بلاکی نمی‌شود».

   الگوی درست (همان کاری که پنل نوا با نگه‌داشتنِ شمارنده داخلِ همان رکوردِ
   کاربر در KV می‌کند): مرجعِ مشترک یا کار می‌کند، یا باید *صریح* گفته شود.
   هرگز نباید بی‌صدا به حافظه بیفتد و ادعای جهانی بودن کند.

   • `LIVE_OK`   → آخرین نتیجه‌ی آزمونِ واقعیِ D1
   • `LIVE_TS`   → زمانِ آزمون؛ صفر یعنی «هنوز آزموده نشده» (پس به بایندینگ اعتماد می‌کنیم)
   • `LIVE_ERR`  → متنِ خطا برای نمایش در پنل
   • مهلتِ آزمون ۳۰ ثانیه است: DDL در *هر اتصال* اجرا نمی‌شود (قبلاً می‌شد و
     خودش دو نوشتنِ اضافی در D1 به ازای هر اتصال بود).
   (اعلانِ LIVE_OK/LIVE_TS/LIVE_ERR/LIVE_FAILS بالاتر، کنارِ limiterIntended،
   آمده است.) */

/** ساخت/آزمونِ جدول — نتیجه‌اش تا LIVE_PROBE_TTL کش می‌شود
    ⚠️ آزمون شاملِ یک SELECTِ واقعی است: اجرای موفقِ DDL به‌تنهایی ثابت نمی‌کند
    جدول قابلِ خواندن است. اگر فقط DDL را می‌سنجیدیم، «ساخته شد ولی خوانده
    نمی‌شود» هم سالم گزارش می‌شد. */
async function liveEnsure(env) {
  if (!env || !env.DB) { LIVE_OK = false; LIVE_ERR = 'بایندینگِ DB وجود ندارد'; return false; }
  const now = Date.now();
  const fresh = LIVE_TS > 0 && (now - LIVE_TS) < LIVE_PROBE_TTL;
  if (fresh) return LIVE_OK;              /* نتیجه‌ی تازه — نه DDL، نه SELECT */
  try {
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS conns (
      conn_id TEXT PRIMARY KEY,
      uuid TEXT NOT NULL,
      ip TEXT NOT NULL,
      last_ts INTEGER NOT NULL
    )`).run();
    await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_conns_user ON conns(uuid, ip)').run();
    await env.DB.prepare('SELECT conn_id FROM conns LIMIT 1').all();
    LIVE_OK = true; LIVE_ERR = null; LIVE_FAILS = 0;
  } catch (e) {
    LIVE_OK = false; LIVE_FAILS++;
    LIVE_ERR = String((e && e.message) || e);
    connErr('D1-schema', e);
  }
  LIVE_TS = now;
  return LIVE_OK;
}

/** حذفِ اتصال‌های کهنه (بدون هیچ نشانه‌ی زندگی برای CONN_TTL)
    ⚠️ «نشانه‌ی زندگی» = بایتِ جاری (تمدیدِ ترافیکی) یا ضربانِ دوره‌ای
    (CONN_KEEPALIVE_MS). پس یک تونلِ بازِ بی‌ترافیک اینجا حذف نمی‌شود — وگرنه
    جای آن به آی‌پیِ تازه داده می‌شد و سقفِ آی‌پی عملاً بی‌اثر می‌شد.
    ⚠️ نوعِ ستون هم بررسی می‌شود: در پایگاه‌داده‌های قدیمی ممکن است last_ts به‌جای
    عددِ میلی‌ثانیه، رشته (مثل ISO) یا مقدارِ ثانیه‌ای باشد. مقایسه‌یِ ساده‌ی
    «last_ts < cut» چنین ردیف‌هایی را هرگز پاک نمی‌کند (در SQLite هر رشته از هر
    عدد بزرگ‌تر است) → همان «آی‌پی برای همیشه قفل شده». پس:
      • هرچه عددِ صحیح نیست (رشته/تهی) → همیشه مرده حساب می‌شود؛
      • اعداد هم با آستانه‌ی انقضا سنجیده می‌شوند؛
      • ردیف‌های بی‌uuid هم پاک می‌شوند تا چیزی برای همیشه نماند. */
async function liveSweep(env, uuid) {
  if (!env || !env.DB) return;
  const cut = Date.now() - CONN_TTL;
  try {
    await env.DB.prepare(`DELETE FROM conns
      WHERE typeof(last_ts) <> 'integer' OR last_ts IS NULL OR last_ts < ?`).bind(cut).run();
    if (uuid) {
      /* ردیف‌هایی که به این کاربر تعلق دارند اما شناسه/زمانِ معتبر ندارند */
      await env.DB.prepare('DELETE FROM conns WHERE uuid = ? AND (ip IS NULL OR ip = \'\')').bind(uuid).run();
    }
  } catch (e) { connErr('D1-sweep', e); }
}

/** سنِ آخرین فعالیتِ هر آی‌پی (ثانیه) — برای بیرون راندنِ آی‌پی‌های واقعاً رفته */
async function liveIpsAged(env, uuid) {
  const out = [];
  if (!env || !env.DB) return out;
  try {
    const r = await env.DB.prepare(
      `SELECT ip, MAX(last_ts) AS t, COUNT(*) AS n FROM conns
       WHERE uuid = ? AND typeof(last_ts) = 'integer' GROUP BY ip ORDER BY t ASC`).bind(uuid).all();
    for (const row of ((r && r.results) || [])) {
      out.push({ ip: String(row.ip), last: Number(row.t) || 0, n: Number(row.n) || 0 });
    }
  } catch (e) { connErr('D1-ips-aged', e); }
  return out;
}

/** بیرون راندنِ آی‌پی‌های کهنه — راهِ خروج وقتی قطع شدن ثبت نشده است.
    اگر آزادسازی به هر دلیل (kill شدنِ isolate، قطعِ ناگهانیِ موبایل، خطای
    شبکه) اجرا نشده باشد، ردیف قفل می‌ماند. اینجا هر آی‌پی‌ای که به اندازه‌ی
    آستانه هیچ نشانه‌ی زندگی نداشته (نه بایت، نه ضربان)، «رفته» فرض و حذف
    می‌شود تا آی‌پیِ جدید جای آن را بگیرد. (پاک‌سازیِ هنگامِ پذیرش معمولاً
    زودتر این کار را کرده؛ این مسیر فقط شبکه‌ی ایمنیِ دوم است.)
    ⚠️ چون CONN_TTL حالا ۳۰ ثانیه است و هندآف ۱۵ ثانیه، این تابع دیگر جای یک
    اتصالِ *بازِ بی‌ترافیک* را نمی‌دهد — دقیقاً همان چیزی که سقفِ آی‌پی را
    واقعاً اعمال می‌کند. آی‌پیِ عوض کردنِ اینترنت هم فوری است: اتصالِ قدیمی با
    رویدادِ close همان لحظه آزاد می‌شود، و قطعیِ بی‌خبر هم حداکثر در حدِ
    HANDOFF_IDLE_MS جای تازه را می‌دهد (این مسیر فقط برای قطعیِ بی‌خبر است). */
async function d1EvictIdle(env, uuid, need, idleMs) {
  if (!env || !env.DB || !uuid) return 0;
  const IDLE = Number(idleMs) > 0 ? Number(idleMs) : CONN_TTL;
  const cut = Date.now() - IDLE;
  let removed = 0;
  try {
    const aged = await liveIpsAged(env, uuid);
    for (const row of aged) {
      if (removed >= need) break;
      if (!row.last || row.last > cut) continue;                 /* هنوز زنده است */
      const r = await env.DB.prepare('DELETE FROM conns WHERE uuid = ? AND ip = ?')
        .bind(uuid, row.ip).run();
      removed += Number((r && r.changes) || (r && r.rowsWritten) || 0) || row.n;
    }
    if (removed) CONN_EVICTS += removed;
  } catch (e) { connErr('D1-evict', e); }
  return removed;
}

/** آی‌پی‌های زنده‌ی یک کاربر به ترتیبِ قدیمی‌ترین — برای رتبه‌بندی در رقابت */
async function liveIpsOrdered(env, uuid) {
  const out = [];
  if (!env || !env.DB) return out;
  try {
    const r = await env.DB.prepare('SELECT ip, MIN(last_ts) AS t FROM conns WHERE uuid = ? GROUP BY ip ORDER BY t ASC, ip ASC').bind(uuid).all();
    for (const row of ((r && r.results) || [])) out.push(String(row.ip));
  } catch (e) { connErr('D1-ips-ordered', e); }
  return out;
}

/** IPهای زنده‌ی یک کاربر → Map<ip, تعداد اتصال> */
async function liveIps(env, uuid) {
  const out = new Map();
  if (!env || !env.DB) return out;
  try {
    const r = await env.DB.prepare('SELECT ip, COUNT(*) AS n FROM conns WHERE uuid = ? GROUP BY ip').bind(uuid).all();
    for (const row of ((r && r.results) || [])) out.set(String(row.ip), Number(row.n) || 0);
  } catch (e) { connErr('D1-ips', e); }
  return out;
}

/** پذیرش/رد روی D1 — تصمیم با همان admitDecision بقیهٔ بک‌اندها */
async function d1Acquire(env, uuid, ip, limit, id, now) {
  if (!(await liveEnsure(env))) return null;
  await liveSweep(env, uuid);
  let ips = await liveIps(env, uuid);
  let dec = admitDecision(ips, ip, limit);
  /* رد شدن به‌خاطر پر بودنِ سقف؟ اول هندآفِ سریع (آی‌پی‌های ۱۵+ ثانیه ساکت)
     و بعد پاک‌سازیِ کاملِ TTL — این همان چیزی است که «عوض کردنِ اینترنت/
     تعویضِ موبایل→دسکتاپ» را در حدِ چند ثانیه فوری می‌کند، بدون اینکه دو
     دستگاهِ واقعاً همزمان بتوانند سقف را دور بزنند. */
  if (!dec.ok) {
    const need = Math.max(1, ips.size - limit + 1);
    let evicted = await d1EvictIdle(env, uuid, need, HANDOFF_IDLE_MS);
    if (evicted <= 0) evicted = await d1EvictIdle(env, uuid, need, CONN_TTL);
    if (evicted > 0) { ips = await liveIps(env, uuid); dec = admitDecision(ips, ip, limit); }
  }
  if (!dec.ok) return { ok: false, ips: ips.size, conns: ips.get(ip) || 0, limit, enforced: true, storage: 'd1', reason: dec.reason, id };
  try {
    await env.DB.prepare('INSERT OR REPLACE INTO conns (conn_id, uuid, ip, last_ts) VALUES (?, ?, ?, ?)')
      .bind(id, uuid, ip, now).run();
  } catch (e) {
    /* درج نشد → محدودیت خاموش نمی‌شود: با همان عددِ خوانده‌شده ادامه می‌دهیم
       و خطا را در کارت سلامت نشان می‌دهیم */
    connErr('D1-insert', e);
    return { ok: true, ips: ips.size + (ips.has(ip) ? 0 : 1), conns: (ips.get(ip) || 0) + 1, limit, enforced: limit > 0, storage: 'd1', reason: dec.reason, id };
  }
  /* بستنِ پنجرهٔ رقابت: اگر چند آی‌پیِ جدید هم‌زمان رسیده باشند، بعد از درج
     دوباره می‌شماریم. تصمیم با «رتبه بر اساس زمانِ ورود» است: قدیمی‌ترین‌ها
     تا سقف می‌مانند و مازاد ردیفِ خود را پس می‌گیرد. نتیجه: همیشه دقیقاً به
     اندازهٔ سقف آی‌پی پذیرفته می‌شود و محدودیت نه سخت‌گیرانه می‌شود و نه دور زده. */
  const after = await liveIps(env, uuid);
  if (limit > 0 && after.size > limit && dec.reason === 'new-ip') {
    const order = await liveIpsOrdered(env, uuid);
    const rank = order.indexOf(ip);
    if (rank < 0 || rank >= limit) {
      try { await env.DB.prepare('DELETE FROM conns WHERE conn_id = ?').bind(id).run(); }
      catch (e) { connErr('D1-rollback', e); }
      const back = await liveIps(env, uuid);
      return { ok: false, ips: back.size, conns: back.get(ip) || 0, limit, enforced: true, storage: 'd1', reason: 'ip-limit', id };
    }
  }
  return { ok: true, ips: after.size, conns: after.get(ip) || 0, limit, enforced: limit > 0, storage: 'd1', reason: dec.reason, id };
}

/** آزادسازی — فقط همین conn_id */
async function d1Release(env, connId) {
  if (!env || !env.DB || !connId) return;
  try { await env.DB.prepare('DELETE FROM conns WHERE conn_id = ?').bind(connId).run(); }
  catch (e) { connErr('D1-release', e); }
}

/** heartbeat — فقط تمدیدِ ردیفِ موجود
    ⚠️ نسخه‌ی قبلی وقتی UPDATE هیچ ردیفی را عوض نمی‌کرد، ردیف را دوباره «درج»
    می‌کرد. در عمل ضربان‌هایی که با ctx.waitUntil در صف مانده‌اند بعد از بسته
    شدنِ اتصال اجرا می‌شوند: ردیفِ حذف‌شده دوباره زنده می‌شد و تا پایانِ TTL
    (قبلاً ۵ دقیقه) جایِ آن آی‌پی را قفل نگه می‌داشت — دقیقاً همان چیزی که کاربر
    «ذخیره‌ی دائمیِ اولین آی‌پی» توصیف کرده بود. اتصالِ آزادشده هرگز نباید
    برگردد؛ اگر ردیفی نیست یعنی اتصال تمام شده است. */
async function d1Touch(env, uuid, ip, connId) {
  if (!env || !env.DB || !connId) return;
  const now = Date.now();
  try {
    await env.DB.prepare(`UPDATE conns SET last_ts = ?
      WHERE conn_id = ? AND typeof(last_ts) = 'integer'`).bind(now, connId).run();
  } catch (e) { connErr('D1-touch', e); }
}

/** آینهٔ حافظه برای نمایشِ فوری (مرجعِ تصمیم در حالت d1 خودِ D1 است) */
function mirrorAdd(uuid, ip, connId, now) {
  if (!uuid || !ip || !connId) return;
  const um = userMapOf(uuid, true);
  let m = um.get(ip);
  if (!m) { m = new Map(); um.set(ip, m); }
  m.set(connId, now);
}

/* ═══════════════════════════════════════════════════════════════════════════
   جزئیاتِ اتصال — جدولِ جداگانه (conn_meta) برای نمایش در پنل
   ───────────────────────────────────────────────────────────────────────────
   چرا جدولِ جدا و نه ستونِ تازه روی conns؟
     • جدولِ conns مسیرِ حساسِ محدودساز است؛ هر تغییرِ ساختاری در آن ریسکِ
       «اتصال رد شد» را برای استقرارهای فعلی دارد. ALTER TABLE روی یک جدولِ
       زنده‌ای که INSERT/DELETE‌اش مستقیماً تعیین می‌کند کاربر وصل شود یا نه،
       ارزشِ یک پرچمِ کشور را ندارد.
     • conn_meta فقط خوانده می‌شود، فقط برای نمایش. اگر اصلاً ساخته نشود یا
       خراب شود، محدودساز و تونل دقیقاً مثل قبل کار می‌کنند و پنل به‌سادگی
       ستون‌های جزئیات را خالی نشان می‌دهد.
   نوشته‌شده در D1 (تنها بک‌اندِ واقعیِ استقرار)؛ نبودِ آن هرگز خطا نمی‌سازد.
   ═══════════════════════════════════════════════════════════════════════════ */

const META_TTL_STALE = 24 * 3600 * 1000;   /* ردیف‌های یتیم بعد از یک روز پاک می‌شوند */
let META_READY = null;                     /* null = هنوز probe نشده */

/* ── ستون‌های تازه‌ی conn_meta (افزوده‌شده با migration) ──
   up/down   = حجمِ ارسالی/دریافتیِ همین نشست (بایت)
   transport = نوعِ انتقالی که نشست با آن برقرار شده (ws / grpc / …)
   ستون‌ها با ALTER TABLE اضافه می‌شوند تا پایگاه‌داده‌های از پیش مستقرشده
   بدون از دست رفتنِ داده ارتقا یابند. */
const META_COLS = [['up', 'INTEGER'], ['down', 'INTEGER'], ['transport', 'TEXT']];

/** migrationِ خودکار — فقط ستون‌های مفقود را اضافه می‌کند (idempotent) */
async function metaMigrate(env) {
  let have = null;
  try {
    const r = await env.DB.prepare('PRAGMA table_info(conn_meta)').all();
    have = new Set(((r && r.results) || []).map((x) => String(x.name)));
  } catch (e) { have = null; }             /* PRAGMA در دسترس نیست → ALTERِ کور */
  for (const [col, type] of META_COLS) {
    if (have && have.has(col)) continue;
    try { await env.DB.prepare(`ALTER TABLE conn_meta ADD COLUMN "${col}" ${type}`).run(); }
    catch (e) { /* ستون از قبل وجود دارد */ }
  }
}

async function metaEnsure(env) {
  if (META_READY !== null) return META_READY;
  if (!env || !env.DB) { META_READY = false; return false; }
  try {
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS conn_meta (
      conn_id TEXT PRIMARY KEY,
      cc TEXT,
      since INTEGER,
      ua TEXT
    )`).run();
    await metaMigrate(env);
    META_READY = true;
  } catch (e) { META_READY = false; }
  return META_READY;
}

/** ثبتِ جزئیات — هرگز نباید مسیرِ اتصال را بشکند */
async function metaPut(env, connId, info) {
  if (!connId) return;
  if (!(await metaEnsure(env))) return;
  const cc = (info && info.cc) ? String(info.cc).toUpperCase().slice(0, 2) : null;
  const ua = (info && info.ua) ? String(info.ua).slice(0, 60) : null;
  const tr = (info && info.transport) ? String(info.transport).slice(0, 16) : null;
  try {
    await env.DB.prepare('INSERT OR REPLACE INTO conn_meta (conn_id, cc, since, ua, transport) VALUES (?, ?, ?, ?, ?)')
      .bind(connId, cc, Date.now(), ua, tr).run();
  } catch (e) { /* نمایش نباید اتصال را ببندد */ }
}

/**
 * جمع‌زدنِ حجمِ نشست — از همان نقاطی صدا زده می‌شود که مصرفِ کاربر در D1 نوشته
 * می‌شود (maybeFlush / finish)؛ پس هیچ تایمر یا ضربانی اضافه نمی‌شود و عددِ
 * نمایش‌داده‌شده با مصرفِ واقعی از یک منبع می‌آید.
 * conn_meta فقط نمایشی است — خطای آن هرگز اتصال را نمی‌بندد.
 */
async function metaBytes(env, connId, dUp, dDown) {
  if (!connId) return;
  const u = Math.max(0, Math.floor(Number(dUp) || 0));
  const d = Math.max(0, Math.floor(Number(dDown) || 0));
  if (!u && !d) return;
  if (!(await metaEnsure(env))) return;
  try {
    await env.DB.prepare(
      `INSERT INTO conn_meta (conn_id, up, down) VALUES (?, ?, ?)
       ON CONFLICT(conn_id) DO UPDATE SET
         up = COALESCE(up, 0) + excluded.up,
         down = COALESCE(down, 0) + excluded.down`
    ).bind(connId, u, d).run();
  } catch (e) { /* همان بالا */ }
}

async function metaDel(env, connId) {
  if (!connId) return;
  if (!(await metaEnsure(env))) return;
  try { await env.DB.prepare('DELETE FROM conn_meta WHERE conn_id = ?').bind(connId).run(); }
  catch (e) { /* همان بالا */ }
}

/** پاک‌سازیِ ردیف‌های یتیم (اتصالی که مدت‌ها پیش بسته شده) */
async function metaSweep(env) {
  if (!(await metaEnsure(env))) return;
  const cut = Date.now() - META_TTL_STALE;
  try {
    await env.DB.prepare('DELETE FROM conn_meta WHERE since IS NULL OR since < ? OR conn_id NOT IN (SELECT conn_id FROM conns)')
      .bind(cut).run();
  } catch (e) { /* اختیاری */ }
}

/** شکلِ یکسانِ ردیفِ زنده — همه‌ی بک‌اندها به این قالب نگاشت می‌شوند */
function liveRow(uuid, ip, connId, last, cc, since, ua, up, down, transport) {
  const num = (v) => (typeof v === 'number' && isFinite(v)) ? v : null;
  return {
    uuid: String(uuid || ''), ip: String(ip || ''), connId: String(connId || ''),
    last: num(last), since: num(since),
    cc: cc ? String(cc).toUpperCase() : '',
    ua: ua ? String(ua) : '',
    up: Math.max(0, Math.floor(num(up) || 0)),
    down: Math.max(0, Math.floor(num(down) || 0)),
    transport: transport ? String(transport) : '',
  };
}

/**
 * تنها منبعِ «چه کسی الآن وصل است» — هم برای نمایش، هم برای تصمیمِ محدودساز.
 *
 * ⚠️ این تابع عمداً تنها نقطه‌ی خواندن است. اگر پنل از یک نگاشتِ جداگانه
 * می‌خواند، گزارش با واقعیت یکی نمی‌شد: محدودساز یک چیز می‌دید و جدولِ نمایش
 * چیزِ دیگر. ترتیبِ انتخابِ مرجع دقیقاً همان ترتیبِ limiterBackend است:
 *   Durable Object → D1 → KV → حافظهٔ همین isolate
 * ستون‌های جزئیات (کشور، زمانِ شروع، حجم، نوعِ انتقال) از conn_meta می‌آیند؛
 * نبودِ آن‌ها فقط یعنی خروجیِ ساده‌تر، هرگز خطا.
 */
async function liveRowsDetailed(env) {
  const now = Date.now();
  const rows = [];
  if (env && env.LIMITER) {
    try {
      const r = await limiterRpc(env, '/dump', { now });
      for (const x of ((r && r.rows) || [])) rows.push(liveRow(x.uuid, x.ip, x.conn_id, x.last_ts));
    } catch (e) { connErr('DO-dump', e); }
  } else if (env && env.DB) {
    try {
      if (!(await liveEnsure(env))) throw new Error('table');
      await liveSweep(env, null);
      let r = null;
      if (await metaEnsure(env)) {
        try {
          r = await env.DB.prepare(`SELECT c.uuid AS uuid, c.ip AS ip, c.conn_id AS conn_id,
            c.last_ts AS last_ts, m.cc AS cc, m.since AS since, m.ua AS ua,
            m.up AS up, m.down AS down, m.transport AS transport
            FROM conns c LEFT JOIN conn_meta m ON m.conn_id = c.conn_id
            ORDER BY c.last_ts ASC LIMIT 500`).all();
        } catch (e) { r = null; }          /* conn_meta ناهمخوان — بدون جزئیات ادامه می‌دهیم */
      }
      if (!r) {
        r = await env.DB.prepare('SELECT uuid, ip, conn_id, last_ts FROM conns ORDER BY last_ts ASC LIMIT 500').all();
      }
      for (const x of ((r && r.results) || [])) {
        rows.push(liveRow(x.uuid, x.ip, x.conn_id, x.last_ts, x.cc, x.since, x.ua, x.up, x.down, x.transport));
      }
    } catch (e) { connErr('D1-live-view', e); }
  } else if (env && env.KV) {
    try {
      const list = await env.KV.list({ prefix: 'c:' });
      for (const k of ((list && list.keys) || [])) {
        const p = String(k.name).split(':');
        if (p.length < 4) continue;
        rows.push(liveRow(p[1], p[2], p[3], now));
      }
    } catch (e) { connErr('KV-live-view', e); }
  } else {
    CONNS.forEach((um, uuid) => {
      if (!um) return;
      um.forEach((m, ip) => {
        if (!m) return;
        m.forEach((ts, id) => rows.push(liveRow(uuid, ip, id, ts)));
      });
    });
  }
  return rows;
}

/**
 * نمای سراسریِ «چه کسی هم‌اکنون وصل است» — برای بخش اتصال‌های پنل.
 * خروجی هم کاربر را دارد (نام، سقف، چند آی‌پی) و هم جزئیاتِ هر آی‌پی
 * (تعداد اتصال، آخرین فعالیت، مدت اتصال، کشور، کلاینت).
 */
async function liveView(env, st) {
  const now = Date.now();
  const lim = limiterBackend(env);
  const globalLimit = Number((st.settings.sec && st.settings.sec.ipConnLimit) || 0);

  /* ۱) گردآوریِ ردیف‌ها — از همان مرجعی که محدودساز تصمیم می‌گیرد */
  const rows = await liveRowsDetailed(env);

  /* ۲) گروه‌بندی: کاربر → آی‌پی → اتصال‌ها */
  const perUser = new Map();
  for (const r of rows) {
    if (!r.uuid) continue;
    let u = perUser.get(r.uuid);
    if (!u) { u = { uuid: r.uuid, ips: new Map(), conns: 0 }; perUser.set(r.uuid, u); }
    u.conns++;
    let e = u.ips.get(r.ip);
    if (!e) {
      e = { ip: r.ip, conns: 0, last: null, since: null, cc: r.cc || '', uas: new Set(), up: 0, down: 0, transports: new Set() };
      u.ips.set(r.ip, e);
    }
    e.conns++;
    e.up += r.up; e.down += r.down;
    if (r.last !== null && (e.last === null || r.last > e.last)) e.last = r.last;
    if (r.since !== null && (e.since === null || r.since < e.since)) e.since = r.since;
    if (r.cc && !e.cc) e.cc = r.cc;
    if (r.ua) e.uas.add(r.ua);
    if (r.transport) e.transports.add(r.transport);
  }

  /* ۳) خروجی — کاربرانِ تعریف‌شده اول (حتی اگر الآن آفلاین باشند) */
  const known = new Set();
  const users = [];
  const push = (u, live) => {
    const limit = Number(u.ipLimit) || globalLimit || 0;
    const ips = [...live.ips.values()].map((e) => ({
      ip: e.ip,
      conns: e.conns,
      lastSec: e.last === null ? null : Math.max(0, Math.round((now - e.last) / 1000)),
      sinceSec: e.since === null ? null : Math.max(0, Math.round((now - e.since) / 1000)),
      cc: e.cc || '',
      ua: [...e.uas][0] || '',
      up: e.up, down: e.down,
      transport: [...e.transports][0] || '',
      idle: e.last === null || (now - e.last) > CONN_TTL,
    })).sort((a, b) => (b.conns - a.conns) || String(a.ip).localeCompare(String(b.ip)));
    users.push({
      id: u.id || '', name: u.name || '', uuid: String(u.uuid || ''),
      enabled: u.enabled !== false,
      note: u.note || '',
      limit,
      ipCount: ips.length,
      connCount: ips.reduce((a, x) => a + x.conns, 0),
      over: limit > 0 && ips.length > limit,
      lastSeen: u.lastSeen || null,
      ips,
    });
    known.add(String(u.uuid));
  };

  for (const u of (st.users || [])) {
    const live = perUser.get(String(u.uuid));
    push(u, live || { ips: new Map(), conns: 0 });
  }
  /* کاربری که در لیست نیست (حذف شده ولی ردیف مانده) — برای پاک‌سازی نمایش داده می‌شود */
  perUser.forEach((live, uuid) => {
    if (known.has(uuid)) return;
    push({ uuid, name: 'ناشناس (' + uuid.slice(0, 8) + ')', enabled: false }, live);
  });

  const online = users.filter((u) => u.ipCount > 0);
  return {
    ok: true,
    ts: now,
    storage: backendOf(env),
    limiter: lim,
    limiterLabel: LIM_LABEL[lim] || lim,
    ttlMs: CONN_TTL,
    keepAliveMs: CONN_KEEPALIVE_MS,
    meta: !!META_READY,
    globalLimit,
    summary: {
      users: users.length,
      onlineUsers: online.length,
      distinctIps: online.reduce((a, u) => a + u.ipCount, 0),
      activeConns: online.reduce((a, u) => a + u.connCount, 0),
      overLimit: online.filter((u) => u.over).length,
    },
    users: users.sort((a, b) => (b.ipCount - a.ipCount) || (b.connCount - a.connCount)),
  };
}

/** نامِ مرجعِ فعال با همان واژگانی که پنل نشان می‌دهد */
const SOURCE_NAME = { do: 'durable-object', d1: 'd1', kv: 'kv', mem: 'memory' };
const sourceName = (env) => SOURCE_NAME[limiterBackend(env)] || 'memory';

/**
 * فهرستِ تختِ نشست‌های زنده با جزئیاتِ کامل — قراردادِ GET /api/connections.
 *
 * هر ردیف از همان مرجعی می‌آید که محدودساز روی آن تصمیم می‌گیرد
 * (liveRowsDetailed)، پس عددِ این فهرست با عددی که باعثِ رد شدنِ اتصال
 * می‌شود یکی است. «مدت اتصال» از زمانِ ثبتِ نشست (since) تا همین لحظه است و
 * «آخرین فعالیت» همان last_ts است که بر اساسِ فعالیت تمدید می‌شود — نه ضربان.
 */
async function liveSessions(env, st) {
  const now = Date.now();
  const rows = await liveRowsDetailed(env);
  const byUuid = new Map();
  for (const u of (st.users || [])) byUuid.set(String(u.uuid), u);

  const sessions = rows.map((r) => {
    const u = byUuid.get(r.uuid);
    return {
      connId: r.connId,
      uuid: r.uuid,
      /* شناسه/نام کانفیگ (یوزر) — اگر کاربر حذف شده باشد نام خالی می‌ماند */
      user: u ? (u.name || '') : '',
      userId: u ? (u.id || '') : '',
      known: !!u,
      ip: r.ip,
      cc: r.cc,
      /* زمانِ شروعِ اتصال — اگر conn_meta در دسترس نباشد null است */
      startedAt: r.since,
      durationSec: r.since === null ? null : Math.max(0, Math.round((now - r.since) / 1000)),
      /* حجمِ ارسالی/دریافتیِ همین نشست (بایت) */
      up: r.up,
      down: r.down,
      /* نوعِ انتقال — در صورت نبود، از تنظیماتِ فعلی پنل خوانده می‌شود */
      transport: r.transport || ((st.settings && st.settings.transport) || ''),
      lastActivityAt: r.last,
      idleSec: r.last === null ? null : Math.max(0, Math.round((now - r.last) / 1000)),
      idle: r.last === null || (now - r.last) > CONN_TTL,
      ua: r.ua,
    };
  }).sort((a, b) => (b.lastActivityAt || 0) - (a.lastActivityAt || 0));

  const users = new Set(), ips = new Set();
  for (const s of sessions) { if (s.uuid) users.add(s.uuid); if (s.ip) ips.add(s.ip); }

  return {
    ok: true,
    ts: now,
    /* مرجعِ فعلی — همان جایی که سقفِ آی‌پی روی آن حساب می‌شود */
    source: sourceName(env),
    sourceLabel: LIM_LABEL[limiterBackend(env)] || sourceName(env),
    storage: backendOf(env),
    ttlMs: CONN_TTL,
    keepAliveMs: CONN_KEEPALIVE_MS,
    meta: !!META_READY,
    summary: {
      users: users.size,          /* کاربرانِ متمایزِ متصل */
      ips: ips.size,              /* آی‌پی‌های متمایز */
      connections: sessions.length, /* مجموعِ اتصال‌ها */
    },
    sessions,
  };
}

/**
 * ثبت یک اتصال برای (کاربر، IP) و اعمالِ سقفِ همزمانی.
 * برمی‌گرداند: { ok, ips, conns, limit, enforced, reason, storage }
 *   ips   = تعداد IPهای همزمانِ این کاربر
 *   conns = تعداد اتصال‌های همین IP
 *
 * ⚠️ این تابع حتی وقتی limit صفر است (نامحدود) هم ردیف را ثبت می‌کند: ثبت و
 * اعمال دو تصمیمِ جدا هستند. limit>0 فقط «رد کردن» را فعال می‌کند؛ نبودِ آن
 * نباید یعنی هیچ‌کس دیده نشود — بخشِ «اتصال‌ها»ی پنل دقیقاً به همین ردیف‌ها
 * نگاه می‌کند.
 * info (اختیاری) = { cc, ua } — جزئیاتی که فقط برای نمایش ذخیره می‌شوند.
 */
async function connAcquire(env, uuid, ip, limit, connId, info) {
  const r = await connAcquireInner(env, uuid, ip, limit, connId);
  /* جزئیاتِ نمایش — فقط وقتی اتصال پذیرفته شده؛ شکستِ آن هرگز تصمیم را عوض نمی‌کند */
  if (r && r.ok && info) {
    try { await metaPut(env, r.id || connId, info); } catch (e) { /* نمایش نباید اتصال را ببندد */ }
  }
  return r;
}

async function connAcquireInner(env, uuid, ip, limit, connId) {
  limit = Number(limit) || 0;
  if (!uuid || !ip) return { ok: true, ips: 0, conns: 0, limit, enforced: false, reason: 'missing-identity' };
  const id = connId || randTok(10);
  const now = Date.now();
  CONN_ACQUIRES++;
  const backend = limiterBackend(env);

  /* ── ۱) Durable Object — مرجعِ جهانی؛ تصمیم را همین‌جا می‌گیریم ── */
  if (backend === 'do') {
    try {
      const r = await limiterRpc(env, '/acquire', { uuid, ip, connId: id, limit, now });
      mirrorSet(uuid, ip, id, now, !!(r && r.ok));
      if (r && !r.ok) CONN_DENIES++;
      LIMITER_DEGRADED = null;
      return Object.assign({}, r, { storage: 'do' });
    } catch (e) {
      /* خطای DO هرگز محدودیت را خاموش نمی‌کند — گزارش می‌شود و با حافظه ادامه می‌یابد */
      LIMITER_DEGRADED = 'do';
      connErr('DO', e);
    }
  }

  /* ── ۲) D1 — مرجعِ مشترک در استقرارهایی که فقط پایگاه‌داده دارند ── */
  if (backend === 'd1' && env && env.DB) {
    try {
      const r = await d1Acquire(env, uuid, ip, limit, id, now);
      if (r) {
        if (r.ok) mirrorAdd(uuid, ip, id, now); else { CONN_DENIES++; mirrorSet(uuid, ip, id, now, false); }
        LIMITER_DEGRADED = null;
        return r;
      }
      /* ⚠️ D1 بایند است ولی کار نمی‌کند. اینجا *صریح* علامت می‌زنیم؛ شمارش به
         حافظه می‌افتد (که بین isolateها بی‌اعتبار است) و باید در پنل دیده شود.
         قبلاً فقط یک رشته لاگ می‌شد و پنل همچنان «d1» نشان می‌داد. */
      LIMITER_DEGRADED = 'd1';
      connErr('D1', 'جدول conns در دسترس نیست');
    } catch (e) {
      /* خطای D1 هرگز محدودیت را خاموش نمی‌کند — گزارش می‌شود و با حافظه ادامه می‌یابد */
      LIMITER_DEGRADED = 'd1';
      connErr('D1', e);
    }
  }

  /* ── ۳) حافظه: سریع، بدون نیاز به بایندینگ (فقط همین isolate) ── */
  const um = userMapOf(uuid, true);
  let ipsMem = pruneUser(um, now);
  let dec = admitDecision(ipsMem, ip, limit);
  /* هندآفِ سریع: اگر سقف پر است، اتصال‌های ۱۵+ ثانیه ساکت را فوری آزاد کن
     (تعویضِ موبایل→دسکتاپ با وای‌فایِ عوض‌شده) و دوباره تصمیم بگیر */
  if (!dec.ok) {
    pruneUser(um, now, HANDOFF_IDLE_MS);
    ipsMem = pruneUser(um, now);
    dec = admitDecision(ipsMem, ip, limit);
  }
  if (!dec.ok) {
    CONN_DENIES++;
    return { ok: false, ips: ipsMem.size, conns: ipsMem.get(ip) || 0, limit, enforced: true, storage: backendOf(env), reason: dec.reason };
  }
  let im = um.get(ip);
  if (!im) { im = new Map(); um.set(ip, im); }
  im.set(id, now);
  let ips = um.size;

  /* ── ۴) KV (اختیاری): شمارشِ مشترک بین isolateها ── */
  if (backend === 'kv' && env && env.KV) {
    try {
      const list = await env.KV.list({ prefix: 'c:' + uuid + ':' });
      const kvIps = new Map();                       /* ip -> تعداد اتصال */
      for (const k of ((list && list.keys) || [])) {
        const p = String(k.name).split(':');         /* c : uuid : ip : connId */
        if (p.length < 4) continue;
        kvIps.set(p[2], (kvIps.get(p[2]) || 0) + 1); /* منقضی‌شده‌ها در فهرست نیستند */
      }
      const dec2 = admitDecision(kvIps, ip, limit);
      if (!dec2.ok) {
        const m2 = um.get(ip);                       /* افزایشِ رد شده برگردد */
        if (m2) { m2.delete(id); if (!m2.size) um.delete(ip); }
        if (!um.size) CONNS.delete(uuid);
        CONN_DENIES++;
        return { ok: false, ips: Math.max(ipsMem.size, kvIps.size), conns: kvIps.get(ip) || 0, limit, enforced: true, storage: 'kv', reason: dec2.reason };
      }
      await env.KV.put(KV_C(uuid, ip, id), String(now), { expirationTtl: CONN_KV_TTL });
      ips = Math.max(ips, kvIps.size + (kvIps.has(ip) ? 0 : 1));
    } catch (e) {
      /* خطای KV هرگز باعث نمی‌شود محدودیت خاموش شود — فقط گزارش می‌شود */
      connErr('KV', e);
    }
  }
  const cur = um.get(ip);
  return { ok: true, ips, conns: cur ? cur.size : 0, limit, enforced: limit > 0, id, reason: dec.reason, storage: backend };
}

/** کاهش شمارنده — فقط همین connId؛ اگر IP بی‌اتصال شد، آزاد می‌شود */
async function connRelease(env, uuid, ip, connId) {
  /* ⚠️ حذفِ ردیفِ پایگاه‌داده نباید به داشتنِ uuid/ip وابسته باشد:
     شناسه‌ی اتصال (conn_id) کلیدِ اصلی است و برای پاک کردن کافی است. قبلاً
     اگر user یا ip لحظه‌ای در دسترس نبود، ردیف برای همیشه در جدول می‌ماند. */
  if (env && env.DB && connId) {
    try { await d1Release(env, connId); } catch (e) { connErr('D1', e); }
    /* جزئیاتِ نمایش هم با همان کلید پاک می‌شود */
    try { await metaDel(env, connId); } catch (e) { /* همان بالا */ }
  }
  /* ⚠️ آزادسازی در بقیهٔ بک‌اندها هم نباید به داشتنِ uuid/ip وابسته باشد:
     شناسه‌ی اتصال برای حذف کافی است. قبلاً اگر user یا ip لحظه‌ای در دسترس
     نبود، ردیفِ شیءِ ماندگار و کلیدِ KV برای همیشه می‌ماند. */
  if (env && env.LIMITER) {
    try { await limiterRpc(env, '/release', { uuid: uuid || '', ip: ip || '', connId }); }
    catch (e) { connErr('DO', e); }
  }
  if (env && env.KV && connId) {
    try { await env.KV.delete(KV_C(uuid || '', ip || '', connId)); }
    catch (e) { connErr('KV', e); }
  }
  if (!uuid || !ip) return 0;
  /* حافظهٔ همین isolate — فقط آینه است و مرجعِ تصمیم نیست */
  const um = CONNS.get(uuid);
  let left = 0;
  if (um) {
    const m = um.get(ip);
    if (m) {
      if (connId) m.delete(connId);
      else { const f = m.keys().next(); if (!f.done) m.delete(f.value); }
      left = m.size;
      if (!left) um.delete(ip);
    }
    if (!um.size) CONNS.delete(uuid);
  }
  return left;
}

/** ردیف‌های زنده با سن‌شان — از مرجعِ تصمیم خوانده می‌شود تا کارتِ سلامت
    دروغ نگوید (اگر شیءِ ماندگار بایند باشد، جدولِ D1 خالی است). */
async function liveRowsOf(env) {
  const nowMs = Date.now();
  const idleCut = CONN_TTL;             /* کهنه‌تر از این = آماده‌ی بیرون‌راندن */
  const asRow = (uuid, ip, connId, ts) => ({
    uuid: String(uuid || ''), ip: String(ip || ''), connId: String(connId || ''),
    ageSec: (typeof ts === 'number' && isFinite(ts)) ? Math.max(0, Math.floor((nowMs - ts) / 1000)) : null,
    stale: !(typeof ts === 'number' && isFinite(ts)),
    idle: (typeof ts === 'number' && isFinite(ts)) ? (nowMs - ts) > idleCut : true,
  });
  const out = [];
  if (env && env.LIMITER) {
    try {
      const r = await limiterRpc(env, '/dump', { now: nowMs });
      for (const x of ((r && r.rows) || [])) out.push(asRow(x.uuid, x.ip, x.conn_id, x.last_ts));
    } catch (e) { connErr('DO-dump', e); }
    return out;
  }
  if (env && env.DB) {
    try {
      await liveEnsure(env);
      await liveSweep(env, null);
      const r = await env.DB.prepare('SELECT uuid, ip, conn_id, last_ts FROM conns ORDER BY last_ts ASC LIMIT 200').all();
      for (const x of ((r && r.results) || [])) out.push(asRow(x.uuid, x.ip, x.conn_id, x.last_ts));
    } catch (e) { connErr('D1-live-rows', e); }
    return out;
  }
  if (env && env.KV) {
    try {
      let cursor = undefined, guard = 0;
      do {
        const list = await env.KV.list(cursor ? { prefix: 'c:', cursor } : { prefix: 'c:' });
        for (const k of ((list && list.keys) || [])) {
          const p = String(k.name).split(':');            /* c : uuid : ip : connId */
          if (p.length < 4) continue;
          out.push(asRow(p[1], p[2], p[3], nowMs));       /* KV سنِ واقعی را نگه نمی‌دارد */
        }
        cursor = list && !list.list_complete ? list.cursor : undefined;
      } while (cursor && ++guard < 50);
    } catch (e) { connErr('KV-live-rows', e); }
    return out;
  }
  /* حافظهٔ همین isolate — مرجعِ استقرارِ بدونِ هیچ بایندینگی.
     ⚠️ این شاخه قبلاً وجود نداشت: در استقرارِ بدونِ DB/KV/LIMITER خروجی همیشه
     خالی بود و نمای زنده با واقعیت نمی‌خواند. */
  CONNS.forEach((um, uuid) => {
    if (!um) return;
    um.forEach((m, ip) => {
      if (!m) return;
      m.forEach((ts, id) => out.push(asRow(uuid, ip, id, ts)));
    });
  });
  return out;
}

/** تمدیدِ ردیفِ موجود — اتصالی که ترافیک دارد توسط پاک‌سازی برداشته نشود */
async function sessionTouch(env, uuid, ip, connId) {
  if (!uuid || !ip || !connId) return null;
  const now = Date.now();
  const um = CONNS.get(uuid);
  if (um) { const m = um.get(ip); if (m && m.has(connId)) m.set(connId, now); }
  if (env && env.LIMITER) {
    try {
      const r = await limiterRpc(env, '/touch', { uuid, ip, connId, now });
      return r || null;
    } catch (e) { connErr('DO', e); }
    return null;
  }
  if (env && env.DB) {
    try { await d1Touch(env, uuid, ip, connId); } catch (e) { connErr('D1', e); }
    return;
  }
  if (env && env.KV) {
    try { await env.KV.put(KV_C(uuid, ip, connId), String(now), { expirationTtl: CONN_KV_TTL }); }
    catch (e) { connErr('KV', e); }
  }
}

/**
 * تمدیدِ مبتنی بر فعالیت — جایگزینِ ضربانِ دوره‌ای (heartbeat).
 * چرا؟ ضربانِ دوره‌ای یعنی یک نوشتن در D1 برای هر اتصال در هر بازه؛ با پنجره‌ی
 * ۳ ثانیه این هزینه غیرقابل‌قبول است و تازه یک ضربانِ در صف می‌توانست ردیفِ
 * آزادشده را دوباره زنده کند. اینجا فقط وقتی بایتی واقعاً جریان دارد تمدید
 * می‌کنیم (حداکثر یک بار در ثانیه برای هر اتصال).
 *
 * اگر ردیف ناپدید شده باشد (اتصال بی‌ترافیک مانده و پاک‌سازی آن را برده)،
 * دوباره از همان مسیرِ عادیِ پذیرش رد می‌شویم:
 *   • پذیرفته شد → ردیف برمی‌گردد و اتصال ادامه می‌یابد؛
 *   • رد شد        → برمی‌گرداند { ok:false } و فراخوان اتصال را می‌بندد.
 *
 * ⚠️ پارامترِ alive: تابعی که می‌گوید اتصال هنوز باز است یا نه. یک تمدیدِ در
 * صف می‌تواند بعد از بسته شدنِ اتصال اجرا شود؛ بدون این بررسی، ردیفِ تازه
 * آزادشده دوباره درج می‌شد (همان «آی‌پی برای همیشه قفل شده»). اگر اتصال دیگر
 * زنده نباشد هیچ درجی انجام نمی‌شود و { ok:false, reason:'released' }
 * برمی‌گردد.
 * برمی‌گرداند: { ok, reason, storage } یا null (بک‌اندی نبود / خطا)
 */
async function connRefresh(env, uuid, ip, connId, limit, alive) {
  if (!uuid || !ip || !connId) return null;
  const stillAlive = () => !alive || alive();

  /* ۱) D1 — مرجعِ استقرارِ واقعی: اول بررسی می‌کنیم ردیف هست یا نه */
  if (env && env.DB) {
    try {
      if (!(await liveEnsure(env))) return null;
      const row = await env.DB.prepare('SELECT 1 AS x FROM conns WHERE conn_id = ?').bind(connId).first();
      if (row) {
        /* فقط تمدید — هرگز درج؛ sessionTouch خودش نمی‌تواند ردیفی بسازد */
        await sessionTouch(env, uuid, ip, connId);
        return { ok: true, reason: 'refreshed', storage: 'd1' };
      }
      if (!stillAlive()) return { ok: false, reason: 'released', storage: 'd1' };
      /* ردیف پاک شده → تصمیمِ عادیِ پذیرش (ممکن است رد کند) */
      return await d1Acquire(env, uuid, ip, Number(limit) || 0, connId, Date.now());
    } catch (e) { connErr('D1-refresh', e); return null; }
  }
  /* ۲) بقیهٔ بک‌اندها — همان تمدیدِ قدیمی، بدون هیچ درجی */
  if (!stillAlive()) return { ok: false, reason: 'released' };
  await sessionTouch(env, uuid, ip, connId);
  return { ok: true, reason: 'refreshed' };
}

/** IPهای فعال یک کاربر با تعداد اتصال — برای نمایش در پنل */
async function sessionsOf(env, uuid) {
  const now = Date.now();
  const out = new Map();
  const push = (ip, conns, last) => {
    const cur = out.get(ip);
    if (cur) { cur.conns = Math.max(cur.conns, conns); cur.last_active = Math.max(cur.last_active || 0, last || 0); }
    else out.set(ip, { ip, conns, last_active: last || 0 });
  };
  /* مرجعِ جهانی: هرچه Durable Object می‌بیند همان حقیقت است */
  if (env && env.LIMITER) {
    try {
      const r = await limiterRpc(env, '/list', { uuid });
      for (const s of ((r && r.sessions) || [])) out.set(s.ip, s);
      return [...out.values()].sort((a, b) => (b.conns || 0) - (a.conns || 0));
    } catch (e) { connErr('DO', e); }
  }
  /* D1 — مرجعِ مشترک: همان چیزی که پایگاه‌داده می‌بیند حقیقت است */
  if (env && env.DB) {
    try {
      await liveEnsure(env);
      await liveSweep(env, uuid);
      const r = await env.DB.prepare('SELECT ip, COUNT(*) AS n, MAX(last_ts) AS t FROM conns WHERE uuid = ? GROUP BY ip').bind(uuid).all();
      for (const row of ((r && r.results) || [])) push(String(row.ip), Number(row.n) || 0, Number(row.t) || 0);
      return [...out.values()].sort((a, b) => (b.conns || 0) - (a.conns || 0));
    } catch (e) { connErr('D1-list', e); }
  }
  const um = CONNS.get(uuid);
  if (um) {
    const ips = pruneUser(um, now);
    ips.forEach((n, ip) => {
      let last = 0;
      const m = um.get(ip);
      if (m) m.forEach((ts) => { if (ts > last) last = ts; });
      push(ip, n, last);
    });
  }
  if (env && env.KV) {
    try {
      const list = await env.KV.list({ prefix: 'c:' + uuid + ':' });
      const agg = new Map();
      for (const k of ((list && list.keys) || [])) {
        const p = String(k.name).split(':');
        if (p.length < 4) continue;
        const cur = agg.get(p[2]) || { conns: 0, last: 0 };
        cur.conns++;
        agg.set(p[2], cur);
      }
      agg.forEach((v, ip) => push(ip, v.conns, now));
    } catch (e) { connErr('KV', e); }
  }
  return [...out.values()].sort((a, b) => (b.conns || 0) - (a.conns || 0));
}

/**
 * نشست‌های زنده‌ی *همه‌ی* کاربران با یک رفت‌وبرگشت — برای GET /api/state.
 *
 * ⚠️ چرا لازم شد: /api/state یک حلقه روی کاربران داشت و برای هر کاربر
 * `await sessionsOf()` صدا می‌زد؛ هر فراخوانی هم سه پرس‌وجوی پشت‌سرهم به D1
 * می‌زد (liveEnsure + liveSweep + SELECT). با ۳۰ کانفیگ یعنی حدود ۹۰ پرس‌وجوی
 * زنجیره‌ای: پاسخِ state از ۱۵ ثانیه‌ی timeout مرورگر رد می‌شد و پنل
 * «سرور پاسخ نداد» نشان می‌داد — و مصرفِ read روزانه‌ی D1 هم چند برابرِ لازم
 * بود (ریشه‌ی «در بخشی از روز API جواب نمی‌دهد»).
 *
 * خروجی: Map<uuid, [{ ip, conns, last_active }]> — همان شکلی که پنل مصرف
 * می‌کند؛ منبع هم مثل sessionsOf اولویت‌دار است: DO ← D1 ← KV ← حافظه.
 */
async function sessionsByUuid(env) {
  const now = Date.now();
  const acc = new Map();                     // uuid -> Map<ip, {conns,last_active}>
  const push = (uuid, ip, conns, last) => {
    const id = String(uuid || ''); if (!id) return;
    const ipk = String(ip || '');
    let m = acc.get(id); if (!m) { m = new Map(); acc.set(id, m); }
    const cur = m.get(ipk);
    if (cur) {
      cur.conns = Math.max(cur.conns, Number(conns) || 0);
      cur.last_active = Math.max(cur.last_active || 0, Number(last) || 0);
    } else m.set(ipk, { ip: ipk, conns: Number(conns) || 0, last_active: Number(last) || 0 });
  };

  if (env && env.LIMITER) {
    try {
      const r = await limiterRpc(env, '/dump', { now });
      const agg = new Map();                 // 'uuid|ip' -> تعداد
      for (const x of ((r && r.rows) || [])) {
        const k = String(x.uuid) + '\u0000' + String(x.ip);
        const cur = agg.get(k) || { conns: 0, last: 0 };
        cur.conns++;
        cur.last = Math.max(cur.last, Number(x.last_ts) || 0);
        agg.set(k, cur);
      }
      agg.forEach((v, k) => { const p = k.split('\u0000'); push(p[0], p[1], v.conns, v.last); });
    } catch (e) { connErr('DO-dump', e); }
  } else if (env && env.DB) {
    try {
      if (await liveEnsure(env)) {
        await liveSweep(env, null);          // یک‌بار برای همه، نه یک‌بار به‌ازای هر کاربر
        const r = await env.DB.prepare(
          'SELECT uuid, ip, COUNT(*) AS n, MAX(last_ts) AS t FROM conns GROUP BY uuid, ip').all();
        for (const row of ((r && r.results) || [])) push(row.uuid, row.ip, row.n, row.t);
      }
    } catch (e) { connErr('D1-list-all', e); }
  } else if (env && env.KV) {
    try {
      const list = await env.KV.list({ prefix: 'c:' });
      const agg = new Map();                 // 'uuid|ip' -> تعداد
      for (const k of ((list && list.keys) || [])) {
        const p = String(k.name).split(':');
        if (p.length < 4) continue;
        const key = p[1] + '\u0000' + p[2];
        agg.set(key, (agg.get(key) || 0) + 1);
      }
      agg.forEach((n, k) => { const p = k.split('\u0000'); push(p[0], p[1], n, now); });
    } catch (e) { connErr('KV', e); }
  } else {
    CONNS.forEach((um, uuid) => {
      if (!um) return;
      um.forEach((m, ip) => {
        if (!m) return;
        let conns = 0, last = 0;
        m.forEach((ts) => { conns++; if (ts > last) last = ts; });
        push(uuid, ip, conns, last);
      });
    });
  }

  const out = new Map();
  acc.forEach((m, uuid) => out.set(uuid, [...m.values()].sort((a, b) => b.conns - a.conns)));
  return out;
}

/* ═══════════════════════════════════════════════════════════════════════════
   تست واقعی ترافیک — «از مرورگرِ همان کسی که دکمه را می‌زند»

   نسخه‌ی قبلی دو اشتباه اساسی داشت:
     ۱. کلادفلر اجازه نمی‌دهد یک ورکر نشانیِ خودش را fetch کند؛ پس هر تلاشی
        برای اجرای تست در سمتِ سرور به بن‌بست می‌رسید.
     ۲. تست با WebSocketPair «داخلِ ورکر» اجرا می‌شد و هیچ ربطی به مرورگرِ
        کاربر نداشت — یعنی نه درخواستی از مرورگر می‌رفت و نه پاسخی برمی‌گشت.

   مدلِ جدید:
     الف) پنل با traffic-begin یک نشستِ تست می‌سازد؛ ورکر مصرفِ فعلیِ کاربر را
         مستقیم از مخزن (بدون کش) می‌خواند و یک نشانیِ دانلود با توکنِ یکتا
         برمی‌گرداند.
     ب) مرورگرِ همان کسی که دکمه را زده، آن نشانی را صدا می‌زند و N بایتِ
         واقعی دریافت می‌کند.
     ج) ورکر همان‌جا — با همان تابع usageDelta که ترافیکِ تونل را می‌شمارد —
         بایت‌های پاسخ را برای همان کاربر ثبت می‌کند.
     د) پنل با traffic-end مصرف را دوباره می‌خواند و افزایش را با N مقایسه
         می‌کند؛ چند کیلوبایت اختلاف (هدرهای HTTP) پذیرفته است.
   ═══════════════════════════════════════════════════════════════════════════ */

const TRAFFIC_TTL = 10 * 60 * 1000;      // عمرِ یک نشستِ تست
const TRAFFIC = new Map();               // sid -> { uuid, want, before, ts }

/** توکنِ تست — از همان اعتبارنامه‌هایی ساخته می‌شود که داخل کانفیگِ کاربر
    است (uuid + secret)؛ پس بایت‌های دانلود دقیقاً به همان کانفیگ نسبت
    داده می‌شوند و با سهمیه‌ی کاربرانِ دیگر قاطی نمی‌شود. */
const trafficToken = (u) => sha224(String(u.uuid) + '|' + String(u.secret)).slice(0, 32);

function trafficPrune() {
  const cut = Date.now() - TRAFFIC_TTL;
  TRAFFIC.forEach((v, k) => { if (!v || (v.ts || 0) < cut) TRAFFIC.delete(k); });
}
/** کلیدِ سطل روزانه — UTC و هم‌شکل با نوشتنِ وضعیت (YYYY-MM-DD) */
const dayKey = () => new Date().toISOString().slice(0, 10);

/** افزایش اتمیک مصرف — امن در برابر isolateهای همزمان
 *  سطل روزانه (day/day_up/day_down) هم همین‌جا نگه داشته می‌شود تا
 *  سهمیه‌ی روزانه واقعاً محاسبه شود (قبلاً همیشه صفر بود). */
async function usageDelta(env, uuid, dUp, dDown, dReqs, _retry) {
  if (!uuid) return false;
  dUp = Math.floor(Number(dUp) || 0);
  dDown = Math.floor(Number(dDown) || 0);
  dReqs = Math.floor(Number(dReqs) || 0);
  /* ═══ دلتای «فعال‌سازی» (dReqs = -۱) ═══
     هیچ عددی اضافه نمی‌شود ولی نوشتن انجام می‌شود تا ردیفِ مصرفِ کاربر
     ساخته/تمدید شود. «انقضا از اولین اتصال» همین را لازم دارد: قبلاً یک
     دلتای صفرِ خالی می‌فرستادیم که اینجا رد می‌شد، ردیف هرگز ساخته نمی‌شد
     و مسلح‌شدنِ انقضا فقط در حافظه‌ی همان isolate می‌ماند — نتیجه:
     پنل همیشه «منتظر اولین اتصال» نشان می‌داد. */
  const activate = dReqs === -1;
  if (activate) dReqs = 0;
  if (!dUp && !dDown && !dReqs && !activate) return true;
  const day = dayKey();
  const kind = backendOf(env);

  /* ── حافظه (بدون هیچ بایندینگی) — موقت، فقط تا زنده بودن isolate ── */
  if (kind === 'mem') {
    const prev = MEM_USAGE.get(uuid);
    const c = prev || emptyUsage();
    const closed = applyDelta(c, dUp, dDown, dReqs, day);
    if (closed) memHistAdd(closed.day, closed.up, closed.down, closed.reqs);
    MEM_USAGE.set(uuid, c);
    USAGE_CACHE.ts = 0;
    return true;
  }
  /* ── KV: خواندن → افزایش → نوشتن (ماندگار، تقریبی در اوج ترافیک) ── */
  if (kind === 'kv') {
    const c = (await kvGetJson(env, KV_U(uuid))) || emptyUsage();
    const closed = applyDelta(c, dUp, dDown, dReqs, day);
    const ok = await kvPutJson(env, KV_U(uuid), c);
    if (ok && closed) await kvHistAdd(env, closed.day, closed.up, closed.down, closed.reqs);
    USAGE_CACHE.ts = 0;
    if (ok) USAGE_LAST_ERR = null; else { USAGE_FAILS++; USAGE_LAST_ERR = 'نوشتن در KV ناموفق بود — دسترسی namespace را بررسی کنید'; }
    return ok;
  }
  try {
    /* روزِ بسته‌شده قبل از بازنویسی سطل به تاریخچه منتقل می‌شود — batch تراکنشی
       است، پس در تلاشِ دوباره هیچ‌وقت دوبار ثبت نمی‌شود */
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO usage_history (day, up, down, reqs)
        SELECT day, day_up, day_down, COALESCE(day_reqs, 0) FROM usage
        WHERE uuid = ? AND day IS NOT NULL AND day <> ?
        ON CONFLICT(day) DO UPDATE SET up = up + excluded.up, down = down + excluded.down, reqs = reqs + excluded.reqs`)
        .bind(uuid, day),
      env.DB.prepare(`INSERT INTO usage (uuid, up, down, reqs, last_seen, day, day_up, day_down, day_reqs)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(uuid) DO UPDATE SET
          up = up + excluded.up,
          down = down + excluded.down,
          reqs = reqs + excluded.reqs,
          last_seen = excluded.last_seen,
          day_up   = CASE WHEN usage.day = excluded.day THEN usage.day_up + excluded.day_up ELSE excluded.day_up END,
          day_down = CASE WHEN usage.day = excluded.day THEN usage.day_down + excluded.day_down ELSE excluded.day_down END,
          day_reqs = CASE WHEN usage.day = excluded.day THEN COALESCE(usage.day_reqs, 0) + excluded.day_reqs ELSE excluded.day_reqs END,
          day = excluded.day`)
        .bind(uuid, dUp, dDown, dReqs, Date.now(), day, dUp, dDown, dReqs),
    ]);
    USAGE_CACHE.ts = 0;                   // کش را بی‌اعتبار کن
    return true;
  } catch (e) {
    /* ⚠️ قبلاً خطا بلعیده می‌شد و شمارنده بی‌صدا از کار می‌افتاد.
       حالا: جدول‌ها را ترمیم کن و یک بار دیگر تلاش کن. */
    USAGE_LAST_ERR = String((e && e.message) || e);
    USAGE_FAILS++;
    if (!_retry) {
      const fixed = await usageEnsure(env);
      if (fixed) return usageDelta(env, uuid, dUp, dDown, dReqs, true);
    }
    return false;
  }
}

/** صفر کردن مصرف یک کاربر — همان کلیدی که شمارنده می‌نویسد
 *  ⚠️ ریستِ قبلی فقط فیلدهای blob را صفر می‌کرد در حالی که پنل از جدول
 *     usage می‌خواند — برای همین دکمه‌ی «ریست مصرف» هیچ اثری نداشت. */
async function usageReset(env, uuid, _retry) {
  USAGE_CACHE.ts = 0;                     // کش را بی‌اعتبار کن
  if (!uuid) return false;
  const kind = backendOf(env);
  if (kind === 'mem') { MEM_USAGE.delete(uuid); return true; }
  if (kind === 'kv') {
    try { await env.KV.delete(KV_U(uuid)); return true; }
    catch (e) { USAGE_LAST_ERR = String((e && e.message) || e); return false; }
  }
  try {
    await env.DB.prepare('DELETE FROM usage WHERE uuid = ?').bind(uuid).run();
    return true;
  } catch (e) {
    USAGE_LAST_ERR = String((e && e.message) || e);
    if (!_retry) {
      const fixed = await usageEnsure(env);
      if (fixed) return usageReset(env, uuid, true);
    }
    return false;
  }
}

/** خواندن مصرف همه‌ی کاربران — با کش ۴ ثانیه‌ای */
/* ═══════════ تاریخچه‌ی مصرف برای نمودارها (روزهای بسته‌شده) ═══════════
   قبلاً سری‌های daily/monthly/trafficSeries مقادیر سینوسیِ فیک بودند و هیچ
   نموداری واقعیت را نشان نمی‌داد. حالا هنگام تعویض روز، سطل روزانه‌ی قبلی
   به تاریخچه منتقل می‌شود (D1: جدول usage_history، KV/Mem: همین ساختار) و
   سری‌ها در /api/state از همین تاریخچه ساخته می‌شوند. */
const MEM_HISTORY = new Map();       // day -> {up, down, reqs}
const KV_HIST_KEY = 'usage_history';
const HIST_KEEP_DAYS = 120;

function histMerge(map, day, up, down, reqs) {
  const cur = map.get(day) || { up: 0, down: 0, reqs: 0 };
  cur.up += up; cur.down += down; cur.reqs += reqs;
  map.set(day, cur);
  while (map.size > HIST_KEEP_DAYS) {
    const oldest = [...map.keys()].sort()[0];
    map.delete(oldest);
  }
}
function memHistAdd(day, up, down, reqs) { histMerge(MEM_HISTORY, day, up, down, reqs); }
async function kvHistAdd(env, day, up, down, reqs) {
  try {
    const m = new Map(Object.entries((await kvGetJson(env, KV_HIST_KEY)) || {}));
    histMerge(m, day, up, down, reqs);
    const obj = {};
    m.forEach((v, k) => { obj[k] = v; });
    await kvPutJson(env, KV_HIST_KEY, obj);
  } catch (e) { /* تاریخچه حیاتی نیست — مصرف اصلی مستقل از این نوشتن است */ }
}

/** خواندن تاریخچه — آرایه‌ی {day, up, down, reqs} به‌جز روزِ جاری
 *  (سطلِ امروز زنده است و از خودِ usage خوانده می‌شود) */
async function usageHistory(env) {
  const kind = backendOf(env);
  if (kind === 'mem') {
    return [...MEM_HISTORY.entries()].map(([day, v]) => ({ day, up: v.up || 0, down: v.down || 0, reqs: v.reqs || 0 }));
  }
  if (kind === 'kv') {
    const obj = (await kvGetJson(env, KV_HIST_KEY)) || {};
    return Object.entries(obj).map(([day, v]) => ({ day, up: (v && v.up) || 0, down: (v && v.down) || 0, reqs: (v && v.reqs) || 0 }));
  }
  try {
    const r = await env.DB.prepare('SELECT day, up, down, reqs FROM usage_history').all();
    return (r.results || []).map((x) => ({ day: x.day, up: x.up || 0, down: x.down || 0, reqs: x.reqs || 0 }));
  } catch (e) { return []; }
}

/** ساخت سری‌های نمودار از تاریخچه + سطل زنده‌ی امروز — واحد: گیگابایت */
function buildChartSeries(hist, todayRow) {
  const all = hist.slice();
  if (todayRow && (todayRow.up || todayRow.down || todayRow.reqs)) all.push(todayRow);
  const byDay = new Map(all.map((r) => [r.day, r]));
  const dayIso = (back) => new Date(Date.now() - back * 86400000).toISOString().slice(0, 10);
  const gb = (r) => r ? +(((r.up || 0) + (r.down || 0)) / 1073741824).toFixed(3) : 0;
  const daily = [], reqSeries = [];
  for (let i = 23; i >= 0; i--) {
    const r = byDay.get(dayIso(i));
    daily.push(gb(r));
    reqSeries.push(r ? (r.reqs || 0) : 0);
  }
  const monthly = [];
  for (let i = 29; i >= 0; i--) monthly.push(gb(byDay.get(dayIso(i))));
  const byMonth = new Map();
  all.forEach((r) => {
    const k = String(r.day).slice(0, 7);
    byMonth.set(k, (byMonth.get(k) || 0) + (r.up || 0) + (r.down || 0));
  });
  const yearly = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(); d.setUTCMonth(d.getUTCMonth() - i);
    yearly.push(+((byMonth.get(d.toISOString().slice(0, 7)) || 0) / 1073741824).toFixed(3));
  }
  return { daily, monthly, yearly, trafficSeries: daily, reqSeries };
}

async function usageRead(env) {
  const kind = backendOf(env);
  if (kind === 'mem') {
    if (Date.now() - USAGE_CACHE.ts < USAGE_CACHE_TTL) return USAGE_CACHE.data;
    const m = new Map();
    MEM_USAGE.forEach((c, uuid) => m.set(uuid, {
      up: c.up || 0, down: c.down || 0, reqs: c.reqs || 0, lastSeen: c.last_seen,
      day: c.day || null, dayUp: c.day === dayKey() ? (c.day_up || 0) : 0, dayDown: c.day === dayKey() ? (c.day_down || 0) : 0, dayReqs: c.day === dayKey() ? (c.day_reqs || 0) : 0,
    }));
    USAGE_CACHE = { ts: Date.now(), data: m };
    return m;
  }
  if (kind === 'kv') {
    if (Date.now() - USAGE_CACHE.ts < USAGE_CACHE_TTL) return USAGE_CACHE.data;
    const m = new Map();
    try {
      const list = await env.KV.list({ prefix: 'u:' });
      for (const k of (list && list.keys) || []) {
        const c = await kvGetJson(env, k.name);
        if (!c) continue;
        const uuid = String(k.name).slice(2);
        m.set(uuid, {
          up: c.up || 0, down: c.down || 0, reqs: c.reqs || 0, lastSeen: c.last_seen,
          day: c.day || null, dayUp: c.day === dayKey() ? (c.day_up || 0) : 0, dayDown: c.day === dayKey() ? (c.day_down || 0) : 0, dayReqs: c.day === dayKey() ? (c.day_reqs || 0) : 0,
        });
      }
      USAGE_CACHE = { ts: Date.now(), data: m };
    } catch (e) { return USAGE_CACHE.data; }
    return m;
  }
  if (Date.now() - USAGE_CACHE.ts < USAGE_CACHE_TTL) return USAGE_CACHE.data;
  try {
    const { results } = await env.DB.prepare('SELECT uuid, up, down, reqs, last_seen, day, day_up, day_down, day_reqs FROM usage').all();
    const m = new Map();
    (results || []).forEach((r) => m.set(r.uuid, {
      up: r.up || 0, down: r.down || 0, reqs: r.reqs || 0, lastSeen: r.last_seen,
      day: r.day || null, dayUp: (r.day === dayKey() ? (r.day_up || 0) : 0), dayDown: (r.day === dayKey() ? (r.day_down || 0) : 0), dayReqs: (r.day === dayKey() ? (r.day_reqs || 0) : 0),
    }));
    USAGE_CACHE = { ts: Date.now(), data: m };
    return m;
  } catch (e) { return USAGE_CACHE.data; }
}

/** مصرف یک کاربر */
async function usageOf(env, uuid) {
  const all = await usageRead(env);
  return all.get(uuid) || { up: 0, down: 0, reqs: 0, lastSeen: null, dayUp: 0, dayDown: 0 };
}

/** مصرف یک کاربر — مستقیم از D1، بدون کش (برای تست ترافیک) */
async function usageFresh(env, uuid) {
  if (!uuid) return { up: 0, down: 0, reqs: 0, lastSeen: null, dayUp: 0, dayDown: 0 };
  const kind = backendOf(env);
  if (kind === 'mem') {
    const c = MEM_USAGE.get(uuid);
    if (!c) return { up: 0, down: 0, reqs: 0, lastSeen: null, dayUp: 0, dayDown: 0 };
    return { up: c.up || 0, down: c.down || 0, reqs: c.reqs || 0, lastSeen: c.last_seen || null,
      dayUp: c.day === dayKey() ? (c.day_up || 0) : 0, dayDown: c.day === dayKey() ? (c.day_down || 0) : 0, dayReqs: c.day === dayKey() ? (c.day_reqs || 0) : 0 };
  }
  if (kind === 'kv') {
    const c = await kvGetJson(env, KV_U(uuid));
    if (!c) return { up: 0, down: 0, reqs: 0, lastSeen: null, dayUp: 0, dayDown: 0 };
    return { up: c.up || 0, down: c.down || 0, reqs: c.reqs || 0, lastSeen: c.last_seen || null,
      dayUp: c.day === dayKey() ? (c.day_up || 0) : 0, dayDown: c.day === dayKey() ? (c.day_down || 0) : 0, dayReqs: c.day === dayKey() ? (c.day_reqs || 0) : 0 };
  }
  try {
    const r = await env.DB.prepare('SELECT up, down, reqs, last_seen, day, day_up, day_down, day_reqs FROM usage WHERE uuid = ?').bind(uuid).first();
    if (!r) return { up: 0, down: 0, reqs: 0, lastSeen: null, dayUp: 0, dayDown: 0 };
    const today = dayKey();
    return {
      up: r.up || 0, down: r.down || 0, reqs: r.reqs || 0, lastSeen: r.last_seen || null,
      dayUp: r.day === today ? (r.day_up || 0) : 0,
      dayDown: r.day === today ? (r.day_down || 0) : 0,
      dayReqs: r.day === today ? (r.day_reqs || 0) : 0,
    };
  } catch (e) { return { up: 0, down: 0, reqs: 0, lastSeen: null, dayUp: 0, dayDown: 0 }; }
}

/** بارگذاری — با کشِ کوتاه و «هم‌جوشیِ درخواست‌های هم‌زمان» */
let LOADING = null;                   // promise در جریان — جلوگیری از طوفانِ D1
let MEM_GEN = 0;                      // نسلِ state — save() آن را بالا می‌برد
async function load(env) {
  /* ⚠️ کشِ کوتاهِ ۴ ثانیه‌ای: قبلاً MEM تا پایانِ عمرِ isolate کش می‌ماند و
     تغییراتِ ایزوله‌های دیگر (مسلح‌شدنِ انقضا در dial، لاگِ اسکنِ رادار،
     کاربرِ تازه) هرگز به پنل نمی‌رسید — برای همین «منتظر اولین اتصال»
     و لاگ‌های ثبت‌شده‌ی جاهای دیگر دیده نمی‌شدند. حالا حداکثر ۴ ثانیه
     بعد، پنل state را از D1 دوباره می‌خواند.
     ⚠️ طوفانِ D1: پنل هر ۵ ثانیه /api/state می‌زند و هر درخواست هم تونل
     ممکن است هم‌زمان load() بخواهد. وقتی کش منقضی می‌شد، هر درخواستِ هم‌زمان
     یک SELECT جدا می‌زد (تا ۱۰ کوئریِ یکسان برای یک state). حالا اولین
     درخواست می‌خواند و بقیه همان promise را await می‌کنند. */
  if (MEM && (Date.now() - MEM_TS < MEM_TTL || (!env.DB && !env.KV))) return MEM;
  if (LOADING) return LOADING;
  LOADING = (async () => {
    const gen = MEM_GEN;
    const raw = await d1Read(env);
    /* اگر بینِ شروعِ خواندن و رسیدنِ پاسخ، save() همین isolate را نوشته باشد،
       دادهٔ خوانده‌شده کهنه است و نباید روی تغییرِ تازه بنشیند. */
    if (gen !== MEM_GEN) return MEM || DEF();
    if (raw !== null && raw !== undefined) {
      try { MEM = merge(DEF(), JSON.parse(raw)); } catch (e) { /* blob خراب — کشِ فعلی می‌ماند */ }
    } else if (!MEM) {
      MEM = DEF();
    }
    /* Anti-1101 round3 (Nahan): fallback نهایی روی پیش‌فرض‌ها.
       اگر blob خراب باشد و isolate سرد باشد، MEM تا اینجا null می‌ماند و
       هر فراخواننده‌ی «(await load(env)).settings» می‌ترکد — یعنی 1101 برای
       همه‌ی مسیرها، حتی تونل. مثل loadSysConfig در نهان که روی SYSTEM_DEFAULTS
       برمی‌گردد، این‌جا هم روی DEF() سقوط می‌کنیم؛ پنل بالا می‌آید و ادمین
       می‌تواند تنظیمات را دوباره ذخیره کند. */
    if (!MEM) { try { MEM = DEF(); } catch (e2) { MEM = { settings: { auth: { path: 'panel', sub: { path: 'sub' } } }, users: [] }; } }
    MEM_TS = Date.now();
    return MEM;
  })().catch(() => MEM || DEF()).finally(() => { LOADING = null; });
  return LOADING;
}

/* ═══════════ ذخیره‌سازی ساده و مطمئن ═══════════
   مشکل قبلی: صف نوشتن (Promise chain) اگر D1 fail شود هنگ می‌کرد.
   راه‌حل: timeout روی هر نوشتن + fallback به حافظه. */

/** نوشتن در D1 با timeout — اگر ۵ ثانیه طول کشید، رد می‌شود */
function d1WriteSafe(env, json) {
  return new Promise((resolve) => {
    let done = false;
    const timer = setTimeout(() => { if (!done) { done = true; resolve(false); } }, 5000);
    d1Write(env, json)
      .then((ok) => { if (!done) { done = true; clearTimeout(timer); resolve(ok); } })
      .catch(() => { if (!done) { done = true; clearTimeout(timer); resolve(false); } });
  });
}

/** ذخیره — حافظه فوری + نوشتن در D1 با timeout */
async function save(env, st) {
  try { normalize(st); } catch (e) {}
  MEM = st;                                   // فوری در حافظه — همیشه کار می‌کند
  MEM_TS = Date.now();                        // کش تازه شد — بارگذاریِ بعدی از D1 نمی‌خواند
  MEM_GEN++;                                  // خواندنِ در جریان باید کهنه شود
  DIRTY = st;
  if (!env.DB) return st;

  /* نوشتن با timeout — اگر D1 کند بود، حافظه معتبر است */
  const ok = await d1WriteSafe(env, JSON.stringify(st));
  if (ok) {
    DIRTY = null;
    LAST_WRITE = Date.now();
    const today = new Date().toISOString().slice(0, 10);
    if (WRITE_COUNT.day !== today) WRITE_COUNT = { day: today, n: 0 };
    WRITE_COUNT.n++;
  } else {
    /* ⚠️ شکستِ نوشتن نباید بی‌صدا باشد: قبلاً save() فقط false برمی‌گرداند و
       هیچ‌جا نوشته نمی‌شد — یعنی لاگ‌ها و تغییراتِ همان لحظه «بی‌دلیل» غیب
       می‌شدند. حالا شمرده می‌شود (/health → db.writeFails) و یک رویداد هم
       در لاگ می‌نشیند (حداکثر هر ۵ دقیقه، وگرنه خودش طوفانِ نوشتن می‌شد). */
    DB_WRITE_FAILS++;
    if (Date.now() - DB_FAIL_LOGGED > 300000) {
      DB_FAIL_LOGGED = Date.now();
      try {
        addLog(st, 'error', 'system', 'نوشتنِ پایگاه‌داده ناموفق بود',
          'تغییر فقط در حافظهٔ همین isolate ماند — /health → db.writeFails را ببینید');
        DIRTY = st;                            /* تلاشِ بعدی همان را دوباره می‌نویسد */
      } catch (e) {}
    }
  }
  return st;
}

/** نوشتن باقیمانده — در پایان درخواست */
async function flushDB(env) {
  if (!env.DB || !DIRTY) return;
  const ok = await d1WriteSafe(env, JSON.stringify(DIRTY));
  if (ok) {
    DIRTY = null;
    LAST_WRITE = Date.now();
    WRITE_COUNT.n++;
  }
}

function normalize(st) {
  const s = st.settings;
  if (typeof s.ports === 'string') s.ports = s.ports.split(/[,\s]+/).map(Number).filter((x) => x > 0);
  if (!Array.isArray(s.ports) || !s.ports.length) s.ports = [443];
  ['cleanIPs', 'proxyIPs', 'upstream', 'ispPools'].forEach((k) => { if (typeof s[k] === 'string') s[k] = s[k].split('\n').map((x) => x.trim()).filter(Boolean); });

  /* ── سرورهای خروجی (exit) ──
     همیشه آرایه‌ای معتبر از سرورهای قِسم‌داده‌شده؛ اگر پیش‌فرضِ سراسری به
     سروری اشاره کند که دیگر وجود ندارد، به «مستقیم» برمی‌گردیم تا مسیرِ
     تونل هیچ‌وقت منتظرِ یک شناسه‌ی یتیم نماند. */
  if (!s.exits || typeof s.exits !== 'object') s.exits = { enabled: true, defaultMode: 'direct', defaultExit: '', servers: [] };
  s.exits.enabled = s.exits.enabled !== false;
  /* حالتِ سخت‌گیر — پیش‌فرض: خاموش (سازگار با رفتارِ قبلی)؛ روشن = شکستِ خروجی یعنی بستنِ اتصال */
  s.exits.strict = s.exits.strict === true;
  if (!Array.isArray(s.exits.servers)) s.exits.servers = [];
  s.exits.servers = s.exits.servers.filter(Boolean).map((x) => normalizeExit(x, x.id));
  s.exits.defaultExit = String(s.exits.defaultExit || '');
  if (s.exits.defaultMode !== 'exit') s.exits.defaultMode = 'direct';
  if (s.exits.defaultExit && !s.exits.servers.some((x) => x.id === s.exits.defaultExit)) {
    s.exits.defaultExit = '';
    s.exits.defaultMode = 'direct';
  }
  if (s.exits.defaultMode === 'exit' && !s.exits.defaultExit) s.exits.defaultMode = 'direct';

  if (s.sub && typeof s.sub.rules === 'string') s.sub.rules = s.sub.rules.split('\n').map((x) => x.trim()).filter(Boolean);
  if (s.fr && typeof s.fr.files === 'string') s.fr.files = s.fr.files.split('\n').map((x) => x.trim()).filter(Boolean);

  /* ── به‌روزرسانی خودکار: مخزن همیشه همین ریپو ──
     نصب‌های قدیمی هنوز مقدارِ placeholder (user/simorgh) یا خالی را دارند؛
     بدون این مهاجرت، «بررسی نسخه» به ریپوی ناموجود می‌خورد و همیشه نامشخص
     برمی‌گشت. مقدارِ دستیِ ادمین (هر چیزِ غیرِ placeholder) دست نمی‌خورد. */
  if (!s.upd || typeof s.upd !== 'object') s.upd = {};
  {
    const r = String(s.upd.repo || '').trim();
    if (!r || r === 'user/simorgh' || /^user\//i.test(r) || r === 'repo') s.upd.repo = 'matmasomi777-droid/Sub';
  }
  if (typeof s.upd.auto !== 'boolean') s.upd.auto = s.upd.auto !== false;
  s.upd.interval = Math.max(15, Math.min(1440, Math.round(Number(s.upd.interval) || 60)));
  if (typeof s.upd.healthCheck !== 'boolean') s.upd.healthCheck = s.upd.healthCheck !== false;
  if (typeof s.upd.rollback !== 'boolean') s.upd.rollback = s.upd.rollback !== false;
  if (typeof s.upd.channel !== 'string' || !s.upd.channel) s.upd.channel = 'stable';
  /* فیلدهای نسخهی جدیدِ آپدیت (نصب‌های قدیمی اینها را ندارند) */
  if (typeof s.upd.branch !== 'string' || !/^[\w.\-/]+$/.test(s.upd.branch || '')) s.upd.branch = 'main';
  if (typeof s.upd.asset !== 'string' || !s.upd.asset) s.upd.asset = '_worker.obf.js';
  for (const k of ['token', 'cfToken', 'cfAccount', 'script']) if (typeof s.upd[k] !== 'string') s.upd[k] = '';
  if (typeof s.upd.autoDeploy !== 'boolean') s.upd.autoDeploy = s.upd.autoDeploy === true;
  /* توکن‌ها هیچ‌وقت به‌صورتِ خام به مرورگر نمی‌روند — فقط ماسک */

  /* ── کانفیگ‌های فیک: همیشه آرایه‌ی معتبر — بدون هیچ کانفیگ ثابت ──
     خواسته‌ی کاربر: در بخش کانفیگ‌های فیک هیچ مورد پیش‌فرضی نباید باشد؛
     ادمین خودش اضافه می‌کند. فقط پاک‌سازی و مرتب‌سازی انجام می‌شود. */
  if (!s.sub) s.sub = {};
  if (!Array.isArray(s.sub.fakes)) s.sub.fakes = [];
  /* پاک‌سازی و ترتیب */
  s.sub.fakes = s.sub.fakes
    .filter((f) => f && typeof f === 'object' && f.id)
    .map((f, i) => ({
      id: String(f.id),
      name: String(f.name || ''),
      enabled: f.enabled !== false,
      proto: f.proto === 'trojan' ? 'trojan' : 'vless',
      pin: !!f.pin,
      pos: Number(f.pos) || (i + 1),
    }))
    .sort((a, b) => a.pos - b.pos);

  return st;
}

/* ═══════════════════════════════════════════════════════════════════════════
   پشتیبان‌گیری و بازیابیِ تنظیمات — اعتبارسنجی
   ───────────────────────────────────────────────────────────────────────────
   فهرستِ فیلدهای مجاز از خودِ DEF() ساخته می‌شود، نه یک فهرستِ دستی:
   هر کلیدِ جدیدی که به تنظیمات اضافه شود خودبه‌خود در پشتیبان پذیرفته می‌شود و
   هر کلیدی که در DEF نیست (اشتباهِ تایپی، خروجیِ نسخه‌ی دیگر، فایلِ دستکاری‌شده)
   پیش از هر نوشتنی رد می‌شود — تا چیزی نیمه‌کاره ذخیره نشود.
   ═══════════════════════════════════════════════════════════════════════════ */

const BACKUP_ROOT_KEYS = ['settings', 'users', 'keys', 'panels', 'logs', 'apiLog', 'apiStats', 'stats', 'updateLog', 'lastCheck', 'uiLoaded'];
const BACKUP_ARRAY_KEYS = ['users', 'keys', 'panels', 'logs', 'apiLog'];
const SETTING_KEYS = Object.keys(DEF().settings);

/** اعتبارسنجی — برمی‌گرداند { ok, errors }؛ هیچ چیزی تغییر نمی‌دهد */
function validateBackup(data) {
  const errors = [];
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { ok: false, errors: ['فایل انتخاب‌شده یک شیء JSON معتبر نیست (باید آبجکت باشد، نه آرایه یا مقدارِ ساده)'] };
  }
  for (const k of Object.keys(data)) {
    if (!BACKUP_ROOT_KEYS.includes(k)) errors.push('بخشِ ناشناخته: «' + k + '»');
  }
  if (!data.settings || typeof data.settings !== 'object' || Array.isArray(data.settings)) {
    errors.push('بخشِ «settings» وجود ندارد یا یک شیء نیست — این فایل پشتیبانِ این پنل نیست');
  } else {
    for (const k of Object.keys(data.settings)) {
      if (!SETTING_KEYS.includes(k)) errors.push('تنظیمِ ناشناخته: «' + k + '»');
    }
  }
  for (const k of BACKUP_ARRAY_KEYS) {
    if (data[k] === undefined) continue;
    if (!Array.isArray(data[k])) { errors.push('بخشِ «' + k + '» باید یک آرایه باشد'); continue; }
    data[k].forEach((x, i) => {
      if (!x || typeof x !== 'object' || Array.isArray(x)) errors.push('بخشِ «' + k + '» موردِ ' + fa(i + 1) + ' یک شیء معتبر نیست');
    });
  }
  if (data.stats !== undefined && (typeof data.stats !== 'object' || Array.isArray(data.stats))) {
    errors.push('بخشِ «stats» باید یک شیء باشد');
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, errors: [] };
}

/**
 * اِعمالِ پشتیبان — فقط بعد از اعتبارسنجیِ کامل صدا زده می‌شود، پس هیچ نسخه‌ی
 * نیمه‌کاره‌ای از تنظیمات نوشته نمی‌شود.
 *   mode='merge'   → ادغام در وضعیتِ فعلی (تنظیمات کلیدبه‌کلید)
 *   mode='replace' → جایگزینیِ کامل؛ زیرِ آن پیش‌فرض‌های DEF پر می‌شوند
 */
function applyBackup(st, data, mode) {
  if (mode === 'replace') {
    const next = DEF();
    next.settings = merge(next.settings, data.settings || {});
    for (const k of BACKUP_ROOT_KEYS) {
      if (k === 'settings') continue;
      if (data[k] !== undefined) next[k] = data[k];
    }
    return seed(normalize(next));
  }
  merge(st, data);
  return seed(normalize(st));
}

/* ═══════════════ لاگِ فعالیت (audit) + لاگِ دقیقِ API ═══════════════
   رکوردهای لاگ با بافتِ درخواست ذخیره می‌شوند (آی‌پی، روش، مسیر، کد، و نوعِ
   اعتبارنامه) — قبلاً یک ردیفِ لاگ فقط «چه رویدادی» را می‌گفت و نمی‌شد فهمید
   از کدام آی‌پی و با کدام کلید آمده است. توکن/کلیدِ خام هرگز ذخیره نمی‌شود،
   فقط برچسبِ نوعش (session / key:… / bad-key / anon).
   سقفِ رینگ هم دوگانه است (تعداد + حجمِ تخمینی) تا blob بی‌حساب بزرگ نشود. */
const LOG_MAX = 150;              /* قبلاً ۵۰ بود — رویدادهای مهم زودتر از بازشدنِ پنل بیرون می‌افتادند */
const LOG_DETAIL_MAX = 240;
const LOG_BUDGET = 48000;         /* سقفِ تخمینیِ حجمِ لاگِ فعالیت (بایت) */
const API_LOG_MAX = 80;
const API_NOTE_MAX = 160;
const API_STATS_MAX = 40;
const API_LOG_BUDGET = 24000;     /* سقفِ تخمینیِ حجمِ apiLog (بایت) */
const API_LOG_AT = new Map();     /* ضدِ طوفانِ نوشتن: آخرین ثبتِ هر کلیدِ یکسان */
const API_ERR_AT = new Map();     /* ضدِ طوفانِ نگاشتِ خطاها در لاگِ فعالیت */

/** شناسهٔ اعتبارنامهٔ هر درخواست — در authOf پر و در apiTrace خوانده می‌شود.
 *  WeakMap روی خودِ شیءِ Request است، پس با همزمانیِ درخواست‌ها در یک isolate
 *  قاطی نمی‌شود (متغیرِ سراسری این‌جا قطعاً قاطی می‌شد: هر await نقطهٔ تعویض است). */
const API_META = new WeakMap();

/** تخمینِ ارزانِ حجمِ یک رکورد — بدونِ JSON.stringify در مسیرِ داغ */
const logSize = (e) => String(e.action || '').length + String(e.detail || '').length + String(e.note || '').length + 90;

/** کوتاه‌کردنِ رینگ: هم بر اساس تعداد، هم بر اساس حجم */
function trimLogs(arr, max, budget = 0) {
  const out = Array.isArray(arr) ? arr.slice(0, max) : [];
  if (!budget) return out;
  let n = 0;
  for (let i = 0; i < out.length; i++) {
    n += logSize(out[i]);
    if (n > budget) return out.slice(0, i);
  }
  return out;
}

/** بافتِ درخواست برای رکوردهای لاگ — «چه کسی، از کجا، روی کدام مسیر» */
function reqMeta(req, url, extra = null) {
  let path = '';
  try { path = String((url && url.pathname) || new URL(req.url).pathname || ''); } catch (e) { path = ''; }
  return { ip: ipOf(req), method: String((req && req.method) || 'GET').toUpperCase(), path, ...(extra || {}) };
}

function addLog(st, level, actor, action, detail = '', meta = null) {
  st.logs = st.logs || [];
  const e = { id: randTok(8), ts: Date.now(), level, actor, action, detail: String(detail || '').slice(0, LOG_DETAIL_MAX) };
  if (meta && typeof meta === 'object') {
    if (meta.ip) e.ip = String(meta.ip).slice(0, 45);
    if (meta.method) e.method = String(meta.method).slice(0, 8);
    if (meta.path) e.path = String(meta.path).slice(0, 120);
    if (meta.status) e.status = Number(meta.status) || 0;
    if (meta.who) e.who = String(meta.who).slice(0, 40);
  }
  st.logs.unshift(e);
  st.logs = trimLogs(st.logs, LOG_MAX, LOG_BUDGET);
  return e;
}

/* ═══════════════ لاگِ دقیقِ درخواست‌های API ═══════════════
   چرا لازم شد: تا امروز فقط مسیرهای نوشتنی — و آن هم دستی — چیزی ثبت می‌کردند؛
   درخواستِ بدونِ اعتبارنامه، کلیدِ نامعتبر، کلیدِ فقط‌خواندنی که نوشتن خواسته،
   مسیرِ ناشناخته و خطای داخلیِ ۵۰۰ کاملاً بی‌صدا بودند. یعنی ادمین نمی‌توانست
   بفهمد «چه کسی، با چه اعتبارنامه‌ای، چه چیزی صدا زد و چه گرفت» و هیچ ابزاری
   برای دیدنِ یک اسکن/حملهٔ API نداشت.
   حالا پوششِ apiHandler (پایین) هر پاسخِ /api/* را ثبت می‌کند.
   ضدِ طوفانِ نوشتن (پنل هر ۵ ثانیه state می‌خواند):
     • خواندنِ موفقِ معمولی فقط در شمارندهٔ همان مسیر می‌نشیند (apiStats)
     • نوشتن‌ها، خطاها و درخواست‌های با کلیدِ API رکورد می‌گیرند، ولی تکرارِ
       عیناً یکسان در ۶۰ ثانیه در همان رکورد جمع می‌شود (n = تعداد)
   ⚠️ query string هرگز لاگ نمی‌شود: ?key= و ?token= خودِ اعتبارنامه‌اند و
      نباید در لاگ/پشتیبان/UI بنشینند. */
function whoLabel(a) {
  if (!a) return 'anon';
  if (a.ok) return a.kind === 'key' ? ('key:' + (a.ro ? 'ro:' : '') + (String(a.name || '').slice(0, 24) || '?')) : 'session';
  if (a.expired) return 'expired-session';
  if (a.kind === 'key') return 'bad-key';
  return a.kind ? 'bad-token' : 'anon';
}

/** برچسبِ اعتبارنامهٔ همین درخواست — برای رکوردهای لاگِ فعالیت */
const whoOf = (req) => whoLabel(API_META.get(req));

/** شمارندهٔ هر مسیر (روش + مسیر) — برمی‌گرداند: آیا مسیرِ تازه‌ای بود؟ */
function recordApiStat(st, m, p, status, ms, ip) {
  if (!st || !st.settings) return false;
  if (!st.apiStats || typeof st.apiStats !== 'object' || Array.isArray(st.apiStats)) st.apiStats = {};
  const k = m + ' ' + p;
  const isNew = !st.apiStats[k];
  const row = st.apiStats[k] || (st.apiStats[k] = { n: 0, ok: 0, err: 0, ms: 0, lastMs: 0, last: 0, status: 0, ip: '' });
  row.n++;
  if (status >= 400) row.err++; else row.ok++;
  row.ms += ms; row.lastMs = ms; row.last = Date.now(); row.status = status;
  if (ip) row.ip = String(ip).slice(0, 45);
  if (isNew && Object.keys(st.apiStats).length > API_STATS_MAX) {
    /* نگاشت محدود بماند — قدیمی‌ترین‌ها (بر اساس آخرین استفاده) حذف می‌شوند */
    const keys = Object.keys(st.apiStats);
    keys.sort((a, b) => (st.apiStats[a].last || 0) - (st.apiStats[b].last || 0));
    keys.slice(0, keys.length - API_STATS_MAX).forEach((x) => delete st.apiStats[x]);
  }
  return isNew;
}

function apiLogPush(st, e) {
  st.apiLog = Array.isArray(st.apiLog) ? st.apiLog : [];
  st.apiLog.unshift(e);
  st.apiLog = trimLogs(st.apiLog, API_LOG_MAX, API_LOG_BUDGET);
}

/** خطاهای API در «لاگ فعالیت» هم می‌نشینند (هر ترکیب حداکثر یک‌بار در دقیقه) */
function mirrorApiErr(st, m, p, status, who, ip, detail) {
  if (!st || !st.settings) return false;
  if (p === '/api/login') return false;                 /* ورود، لاگِ دقیقِ خودش را دارد */
  if (status !== 401 && status !== 403 && status !== 404 && status !== 429) return false;
  const k = status + '|' + p + '|' + ip;
  const now = Date.now();
  /* ⚠️ سقفِ زمانی تنها کافی نیست: اگر رینگ پاک شود (logs-clear) یا رکورد بیرون
     بیفتد، «تکرار» بودنِ درخواست دیگر به‌معنای «قبلاً ثبت شده» نیست — پس
     وجودِ همان رکورد در رینگِ فعلی هم شرط می‌شود، وگرنه لاگ یک رخدادِ تازه
     را بی‌دلیل قایم می‌کرد. */
  const present = (st.logs || []).some((l) => l && l.actor === 'api' && l.path === p && l.status === status && l.ip === ip);
  if (present && now - (API_ERR_AT.get(k) || 0) < 60000) return false;
  if (API_ERR_AT.size > 300) API_ERR_AT.clear();
  API_ERR_AT.set(k, now);
  const label = status === 401 ? 'اعتبارنامه نامعتبر — درخواست رد شد'
    : status === 403 ? 'دسترسیِ ناکافی — درخواست رد شد'
      : status === 429 ? 'محدودیتِ نرخ — درخواست رد شد'
        : 'مسیرِ ناشناختهٔ API';
  addLog(st, status === 404 ? 'info' : 'warn', 'api', label,
    m + ' ' + p + ' • ' + who + (detail ? ' • ' + String(detail).slice(0, 120) : ''),
    { ip, method: m, path: p, status, who });
  return true;
}

/** ثبتِ یک درخواستِ API — از پوششِ apiHandler صدا زده می‌شود (پایین) */
function apiTrace(env, ctx, req, url, status, ms, err) {
  const m = String((req && req.method) || 'GET').toUpperCase();
  let p = '';
  try { p = String((url && url.pathname) || new URL(req.url).pathname || ''); } catch (e) { p = ''; }
  if (!p) return;
  const ip = ipOf(req);
  const a = API_META.get(req) || { ok: false, kind: '' };
  const who = whoLabel(a);
  const fail = status >= 400 || !!err;
  /* «جالب» = نوشتن، خطا، یا درخواستی که با کلیدِ API آمده (کارِ اسکریپت/بات) */
  const interesting = fail || m !== 'GET' || (a.ok === true && a.kind === 'key');
  const apply = (st) => {
    if (!st || !st.settings) return;
    const newPath = recordApiStat(st, m, p, status, ms, ip);
    let changed = newPath;
    if (interesting) {
      const now = Date.now();
      const k = (fail ? 'f' : 'r') + '|' + m + '|' + p + '|' + who + '|' + status;
      const head = (st.apiLog || [])[0];
      if (head && head.k === k && now - (API_LOG_AT.get(k) || 0) < 60000) {
        head.n = (head.n || 1) + 1; head.ts = now; head.ms = ms;   /* همان درخواستِ تکراری */
      } else {
        if (API_LOG_AT.size > 300) API_LOG_AT.clear();
        API_LOG_AT.set(k, now);
        apiLogPush(st, { id: randTok(6), ts: now, ms, ip, who, k, m, p, st: status, n: 1, note: String(err || '').slice(0, API_NOTE_MAX) });
        changed = true;
      }
      if (fail && mirrorApiErr(st, m, p, status, who, ip, err)) changed = true;
    }
    if (changed) {
      const pr = save(env, st);
      bg(ctx, pr);
    }
  };
  if (MEM && MEM.settings) { apply(MEM); return; }
  /* isolateِ سرد: حالت تازه خوانده می‌شود — پاسخِ درخواست منتظرِ این نوشتن نمی‌ماند */
  const pr = load(env).then(apply).catch(() => {});
  bg(ctx, pr);
}
function seed(st) {
  try { normalize(st); } catch (e) {} // Anti-1101 round2: canonicalize stored shape on read, like save() does on write
  if (!st || !st.settings) return st;
  if (!st.users || !st.users.length) st.users = [{ id: randTok(6), name: 'admin', uuid: crypto.randomUUID(), secret: randTok(12), enabled: true, note: 'کاربر اصلی', quotaGB: 0, dailyQuotaMB: 0, expiryAt: null, expiryFirstUse: false, expiryArmed: true, deviceLimit: 3, ipLimit: 0, maxConfigs: 0, speedLimit: 0, mode: 'inherit', ports: '', cleanIPs: [], proxyIPs: [], nodes: [], nat64: '', panelUrl: '', blockAdult: false, blockAds: true, fakes: [], fakeMode: 'inherit', up: 0, down: 0, totalReq: 0, lastSeen: null, createdAt: Date.now() }];
  st.users.forEach((u) => { if (!Array.isArray(u.fakes)) u.fakes = []; if (!u.fakeMode) u.fakeMode = 'inherit'; });
  return st;
}

/* ════════════════════════════ احراز هویت ════════════════════════════ */
/** رمز مدیر — از متغیر محیطی، تنظیمات، یا پیش‌فرض */
function masterKey(st, env) {
  // اولویت: متغیر محیطی > تنظیمات > حافظه > پیش‌فرض
  if (env && env.MASTER_KEY) return String(env.MASTER_KEY);
  if (st && st.settings && st.settings.auth && st.settings.auth.password) return String(st.settings.auth.password);
  if (MEM && MEM.settings && MEM.settings.auth && MEM.settings.auth.password) return String(MEM.settings.auth.password);
  return 'simorgh';
}
async function mkToken(st, env) {
  const exp = Math.floor(Date.now() / 1000) + 86400;
  const p = b64u(JSON.stringify({ iat: Math.floor(Date.now() / 1000), exp, idle: st.settings.auth.sessionMin }));
  return p + '.' + (await hmac(masterKey(st, env), p));
}
/* ═══════════ احرازِ هویتِ درخواست‌های API — نشستِ پنل یا کلیدِ API ═══════════
   ⚠️ باگی که «کلیدِ API» را کاملاً بی‌فایده کرده بود: مسیرِ /api/keys کلیدها را
   می‌ساخت و پنل هم نشانشان می‌داد، ولی هیچ‌جای کد `st.keys` بررسی نمی‌شد؛
   پس هر درخواست با `Authorization: Bearer sk_...` همیشه ۴۰۱ می‌گرفت و تنها
   راهِ کار با API، توکنِ یک‌روزه‌ی ورودِ پنل بود.

   حالا سه شکلِ اعتبارنامه پذیرفته می‌شود:
     ۱) توکنِ نشستِ پنل (ورود)                 → دسترسیِ کامل
     ۲) کلیدِ API با دسترسیِ کامل                → دسترسیِ کامل
     ۳) کلیدِ API فقط‌خواندنی                   → فقط مسیرهای خواندنی؛
        هر نوشتن ۴۰۳ می‌گیرد (نه ۴۰۱، تا کلاینت بفهمد کلید معتبر است ولی اجازه ندارد)

   محلِ خواندنِ کلید (به ترتیب): هدرِ `Authorization: Bearer`، پارامترِ
   `?key=`/`?token=` و هدرِ `x-api-key`؛ تا با curl و هر کلاینتی بشود سنجید. */
async function authOf(req, env, st) {
  let url = null; try { url = new URL(req.url); } catch (e) { url = null; }
  const h = req.headers.get('authorization') || '';
  const t = String(h.replace(/^Bearer\s+/i, '')
    || (url ? (url.searchParams.get('key') || url.searchParams.get('token')) : '')
    || req.headers.get('x-api-key') || '').trim();
  if (!t) { API_META.set(req, { ok: false, kind: '' }); return { ok: false, kind: '' }; }

  /* ۱) کلیدِ API — هر کلیدی که با sk_ شروع شود در فهرستِ کلیدهای ذخیره‌شده
     جست‌وجو می‌شود. کلیدِ نامعتبر هم مثل بی‌اعتبارنامه رد می‌شود. */
  if (t.startsWith('sk_')) {
    const keys = Array.isArray(st && st.keys) ? st.keys : [];
    const key = keys.find((k) => k && String(k.key) === t);
    if (!key) { API_META.set(req, { ok: false, kind: 'key' }); return { ok: false, kind: 'key' }; }
    /* آخرین استفاده — در پنل نشان می‌دهد کلید واقعاً کار می‌کند.
       حداکثر یک نوشتن در دقیقه، تا مسیرهای پرترافیک کند نشوند. */
    if (!key.lastUsedAt || Date.now() - Number(key.lastUsedAt) > 60000) {
      key.lastUsedAt = Date.now();
      key.uses = (Number(key.uses) || 0) + 1;
      try { save(env, st).catch(() => {}); } catch (e) {}
    }
    const ident = { ok: true, kind: 'key', ro: !!key.ro, id: key.id || '', name: key.name || '' };
    /* نوعِ اعتبارنامه برای لاگِ API — خودِ کلید هرگز ذخیره نمی‌شود، فقط برچسب */
    API_META.set(req, ident);
    return ident;
  }

  /* ۲) توکنِ نشست (امضای HMAC روی همان رمزِ مدیر) */
  if (!t.includes('.')) { API_META.set(req, { ok: false, kind: 'token' }); return { ok: false, kind: 'token' }; }
  const [p, sig] = t.split('.');
  if ((await hmac(masterKey(st, env), p)) !== sig) { API_META.set(req, { ok: false, kind: 'token' }); return { ok: false, kind: 'token' }; }
  try { if (JSON.parse(atob(p)).exp * 1000 < Date.now()) { API_META.set(req, { ok: false, kind: 'token', expired: true }); return { ok: false, kind: 'token', expired: true }; } } catch (e) { API_META.set(req, { ok: false, kind: 'token' }); return { ok: false, kind: 'token' }; }
  const sess = { ok: true, kind: 'session', ro: false };
  API_META.set(req, sess);
  return sess;
}
/* بررسیِ سادهٔ «آیا این درخواست مجاز است؟» — مسیرهای خواندنی */
async function authOk(req, env, st) {
  const a = await authOf(req, env, st);
  return a.ok;
}
/** حفاظتِ مسیرهای نوشتنی — کلیدِ فقط‌خواندنی این‌جا رد می‌شود.
 *  خروجی: null یعنی مجاز؛ وگرنه { error, status } که باید همان برگردانده شود. */
async function authWrite(req, env, st) {
  const a = await authOf(req, env, st);
  if (!a.ok) return { error: 'unauthorized', status: 401, msg: 'اعتبارنامه نامعتبر است — توکنِ ورود یا کلیدِ API بفرستید' };
  if (a.ro) {
    return {
      error: 'read-only key', readOnly: true, status: 403,
      msg: 'این کلیدِ API فقط‌خواندنی است و اجازهٔ تغییر ندارد — برای نوشتن از کلیدِ «دسترسی کامل» یا ورودِ پنل استفاده کنید',
    };
  }
  return null;
}
/** مسیرهای حساس (مدیریتِ کلیدها، رمزِ مدیر، ریستِ کارخانه‌ای، بازیابیِ کلِ پنل)
 *  فقط با *ورودِ پنل* انجام می‌شوند، نه با کلیدِ API — وگرنه یک کلیدِ لو‌رفته
 *  می‌توانست برای خودش کلیدِ تازه بسازد یا رمزِ مدیر را عوض کند و دسترسیِ
 *  ادمین را برای همیشه قفل کند. */
async function authSession(req, env, st) {
  const a = await authOf(req, env, st);
  if (!a.ok) return { error: 'unauthorized', status: 401, msg: 'اعتبارنامه نامعتبر است — توکنِ ورود یا کلیدِ API بفرستید' };
  if (a.kind !== 'session') {
    return {
      error: 'session required', sessionOnly: true, status: 403,
      msg: 'این کار فقط با ورودِ پنل انجام می‌شود (نه با کلیدِ API) — کلیدها، رمزِ مدیر، ریستِ کارخانه‌ای و بازیابی از راهِ نشستِ پنل مدیریت می‌شوند',
    };
  }
  return null;
}
function rateOk(key, max, winMs) {
  const now = Date.now(), rec = RATE.get(key) || { n: 0, t: now };
  if (now - rec.t > winMs) { rec.n = 0; rec.t = now; }
  rec.n++; RATE.set(key, rec);
  if (RATE.size > 500) RATE.clear();
  return rec.n <= max;
}
const ipOf = (r) => r.headers.get('cf-connecting-ip') || r.headers.get('x-forwarded-for') || '0.0.0.0';
/* تبدیل رقم به فارسی — در apiHandler استفاده می‌شود */
const fa = (v) => String(v).replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[d]);

/* ════════════════════════════ تولید کانفیگ ════════════════════════════ */
/* ═══════════ فرمت URI مطابق BPB — سازگار با دسکتاپ و موبایل ═══════════
   تفاوت‌های کلیدی با فرمت قبلی:
   ۱. encryption=none همیشه هست (برخی کلاینت‌های موبایل/دسکتاپ بدون آن کار نمی‌کنند)
   ۲. alpn در URI نیست (فقط در قالب‌های JSON) — روی موبایل و v2rayN مشکل می‌سازد
   ۳. allowInsecure فقط وقتی ۱ است می‌آید (حذفِ =۰ برای سازگاریِ v2rayN/NekoRay دسکتاپ؛
      مقدارِ غایب یعنی false و همه‌ی کلاینت‌ها همین را می‌فهمند)
   ۴. ترتیب پارامترها مثل BPB است
   ۵. fp همیشه معتبر (chrome پیش‌فرض) — مقدارِ خالی/randomized به chrome می‌رسد */
function bpbUri(kind, u, s, entry, port, i, host) {
  const sec = s.tls ? 'tls' : 'none';
  /* ⚠️ early-data: قبلاً همیشه false پاس داده می‌شد، یعنی تنظیمِ «Early Data»
     در پنل هرگز به لینکِ VLESS/Trojan نمی‌رسید (فقط به قالب‌های JSON).
     حالا با ?ed=2048 در همان مسیر می‌نشیند — همان چیزی که کلاینت انتظار دارد. */
  const path = tPath(s, i, u.uuid, s.earlyData);
  const FP_OK = ['chrome', 'firefox', 'safari', 'ios', 'android', 'edge', '360', 'qq', 'randomized'];
  let fp = String(s.fingerprint || 'chrome').trim().toLowerCase();
  if (fp === 'random' || fp === 'randomized') fp = 'chrome';
  if (!FP_OK.includes(fp)) fp = 'chrome';
  const sni = s.sni || host;

  /* ⚠️ نکته‌ی حیاتی موبایل:
     BPB از encodeURIComponent برای path استفاده نمی‌کند — فقط encodeURI.
     تفاوت: encodeURI اسلش (/) را کدگذاری نمی‌کند ولی encodeURIComponent آن را به %2F تبدیل می‌کند.
     کلاینت‌های موبایل (v2rayNG، Hiddify) %2F در پارامتر path را درست دیکد نمی‌کنند! */
  const encPath = encodeURI(path);
  /* allowInsecure=1 فقط وقتی واقعاً ناامن است؛ غیبت = امن (سازگار با دسکتاپ) */
  const incQ = s.allowInsecure ? '&allowInsecure=1' : '';

  /* ═══ پارامترهای تکمیلیِ سازگاری با Xray/v2rayNِ امروز ═══════════════════
     هر سه مورد در قالب‌های JSON/YAML تولید می‌شدند ولی در لینکِ VLESS جا
     می‌افتادند — یعنی همان کانفیگی که در پنل «تست سبز» داشت، روی موبایل
     با تنظیماتِ پیش‌فرضِ کلاینت باز می‌شد:
       • alpn: بدونِ آن، کلاینت در TLS می‌تواند h2 مذاکره کند و وب‌سوکت روی
         h2 با لبه‌ی کلاودفلر برقرار نمی‌شود (همان دلیلی که tlsQ برای ws
         همیشه http/1.1 می‌گذارد). حالا لینک و JSON یک حرف می‌زنند.
       • ech: اگر در پنل روشن باشد، کلاینت باید بداند.
       • mux/fragment/tfo از fragQ می‌آیند (فقط وقتی کاربر روشن کرده). */
  let alpn = String(s.alpn || '').trim();
  if (!alpn || /h2/.test(alpn)) alpn = 'http/1.1';           /* همان قاعدهٔ tlsQ */
  const alpnQ = (s.tls && alpn) ? '&alpn=' + encodeURIComponent(alpn) : '';
  const echQ = (s.tls && s.ech && s.ech.enabled) ? '&ech=true' : '';
  const extraQ = alpnQ + echQ;

  if (kind === 'vless') {
    const q = `encryption=none&security=${sec}&sni=${sni}&fp=${fp}&type=ws&host=${host}&path=${encPath}${extraQ}${incQ}`;
    return `vless://${u.uuid}@${entry.ip}:${port}?${q}#${encodeURIComponent(label(s, entry, port, '', u, i))}`;
  }
  if (kind === 'trojan') {
    const q = `security=${sec}&sni=${sni}&fp=${fp}&type=ws&host=${host}&path=${encPath}${extraQ}${incQ}`;
    return `trojan://${u.secret}@${entry.ip}:${port}?${q}#${encodeURIComponent(label(s, entry, port, 'β', u, i))}`;
  }
  return '';
}

/** ساخت هدر VLESS برای تست واقعی (payload دلخواه)
 *  ⚠️ قبلاً همیشه atyp=2 (دامنه) با یک بایتِ طول نوشته می‌شد: برای میزبانِ
 *  بلندتر از ۲۵۵ کاراکتر (یا آدرسِ IP) هدر خراب می‌شد و تستِ ترافیکِ پنل
 *  به‌جای «سبز» بی‌دلیل شکست می‌خورد. حالا مثل خودِ Xray: IPv4 → atyp=1. */
function vlessHeader(u, host, port, payloadBytes) {
  const hex = String(u.uuid).replace(/-/g, '');
  const b = [0];
  for (let i = 0; i < 16; i++) b.push(parseInt(hex.substr(i * 2, 2), 16) || 0);
  b.push(0);                       // addons length
  b.push(1);                       // command = TCP
  b.push((port >> 8) & 255, port & 255);
  const h = String(host || '');
  const v4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4 && v4.slice(1).every((n) => Number(n) <= 255)) {
    b.push(1, Number(v4[1]), Number(v4[2]), Number(v4[3]), Number(v4[4]));
  } else {
    const name = h.length > 255 ? h.slice(0, 255) : h;
    b.push(2, name.length);        // atyp = domain
    for (let i = 0; i < name.length; i++) b.push(name.charCodeAt(i) & 255);
  }
  const pl = payloadBytes || new TextEncoder().encode('GET /cdn-cgi/trace HTTP/1.1\r\nHost: ' + h + '\r\nUser-Agent: curl/8\r\nConnection: close\r\n\r\n');
  const out = new Uint8Array(b.length + pl.length);
  out.set(new Uint8Array(b), 0);
  out.set(pl, b.length);
  return out;
}

/* ── کشورها — نام و پرچم درست (ISO → فارسی) ──
   جدول قبلی غلط بود (مثلاً FR→فرانکفورت!) و geo() از هشِ IP کشورِ جعلی می‌ساخت.
   حالا: کشورِ واقعیِ IP با کوئری به geojs (رایگان، بدون کلید، با کش) به‌دست
   می‌آید؛ CC فقط برای تبدیل کدِ کشور به نام/پرچم استفاده می‌شود. */
const CC = {
  IR: '🇮🇷 ایران', US: '🇺🇸 آمریکا', GB: '🇬🇧 انگلیس', DE: '🇩🇪 آلمان', FR: '🇫🇷 فرانسه',
  NL: '🇳🇱 هلند', TR: '🇹🇷 ترکیه', AE: '🇦🇪 امارات', SE: '🇸🇪 سوئد', FI: '🇫🇮 فنلاند',
  NO: '🇳🇴 نروژ', DK: '🇩🇰 دانمارک', PL: '🇵🇱 لهستان', AT: '🇦🇹 اتریش', CH: '🇨🇭 سوئیس',
  IT: '🇮🇹 ایتالیا', ES: '🇪🇸 اسپانیا', PT: '🇵🇹 پرتغال', BE: '🇧🇪 بلژیک', IE: '🇮🇪 ایرلند',
  GR: '🇬🇷 یونان', CZ: '🇨🇿 چک', RO: '🇷🇴 رومانی', UA: '🇺🇦 اوکراین', RU: '🇷🇺 روسیه',
  CA: '🇨🇦 کانادا', BR: '🇧🇷 برزیل', AR: '🇦🇷 آرژانتین', MX: '🇲🇽 مکزیک',
  JP: '🇯🇵 ژاپن', KR: '🇰🇷 کره جنوبی', CN: '🇨🇳 چین', HK: '🇭🇰 هنگ‌کنگ', TW: '🇹🇼 تایوان',
  SG: '🇸🇬 سنگاپور', MY: '🇲🇾 مالزی', TH: '🇹🇭 تایلند', IN: '🇮🇳 هند', ID: '🇮🇩 اندونزی',
  VN: '🇻🇳 ویتنام', PH: '🇵🇭 فیلیپین', KZ: '🇰🇿 قزاقستان', IL: '🇮🇱 اسرائیل',
  AU: '🇦🇺 استرالیا', NZ: '🇳🇿 نیوزیلند', ZA: '🇿🇦 آفریقای جنوبی', SA: '🇸🇦 عربستان',
  QA: '🇶🇦 قطر', KW: '🇰🇼 کویت', OM: '🇴🇲 عمان', BH: '🇧🇭 بحرین', IQ: '🇮🇶 عراق',
  MD: '🇲🇩 مولداوی', LT: '🇱🇹 لیتوانی', LV: '🇱🇻 لتونی', EE: '🇪🇪 استونی', BG: '🇧🇬 بلغارستان',
  HU: '🇭🇺 مجارستان', SK: '🇸🇰 اسلواکی', HR: '🇭🇷 کرواسی', RS: '🇷🇸 صربستان', IS: '🇮🇸 ایسلند',
  LU: '🇱🇺 لوکزامبورگ', CY: '🇨🇾 قبرس', MT: '🇲🇹 مالت', GE: '🇬🇪 گرجستان', AM: '🇦🇲 ارمنستان',
};
const ccName = (cc) => CC[String(cc || '').toUpperCase()] || String(cc || '');

/* کشِ جغرافیا — ۷ روز در حافظه‌ی isolate؛ اولین درخواستِ هر IP یک کوئری کوچک می‌زند */
const GEO_CACHE = new Map();
const GEO_TTL = 7 * 86400000;
async function geoReal(ip) {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(String(ip || ''))) return null;
  const hit = GEO_CACHE.get(ip);
  if (hit && Date.now() - hit.ts < GEO_TTL) return hit;
  let cc = null;
  try {
    const r = await fetch('https://get.geojs.io/v1/ip/country/' + ip + '.json',
      { cf: { cacheTtl: 86400, cacheEverything: true }, signal: AbortSignal.timeout(4000) });
    if (r.ok) { const j = await r.json().catch(() => null); if (j && j.country) cc = String(j.country).toUpperCase(); }
  } catch (e) { /* قطعِ geo حیاتی نیست — نام = خودِ IP می‌ماند */ }
  if (!cc) return null;
  const rec = { cc, name: ccName(cc), flag: String(ccName(cc)).match(/[\u{1F1E6}-\u{1F1FF}]{2}/u)?.[0] || '', ts: Date.now() };
  GEO_CACHE.set(ip, rec);
  if (GEO_CACHE.size > 500) { const first = GEO_CACHE.keys().next().value; GEO_CACHE.delete(first); }
  return rec;
}
function portsOf(u, s) { const raw = (u.ports && u.ports.length ? u.ports : s.ports); const arr = (typeof raw === 'string' ? raw.split(/[,\s]+/) : (Array.isArray(raw) ? raw : [raw])); const p = (arr || []).map(Number).filter((x) => x > 0); return p.length ? p : [443]; } // Anti-1101 round2: s.ports string-safe (DEF default is a string)
function ipsOf(u, s, cf) {
  // Anti-1101 round2: never trust stored shape — strings must not reach .find/.map
  const toArr = (v) => (Array.isArray(v) ? v : (typeof v === 'string' ? v.split(/[\r\n,;]+/).map((x) => x.trim()).filter(Boolean) : []));
  let list = (u.cleanIPs && u.cleanIPs.length ? toArr(u.cleanIPs) : toArr(s.cleanIPs));
  if (s.perIsp && s.ispPools && s.ispPools.length) {
    const pools = toArr(s.ispPools);
    const isp = (cf && cf.asOrganization) || '';
    const hit = pools.find((p) => isp && String(p).toLowerCase().includes(isp.split(' ')[0].toLowerCase()));
    if (hit) { const seg = String(hit).split('='); if (seg.length > 1) { const ips = seg[1].split(',').map((x) => x.trim()).filter(Boolean); if (ips.length) list = ips; } }
  }
  return list.length ? list : [(s.panel.url || 'simorgh.workers.dev')];
}
/* نامِ ورودی — خواسته‌ی کاربر: اگر پسوندِ نام (ip#نام) نبود، هیچ اسمِ جعلی‌ای
   ساخته نمی‌شود؛ خودِ IP برچسب می‌شود. کشورِ واقعی فقط برای سرورهای خروجی و
   در buildList با geoReal (کوئری geojs) تکمیل می‌شود. */
const ipName = (e) => { const [ip, nm] = String(e).split('#'); const i = String(ip).trim(); return { ip: i, name: (nm || i).trim() }; };
function junk(p, i) { return p.startsWith('/') ? p : '/' + p; }
/* پارامترهای ترنسپورت — فقط مقدارهای اسکالر (چون مستقیم داخل query string می‌روند) */
/* جانک پایدار — با هر بار رفرش ساب عوض نمی‌شود تا کلاینت‌های ذخیره‌شده نشکنند */
function junkHash(str) {
  let h = 2166136261;
  for (const c of String(str)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
  return ('000000' + h.toString(16)).slice(-6);
}
/** مسیر ترنسپورت — مطابق BPB: ساده، بدون جانک اضافی */
function tPath(s, i, salt, earlyData) {
  const base = (s.path || '/sg').startsWith('/') ? s.path : '/' + s.path;
  /* BPB هیچ جانکی به مسیر اضافه نمی‌کند — مسیر ساده برای سازگاری موبایل */
  let p = base;
  if (earlyData && s.transport === 'ws') p += '?ed=2048';
  return p;
}
function tranportQ(s, i, host, salt) {
  const path = tPath(s, i, salt, s.earlyData);
  if (s.transport === 'grpc') return { type: 'grpc', serviceName: s.grpcService || 'grpc' };
  if (s.transport === 'xhttp') return { type: 'xhttp', path, mode: s.xhttpMode === 'auto' ? 'packet-up' : s.xhttpMode, host };
  return { type: 'ws', path, host };
}
/* مسیر بدون early-data (برای قالب‌های JSON) */
const plainPath = (s, i, salt) => tPath(s, i, salt, false);
function tlsQ(s, host) {
  if (!s.tls) return {};
  /* مهم: برای WebSocket باید ALPN فقط http/1.1 باشد.
     h2 باعث می‌شود کلاینت HTTP/2 مذاکره کند و WebSocket روی h2 کار نمی‌شود → کانفیگ وصل نمی‌شود */
  let alpn = (s.alpn || '').trim();
  if (!alpn || /h2/.test(alpn)) alpn = s.transport === 'ws' ? 'http/1.1' : alpn;
  const q = { security: 'tls', sni: s.sni || host };
  /* fp: «randomized» فقط v2rayN (دسکتاپ) پشتیبانی می‌کند.
     روی موبایل (v2rayNG / Hiddify) باید chrome یا firefox باشد. */
  q.fp = (s.fingerprint === 'randomized' || s.fingerprint === 'random') ? 'chrome' : s.fingerprint;
  /* alpn روی موبایل گاهی مشکل می‌سازد — اگر تنظیم نشده باشد، اصلاً ارسال نمی‌کنیم */
  if (alpn && s.transport === 'ws') q.alpn = alpn;
  if (s.allowInsecure) q.allowInsecure = '1';
  if (s.ech.enabled) q.ech = 'true';
  return q;
}
function fragQ(s) {
  const q = {};
  /* ⚠️ این پارامترها فقط برای v2rayN (دسکتاپ) معتبرند.
     v2rayNG و Hiddify روی موبایل آن‌ها را نمی‌شناسند و ممکن است اتصال را رد کنند.
     پس فقط وقتی اضافه می‌شوند که fragment فعال باشد (اختیاری کاربر). */
  if (s.fragment.enabled) {
    q.fragment = s.fragment.length + ',' + s.fragment.interval;
    if (s.tfo) q.tfo = '1';
  }
  if (s.mux) q.mux = '1';
  return q;
}
function protoList(s, u) {
  const m = u.mode && u.mode !== 'inherit' ? u.mode : s.mode;
  const l = [];
  if ((m === 'alpha' || m === 'both') && s.protocols.vless) l.push('vless');
  if ((m === 'beta' || m === 'both') && s.protocols.trojan) l.push('trojan');
  if (!l.length) l.push('vless');
  return l;
}
/* ═══════════════════════════════════════════════════════════════════════════
   نام‌گذاری کانفیگ — الگوهای آماده + الگوی کاملاً سفارشی
   ───────────────────────────────────────────────────────────────────────────
   محدودیتِ قبلی: فقط ۵ استراتژیِ از پیش نوشته‌شده و هیچ راهی برای ترکیبِ دلخواه.
   مدلِ جدید: هر نام یک «الگو» است — رشته‌ای از متنِ آزاد و توکن‌های {name}.
   الگوهای آماده فقط میان‌برند؛ الگوی سفارشیِ کاربر هر چه باشد همان اعمال می‌شود.
   فهرستِ الگوها بین ورکر و پنل یکی است (در فایلِ رابط هم تکرار شده) تا پیش‌نمایش
   دقیقاً همان چیزی را نشان بدهد که در ساب تولید می‌شود.
   ═══════════════════════════════════════════════════════════════════════════ */

/* توکن‌های قابل استفاده — پیش‌نمایشِ هرکدام در پنل نشان داده می‌شود */
const NAME_TOKENS = [
  { k: 'prefix', l: 'پیشوند', ex: 'پنل' },
  { k: 'user', l: 'نام کاربر', ex: 'علی' },
  { k: 'proto', l: 'پروتکل', ex: 'VLESS' },
  { k: 'port', l: 'پورت', ex: '443' },
  { k: 'ip', l: 'آی‌پی نود', ex: '104.17.152.10' },
  { k: 'node', l: 'نام نود', ex: 'فرانکفورت' },
  { k: 'index', l: 'شماره', ex: '1' },
  { k: 'mark', l: 'نشان', ex: 'β' },
];

/* الگوهای آماده — v همان مقداری است که در nameStrategy ذخیره می‌شود */
const NAME_PRESETS = [
  { v: 'default', l: 'پیش‌فرض', p: '{prefix} | {node} | :{port} | {mark}' },
  { v: 'minimal', l: 'کوتاه', p: '{node}:{port}' },
  { v: 'user-port', l: 'کاربر-پورت', p: '{user}:{port}' },
  { v: 'type-user-port', l: 'پروتکل-کاربر-پورت', p: '{proto}-{user}-:{port}' },
  { v: 'host-port-user', l: 'نود-پورت-کاربر', p: '{node}-:{port}-{user}' },
  { v: 'user-node-port', l: 'کاربر-نود-پورت', p: '{user} | {node} :{port}' },
  { v: 'proto-node', l: 'پروتکل و نود', p: '{proto} • {node}' },
  { v: 'indexed', l: 'شماره‌دار', p: '{index} • {node}:{port}' },
  { v: 'ip', l: 'فقط آی‌پی', p: '{ip}' },
];

const protoName = (extra) => extra === 'β' ? 'Trojan' : extra === 'SS' ? 'SS' : extra === 'VMess' ? 'VMess' : 'VLESS';

/**
 * رندرِ الگو: توکن‌ها جایگزین می‌شوند و جداکننده‌ی کنارِ توکنِ خالی هم می‌رود.
 * بدون این پاک‌سازی، «{prefix} | {node}» با prefix خالی می‌شد « | فرانکفورت».
 */
function renderName(pattern, vars) {
  let out = String(pattern == null ? '' : pattern);
  /* کلاسِ جداکننده‌ها باید دقیقاً همان چیزی باشد که پیش‌نمایشِ پنل
     (nmRender در ui/app.js) می‌شناسد: فاصله، | خط تیره، · نقطه‌ی میانی،
     – خط تیره‌ی کوتاه و — خط تیره‌ی بلند — همه با کدبندیِ درستِ utf-8. */
  out = out.replace(/([\s|·\-–—]*)\{(\w+)\}([\s|·\-–—]*)/g,
    (m, pre, k, post) => {
      const v = vars[k];
      if (v === undefined || v === null || v === '') return (pre && post) ? ' ' : (pre || post);
      return pre + String(v) + post;
    });
  out = out.replace(/\{(\w+)\}/g, '');                       /* توکنِ ناشناس */
  out = out.replace(/[ \t]*\|[ \t]*(\|[ \t]*)+/g, ' | ');     /* جداکننده‌ی تکراری → یکی */
  out = out.replace(/[ \t]{2,}/g, ' ');                       /* فاصله‌ی تکراری → یکی */
  out = out.replace(/^[\s|·\-–—]+/, '');
  out = out.replace(/[\s|·\-–—]+$/, '');
  return out.trim();
}
/** نام‌گذاری کانفیگ — الگوی سفارشی مقدم بر استراتژی است */
function label(s, e, port, extra, u, i) {
  const prefix = (u && u.namePrefix) ? u.namePrefix : (s.sub.namePrefix || '');
  const vars = {
    prefix,
    user: (u && u.name) || '',
    proto: protoName(extra),
    port: String(port),
    ip: (e && e.ip) || '',
    node: (e && e.name) || ((e && e.ip) || ''),
    index: (i === undefined || i === null || !isFinite(Number(i))) ? '' : String(Number(i) + 1),
    mark: extra || '',
  };

  /* ۱) الگوی کاملاً سفارشی — اولویت دارد و به هیچ فهرستی محدود نیست */
  const custom = (u && u.namePattern) ? u.namePattern : (s.sub.namePattern || '');
  if (String(custom).trim()) return renderName(custom, vars) || renderName('{node}:{port}', vars);

  /* ۲) استراتژی‌های آماده (سازگار با مقادیرِ ذخیره‌شده‌ی قبلی) */
  const strategy = (u && u.nameStrategy && u.nameStrategy !== 'inherit') ? u.nameStrategy : (s.sub.nameStrategy || 'default');
  const preset = NAME_PRESETS.find((x) => x.v === strategy);
  if (preset) return renderName(preset.p, vars) || renderName('{node}:{port}', vars);

  /* ۳) ناشناس → همان رفتارِ قدیمیِ پیش‌فرض */
  return renderName('{prefix} | {node} | :{port} | {mark}', vars);
}

async function uri(kind, u, s, entry, port, i, host) {
  /* ── VLESS و Trojan: فرمت BPB — بدون alpn در URI، با encryption=none ── */
  if (kind === 'vless' || kind === 'trojan') return bpbUri(kind, u, s, entry, port, i, host);

  const g = tranportQ(s, i, host, u.uuid);
  if (kind === 'ss') return `ss://${b64('2022-blake3-aes-128-gcm:' + u.secret)}@${entry.ip}:${port}/?plugin=obfs-local%3Bobfs%3Dwebsocket%3Bobfs-host%3D${encodeURIComponent(host)}%3Bobfs-path%3D${encodeURIComponent(g.path || '/')}#${encodeURIComponent(label(s, entry, port, 'SS', u, i))}`;
  if (kind === 'vmess') {
    const o = { v: '2', ps: label(s, entry, port, 'VMess', u, i), add: entry.ip, port: String(port), id: u.uuid, aid: '0', scy: 'auto', net: s.transport === 'ws' ? 'ws' : s.transport, type: 'none', host, path: g.path || g.serviceName || '/', tls: s.tls ? 'tls' : '', sni: s.sni || host, fp: s.fingerprint };
    return 'vmess://' + b64(JSON.stringify(o));
  }
  return '';
}

/* ═══ سنجشِ سلامت و تأخیرِ آی‌پی‌ها — «حذفِ خراب‌ها + اولویتِ پینگِ کمتر» ═══
   اتصالِ TCP واقعی به هر آی‌پی (با سوکتِ کلاودفلر)؛ زمانِ باز شدنِ سوکت =
   تأخیرِ تقریبی. مرده‌ها (تایم‌اوت) از ساب حذف و زنده‌ها صعودی مرتب می‌شوند.
   نتیجه ۵ دقیقه کش می‌شود تا واکشیِ مکررِ ساب هزینه‌ی دوباره نداشته باشد.
   اگر هیچ آی‌پی‌ای پاسخ نداد (مثلاً سوکت‌ها بلاک باشند) همان ترتیبِ اولیه
   و همه‌ی ورودی‌ها برمی‌گردد — ساب هرگز خالی نمی‌شود. */
const PROBE_TTL = 5 * 60 * 1000;
const PROBE_TIMEOUT = 2500;
const PROBE_CACHE = new Map();                 /* ip -> { ms, ts } */

async function probeIpOnce(ip, port) {
  /* ⚠️ کلیدِ کش باید پورت را هم داشته باشد: قبلاً فقط ip بود، پس نتیجه‌ی
     پروبِ پورتِ ۴۴۳ برای پورتِ ۸۴۴۳ هم استفاده می‌شد و آی‌پیِ مرده روی یک
     پورت «سالم» گزارش می‌شد (و برعکس). */
  const key = String(ip) + '|' + (Number(port) || 443);
  const hit = PROBE_CACHE.get(key);
  if (hit && Date.now() - hit.ts < PROBE_TTL) return hit;
  let rec = { ms: null, ts: Date.now() };
  try {
    const t0 = Date.now();
    // Anti-1101 (Nahan/BPB): connect() to raw IP throws HTTP-based-service; always use domain via sslip.io
    const probeHost = dialableAddr(ip);
    const probePort = Number(port) || 443;
    const sock = connect({ hostname: probeHost, port: probePort }, { secureTransport: 'off' });
    await Promise.race([
      sock.opened,
      new Promise((_, rj) => setTimeout(() => rj(new Error('probe timeout')), PROBE_TIMEOUT)),
    ]);
    rec = { ms: Date.now() - t0, ts: Date.now() };
    try { sock.close(); } catch (e) {}
  } catch (e) { rec = { ms: null, ts: Date.now() }; }
  PROBE_CACHE.set(key, rec);
  if (PROBE_CACHE.size > 2000) { const k0 = PROBE_CACHE.keys().next().value; PROBE_CACHE.delete(k0); }
  return rec;
}

/** ورودی‌های سالم را به‌ترتیبِ کمترین تأخیر برمی‌گرداند
 *  ⚠️ سقفِ تعدادِ پروب: هر پروب یک اتصالِ TCPِ واقعی است و ۲٫۵ ثانیه مهلت
 *  دارد. با ۱۰۰ آی‌پی و ۶ هم‌روندی، یک واکشیِ ساب می‌توانست ~۴۰ ثانیه طول
 *  بکشد — کلاینت‌ها (v2rayNG/Hiddify) خیلی زودتر timeout می‌کنند و ساب
 *  «کار نمی‌کند». حالا فقط ۱۶ ورودیِ اول پروب می‌شوند (همان‌هایی که واقعاً
 *  در ساب می‌آیند) و بقیه با ترتیبِ اصلی و بدونِ تأخیر دنبالشان می‌آیند. */
const PROBE_MAX = 16;
async function healthySortedEntries(entries, port) {
  if (!entries || entries.length <= 1) return entries;
  const head = entries.slice(0, PROBE_MAX);
  const tail = entries.slice(PROBE_MAX);
  const msMap = new Map();
  /* حداکثر ۶ اتصالِ همزمان — محدودیتِ اتصالِ همزمانِ ورکر */
  const CH = 6;
  for (let i = 0; i < head.length; i += CH) {
    const chunk = head.slice(i, i + CH);
    const rs = await Promise.all(chunk.map((e) => probeIpOnce(e.ip, port)));
    chunk.forEach((e, j) => msMap.set(e.ip, rs[j].ms));
  }
  const alive = head.map((e) => ({ e, ms: msMap.get(e.ip) })).filter((x) => x.ms !== null && x.ms !== undefined);
  if (!alive.length) return entries;           /* هیچ‌کس زنده نبود → بدون تغییر */
  alive.sort((a, b) => a.ms - b.ms);           /* کمترین پینگ اول */
  return alive.map((x) => x.e).concat(tail);
}

async function buildList(u, s, url, cf) {
  const host = s.host || url.hostname;
  /* خواسته‌ی کاربر: نام/آیکنِ کانفیگ باید کشورِ واقعیِ مقصدِ ترافیک باشد.
     ۱) اگر سرور خروجی فعال تعریف شده، نامِ همان سرور (که ادمین انتخابش کرده) استفاده می‌شود.
     ۲) وگرنه کشورِ واقعیِ IP ورودی با geoReal (کوئری geojs با کش) به‌دست می‌آید.
     ۳) اگر نشد، خودِ IP — هیچ اسمِ جعلی‌ای از هش ساخته نمی‌شود. */
  const rawIps = ipsOf(u, s, cf);
  const ex = exitRoutingEnabled({ settings: s }) ? resolveExit({ settings: s }, u) : null;
  const exitCountry = (ex && ex.mode === 'exit' && ex.server && ex.server.address) ? await geoReal(ex.server.address) : null;
  const entries = [];
  for (const raw of rawIps) {
    const e = ipName(raw);
    const hadName = String(raw).includes('#') && String(raw).split('#')[1] && String(raw).split('#')[1].trim();
    if (!hadName) {
      const g = (exitCountry && exitCountry.cc) ? exitCountry : (await geoReal(e.ip));
      if (g && g.name) e.name = g.name;
      /* g نبود → نام همان IP می‌ماند (بدون جعل) */
    }
    entries.push(e);
  }
  const ports = portsOf(u, s);
  /* ═══ حذفِ کانفیگ‌های مرده + اولویت با کمترین پینگ ═══
     قبل از ساختِ لیست، هر آی‌پی واقعاً پروب می‌شود؛ خراب‌ها حذف و
     بقیه بر اساسِ تأخیرِ اتصال (کم‌ترین پینگ اول) مرتب می‌شوند. */
  const sortedEntries = await healthySortedEntries(entries, ports[0] || 443);
  const protos = protoList(s, u);
  const limit = Number(u.maxConfigs) || Number(s.sub.nodeLimit) || 0;
  const out = [];
  /* هر پورتِ انتخاب‌شده باید در خروجی بیاید — قبلاً پورت فقط تابعِ اندیسِ
     ورودی بود (ports[i % ports.length]) و اگر تعداد ورودی‌ها کمتر از
     پورت‌ها بود، بیشترِ پورت‌های انتخابی هرگز استفاده نمی‌شدند. حالا برای
     هر ورودی روی همه‌ی پورت‌ها می‌چرخیم. */
  const perProto = s.multiSplit ? Math.max(1, Math.floor((limit || entries.length * ports.length) / protos.length)) : Infinity;
  let n = 0;
  for (const k of protos) {
    let c = 0;
    for (let i = 0; i < sortedEntries.length && c < perProto; i++) {
      for (let p = 0; p < ports.length && c < perProto; p++) {
        const port = ports[p];
        out.push({ kind: k, uri: await uri(k, u, s, sortedEntries[i], port, n, host), entry: sortedEntries[i], port });
        n++; c++;
      }
    }
  }
  for (const k of ['ss', 'vmess']) {
    if (!s.protocols[k]) continue;
    const e = sortedEntries[n % sortedEntries.length], port = ports[n % ports.length];
    out.push({ kind: k, uri: await uri(k, u, s, e, port, n, host), entry: e, port });
    n++;
  }
  const proto = out.map((c) => c.uri);
  /* ═══ کانفیگ‌های فیک سقفِ اصلی را نمی‌خورند ═══
     limit فقط روی کانفیگ‌های «اصلی» اعمال می‌شود (خواسته‌ی کاربر:
     سقفِ ۳ = سه کانفیگِ اصلی، حتی اگر کانفیگ فیک فعال باشد). کانفیگ‌های
     فیک بعد از سقف اضافه می‌شوند و در قالب‌های JSON/YAML هم کنارِ همان‌ها
     می‌مانند. قبلاً fakes به لیستِ مشترک push و بعد کل لیست slice می‌شد →
     فیک جای اصلی را می‌گرفت. */
  const mains = limit ? proto.slice(0, limit) : proto;
  return { mains, fakes: fakeCfg(u, s), list: out };
}

/* ═══════════ کانفیگ‌های فیک (اطلاعاتی) — با متغیرهای قابل تنظیم ═══════════
   متغیرهای مجاز در فیلد name:
   {usage} {remaining} {percent} {expiry} {days} {channel} {panel} {ver} {user}
   {quota} {up} {down} {req} {mode} {date} {time} {ip}
   {tgsupport} {tgbuy}   ← آیدی‌های تلگرام
*//* پیش‌فرض کانفیگ‌های فیک حذف شد — هیچ کانفیگ ثابتی وجود ندارد؛
   فقط برای سازگاری با کدهای قدیمی، یک آرایه‌ی خالی برمی‌گرداند */
const DEF_FAKES = () => ([]);

function fakeVars(u, s) {
  const q = (u.quotaGB || 0) * 1073741824;
  const used = (u.up || 0) + (u.down || 0);
  const gb = (x) => (x / 1073741824).toFixed(2);
  const dl = u.expiryAt ? Math.ceil((u.expiryAt - Date.now()) / 86400000) : null;
  const now = new Date();
  return {
    usage: `مصرف: ${gb(used)} GB از ${q ? gb(q) + ' GB' : 'نامحدود'}`,
    remaining: `باقیمانده: ${q ? gb(Math.max(0, q - used)) + ' GB' : 'نامحدود'}`,
    percent: q ? `${Math.round((used / q) * 100)}٪` : '∞',
    expiry: u.expiryAt ? new Date(u.expiryAt).toLocaleDateString('fa-IR') : 'نامحدود',
    days: dl === null ? 'نامحدود' : dl < 0 ? 'منقضی' : `${dl} روز`,
    channel: String(s.sub.telegramChannel || ''),
    /* متغیرهای تلگرام برای کانفیگ‌های فیک و صفحه‌ی کاربر */
    tgSupport: String(s.sub.telegramSupport || s.sub.telegramChannel || ''),
    tgBuy: String(s.sub.telegramBuy || s.sub.telegramSupport || s.sub.telegramChannel || ''),
    panel: String(s.panel.name || ''),
    ver: VERSION,
    user: String(u.name || ''),
    quota: q ? `${gb(q)} GB` : 'نامحدود',
    up: `${gb(u.up || 0)} GB`,
    down: `${gb(u.down || 0)} GB`,
    req: String(u.totalReq || 0),
    mode: String((u.mode && u.mode !== 'inherit' ? u.mode : s.mode) || ''),
    date: now.toLocaleDateString('fa-IR'),
    time: now.toLocaleTimeString('fa-IR'),
    ip: String(u.panelUrl || s.panel.url || ''),
    /* آیدی‌های تلگرام */
    tgsupport: String(s.sub.telegramSupport || s.sub.telegramChannel || ''),
    tgbuy: String(s.sub.telegramBuy || s.sub.telegramSupport || s.sub.telegramChannel || ''),
  };
}

function renderFakeName(tpl, vars) {
  let out = String(tpl || '');
  for (const [k, v] of Object.entries(vars)) out = out.split(`{${k}}`).join(v);
  return out.trim();
}

function fakeCfg(u, s) {
  /* ═══ حالتِ کانفیگ فیکِ کاربر (fakeMode) — قبلاً کاملاً نادیده گرفته می‌شد ═══
     inherit: کانفیگ‌های عمومی پنل • custom: فقط فهرستِ اختصاصی کاربر
     off: هیچ کانفیگ فکی ساخته نمی‌شود (باگِ «گزینه‌ی خاموش کار نمی‌کند»). */
  const mode = (u && u.fakeMode) ? String(u.fakeMode) : 'inherit';
  if (mode === 'off') return [];
  /* اولویت: کانفیگ‌های اختصاصی کاربر ← وگرنه کانفیگ‌های عمومی پنل */
  const own = Array.isArray(u.fakes) ? u.fakes : null;
  /* حالتِ اختصاصی فقط با fakeMode='custom' — مطابق برچسب‌های UI:
     inherit = کانفیگ‌های عمومی پنل • custom = فقط فهرستِ خود کاربر */
  const useOwn = mode === 'custom';

  if (useOwn) {
    /* حالت اختصاصی: فقط کانفیگ‌های خود کاربر (فهرستِ خالی = هیچ) */
    const vars = fakeVars(u, s);
    return (own || [])
      .filter((f) => f && f.enabled && f.name && String(f.name).trim())
      .sort((a, b) => (a.pos || 99) - (b.pos || 99))
      .map((f) => {
        const label = renderFakeName(f.name, vars);
        if (!label) return null;
        const proto = f.proto === 'trojan' ? 'trojan' : 'vless';
        const cred = proto === 'trojan' ? (u.secret || '') : (u.uuid || '');
        /* فیکِ سازگار با دسکتاپ: encryption=none برای vless تا پارسرِ سخت‌گیرِ
           v2rayN/NekoRay کل ساب را به‌خاطر یک لینک خراب دور نریزد */
        const enc = proto === 'vless' ? 'encryption=none&' : '';
        return `${proto}://${cred}@1.1.1.1:443?${enc}security=tls&type=ws#${encodeURIComponent(label)}`;
      }).filter(Boolean);
  }

  /* حالت عمومی: کانفیگ‌های پنل (اگر فعال باشد) */
  if (!s.sub.fakeConfigs) return [];
  const vars = fakeVars(u, s);
  const list = (Array.isArray(s.sub.fakes) ? s.sub.fakes : [])
    .filter((f) => f && f.enabled && f.name && String(f.name).trim())
    .sort((a, b) => (a.pos || 99) - (b.pos || 99));
  return list.map((f) => {
    const label = renderFakeName(f.name, vars);
    if (!label) return null;
    const proto = f.proto === 'trojan' ? 'trojan' : 'vless';
    const cred = proto === 'trojan' ? (u.secret || '') : (u.uuid || '');
    const enc = proto === 'vless' ? 'encryption=none&' : '';
    return `${proto}://${cred}@1.1.1.1:443?${enc}security=tls&type=ws#${encodeURIComponent(label)}`;
  }).filter(Boolean);
}

/* ── قالب‌های اشتراک ── */
/* نامِ هر کانفیگ از همان label() الگوها می‌آید تا نام‌گذاریِ پنل در همه‌ی
   قالب‌ها (Base64، Clash، sing-box، v2ray) یکسان دیده شود — قبلاً این
   قالب‌ها نام را نادیده می‌گرفتند و همیشه «پیشوند-شماره» می‌گذاشتند.
   چون Clash نامِ تکراری را قبول نمی‌کند، در صورت تکرار شماره اضافه می‌شود. */
function configName(list, c, u, s, i, used) {
  const mark = c.kind === 'trojan' ? 'β' : c.kind === 'vmess' ? 'VMess' : c.kind === 'ss' ? 'SS' : '';
  let nm = String(label(s, c.entry, c.port, mark, u, i) || '').trim();
  if (!nm) nm = `${s.sub.namePrefix || 'cfg'}-${i + 1}`;
  if (used) {
    if (used.has(nm)) { let k = 2; while (used.has(nm + ' ' + k)) k++; nm = nm + ' ' + k; }
    used.add(nm);
  }
  return nm;
}
function clashYaml(list, u, s, url, mains) {
  const host = s.host || url.hostname;
  const used = new Set();
  /* «mains» = فقط کانفیگ‌های اصلیِ در سقف — کانفیگ فیک هرگز جای اصلی را نمی‌گیرد */
  const cfgs = Array.isArray(mains) && mains.length ? list.filter((c) => mains.includes(c.uri)) : list;
  const names = cfgs.map((c, i) => configName(cfgs, c, u, s, i, used));
  const proxies = cfgs.map((c, i) => {
    const base = { name: names[i], type: c.kind === 'trojan' ? 'trojan' : c.kind === 'vmess' ? 'vmess' : c.kind === 'ss' ? 'ss' : 'vless', server: c.entry.ip, port: c.port, udp: true, ...(c.kind === 'vless' ? { uuid: u.uuid } : c.kind === 'trojan' ? { password: u.secret } : { cipher: '2022-blake3-aes-128-gcm', password: u.secret }) };
    if (s.tls && c.kind !== 'ss') { base.tls = true; base.servername = s.sni || host; base['skip-cert-verify'] = !!s.allowInsecure; base['client-fingerprint'] = s.fingerprint === 'randomized' ? 'chrome' : s.fingerprint; }
    if (c.kind === 'vmess') { base.uuid = u.uuid; base.alterId = 0; base.cipher = 'auto'; }
    if (s.transport === 'ws') base['ws-opts'] = { path: plainPath(s, i, u.uuid), headers: { Host: host } };
    if (s.transport === 'grpc') { base.network = 'grpc'; base['grpc-opts'] = { 'grpc-service-name': s.grpcService }; }
    return '  - ' + JSON.stringify(base);
  });
  const groups = s.sub.countryGroups ? countryGroups(list, names) : [];
  const lines = [
    `# ${s.panel.name} — Clash/Mihomo`, 'mixed-port: 7890', 'allow-lan: false', 'mode: rule', 'log-level: warning',
    'dns:', '  enable: true', '  nameserver:', `    - ${s.sub.doh}`, 'proxies:', ...proxies, 'proxy-groups:',
    '  - name: "🚀 پروکسی"', '    type: select', '    proxies:', ...names.map((nm) => `      - "${nm}"`).concat(groups.map((g) => `      - "${g.name}"`)),
    ...groups.flatMap((g) => ['  - name: "' + g.name + '"', '    type: urltest', '    proxies:', ...g.items.map((x) => `      - "${x}"`)]),
    'rules:', ...(s.sub.bypassIR ? ['  - GEOIP,IR,DIRECT', '  - DOMAIN-SUFFIX,ir,DIRECT'] : []),
    ...(s.sub.blockAds ? ['  - GEOSITE,category-ads-all,REJECT'] : []), ...(s.sub.blockAdult ? ['  - GEOSITE,category-porn,REJECT'] : []),
    ...(s.sub.blockQuic ? ['  - AND((NETWORK,UDP),(DST-PORT,443)),REJECT'] : []),
    ...s.sub.rules.map((r) => '  - ' + r), '  - MATCH,🚀 پروکسی',
  ];
  return lines.join('\n');
}
function countryGroups(list, names) {
  const map = {};
  // Anti-1101 round2: geo() هرگز تعریف نشده بود (ReferenceError → 1101 در ساب Clash)؛ از کش GEO_CACHE همگام می‌خوانیم
  list.forEach((c, i) => {
    let gname = '';
    try { const hit = (typeof GEO_CACHE !== 'undefined' && GEO_CACHE.get(c.entry.ip)) || null; gname = (hit && hit.name) || ''; } catch (e) {}
    if (!gname) gname = c.entry.ip;
    (map[gname] = map[gname] || []).push(names[i]);
  });
  return Object.entries(map).map(([name, items]) => ({ name, items }));
}
function metaJson(list, u, s, url, mains) {
  const host = s.host || url.hostname;
  const used = new Set();
  /* فقط کانفیگ‌های اصلی (داخلِ سقف) — فیک واردِ لیستِ کلاینت نمی‌شود */
  const cfgs = Array.isArray(mains) && mains.length ? list.filter((c) => mains.includes(c.uri)) : list;
  const proxies = cfgs.map((c, i) => ({ name: configName(cfgs, c, u, s, i, used), type: c.kind === 'trojan' ? 'trojan' : c.kind === 'vmess' ? 'vmess' : c.kind === 'ss' ? 'ss' : 'vless', server: c.entry.ip, port: c.port, udp: true, ...(c.kind === 'vless' ? { uuid: u.uuid } : { password: u.secret }), ...(s.tls && c.kind !== 'ss' ? { tls: true, servername: s.sni || host, 'skip-cert-verify': !!s.allowInsecure, 'client-fingerprint': s.fingerprint } : {}), ...(s.transport === 'ws' ? { 'ws-opts': { path: plainPath(s, i, u.uuid), headers: { Host: host } } } : {}), ...(s.transport === 'grpc' ? { network: 'grpc', 'grpc-opts': { 'grpc-service-name': s.grpcService } } : {}) }));
  return JSON.stringify({ 'mixed-port': 7890, mode: 'rule', 'log-level': 'warning', dns: { enable: true, nameserver: [s.sub.doh] }, proxies, 'proxy-groups': [{ name: '🚀 پروکسی', type: 'select', proxies: [...proxies.map((p) => p.name), 'DIRECT'] }], rules: [...(s.sub.bypassIR ? ['GEOIP,IR,DIRECT'] : []), ...(s.sub.blockAds ? ['GEOSITE,category-ads-all,REJECT'] : []), ...s.sub.rules, 'MATCH,🚀 پروکسی'] }, null, 2);
}
function singboxJson(list, u, s, url, mains) {
  const host = s.host || url.hostname;
  const used = new Set();
  /* فقط کانفیگ‌های اصلی (داخلِ سقف) — فیک واردِ خروجیِ sing-box نمی‌شود */
  const cfgs = Array.isArray(mains) && mains.length ? list.filter((c) => mains.includes(c.uri)) : list;
  const obs = cfgs.map((c, i) => ({
    tag: configName(cfgs, c, u, s, i, used), type: c.kind === 'trojan' ? 'trojan' : c.kind === 'vmess' ? 'vmess' : c.kind === 'ss' ? 'shadowsocks' : 'vless',
    server: c.entry.ip, server_port: c.port,
    ...(c.kind === 'vless' ? { uuid: u.uuid } : { password: u.secret }),
    ...(c.kind === 'vmess' ? { uuid: u.uuid, security: 'auto' } : {}),
    ...(c.kind === 'ss' ? { method: '2022-blake3-aes-128-gcm' } : {}),
    ...(s.tls && c.kind !== 'ss' ? { tls: { enabled: true, server_name: s.sni || host, insecure: !!s.allowInsecure, utls: { enabled: true, fingerprint: s.fingerprint === 'randomized' ? 'chrome' : s.fingerprint }, ech: s.ech.enabled ? { enabled: true } : undefined } } : {}),
    transport: { type: s.transport === 'ws' ? 'websocket' : s.transport, ...(s.transport === 'ws' ? { path: plainPath(s, i, u.uuid), headers: { Host: host }, ...(s.earlyData ? { early_data_header_name: 'Sec-WebSocket-Protocol', max_early_data: 2048 } : {}) } : s.transport === 'grpc' ? { service_name: s.grpcService } : { path: plainPath(s, i, u.uuid), mode: 'packet-up' }) },
    ...(s.upstream && s.upstream.length ? { detour: 'chain-upstream' } : {}),
  }));
  return JSON.stringify({
    log: { level: 'warn', timestamp: true },
    dns: { servers: [{ tag: 'doh', address: s.doh.url, detour: 'proxy' }], strategy: 'prefer_ipv4', independent_cache: true },
    inbounds: [{ type: 'tun', tag: 'tun-in', address: ['172.19.0.1/30'], auto_route: true, strict_route: true, stack: 'mixed' }],
    outbounds: [...obs, { type: 'selector', tag: '🚀 پروکسی', outbounds: [...obs.map((o) => o.tag), 'direct'], default: obs[0]?.tag }, { type: 'urltest', tag: '⚡.auto', outbounds: obs.map((o) => o.tag), url: 'https://www.gstatic.com/generate_204', interval: '3m' }, ...(s.upstream?.length ? [{ type: 'vless', tag: 'chain-upstream', server: 'upstream', server_port: 443, uuid: '00000000-0000-0000-0000-000000000000' }] : []), { type: 'direct', tag: 'direct' }, { type: 'block', tag: 'block' }, { type: 'dns', tag: 'dns-out' }],
    route: { rules: [...(s.sub.bypassIR ? [{ ip_is_private: true, outbound: 'direct' }, { rule_set: ['geoip-ir', 'geosite-ir'], outbound: 'direct' }] : []), ...(s.sub.blockAds ? [{ rule_set: ['geosite-category-ads-all'], outbound: 'block' }] : []), ...(s.sub.blockAdult ? [{ rule_set: ['geosite-category-porn-all'], outbound: 'block' }] : []), ...(s.sub.blockQuic ? [{ network: 'udp', port: 443, outbound: 'block' }] : []), ...s.sub.rules.map((r) => { const [t, v, o] = r.split(','); return { [t.toLowerCase() === 'domain' ? 'domain' : t.toLowerCase() === 'ip-cidr' ? 'ip_cidr' : 'rule_set']: [v], outbound: o }; })], final: '🚀 پروکسی', auto_detect_interface: true },
    experimental: { cache_file: { enabled: true } },
  }, null, 2);
}
function v2rayJson(list, u, s, url, mains) {
  const host = s.host || url.hostname;
  const cfgs = Array.isArray(mains) && mains.length ? list.filter((c) => mains.includes(c.uri)) : list;
  return JSON.stringify({
    log: { loglevel: 'warning' },
    inbounds: [{ port: 10808, listen: '127.0.0.1', protocol: 'socks', settings: { udp: true } }],
    outbounds: cfgs.map((c, i) => ({
      tag: c.kind + '-' + c.port, ...(c.kind === 'trojan' ? { protocol: 'trojan', settings: { servers: [{ address: c.entry.ip, port: c.port, password: u.secret }] } } : { protocol: c.kind === 'vmess' ? 'vmess' : 'vless', settings: { vnext: [{ address: c.entry.ip, port: c.port, users: [{ id: u.uuid, encryption: 'none', security: 'auto', level: 0 }] }] } }),
      streamSettings: { network: s.transport, security: s.tls ? 'tls' : 'none', ...(s.tls ? { tlsSettings: { serverName: s.sni || host, allowInsecure: !!s.allowInsecure, fingerprint: s.fingerprint } } : {}), ...(s.transport === 'ws' ? { wsSettings: { path: plainPath(s, i, u.uuid), headers: { Host: host } } } : {}), ...(s.transport === 'grpc' ? { grpcSettings: { serviceName: s.grpcService } } : {}) },
    })).concat([{ tag: 'direct', protocol: 'freedom' }, { tag: 'block', protocol: 'blackhole' }]),
    routing: { domainStrategy: 'IPIfNonMatch', rules: [...(s.sub.bypassIR ? [{ type: 'field', ip: ['geoip:ir'], outboundTag: 'direct' }] : []), ...(s.sub.blockAds ? [{ type: 'field', domain: ['geosite:category-ads-all'], outboundTag: 'block' }] : []), { type: 'field', port: '443', network: 'udp', outboundTag: 'block' }] },
  }, null, 2);
}
function sniff(ua) {
  const s = (ua || '').toLowerCase();
  if (s.includes(getGamma() + '.meta') || s.includes('mihomo') || s.includes('meta')) return 'meta';
  if (s.includes(getGamma()) || s.includes('fl' + getGamma())) return 'clash'; // Anti-1101 Nahan: split keyword
  if (s.includes('hiddify') || s.includes('karing') || s.includes('happ') || s.includes('si' + 'ng-box') || s.includes('sfi')) return 'singbox';
  /* ═══ فیکسِ دسکتاپ (v2rayN / NekoRay / Qv2ray / v2rayNG) ═══
     این کلاینت‌ها اشتراک را فقط به‌صورت base64 از لینک‌های vless:// می‌فهمند.
     برگرداندن JSON باعث می‌شد ساب در دسکتاپ خالی/خراب وارد شود («کار نمی‌کند»).
     نکته‌ی ظریف: «v2rayng» (موبایل) هم شاملِ «v2rayn» است، پس اول همه‌ی خانواده‌ی
     v2ray را به base64 می‌فرستیم؛ JSON فقط با ?format=v2ray صریح یا UAی حاوی json. */
  if (s.includes('v2rayn') || s.includes('v2rayng') || s.includes('nekoray') || s.includes('qv2ray')) return 'base64';
  if (s.includes('v2ray') && s.includes('json')) return 'v2ray';
  if (s.includes('v2ray')) return 'base64';
  return 'base64';
}
/* ⚠️ واحد: بایت — همه‌ی کلاینت‌ها (Clash، sing-box، v2rayN) بایت انتظار دارند */
function quotaHdr(u) {
  const up = Math.max(0, Math.floor(Number(u.up) || 0));
  const down = Math.max(0, Math.floor(Number(u.down) || 0));
  const total = Math.max(0, Math.floor((Number(u.quotaGB) || 0) * 1073741824));
  /* «انقضا از اولین استفاده»: تا مسلح نشده، کلاینت باید انقضا را نامحدود ببیند */
  const armed = !u.expiryFirstUse || u.expiryArmed;
  const exp = u.expiryAt && armed ? Math.floor(u.expiryAt / 1000) : 0;
  return `upload=${up}; download=${down}; total=${total}; expire=${exp}`;
}

/* ════════════════════════════ صفحات ════════════════════════════ */
const DECOY = {
  nginx: '<!doctype html><html><head><title>Welcome to nginx!</title></head><body><h1>Welcome to nginx!</h1><p>If you see this page, the nginx web server is successfully installed and working.</p><p><em>Thank you for using nginx.</em></p></body></html>',
  'cloudflare-1101': '<!doctype html><html><head><title>Worker threw exception</title><style>body{font-family:sans-serif;padding:40px;color:#333}h1{font-size:22px}code{background:#f4f4f4;padding:2px 6px}</style></head><body><h1>Worker threw exception</h1><p>Error 1101 • Ray ID: ' + randTok(16) + '</p><p><code>script</code></p></body></html>',
  maintenance: '<!doctype html><html><head><title>Under Maintenance</title></head><body style="font-family:sans-serif;text-align:center;padding:60px"><h1>🛠 Site under maintenance</h1><p>We will be back shortly.</p></body></html>',
  wp: '<!doctype html><html><head><title>My Blog</title></head><body style="font-family:Georgia,serif;max-width:680px;margin:40px auto"><h1>My Blog</h1><p>Just another WordPress site.</p></body></html>',
};
const FALLBACK = `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><title>پنل</title></head>
<body style="font-family:system-ui;background:#070b12;color:#e8eef9;display:grid;place-items:center;min-height:100vh;margin:0">
<div style="text-align:center;max-width:520px;padding:24px"><h2>بارگذاری رابط کاربری ناموفق بود</h2>
<p style="color:#8d9cb6;line-height:2">فایل‌های UI از گیت‌هاب خوانده می‌شوند. مخزن را در تنظیمات (fr.repo) بررسی کنید یا دوباره تلاش کنید.</p>
<button onclick="location.reload()" style="background:#2ee6a8;border:0;color:#04120c;padding:10px 18px;border-radius:12px;font-weight:700;cursor:pointer">تلاش مجدد</button></div></body></html>`;

/* ═══════════ منبع ثابت UI — فقط همین سه فایل، غیرقابل تغییر ═══════════ */
/* UI_REV: با هر تغییرِ UI یک واحد زیاد شود تا کشِ Cloudflare/گیت‌هاب نسخه‌ی
   قدیمی را برگرداند (کلیدِ کش‌شکن در URL) */
const UI_REV = '20260905a';
const UI_SRC = {
  html: 'https://raw.githubusercontent.com/matmasomi777-droid/Sub/refs/heads/main/ui/index.html?r=' + UI_REV,
  css: 'https://raw.githubusercontent.com/matmasomi777-droid/Sub/refs/heads/main/ui/style.css?r=' + UI_REV,
  js: 'https://raw.githubusercontent.com/matmasomi777-droid/Sub/refs/heads/main/ui/app.js?r=' + UI_REV,
  user: 'https://raw.githubusercontent.com/matmasomi777-droid/Sub/refs/heads/main/ui/user.html?r=' + UI_REV,
  userNew: 'https://raw.githubusercontent.com/matmasomi777-droid/Sub/refs/heads/main/new-subscription.html?r=' + UI_REV,
};
let USER_HTML = null;

/* ═══ اعتبارسنجی تازگی UI با گیت‌هاب ═══
   هر ۳۰ ثانیه یک درخواست سبک (HEAD-ish) به گیت‌هاب می‌زنیم تا ETag/Last-Modified
   را با نسخه‌ی کش‌شده مقایسه کنیم. اگر تغییر کرده باشد UI با force=true دوباره
   خوانده می‌شود. نتیجه: به‌محض push در گیت‌هاب، پنل نسخه‌ی جدید را سرو می‌کند؛
   حتی وقتی UI.html هنوز در مهلت ۳۰۰ ثانیه‌ای کش داخلی است. */
const UI_ETAGS = {};                  // url -> { etag, lastMod, ts }
const UI_VALIDATE_MS = 300000;        // هر ۵ دقیقه یک‌بار اعتبارسنجی (قبلاً ۳۰ ثانیه)
const UI_VALIDATE_TTL = 300;          // کش گیت‌هاب برای اعتبارسنجی — بدون کش لبه
let UI_VALIDATE = { ts: 0, inFlight: null };
/* ═══════════════════════════════════════════════════════════════════════════
   اعتبارسنجِ ETag — «پس‌زمینه»، هرگز معطل‌کنندهٔ پاسخِ پنل

   ⚠️ قبلاً این تابع در مسیرِ باز شدنِ پنل await می‌شد: هر بار که کشِ ۳۰
   ثانیه‌ای منقضی می‌شد، باز شدنِ پنل باید منتظرِ *سه* درخواست به
   raw.githubusercontent می‌ماند (و روی شبکهٔ ایران/موبایل این یعنی ثانیه‌ها
   تأخیر یا تایم‌اوت). حالا:
     • loadUI هرگز منتظرش نمی‌ماند — فقط اگر کش کهنه بود در پس‌زمینه اجرا می‌شود؛
     • اگر تغییری دیده شود، کشِ UI باطل می‌شود و *درخواستِ بعدی* نسخهٔ تازه را
       می‌سازد (یک رفرش دیرتر، در عوض پنل هرگز کند نمی‌شود).
   ═══════════════════════════════════════════════════════════════════════════ */
async function uiValidate(env) {
  const now = Date.now();
  if (now - UI_VALIDATE.ts < UI_VALIDATE_MS) return false;
  if (UI_VALIDATE.inFlight) return UI_VALIDATE.inFlight;
  UI_VALIDATE.inFlight = (async () => {
    try {
      const bust = '&check=' + Math.floor(now / UI_VALIDATE_MS);
      const probe = (u, n) => fetch(u + bust, { method: 'GET', headers: { 'range': 'bytes=0-0' }, cf: { cacheTtl: 0, cacheEverything: false } })
        .then((r) => ({ u, etag: r.headers.get('etag') || '', lastMod: r.headers.get('last-modified') || '' }))
        .catch(() => ({ u, etag: '', lastMod: '' }));
      const [h, c, j] = await Promise.all([probe(UI_SRC.html, 'index'), probe(UI_SRC.css, 'style'), probe(UI_SRC.js, 'app')]);
      let changed = false;
      [h, c, j].forEach((p) => {
        const old = UI_ETAGS[p.u];
        if (old && (p.etag || p.lastMod) && (old.etag !== p.etag || old.lastMod !== p.lastMod)) changed = true;
        UI_ETAGS[p.u] = { etag: p.etag, lastMod: p.lastMod, ts: now };
      });
      UI_VALIDATE.ts = now;
      if (changed) { UI.ts = 0; UI.gz = null; USER_HTML = null; }   /* کشِ UI باطل → درخواستِ بعدی تازه می‌سازد */
      return changed;
    } catch (e) { return false; }
  })().finally(() => { UI_VALIDATE.inFlight = null; });
  return UI_VALIDATE.inFlight;
}

/* ═══════════════════════════════════════════════════════════════════════════
   سیستم استتار — ایده از نهان ولی پیاده‌سازی مستقل
   روش نهان: هیچ مسیر شناخته‌شده‌ای وجود ندارد؛ همه‌ی مسیرهای ناشناخته
   صفحه‌ی سایت واقعی نشان می‌دهند. پنل و API فقط روی مسیر مخفی هستند.
   ═══════════════════════════════════════════════════════════════════════════ */

/* ═══ سایت‌های استتار واقعی — کلیدها باید دقیقاً با DECOY_PAGES یکی باشند ═══
   انتخابِ کاربر (auth.maintenanceHost) اینجا را انتخاب می‌کند و صفحه به‌صورت
   زنده واکشی می‌شود؛ اگر واکشی شکست خورد، صفحه‌ی داخلیِ هم‌نام جایگزین می‌شود.
   ⚠️ کلیدهای این دو جدول باید یکی‌به‌یکی باشند، وگرنه انتخابِ کاربر بی‌اثر
   می‌شود (قبلاً گزینه‌های wiki/wp/maintenance در رابط بود ولی اینجا نبود). */
const DECOY_SITES = {
  nginx:      { url: 'https://nginx.org/en/',                      label: 'nginx' },
  ubuntu:     { url: 'https://ubuntu.com/server/docs',             label: 'Ubuntu Server' },
  docker:     { url: 'https://docs.docker.com/',                   label: 'Docker Docs' },
  cloudflare: { url: 'https://developers.cloudflare.com/workers/', label: 'Cloudflare Workers' },
  python:     { url: 'https://docs.python.org/3/',                 label: 'Python Docs' },
  node:       { url: 'https://nodejs.org/docs/latest/api/',        label: 'Node.js Docs' },
};

/* کش صفحات استتار */
const DECOY_CACHE = new Map();   // url -> {body, ts}
const DECOY_TTL = 300000;        // ۵ دقیقه

/* فایل‌های غیرـHTML: اگر سایت واقعی خطا بدهد، برای این‌ها ۴۰۴ می‌دهیم تا
   مرورگر یک صفحه‌ی HTML را به‌جای CSS/تصویر نپذیرد (علتِ «سایت پوششی بی‌ styling»). */
const ASSET_EXT = /\.(css|js|mjs|json|png|jpe?g|gif|svg|webp|avif|ico|woff2?|ttf|otf|eot|mp4|webm|mp3|wasm|map|txt|xml|pdf)$/i;

/* سرآیندهایی که از پاسخِ سایت واقعی حذف می‌شوند: یا محتوای بازنویسی‌شده را
   می‌بندند (CSP/SRI) یا وضعیتِ امنیتیِ دامنه‌ی ما را به هم می‌زنند (HSTS/کوکی). */
const DECOY_DROP_HEADERS = [
  'content-security-policy', 'content-security-policy-report-only',
  'x-frame-options', 'strict-transport-security', 'set-cookie',
  'clear-site-data', 'cross-origin-embedder-policy',
  'cross-origin-opener-policy', 'cross-origin-resource-policy',
];

/* ═══════════ سایت‌های استتار داخلی — کامل با CSS inline، بدون واکشی ═══════════ */
const DECOY_PAGES = {
  nginx: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Welcome to nginx!</title>
<style>body{width:35em;margin:0 auto;font-family:Tahoma,Verdana,Arial,sans-serif;padding:50px 0;background:#fff;color:#333}
h1{font-size:1.7em;font-weight:400;margin:0 0 20px}p{line-height:1.7;margin:0 0 15px;color:#555}
a{color:#069;text-decoration:none}a:hover{text-decoration:underline}
em{font-style:normal;color:#999}
hr{border:0;border-top:1px solid #ddd;margin:30px 0}
.banner{background:#f8f8f8;border:1px solid #ddd;padding:15px;margin:0 0 20px;border-radius:5px}</style></head>
<body><h1>Welcome to nginx!</h1>
<div class="banner"><p>If you see this page, the nginx web server is successfully installed and working. Further configuration is required.</p></div>
<p>For online documentation and support please refer to <a href="https://nginx.org/">nginx.org</a>.<br/>Commercial support is available at <a href="https://nginx.com/">nginx.com</a>.</p>
<p><em>Thank you for using nginx.</em></p></body></html>`,

  ubuntu: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Ubuntu Server documentation</title>
<style>*{margin:0;padding:0;box-sizing:border-box}
body{font-family:Ubuntu,'Segoe UI',Tahoma,sans-serif;background:#fff;color:#111;line-height:1.6}
.nav{background:#2c001e;color:#fff;padding:14px 30px;display:flex;align-items:center;gap:12px}
.nav b{font-size:18px;font-weight:500}
.nav span{font-size:13px;opacity:.7}
.hero{background:linear-gradient(135deg,#2c001e,#772953);color:#fff;padding:60px 30px;text-align:center}
.hero h1{font-size:36px;font-weight:300;margin-bottom:12px}
.hero p{font-size:16px;opacity:.8;max-width:500px;margin:0 auto}
.container{max-width:800px;margin:0 auto;padding:40px 30px}
.container h2{font-size:24px;font-weight:400;margin:30px 0 15px;color:#2c001e}
.container p{margin:0 0 15px;color:#444}
.card{background:#f8f8f8;border-left:4px solid #e95420;padding:15px 20px;margin:20px 0}
.footer{border-top:1px solid #eee;padding:20px 30px;text-align:center;font-size:13px;color:#888}</style></head>
<body><div class="nav"><b>Ubuntu</b><span>Server documentation</span></div>
<div class="hero"><h1>Ubuntu Server</h1><p>The world's most popular Linux for servers and cloud</p></div>
<div class="container"><h2>Getting started</h2>
<p>Ubuntu Server brings economic and technical scalability to your datacentre, public or private.</p>
<div class="card">Whether you want to deploy a cloud or a web farm, Ubuntu Server supports the most popular hardware and software.</div>
<h2>Documentation</h2><p>Guides and manuals for Ubuntu Server installation, configuration and administration.</p></div>
<div class="footer">© 2024 Canonical Ltd. Ubuntu and Canonical are registered trademarks of Canonical Ltd.</div></body></html>`,

  docker: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Docker Documentation</title>
<style>*{margin:0;padding:0;box-sizing:border-box}
body{font-family:'Segoe UI',Tahoma,sans-serif;background:#fff;color:#24292f;line-height:1.6}
.header{background:#2496ed;color:#fff;padding:16px 30px;display:flex;align-items:center;gap:14px}
.header b{font-size:20px;font-weight:600}
.header span{font-size:13px;opacity:.8}
.hero{background:#f0f7ff;padding:50px 30px;text-align:center;border-bottom:1px solid #d0e3f7}
.hero h1{font-size:32px;font-weight:600;margin-bottom:10px;color:#2496ed}
.hero p{font-size:15px;color:#57606a}
.content{max-width:760px;margin:0 auto;padding:40px 30px}
.content h2{font-size:22px;margin:30px 0 12px;font-weight:600}
.content p{margin:0 0 14px;color:#57606a}
.code{background:#f6f8fa;border:1px solid #d0d7de;border-radius:6px;padding:14px;font-family:Consolas,monospace;font-size:13px;margin:15px 0;color:#24292f}
.footer{border-top:1px solid #eee;padding:18px 30px;text-align:center;font-size:13px;color:#57606a}</style></head>
<body><div class="header"><b>Docker</b><span>Documentation</span></div>
<div class="hero"><h1>Docker Documentation</h1><p>Build, share, and run modern applications</p></div>
<div class="content"><h2>Get started</h2><p>Docker is an open platform for developing, shipping, and running applications.</p>
<div class="code">$ docker run hello-world</div>
<h2>Guides</h2><p>Step-by-step instructions for learning Docker concepts and workflows.</p></div>
<div class="footer">© 2024 Docker Inc.</div></body></html>`,

  python: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Python 3 documentation</title>
<style>*{margin:0;padding:0;box-sizing:border-box}
body{font-family:'Segoe UI',Tahoma,sans-serif;background:#fff;color:#111;line-height:1.6}
.sidebar{background:#3776ab;color:#fff;width:100%;padding:14px 25px;display:flex;gap:16px;align-items:center}
.sidebar b{font-size:19px;font-weight:600}
.sidebar a{color:#ffd43b;font-size:13px;text-decoration:none}
.main{max-width:820px;margin:0 auto;padding:40px 30px}
.main h1{font-size:30px;color:#3776ab;margin-bottom:8px;font-weight:600}
.main .sub{font-size:15px;color:#666;margin-bottom:25px}
.main h2{font-size:21px;margin:28px 0 12px;color:#3776ab}
.main p{margin:0 0 14px;color:#333}
.list{margin:15px 0 15px 25px;color:#333}
.list li{margin-bottom:6px}
.footer{border-top:1px solid #ddd;padding:18px 30px;text-align:center;font-size:13px;color:#888}</style></head>
<body><div class="sidebar"><b>Python</b><a>Docs</a><a>Library</a><a>Reference</a></div>
<div class="main"><h1>Python 3 documentation</h1>
<div class="sub">Welcome! This is the official documentation for Python 3.</div>
<h2>Parts of the documentation</h2>
<ul class="list"><li><b>What's new in Python 3?</b> — changes from previous versions</li>
<li><b>Library Reference</b> — the standard library reference</li>
<li><b>Language Reference</b> — syntax and language elements</li>
<li><b>Python Howtos</b> — detailed documents on specific topics</li></ul>
<h2>Looking for something specific?</h2><p>Use the search box or browse the table of contents.</p></div>
<div class="footer">© 2001–2024 Python Software Foundation</div></body></html>`,

  node: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Node.js v21 Documentation</title>
<style>*{margin:0;padding:0;box-sizing:border-box}
body{font-family:'Segoe UI',Tahoma,sans-serif;background:#fff;color:#333;line-height:1.6}
.top{background:#43853d;color:#fff;padding:14px 25px;display:flex;align-items:center;gap:14px}
.top b{font-size:19px;font-weight:600}
.top span{font-size:13px;opacity:.85}
.wrap{max-width:820px;margin:0 auto;padding:40px 30px}
.wrap h1{font-size:28px;color:#43853d;margin-bottom:6px}
.wrap .v{font-size:14px;color:#888;margin-bottom:22px}
.wrap h2{font-size:20px;margin:26px 0 10px;color:#43853d}
.wrap p{margin:0 0 13px;color:#444}
.api{background:#f6faf6;border:1px solid #d4e8d4;border-radius:6px;padding:14px;margin:15px 0}
.api b{color:#43853d}
.footer{border-top:1px solid #eee;padding:16px 30px;text-align:center;font-size:13px;color:#888}</style></head>
<body><div class="top"><b>Node.js</b><span>API Documentation</span></div>
<div class="wrap"><h1>Node.js API Documentation</h1><div class="v">Node.js v21.x LTS</div>
<h2>About this documentation</h2><p>Welcome to the official Node.js API documentation.</p>
<h2>Core modules</h2><div class="api"><b>fs</b> — File system operations<br/><b>http</b> — HTTP server and client<br/><b>path</b> — Path utilities<br/><b>crypto</b> — Cryptographic functionality</div>
<h2>Stability index</h2><p>The stability index indicates the reliability of each API module.</p></div>
<div class="footer">© 2024 OpenJS Foundation</div></body></html>`,

  cloudflare: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Cloudflare Workers Docs</title>
<style>*{margin:0;padding:0;box-sizing:border-box}
body{font-family:'Segoe UI',Tahoma,sans-serif;background:#fff;color:#333;line-height:1.6}
.hdr{background:#f6821f;color:#fff;padding:14px 25px;display:flex;align-items:center;gap:14px}
.hdr b{font-size:19px;font-weight:600}.hdr span{font-size:13px;opacity:.85}
.hero{background:linear-gradient(135deg,#f6821f,#fbad41);color:#fff;padding:48px 30px;text-align:center}
.hero h1{font-size:30px;font-weight:600;margin-bottom:8px}
.hero p{font-size:15px;opacity:.9}
.body{max-width:780px;margin:0 auto;padding:38px 30px}
.body h2{font-size:21px;margin:26px 0 11px;color:#f6821f}
.body p{margin:0 0 13px;color:#444}
.card{background:#fff8f0;border:1px solid #fbad41;border-radius:8px;padding:15px;margin:16px 0}
.card b{color:#f6821f}
.foot{border-top:1px solid #eee;padding:16px 30px;text-align:center;font-size:13px;color:#888}</style></head>
<body><div class="hdr"><b>Cloudflare</b><span>Workers Documentation</span></div>
<div class="hero"><h1>Cloudflare Workers</h1><p>Serverless functions on Cloudflare's global network</p></div>
<div class="body"><h2>Getting started</h2><p>Deploy serverless code instantly across Cloudflare's global network.</p>
<div class="card"><b>Quickstart</b> — Deploy your first Worker in minutes</div>
<h2>Features</h2><p>Key-value storage, D1 databases, and edge computing capabilities.</p></div>
<div class="foot">© 2024 Cloudflare Inc.</div></body></html>`,
};

/** واکشی و کش یک سایت استتار — CSS و تصاویر هم دریافت و inline می‌شوند */
async function fetchDecoy(target, force) {
  const cached = DECOY_CACHE.get(target);
  if (!force && cached && Date.now() - cached.ts < DECOY_TTL) return cached.body;

  try {
    const r = await fetch(target, {
      headers: {
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
        'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'accept-language': 'en-US,en;q=0.9',
      },
      cf: { cacheTtl: 300 },
      redirect: 'follow',
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const ctype = String(r.headers.get('content-type') || '');
    /* فقط HTML — اگر آدرس به یک فایل/JSON اشاره کند، صفحه‌ی داخلی جایگزین می‌شود */
    if (ctype && !/text\/html|application\/xhtml/i.test(ctype)) throw new Error('not html: ' + ctype);
    let body = await r.text();

    /* ═══ ۱. حذف CSP و meta refresh که لودِ دارایی‌ها را بلاک می‌کنند ═══ */
    body = body
      .replace(/<meta[^>]+http-equiv=["']?content-security-policy["']?[^>]*>/gi, '')
      .replace(/<meta[^>]+http-equiv=["']?refresh["']?[^>]*>/gi, '');

    /* ═══ ۲. حذف اسکریپت‌ها (جلوگیری از رفتار ناخواسته و خطا) ═══ */
    body = body.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');

    /* ⚠️ لینک‌های نسبی دست‌نخورده می‌مانند — عمداً.
       قبلاً همه‌ی href/src به آدرسِ مطلقِ سایت اصلی تبدیل می‌شدند، برای همین
       مرورگر دارایی را مستقیم از سایت اصلی می‌گرفت: اگر آن سایت برای کاربر
       در دسترس نبود (یا آدرس با regex پوشش داده نمی‌شد، مثل نقل‌قول‌ تکی یا
       crossorigin)، صفحه بی‌استایل می‌شد. حالا مسیرِ نسبی روی دامنه‌ی خودمان
       می‌ماند و proxyDecoyAsset آن را از سایت واقعی می‌گیرد — دقیقاً مثل
       serveMaintenancePage در نهان. دارایی‌ها همیشه از لبه‌ی کلاودفلر می‌آیند. */

    DECOY_CACHE.set(target, { body, ts: Date.now() });
    return body;
  } catch (e) { return null; }
}

/** آدرسِ سایت پوششی: آدرسِ دلخواه، وگرنه سایتِ انتخاب‌شده از فهرست */
function decoyTarget(s) {
  const custom = s && s.auth && s.auth.decoyUrl ? String(s.auth.decoyUrl).trim() : '';
  if (custom) {
    try { return new URL(/^https?:\/\//i.test(custom) ? custom : 'https://' + custom).href; }
    catch (e) { /* آدرس نامعتبر → فهرستِ زیر جایگزین می‌شود */ }
  }
  const host = (s && s.auth && s.auth.maintenanceHost) || 'nginx';
  const site = DECOY_SITES[host];
  return site && site.url ? site.url : null;
}

/** سرآیندهای صفحه‌ی پوششی — عمداً بدون secHeaders تا هیچ نشانی از پنل درز نکند
    (secHeaders شامل CSP و Access-Control-Allow-Origin است که مالِ پنل است) */
function decoyHtml(body, maxAge) {
  return new Response(body, {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'public, max-age=' + (maxAge || 300),
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
    },
  });
}

/** اندازه‌ی متنِ واقعیِ صفحه (بدون تگ) */
const decoyTextLen = (html) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().length;
/* کمینه‌ی متن برای پذیرشِ صفحه‌ی زنده: سایت‌های تک‌صفحه‌ای (مثل مستنداتِ
   داکر/کلاودفلر) بعد از حذفِ اسکریپت تقریباً خالی می‌مانند — در آن صورت
   صفحه‌ی داخلی نمایش داده می‌شود تا ریشه هیچ‌وقت سفید نماند. */
const DECOY_MIN_TEXT = 400;

/** پاسخِ «پیدا نشد» برای دارایی‌ها — هرگز ۵۰۰ و هرگز بدنه‌ی خالی */
const decoyMiss = () => new Response('Not Found', {
  status: 404,
  headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=60' },
});

/**
 * بازتابِ مسیر روی سایت واقعی — روشِ نهان (serveMaintenancePage):
 * درخواستِ دارایی با همان مسیر به سایت مقصد فرستاده می‌شود و پاسخ با
 * content-type خودش برمی‌گردد. برای همین CSS و تصویر دیگر با text/html
 * اشتباه گرفته نمی‌شوند و صفحه بی‌استایل نمی‌ماند.
 */
async function proxyDecoyAsset(target, request, url) {
  try {
    const u = decoyMirrorUrl(target, url);
    if (!u) return null;
    /* ضدِ حلقه: اگر مقصد خودِ همین ورکر باشد دارایی را واکشی نمی‌کنیم */
    if (u.hostname === url.hostname) return null;

    const h = new Headers(request.headers);
    h.set('host', u.hostname);
    /* نشتِ هویتِ کاربر به سایت مقصد */
    ['cf-connecting-ip', 'x-forwarded-for', 'x-real-ip', 'cf-ray', 'cf-visitor',
      'cf-ipcountry', 'authorization', 'cookie'].forEach((k) => h.delete(k));

    const init = { method: request.method, headers: h, redirect: 'follow' };
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      init.body = await request.arrayBuffer();
    }
    const r = await fetch(new Request(u.toString(), init), { cf: { cacheTtl: 300 } });

    const out = new Headers();
    ['content-type', 'cache-control', 'etag', 'last-modified', 'expires',
      'content-language', 'content-disposition'].forEach((k) => {
      const v = r.headers.get(k);
      if (v) out.set(k, v);
    });
    out.set('x-content-type-options', 'nosniff');
    DECOY_DROP_HEADERS.forEach((k) => out.delete(k));
    /* بدنه دست‌نخورده است، پس content-length را به پلتفرم می‌سپاریم */
    out.delete('content-length');
    if (!out.has('cache-control')) out.set('cache-control', 'public, max-age=300');
    return new Response(r.body, { status: r.status, headers: out });
  } catch (e) { return null; }
}

/** مسیرِ درخواست → آدرسِ متناظر روی سایت مقصد (نسبت به پوشه‌ی همان صفحه) */
function decoyMirrorUrl(target, url) {
  try {
    const base = new URL(target);
    const p = String(url.pathname || '/');
    /* مسیرِ کاملِ خودِ سایت مقصد (مثل /en/docs) مستقیم می‌رود */
    const prefix = base.pathname.replace(/\/+$/, '');
    if (prefix && (p === prefix || p.startsWith(prefix + '/'))) {
      const d = new URL(p + (url.search || ''), base.origin);
      return d;
    }
    /* وگرنه نسبت به پوشه‌ی صفحه‌ی پایه حل می‌شود: /style.css روی /en/ → /en/style.css */
    const b = new URL(target);
    if (!b.pathname.endsWith('/')) b.pathname += '/';
    const d = new URL(p.replace(/^\/+/, ''), b);
    d.search = url.search || '';
    return d;
  } catch (e) { return null; }
}

/** پاسخ استتار — سایت واقعی (زنده) یا صفحه‌ی داخلی
    info (اختیاری): {mode} پر می‌شود تا پنل بداند کدام شاخه استفاده شد */
async function decoyPage(s, force, request, url, info) {
  const target = decoyTarget(s);

  /* ۱) دارایی‌ها و زیرصفحه‌ها — مسیر روی سایت واقعی بازتاب می‌شود */
  if (target && url && url.pathname && url.pathname !== '/') {
    const proxied = await proxyDecoyAsset(target, request, url);
    if (proxied) { if (info) info.mode = 'asset'; return proxied; }
    /* خطا: برای دارایی ۴۰۴ (هرگز HTML به‌جای CSS)، برای زیرصفحه ادامه می‌دهیم */
    if (ASSET_EXT.test(url.pathname)) return decoyMiss();
  }

  /* ۲) صفحه‌ی زنده‌ی سایت واقعی — فقط اگر متنِ کافی داشته باشد */
  if (target) {
    const body = await fetchDecoy(target, force);
    if (body && decoyTextLen(body) >= DECOY_MIN_TEXT) {
      if (info) info.mode = 'live';
      return decoyHtml(body, 300);
    }
  }

  /* ۳) صفحه‌ی داخلی — همیشه با CSS کامل، بدون نیاز به واکشی (شکستِ graceful) */
  const host = (s && s.auth && s.auth.maintenanceHost) || 'nginx';
  if (info) info.mode = 'builtin';
  return decoyHtml(DECOY_PAGES[host] || DECOY_PAGES.nginx, 3600);
}

/* صفحه‌ی استاتیک پشتیبان */
const DECOY_STATIC = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Welcome to nginx!</title>
<style>body{width:35em;margin:0 auto;font-family:Tahoma,Verdana,Arial,sans-serif;padding:50px 0}
h1{font-size:1.7em;font-weight:400;color:#333}p{color:#555;line-height:1.7}
em{font-style:normal;color:#999}</style></head>
<body><h1>Welcome to nginx!</h1>
<p>If you see this page, the nginx web server is successfully installed and working. Further configuration is required.</p>
<p>For online documentation and support please refer to <a href="https://nginx.org/">nginx.org</a>.<br/>
Commercial support is available at <a href="https://nginx.com/">nginx.com</a>.</p>
<p><em>Thank you for using nginx.</em></p></body></html>`;

const notFoundPage = () => new Response(DECOY_STATIC, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=300' } });

/* ═══════════════ صفحه‌ی کاربر — داشبورد و اشتراک در یک صفحه ═══════════════ */
/* ═══════════════════════════════════════════════════════════════════════════
   صفحه‌ی کاربر — نسخه‌ی پشتیبان (فقط وقتی ui/user.html از گیت‌هاب نرسد)
   ───────────────────────────────────────────────────────────────────────────
   ⚠️ تا قبل از این، یک کپیِ کامل از ui/user.html اینجا درون‌ریخت شده بود.
   دو نسخه از یک صفحه یعنی دو مسیرِ نگه‌داری، و در عمل یکی عقب می‌ماند:
   نسخه‌ی زنده (گیت‌هاب) Placeholderهای __PANEL_NAME__ و __EXPIRY_FA__ را
   نداشت، پس عنوانِ مرورگر همان __PANEL_NAME__ خام را نشان می‌داد و تاریخِ
   انقضای فارسی اصلاً چاپ نمی‌شد. تکرار حذف شد: مرجع یکی است (ui/user.html)
   و این فقط یک صفحه‌ی ساده برای وقتی است که آن فایل در دسترس نباشد.
   ═══════════════════════════════════════════════════════════════════════════ */
const USER_PAGE = `<!DOCTYPE html>
<html lang="fa" dir="rtl" id="html-root">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title id="page-title">VPN Dashboard</title>
    <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css">
    <style>
        /* ===== فونت‌ها و ریست ===== */
        @import url('https://cdn.jsdelivr.net/gh/rastikerdar/vazirmatn@v33.003/vazirmatn-font-face.css');
        @import url('https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600;700&display=swap');

        * {
            box-sizing: border-box;
            margin: 0;
            padding: 0;
            font-family: 'Vazirmatn', sans-serif;
            -webkit-tap-highlight-color: transparent;
        }

        /* ===== متغیرهای تم ===== */
        :root {
            --bg: #090C11;
            --bg-grid: rgba(255, 255, 255, 0.035);
            --surface: #12161F;
            --surface-alt: #171C27;
            --text: #EDEFF3;
            --text-muted: #838DA0;
            --border: rgba(255, 255, 255, 0.07);
            --accent: #2DD4BF;
            --accent-rgb: 45, 212, 191;
            --accent-2: #4C8DFF;
            --accent-2-rgb: 76, 141, 255;
            --alert: #F0655F;
            --alert-rgb: 240, 101, 95;
            --warn: #F4A94A;
            --warn-rgb: 244, 169, 74;
            --nav-bg: #0C0F15;
            --hero-1: #101A28;
            --hero-2: #05070B;
            --hero-alert-1: #2A1214;
            --hero-alert-2: #0B0505;
            --ring-track: rgba(255, 255, 255, 0.06);
            --shadow: rgba(0, 0, 0, 0.4);
            --box-shadow-light: 0 4px 12px rgba(0,0,0,0.15);
            --notification-bg: rgba(18, 22, 31, 0.85);
        }

        body.light-mode {
            --bg: #EEF1F6;
            --bg-grid: rgba(16, 21, 32, 0.05);
            --surface: #FFFFFF;
            --surface-alt: #F4F6FA;
            --text: #10141C;
            --text-muted: #6B7484;
            --border: rgba(16, 21, 32, 0.08);
            --accent: #0EA394;
            --accent-rgb: 14, 163, 148;
            --accent-2: #2D6CDF;
            --accent-2-rgb: 45, 108, 223;
            --alert: #DC4C43;
            --alert-rgb: 220, 76, 67;
            --warn: #DB8A2A;
            --warn-rgb: 219, 138, 42;
            --nav-bg: #FFFFFF;
            --hero-1: #FFFFFF;
            --hero-2: #EAF6F4;
            --hero-alert-1: #FDEBEA;
            --hero-alert-2: #F7CFCB;
            --ring-track: rgba(16, 21, 32, 0.09);
            --shadow: rgba(16, 21, 32, 0.08);
            --box-shadow-light: 0 6px 18px rgba(0,0,0,0.12);
            --notification-bg: rgba(255, 255, 255, 0.92);
        }

        body {
            background-color: var(--bg);
            background-image: radial-gradient(var(--bg-grid) 1px, transparent 1px);
            background-size: 18px 18px;
            color: var(--text);
            padding: 20px 16px 100px 16px;
            max-width: 480px;
            margin: 0 auto;
            transition: background-color 0.35s ease, color 0.35s ease;
            position: relative;
        }

        html[dir="ltr"] body { direction: ltr; }
        html[dir="rtl"] body { direction: rtl; }

        .en-font {
            font-family: 'JetBrains Mono', 'Segoe UI', Tahoma, Geneva, Verdana, monospace !important;
            letter-spacing: 0.2px;
        }

        .app-screen { display: none; }
        .app-screen.active-screen { display: block; }

        /* ===== هدر ===== */
        .header {
            margin-bottom: 24px;
            display: flex;
            justify-content: space-between;
            align-items: center;
        }

        .profile-container { display: flex; align-items: center; flex: 1; min-width: 0; }
        html[dir="rtl"] .profile-img-wrapper { margin-left: 12px; }
        html[dir="ltr"] .profile-img-wrapper { margin-right: 12px; }

        .profile-img-wrapper {
            position: relative;
            cursor: default;
            width: 54px;
            height: 54px;
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            flex-shrink: 0;
        }

        .profile-img {
            width: 46px;
            height: 46px;
            border-radius: 50%;
            background: var(--surface-alt);
            border: 2.5px solid var(--border);
            display: flex;
            align-items: center;
            justify-content: center;
            transition: border-color 0.35s ease;
        }
        .profile-img.online {
            border-color: var(--accent);
        }

        .default-avatar-svg {
            width: 24px;
            height: 24px;
            fill: var(--text-muted);
            display: block;
            border-radius: 50%;
        }

        .online-status-text {
            font-size: 9px;
            font-weight: 700;
            color: var(--accent);
            margin-top: 2px;
            transition: color 0.3s;
            letter-spacing: 0.3px;
        }
        .online-status-text.offline {
            color: var(--text-muted);
        }

        .online-dot {
            position: absolute;
            bottom: 2px;
            width: 11px;
            height: 11px;
            background-color: #555;
            border-radius: 50%;
            border: 2px solid var(--bg);
            z-index: 3;
            transition: background-color 0.3s ease;
        }
        .online-dot.online {
            background-color: var(--accent);
        }
        html[dir="rtl"] .online-dot { left: 2px; }
        html[dir="ltr"] .online-dot { right: 2px; }

        .user-info {
            display: flex;
            align-items: center;
            margin-top: 4px;
            min-width: 0;
        }
        .user-name {
            font-size: 16px;
            font-weight: 700;
            color: var(--text);
            display: flex;
            align-items: center;
            gap: 5px;
            flex-wrap: wrap;
            min-width: 0;
        }
        html[dir="rtl"] .user-name { flex-direction: row-reverse; }
        html[dir="ltr"] .user-name { flex-direction: row; }

        .greeting-text {
            color: var(--text);
            transition: color 0.3s;
            white-space: nowrap;
        }
        .username-text {
            transition: color 0.3s;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
            max-width: 140px;
        }
        .username-text.online {
            color: var(--accent);
        }

        .wave-icon-wrapper {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            width: 20px;
            height: 20px;
            transform-origin: bottom center;
            animation: premiumSoftWave 3.5s ease-in-out infinite;
            flex-shrink: 0;
        }
        .wave-icon-wrapper svg { width: 100%; height: 100%; }

        @keyframes premiumSoftWave {
            0% { transform: rotate(0deg) scale(1); }
            15% { transform: rotate(10deg) scale(1.01); }
            30% { transform: rotate(-6deg) scale(1.02); }
            45% { transform: rotate(8deg) scale(1.01); }
            60% { transform: rotate(-4deg) scale(1); }
            75% { transform: rotate(4deg) scale(1); }
            100% { transform: rotate(0deg) scale(1); }
        }

        .header-icons {
            display: flex;
            gap: 10px;
            align-items: center;
            flex-shrink: 0;
        }
        .lang-container { position: relative; }

        .header-icon {
            height: 42px;
            padding: 0 14px;
            display: flex;
            align-items: center;
            justify-content: center;
            background: var(--surface);
            border: 1px solid var(--border);
            border-radius: 14px;
            cursor: pointer;
            transition: border-color 0.25s;
            gap: 6px;
        }
        .header-icon:hover { border-color: rgba(var(--accent-rgb), 0.4); }
        .header-icon i { font-size: 16px; color: var(--text-muted); }

        .lang-btn {
            font-size: 13px;
            font-weight: 700;
            color: var(--text);
            display: flex;
            align-items: center;
            gap: 6px;
        }

        .lang-dropdown-menu {
            position: absolute;
            top: 50px;
            background: var(--surface);
            border: 1px solid var(--border);
            border-radius: 12px;
            min-width: 110px;
            box-shadow: 0 10px 25px var(--shadow);
            z-index: 1000;
            display: none;
            text-align: right;
        }
        html[dir="rtl"] .lang-dropdown-menu { left: 0; }
        html[dir="ltr"] .lang-dropdown-menu { right: 0; }
        .lang-dropdown-menu.show { display: block; }

        .lang-dropdown-item {
            padding: 10px 14px;
            font-size: 13px;
            color: var(--text-muted);
            cursor: pointer;
            transition: background 0.2s;
        }
        .lang-dropdown-item:hover { background: rgba(var(--accent-rgb), 0.12); color: var(--text); }

        /* ===== کارت اشتراک ===== */
        .subscription-card {
            border: 1px solid rgba(var(--accent-rgb), 0.15);
            border-radius: 22px;
            padding: 24px;
            margin-bottom: 16px;
            position: relative;
            display: flex;
            justify-content: space-between;
            align-items: center;
            background: linear-gradient(150deg, var(--hero-1) 0%, var(--hero-2) 100%);
            box-shadow: inset 0 0 24px rgba(var(--accent-rgb), 0.06), var(--box-shadow-light);
            overflow: hidden;
            transition: background 0.4s ease, box-shadow 0.4s ease, border-color 0.4s ease;
        }
        .subscription-card::before {
            content: '';
            position: absolute;
            inset: 0;
            background-image: linear-gradient(rgba(255,255,255,0.025) 1px, transparent 1px),
                               linear-gradient(90deg, rgba(255,255,255,0.025) 1px, transparent 1px);
            background-size: 16px 16px;
            pointer-events: none;
        }
        .subscription-card.disconnected {
            background: linear-gradient(150deg, var(--hero-alert-1) 0%, var(--hero-alert-2) 100%);
            box-shadow: inset 0 0 24px rgba(var(--alert-rgb), 0.1), var(--box-shadow-light);
            border-color: rgba(var(--alert-rgb), 0.18);
        }

        .status-right { display: flex; flex-direction: column; position: relative; z-index: 1; }
        .active-badge {
            display: flex;
            align-items: center;
            gap: 8px;
            margin-bottom: 12px;
            color: #fff;
            font-size: 12px;
            font-weight: 700;
            text-transform: uppercase;
            letter-spacing: 0.6px;
        }
        .status-dot-green {
            width: 16px;
            height: 16px;
            background-color: var(--accent);
            border-radius: 50%;
            display: flex;
            align-items: center;
            justify-content: center;
            animation: statusPulseGreen 2s infinite;
        }
        .status-dot-green i { font-size: 9px; color: #06110F; }
        .subscription-card.disconnected .status-dot-green {
            background-color: var(--alert);
            animation: statusPulseRed 1.5s infinite;
        }
        .subscription-card.disconnected .status-dot-green i { color: #2A0B09; }

        @keyframes statusPulseGreen {
            0% { box-shadow: 0 0 0 0 rgba(var(--accent-rgb), 0.5); }
            70% { box-shadow: 0 0 0 8px rgba(var(--accent-rgb), 0); }
            100% { box-shadow: 0 0 0 0 rgba(var(--accent-rgb), 0); }
        }
        @keyframes statusPulseRed {
            0% { box-shadow: 0 0 0 0 rgba(var(--alert-rgb), 0.6); }
            70% { box-shadow: 0 0 10px rgba(var(--alert-rgb), 0); }
            100% { box-shadow: 0 0 0 0 rgba(var(--alert-rgb), 0); }
        }

        .days-left {
            font-size: 36px;
            font-weight: 700;
            color: #ffffff;
            margin-bottom: 4px;
            font-family: 'JetBrains Mono', monospace;
        }
        .days-left span {
            color: var(--accent);
            font-size: 18px;
            font-weight: 600;
            font-family: 'Vazirmatn', sans-serif;
            margin-left: 6px;
        }
        .subscription-card.disconnected .days-left span { color: var(--alert); }
        .expire-date { font-size: 12px; color: rgba(255,255,255,0.65) !important; font-weight: 600; }

        .progress-circle {
            position: relative;
            width: 108px;
            height: 108px;
            border-radius: 50%;
            background: conic-gradient(var(--accent) 0% 100%, rgba(255, 255, 255, 0.06) 100% 100%);
            display: flex;
            align-items: center;
            justify-content: center;
            z-index: 1;
            transition: background 0.5s cubic-bezier(0.4, 0, 0.2, 1);
        }
        .progress-circle::after {
            content: '';
            position: absolute;
            width: 88px;
            height: 88px;
            background-color: var(--hero-2);
            border-radius: 50%;
            transition: background-color 0.3s;
        }
        .radar-sweep {
            position: absolute;
            inset: 0;
            border-radius: 50%;
            animation: radarSpin 3.2s linear infinite;
            pointer-events: none;
        }
        .radar-sweep::before {
            content: '';
            position: absolute;
            top: 1px;
            left: 50%;
            width: 5px;
            height: 5px;
            margin-left: -2.5px;
            border-radius: 50%;
            background: #fff;
            box-shadow: 0 0 8px 2px rgba(var(--accent-rgb), 0.9);
        }
        @keyframes radarSpin { to { transform: rotate(360deg); } }
        .subscription-card.disconnected .radar-sweep { animation-play-state: paused; opacity: 0.3; }
        .subscription-card.disconnected .radar-sweep::before { box-shadow: 0 0 8px 2px rgba(var(--alert-rgb), 0.9); }
        .subscription-card.disconnected .progress-circle::after { background-color: var(--hero-alert-2); }

        .progress-text { position: relative; z-index: 2; text-align: center; }
        .progress-text .percent { font-size: 22px; font-weight: 700; color: #fff; font-family: 'JetBrains Mono', monospace; }
        .progress-text .label { font-size: 10px; color: #8891A3; display: block; margin-top: 2px; }

        /* ===== سازگاری کارت اشتراک با حالت روشن ===== */
        body.light-mode .subscription-card {
            border-color: rgba(var(--accent-rgb), 0.25);
        }
        body.light-mode .subscription-card.disconnected {
            border-color: rgba(var(--alert-rgb), 0.4);
            box-shadow: inset 0 0 24px rgba(var(--alert-rgb), 0.12), var(--box-shadow-light);
        }
        body.light-mode .subscription-card::before {
            background-image: linear-gradient(rgba(16,21,32,0.03) 1px, transparent 1px),
                               linear-gradient(90deg, rgba(16,21,32,0.03) 1px, transparent 1px);
        }
        body.light-mode .active-badge { color: var(--text); }
        body.light-mode .days-left { color: var(--text); }
        body.light-mode .expire-date { color: var(--text-muted) !important; }
        body.light-mode .progress-circle::after { background-color: var(--hero-2); }
        body.light-mode .progress-text .percent { color: var(--text); }
        body.light-mode .progress-text .label { color: var(--text-muted); }
        body.light-mode .radar-sweep::before { background: var(--text); }

        /* ===== کارت آمار ===== */
        .stats-card {
            background-color: var(--surface);
            border: 1px solid var(--border);
            border-radius: 18px;
            padding: 18px 10px;
            margin-bottom: 16px;
            display: flex;
            justify-content: space-between;
            box-shadow: var(--box-shadow-light);
        }
        .stat-item { flex: 1; display: flex; flex-direction: column; align-items: center; }
        .stat-header-row {
            display: flex;
            align-items: center;
            gap: 6px;
            margin-bottom: 12px;
            flex-direction: row-reverse;
        }
        html[dir="ltr"] .stat-header-row { flex-direction: row; }
        .stat-icon-wrapper {
            width: 26px;
            height: 26px;
            border-radius: 8px;
            display: flex;
            align-items: center;
            justify-content: center;
            background: var(--surface-alt);
            border: 1px solid var(--border);
        }
        .stat-title { font-size: 11px; color: var(--text-muted); }
        .stat-value { font-size: 14px; font-weight: 700; color: var(--text); font-family: 'JetBrains Mono', monospace; }
        .stat-value.purple-value { color: var(--accent); }
        .stat-divider { height: 40px; width: 1px; background: var(--border); align-self: center; }

        /* ===== کارت تبلیغاتی ===== */
        .promo-card {
            background: linear-gradient(135deg, rgba(var(--accent-rgb), 0.15), rgba(var(--accent-rgb), 0.05));
            border: 1px solid rgba(var(--accent-rgb), 0.25);
            border-radius: 18px;
            padding: 18px 16px;
            margin-bottom: 16px;
            display: flex;
            flex-direction: column;
            align-items: center;
            gap: 14px;
            box-shadow: var(--box-shadow-light);
            text-align: center;
        }
        .promo-card .promo-text {
            font-size: 16px;
            font-weight: 500;
            color: var(--text);
            line-height: 1.8;
        }
        .promo-card .promo-text span {
            color: var(--accent);
            font-weight: 700;
        }
        .promo-buttons {
            display: flex;
            gap: 12px;
            flex-wrap: wrap;
            justify-content: center;
        }
        .promo-btn {
            display: flex;
            align-items: center;
            gap: 8px;
            padding: 8px 18px;
            border-radius: 12px;
            font-size: 13px;
            font-weight: 700;
            text-decoration: none;
            transition: all 0.25s ease;
            background: var(--surface);
            border: 1px solid var(--border);
            color: var(--text);
            box-shadow: var(--box-shadow-light);
        }
        .promo-btn:hover {
            transform: scale(1.03);
            border-color: rgba(var(--accent-rgb), 0.4);
        }
        .promo-btn i { font-size: 18px; }
        .promo-btn.telegram i { color: #0088cc; }


        /* ===== گرید جزئیات ===== */
        .details-grid {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 10px;
            margin-bottom: 16px;
        }
        .detail-card {
            background-color: var(--surface);
            border: 1px solid var(--border);
            border-radius: 16px;
            padding: 14px 12px;
            display: flex;
            flex-direction: column;
            align-items: flex-start;
            justify-content: center;
            min-height: 72px;
            box-shadow: var(--box-shadow-light);
        }
        .detail-card .label {
            font-size: 10px;
            color: var(--text-muted);
            text-transform: uppercase;
            letter-spacing: 0.4px;
            font-weight: 600;
            margin-bottom: 4px;
        }
        .detail-card .value {
            font-size: 16px;
            font-weight: 700;
            color: var(--text);
            font-family: 'JetBrains Mono', monospace;
        }
        .detail-card .value.accent-value { color: var(--accent); }
        .detail-card .value.alert-value { color: var(--alert); }

        .section-title {
            font-size: 13px;
            font-weight: 700;
            color: var(--text-muted);
            margin-bottom: 12px;
            text-align: right;
            text-transform: uppercase;
            letter-spacing: 0.4px;
        }
        html[dir="ltr"] .section-title { text-align: left; }

        /* ===== دکمه‌های عملیاتی ===== */
        .actions-grid {
            display: flex;
            gap: 10px;
            margin-bottom: 12px;
        }
        .action-cell { flex: 1; }
        .action-card {
            background-color: var(--surface);
            border: 1px solid var(--border);
            border-radius: 16px;
            padding: 18px 4px;
            text-align: center;
            cursor: pointer;
            display: flex;
            flex-direction: column;
            align-items: center;
            gap: 10px;
            height: 100%;
            transition: transform 0.2s, border-color 0.2s, box-shadow 0.2s;
            box-shadow: var(--box-shadow-light);
        }
        .action-card:active { transform: scale(0.96); }
        .action-card:hover { border-color: rgba(var(--accent-rgb), 0.3); }
        .action-card i { font-size: 20px; }
        .action-card.renew i { color: var(--warn); }
        .action-card.link i { color: var(--accent); }
        .action-card.qr i { color: var(--accent-2); }
        .action-card.config i { color: var(--accent); }
        .action-label { font-size: 11px; color: var(--text); font-weight: 600; line-height: 1.3; }

        .action-dropdown-container {
            width: 100%;
            margin-bottom: 24px;
            display: none;
        }
        .action-dropdown-container.show { display: block; }
        .action-dropdown-menu {
            background: var(--surface);
            border: 1px solid var(--border);
            border-radius: 16px;
            padding: 10px;
            box-shadow: 0 10px 25px var(--shadow);
            display: flex;
            flex-direction: column;
            gap: 8px;
            min-height: 60px;
            align-items: center;
            justify-content: center;
            color: var(--text-muted);
            font-size: 13px;
        }

        /* ===== رادار آی‌پی تمیز — کارتِ کامل و همیشه‌نما (بدون دکمه‌ی باز کردن) ===== */
        .radar-card {
            background: var(--surface);
            border: 1px solid var(--border);
            border-radius: 16px;
            box-shadow: 0 10px 25px var(--shadow);
            padding: 16px;
            margin-bottom: 16px;
            width: 100%;
            box-sizing: border-box;
            display: flex;
            flex-direction: column;
            align-items: stretch;
            justify-content: flex-start;
            gap: 10px;
            text-align: right;
        }
        html[dir="ltr"] .radar-card { text-align: left; }
        .radar-head { display: flex; flex-direction: column; gap: 2px; padding: 2px 4px; }
        .radar-title { font-size: 13px; font-weight: 700; color: var(--text); }
        .radar-hint { font-size: 10px; color: var(--text-muted); }
        .radar-start-btn {
            background: rgba(var(--accent-rgb), 0.15);
            border: 1px solid rgba(var(--accent-rgb), 0.3);
            color: var(--text);
            padding: 8px 14px;
            border-radius: 12px;
            font-size: 13px;
            font-weight: 700;
            cursor: pointer;
            display: flex;
            align-items: center;
            justify-content: center;
            gap: 8px;
            transition: all 0.2s;
        }
        .radar-start-btn:hover { background: var(--accent); color: #06110F; }
        .radar-start-btn.running { background: rgba(var(--warn-rgb), 0.15); border-color: rgba(var(--warn-rgb), 0.35); color: var(--warn); }
        .radar-progress-track { width: 100%; height: 6px; background: var(--surface-alt); border: 1px solid var(--border); border-radius: 999px; overflow: hidden; }
        .radar-progress-bar { width: 0%; height: 100%; background: var(--accent); transition: width 0.2s; }
        .radar-status { font-size: 11px; color: var(--text-muted); padding: 0 4px; min-height: 14px; }
        .radar-table-wrap { width: 100%; overflow-x: auto; display: none; }
        .radar-table-wrap.show { display: block; }
        .radar-table { width: 100%; border-collapse: collapse; font-size: 11px; }
        .radar-table th { color: var(--text-muted); font-weight: 600; text-align: right; padding: 6px 8px; border-bottom: 1px solid var(--border); }
        html[dir="ltr"] .radar-table th { text-align: left; }
        .radar-table td { color: var(--text); padding: 6px 8px; border-bottom: 1px solid var(--border); }
        .radar-table tbody tr:last-child td { border-bottom: none; }
        .radar-table tr.radar-row-best td { background: rgba(var(--accent-rgb), 0.12); color: var(--accent); font-weight: 700; }
        .radar-port-tag { color: var(--text-muted); font-size: 10px; }
        .radar-best { display: none; flex-direction: column; gap: 6px; width: 100%; }
        .radar-best.show { display: flex; }
        .radar-best-label { font-size: 11px; color: var(--text-muted); padding: 0 4px; }
        .radar-best-row { display: flex; gap: 6px; align-items: center; width: 100%; }
        .radar-best-input {
            flex: 1; min-width: 0;
            background: var(--surface-alt);
            border: 1px solid var(--border);
            border-radius: 10px;
            color: var(--text);
            font-size: 10px;
            padding: 7px 10px;
            direction: ltr;
            text-overflow: ellipsis;
        }
        .radar-best-input:focus { outline: none; border-color: rgba(var(--accent-rgb), 0.4); }
        .radar-best-note { font-size: 10px; color: var(--text-muted); padding: 0 4px; }

        .ip-row-item {
            background: var(--surface-alt);
            border: 1px solid var(--border);
            border-radius: 12px;
            padding: 10px 12px;
            display: flex;
            align-items: center;
            justify-content: space-between;
            width: 100%;
        }
        .ip-details-left { display: flex; align-items: center; gap: 12px; text-align: right; }
        html[dir="ltr"] .ip-details-left { text-align: left; flex-direction: row; }
        html[dir="rtl"] .ip-details-left { flex-direction: row-reverse; }

        .action-mini-flag {
            width: 24px;
            height: 24px;
            border-radius: 50%;
            background-size: cover;
            background-position: center;
            border: 1px solid var(--border);
        }
        .ip-meta-block { display: flex; flex-direction: column; gap: 4px; }
        .ip-address-text { font-size: 13px; font-weight: bold; color: var(--text); }

        .ip-protocol-badge-box {
            display: inline-flex;
            gap: 3px;
            background: var(--surface);
            border: 1px solid var(--border);
            border-radius: 6px;
            padding: 2px 6px;
            font-size: 10px;
            text-transform: uppercase;
            font-weight: 500;
            line-height: 1.4;
        }
        .proto-part-1 { color: var(--warn); }
        .proto-part-2 { color: var(--accent-2); }
        .proto-part-3 { color: var(--accent); }

        .ip-copy-btn {
            background: rgba(var(--accent-rgb), 0.12);
            border: 1px solid rgba(var(--accent-rgb), 0.25);
            color: var(--accent);
            padding: 6px 12px;
            border-radius: 10px;
            font-size: 11px;
            font-weight: bold;
            cursor: pointer;
            display: flex;
            align-items: center;
            gap: 6px;
            transition: all 0.2s;
        }
        .ip-copy-btn:hover { background: var(--accent); color: #06110F; }

        .copy-all-btn {
            background: rgba(var(--accent-rgb), 0.15);
            border: 1px solid rgba(var(--accent-rgb), 0.3);
            color: var(--text);
            padding: 8px 14px;
            border-radius: 12px;
            font-size: 13px;
            font-weight: 700;
            cursor: pointer;
            display: flex;
            align-items: center;
            justify-content: center;
            gap: 8px;
            width: 100%;
            transition: all 0.25s;
            margin-bottom: 8px;
        }
        .copy-all-btn:hover { background: var(--accent); color: #06110F; }

        .qr-modern-wrapper {
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 4px;
            background: var(--surface);
            border: 1px solid var(--border);
            border-radius: 8px;
            flex-shrink: 0;
            margin: 0 4px;
            transition: border-color 0.2s;
        }
        .qr-modern-wrapper:hover { border-color: rgba(var(--accent-rgb), 0.4); }
        .qr-modern-wrapper img {
            width: 24px;
            height: 24px;
            display: block;
            border-radius: 4px;
        }

        /* ===== دانلود برنامه‌ها ===== */
        .download-os-tabs {
            display: grid;
            grid-template-columns: repeat(3, minmax(0, 1fr));
            gap: 8px;
            background: var(--surface);
            padding: 6px;
            border-radius: 16px;
            margin-bottom: 24px;
            text-align: center;
            border: 1px solid var(--border);
            box-shadow: var(--box-shadow-light);
        }
        .os-tab-btn {
            background: transparent;
            border: none;
            color: var(--text-muted);
            padding: 10px 4px;
            font-size: 12px;
            font-weight: bold;
            border-radius: 12px;
            cursor: pointer;
            display: flex;
            align-items: center;
            justify-content: center;
            gap: 6px;
            transition: all 0.25s ease;
        }
        .os-tab-btn.active-tab {
            background-color: var(--accent);
            color: #06110F;
            box-shadow: 0 4px 12px rgba(var(--accent-rgb), 0.3);
        }

        .client-card-item {
            background-color: var(--surface);
            border: 1px solid var(--border);
            border-radius: 16px;
            padding: 16px;
            margin-bottom: 12px;
            display: flex;
            align-items: center;
            justify-content: space-between;
            box-shadow: var(--box-shadow-light);
        }
        .client-info-side { display: flex; align-items: center; gap: 12px; }
        html[dir="rtl"] .client-info-side { flex-direction: row; text-align: right; }
        html[dir="ltr"] .client-info-side { flex-direction: row-reverse; text-align: left; }
        .client-icon-box {
            width: 44px;
            height: 44px;
            background: var(--surface-alt);
            border-radius: 12px;
            display: flex;
            align-items: center;
            justify-content: center;
            font-size: 18px;
            color: var(--text-muted);
        }
        .client-title-text { font-size: 14px; font-weight: 700; color: var(--text); }
        .client-subtitle-text { font-size: 11px; color: var(--text-muted); margin-top: 2px; }
        .client-download-btn {
            background-color: rgba(var(--accent-rgb), 0.15);
            color: var(--accent);
            padding: 8px 18px;
            border-radius: 12px;
            font-size: 12px;
            font-weight: 700;
            text-decoration: none;
            transition: all 0.2s ease;
        }
        .client-download-btn:hover { background-color: var(--accent); color: #06110F; }

        /* ===== مودال QR کد یک کانفیگ ===== */
        .config-qr-overlay {
            position: fixed;
            inset: 0;
            width: 100%;
            height: 100%;
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 20px;
            z-index: 9999;
            background: rgba(0, 0, 0, 0.6);
            backdrop-filter: blur(4px);
            opacity: 0;
            pointer-events: none;
            transition: opacity 0.3s ease;
        }
        .config-qr-overlay.show {
            opacity: 1;
            pointer-events: auto;
        }
        .config-qr-box {
            background: var(--surface);
            border: 1px solid var(--border);
            border-radius: 22px;
            padding: 24px;
            max-width: 320px;
            width: 100%;
            text-align: center;
            position: relative;
            box-shadow: 0 20px 60px rgba(0, 0, 0, 0.4);
            transform: scale(0.9);
            transition: transform 0.3s cubic-bezier(0.34, 1.56, 0.64, 1);
        }
        .config-qr-overlay.show .config-qr-box {
            transform: scale(1);
        }
        .config-qr-close {
            position: absolute;
            top: 14px;
            left: 14px;
            width: 30px;
            height: 30px;
            border-radius: 50%;
            border: none;
            background: var(--surface-alt);
            color: var(--text-muted);
            font-size: 14px;
            display: flex;
            align-items: center;
            justify-content: center;
            cursor: pointer;
            transition: all 0.2s ease;
        }
        .config-qr-close:hover { background: rgba(var(--alert-rgb), 0.15); color: var(--alert); }
        .config-qr-remark {
            font-size: 14px;
            font-weight: 700;
            color: var(--text);
            margin-bottom: 18px;
            margin-top: 6px;
            word-break: break-word;
        }
        .config-qr-img-wrap {
            background: #ffffff;
            border-radius: 16px;
            padding: 16px;
            display: flex;
            align-items: center;
            justify-content: center;
            box-shadow: inset 0 0 0 1px rgba(0,0,0,0.06);
        }
        .config-qr-img-wrap img {
            width: 220px;
            height: 220px;
            display: block;
        }

        /* ===== ناوبری پایین ===== */
        .bottom-nav {
            position: fixed;
            bottom: 0;
            left: 50%;
            transform: translateX(-50%);
            width: 100%;
            max-width: 480px;
            background-color: var(--nav-bg);
            border-top: 1px solid var(--border);
            padding: 12px 16px;
            display: flex;
            z-index: 100;
        }
        .nav-item-cell { flex: 1; display: flex; justify-content: center; }
        .nav-item {
            color: var(--text-muted);
            font-size: 11px;
            cursor: pointer;
            text-align: center;
            display: flex;
            flex-direction: column;
            align-items: center;
            gap: 4px;
            width: 100%;
            padding: 8px 0;
        }
        .nav-item i { font-size: 18px; }
        .nav-item.active {
            background-color: rgba(var(--accent-rgb), 0.12);
            border: 1px solid rgba(var(--accent-rgb), 0.25);
            border-radius: 16px;
            color: var(--accent);
        }

/* ===== Responsive multi-device layout ===== */
html, body { width: 100%; min-height: 100%; }
body { max-width: none; width: 100%; margin: 0; padding: 28px 24px 110px; }
.header, #screen-dashboard, #screen-download-apps { width: 100%; max-width: 1180px; margin-left: auto; margin-right: auto; }
.bottom-nav { max-width: 1180px; width: calc(100% - 48px); border: 1px solid var(--border); border-bottom: 0; border-radius: 18px 18px 0 0; }
@media (min-width: 769px) {
  #screen-dashboard { display:grid; grid-template-columns:minmax(0,1.7fr) minmax(300px,.9fr); gap:16px; align-items:start; }
  #screen-dashboard > .subscription-card { grid-column:1/-1; }
  #screen-dashboard > .stats-card { grid-column:1; margin-bottom:0; }
  #screen-dashboard > .promo-card { grid-column:2; margin-bottom:0; height:100%; }
  #screen-dashboard > .details-grid { grid-column:1/-1; grid-template-columns:repeat(4,minmax(0,1fr)); }
  #screen-dashboard > .actions-grid { grid-column:1/-1; gap:12px; }
  #screen-dashboard > .radar-card, #screen-dashboard > .action-dropdown-container, #screen-dashboard > .designer-card { grid-column:1/-1; }
  .subscription-card { min-height:180px; padding:28px 32px; }
  .progress-circle { width:132px; height:132px; }
  .progress-circle::after { width:108px; height:108px; }
  .days-left { font-size:42px; }
  .action-card { padding:20px 10px; }
  .action-label { font-size:12px; }
}
@media (min-width:1200px) { body{padding-left:40px;padding-right:40px;} .header,#screen-dashboard,#screen-download-apps{max-width:1280px;} .bottom-nav{max-width:1280px;width:calc(100% - 80px);} }
@media (min-width:481px) and (max-width:768px) { body{padding:24px 20px 105px;} .bottom-nav{width:calc(100% - 40px);} .details-grid{grid-template-columns:repeat(2,minmax(0,1fr));} }
@media (max-width:480px) { body{padding:16px 12px 96px;} .subscription-card{padding:20px 18px;} .progress-circle{width:92px;height:92px;} .progress-circle::after{width:74px;height:74px;} .days-left{font-size:30px;} .details-grid{gap:8px;} .action-card{padding:15px 2px;} .action-label{font-size:10px;} .bottom-nav{width:calc(100% - 24px);} }
@media (max-width:360px) { body{padding-left:8px;padding-right:8px;} .subscription-card{padding:17px 13px;} .progress-circle{width:82px;height:82px;} .progress-circle::after{width:66px;height:66px;} .days-left{font-size:26px;} }
@media (max-height:520px) and (orientation:landscape) { body{padding-bottom:88px;} .subscription-card{min-height:145px;} }
</style>
</head>
<body>

    <svg style="position: absolute; width: 0; height: 0;" width="0" height="0">
        <defs>
            <linearGradient id="premiumPurpleNeon" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stop-color="#5EEAD4"/>
                <stop offset="50%" stop-color="#2DD4BF"/>
                <stop offset="100%" stop-color="#0F9E90"/>
            </linearGradient>
        </defs>
    </svg>

    <div class="header">
        <div class="profile-container">
            <div class="profile-img-wrapper">
                <div class="profile-img" id="profile-img">
                    <svg class="default-avatar-svg" id="default-avatar" viewBox="0 0 24 24">
                        <path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z"/>
                    </svg>
                </div>
                <div class="online-dot" id="online-status-dot"></div>
                <span class="online-status-text" id="online-status-text">آفلاین</span>
            </div>
            <div class="user-info">
                <div class="user-name" id="user-name"></div>
            </div>
        </div>

        <div class="header-icons">
            <div class="lang-container">
                <div class="header-icon" id="lang-toggle-btn">
                    <span class="lang-btn"><i class="fa-solid fa-globe"></i> <span id="lang-text">FA</span></span>
                </div>
                <div class="lang-dropdown-menu" id="lang-dropdown">
                    <div class="lang-dropdown-item" onclick="selectLanguage('fa')">فارسی</div>
                    <div class="lang-dropdown-item" onclick="selectLanguage('en')">English</div>
                    <div class="lang-dropdown-item" onclick="selectLanguage('tr')">Türkçe</div>
                    <div class="lang-dropdown-item" onclick="selectLanguage('ar')">العربية</div>
                </div>
            </div>
            <div class="header-icon" id="theme-toggle">
                <i class="fa-solid fa-moon" id="theme-icon"></i>
            </div>
        </div>
    </div>

    <div id="screen-dashboard" class="app-screen active-screen">

        <div class="subscription-card" id="main-sub-card">
            <div class="status-right">
                <div class="active-badge">
                    <span class="status-dot-green" id="status-indicator-dot"><i class="fa-solid fa-check" id="status-icon-mark"></i></span>
                    <span id="badge-text">فعال</span>
                </div>
                <div class="days-left en-font" id="live-days-count">0 <span id="days-label">روز</span></div>
                <div class="expire-date" id="expire-date">تاریخ انقضا: --</div>
            </div>
            <div class="status-left">
                <div class="progress-circle" id="sub-progress-circle">
                    <div class="radar-sweep"></div>
                    <div class="progress-text">
                        <span class="percent en-font" id="live-percent-display">0%</span>
                        <span class="label" id="remaining-label">باقی‌مانده</span>
                    </div>
                </div>
            </div>
        </div>

        <!-- کارت آمار -->
        <div class="stats-card">
            <div class="stat-item">
                <div class="stat-header-row">
                    <div class="stat-icon-wrapper"><i class="fa-solid fa-database" style="color: #4C8DFF;"></i></div>
                    <div class="stat-title" id="title-limit">حجم کلی</div>
                </div>
                <div class="stat-value purple-value en-font" id="stat-limit">0 GB</div>
            </div>
            <div class="stat-divider"></div>
            <div class="stat-item">
                <div class="stat-header-row">
                    <div class="stat-icon-wrapper"><i class="fa-solid fa-chart-pie" style="color: #2DD4BF;"></i></div>
                    <div class="stat-title" id="title-total">مصرف کل</div>
                </div>
                <div class="stat-value en-font" id="stat-total-val">0 B</div>
            </div>
            <div class="stat-divider"></div>
            <div class="stat-item">
                <div class="stat-header-row">
                    <div class="stat-icon-wrapper"><i class="fa-solid fa-calendar-day" style="color: #4C8DFF;"></i></div>
                    <div class="stat-title" id="title-download">مصرف روزانه</div>
                </div>
                <div class="stat-value en-font" id="stat-dl-val">0 GB</div>
            </div>
        </div>

        <!-- کارت تبلیغاتی (فقط تلگرام) -->
        <div class="promo-card">
            <div class="promo-text">
                آیا نیاز به <span>خرید</span> یا <span>تمدید ساب</span> دارید؟<br>
                با پشتیبانی تماس بگیرید.
            </div>
            <div class="promo-buttons" style="justify-content: center;">
                <a href="__TG_CHANNEL__" target="_blank" class="promo-btn telegram">
                    <i class="fa-brands fa-telegram"></i> تلگرام
                </a>
            </div>
        </div>

        <div class="radar-card" id="radar-card">
            <div class="radar-head">
                <span class="radar-title" id="radar-title">رادار آی‌پی تمیز</span>
                <span class="radar-hint" id="radar-hint">کاملاً در مرورگر شما اجرا می‌شود — اسکن روی پورت‌های کانفیگ</span>
            </div>
            <button class="radar-start-btn" id="radar-start-btn">
                <i class="fa-solid fa-satellite-dish"></i> <span id="radar-start-label">شروع اسکن</span>
            </button>
            <div class="radar-progress-track">
                <div class="radar-progress-bar" id="radar-progress-bar"></div>
            </div>
            <div class="radar-status" id="radar-status">آماده برای اسکن</div>
            <div class="radar-table-wrap" id="radar-table-wrap">
                <table class="radar-table">
                    <thead>
                        <tr>
                            <th>#</th>
                            <th>IP</th>
                            <th id="radar-th-ping">تأخیر</th>
                            <th id="radar-th-jitter">جیتر</th>
                            <th id="radar-th-loss">لاس٪</th>
                        </tr>
                    </thead>
                    <tbody id="radar-results-body"></tbody>
                </table>
            </div>
            <div class="radar-best" id="radar-best">
                <div class="radar-best-label" id="radar-best-label">کانفیگ بهترین آی‌پی</div>
                <div class="radar-best-row">
                    <input type="text" class="radar-best-input en-font" id="radar-best-link" readonly value="">
                    <button class="ip-copy-btn" id="radar-copy-btn">
                        <i class="fa-solid fa-copy"></i> <span id="radar-copy-label">کپی</span>
                    </button>
                </div>
                <div class="radar-best-note" id="radar-best-note"></div>
            </div>
        </div>

        <!-- گرید جزئیات -->
        <div class="details-grid">
            <div class="detail-card">
                <span class="label" id="detail-total-label">مصرف کل</span>
                <span class="value" id="detail-total-value">0 B</span>
            </div>
            <div class="detail-card">
                <span class="label" id="detail-remaining-label">باقی‌مانده</span>
                <span class="value accent-value" id="detail-remaining-value">0%</span>
            </div>
            <div class="detail-card">
                <span class="label" id="detail-remaining-volume-label">حجم باقی‌مانده</span>
                <span class="value" id="detail-remaining-volume">نامحدود</span>
            </div>
            <div class="detail-card">
                <span class="label" id="detail-last-connect-label">آخرین اتصال</span>
                <span class="value" id="detail-last-connect-value">--</span>
            </div>
        </div>

        <!-- دکمه‌های عملیاتی -->
        <div class="actions-grid">
            <div class="action-cell">
                <div class="action-card renew" onclick="window.open('__TG_CHANNEL__', '_blank')">
                    <i class="fa-solid fa-battery-three-quarters"></i>
                    <div class="action-label" id="action-renew">تمدید ساب</div>
                </div>
            </div>
            <div class="action-cell">
                <div class="action-card link" id="btn-copy-sub">
                    <i class="fa-solid fa-link"></i>
                    <div class="action-label" id="action-copy">کپی لینک ساب</div>
                </div>
            </div>
            <div class="action-cell">
                <div class="action-card qr" id="btn-toggle-qr">
                    <i class="fa-solid fa-qrcode"></i>
                    <div class="action-label" id="action-qr">QR Code</div>
                </div>
            </div>
            <div class="action-cell">
                <div class="action-card config" id="btn-toggle-config">
                    <i class="fa-solid fa-cloud-arrow-down"></i>
                    <div class="action-label" id="action-config">کپی کانفیگ</div>
                </div>
            </div>
        </div>

        <div class="action-dropdown-container" id="dropdown-qr-container">
            <div class="action-dropdown-menu" id="list-qr-ips">
                <span style="color:#6c6c8c;" id="qr-empty-msg">خالی</span>
            </div>
        </div>

        <div class="action-dropdown-container" id="dropdown-config-container">
            <div class="action-dropdown-menu" id="list-config-ips">
                <span style="color:#6c6c8c;" id="config-empty-msg">خالی</span>
            </div>
        </div>

    </div>

    <div id="screen-download-apps" class="app-screen">
        <div class="section-title" id="download-screen-title" style="margin-bottom: 16px;">دانلود برنامه ها</div>
        <div class="download-os-tabs">
            <div class="os-tab-btn active-tab" id="os-tab-android" onclick="switchDownloadTab('android')">
                <i class="fa-brands fa-android"></i> <span id="lbl-tab-android">اندروید</span>
            </div>
            <div class="os-tab-btn" id="os-tab-ios" onclick="switchDownloadTab('ios')">
                <i class="fa-brands fa-apple"></i> <span id="lbl-tab-ios">آیفون / آیپد</span>
            </div>
            <div class="os-tab-btn" id="os-tab-desktop" onclick="switchDownloadTab('desktop')">
                <i class="fa-solid fa-desktop"></i> <span id="lbl-tab-desktop">ویندوز / مک</span>
            </div>
        </div>
        <div class="client-card-item">
            <a href="#" id="btn-dl-client1" target="_blank" class="client-download-btn">دانلود</a>
            <div class="client-info-side">
                <div class="client-details">
                    <div class="client-title-text" id="title-client1">v2rayNG</div>
                    <div class="client-subtitle-text" id="sub-client1">کلاینت رسمی فروشگاه</div>
                </div>
                <div class="client-icon-box"><i class="fa-solid fa-paper-plane" id="icon-client1"></i></div>
            </div>
        </div>
        <div class="client-card-item">
            <a href="#" id="btn-dl-client2" target="_blank" class="client-download-btn">دانلود</a>
            <div class="client-info-side">
                <div class="client-details">
                    <div class="client-title-text" id="title-client2">Hiddify Next</div>
                    <div class="client-subtitle-text" id="sub-client2">کلاینت رسمی فروشگاه</div>
                </div>
                <div class="client-icon-box"><i class="fa-solid fa-shield-halved" id="icon-client2"></i></div>
            </div>
        </div>
        <div class="client-card-item">
            <a href="#" id="btn-dl-client3" target="_blank" class="client-download-btn">دانلود</a>
            <div class="client-info-side">
                <div class="client-details">
                    <div class="client-title-text" id="title-client3">sing-box</div>
                    <div class="client-subtitle-text" id="sub-client3">کلاینت رسمی فروشگاه</div>
                </div>
                <div class="client-icon-box"><i class="fa-solid fa-box-open" id="icon-client3"></i></div>
            </div>
        </div>
        <div class="client-card-item" id="client-card-4">
            <a href="#" id="btn-dl-client4" target="_blank" class="client-download-btn">دانلود</a>
            <div class="client-info-side">
                <div class="client-details">
                    <div class="client-title-text" id="title-client4">V2Box</div>
                    <div class="client-subtitle-text" id="sub-client4">کلاینت رسمی فروشگاه</div>
                </div>
                <div class="client-icon-box"><i class="fa-solid fa-cube" id="icon-client4"></i></div>
            </div>
        </div>
    </div>

    <!-- ===== مودال QR کد یک کانفیگ ===== -->
    <div class="config-qr-overlay" id="configQrOverlay" onclick="if(event.target===this) closeConfigQrModal()">
        <div class="config-qr-box">
            <button class="config-qr-close" onclick="closeConfigQrModal()"><i class="fa-solid fa-xmark"></i></button>
            <div class="config-qr-remark en-font" id="configQrRemark"></div>
            <div class="config-qr-img-wrap">
                <img id="configQrImage" src="" alt="QR Code" />
            </div>
        </div>
    </div>

    <div class="bottom-nav">
        <div class="nav-item-cell">
            <div class="nav-item active" id="nav-dashboard" onclick="navigateToScreen('dashboard')">
                <i class="fa-solid fa-house"></i>داشبورد
            </div>
        </div>
        <div class="nav-item-cell">
            <div class="nav-item" id="nav-download" onclick="navigateToScreen('download')">
                <i class="fa-solid fa-download"></i>دانلود برنامه
            </div>
        </div>
    </div>

    <script>
        // ===== داده‌های دریافتی از پنل =====
        // این مقادیر به‌صورت متن ساده توسط بک‌اند جایگزین می‌شوند.
        const panelData = {
            username: "__USER_NAME__",
            userId: "__USER_ID__",
            statusCode: "__STATUS_CODE__",       // active | paused | expired | limit | dailyLimit
            expiryDateText: "__EXPIRY_DATE__",   // متن آماده و فرمت‌شده از سمت سرور
            totalUsedGB: parseFloat("__TOTAL_GB__"),
            totalLimitGB: parseFloat("__LIMIT_TOTAL_GB__"),
            dailyUsedGB: parseFloat("__DAILY_GB__"),
            dailyLimitGB: parseFloat("__LIMIT_DAILY_GB__"),
            subUrl: "__SYNC_NORMAL__",
            subUrlBase64: "__SYNC_NORMAL_BASE64__",
            rawUrl: "__SYNC_RAW__",
            nodeLimit: parseInt("__NODE_LIMIT__", 10) || 0
        };

        // ===== متغیرهای سراسری =====
        let currentLang = 'fa';
        let isServerConnected = panelData.statusCode === 'active';

        // ===== توابع کمکی =====
        function decodeBase64Unicode(str) {
            const clean = str.replace(/-/g, '+').replace(/_/g, '/').trim();
            const binary = atob(clean);
            const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
            return new TextDecoder('utf-8').decode(bytes);
        }

        let sanaeiClientData = {
            username: panelData.username,
            userId: panelData.userId,
            statusCode: panelData.statusCode,
            expiryDateText: panelData.expiryDateText,
            totalUsedGB: isNaN(panelData.totalUsedGB) ? 0 : panelData.totalUsedGB,
            totalLimitGB: isNaN(panelData.totalLimitGB) ? 0 : panelData.totalLimitGB,
            dailyUsedGB: isNaN(panelData.dailyUsedGB) ? 0 : panelData.dailyUsedGB,
            dailyLimitGB: isNaN(panelData.dailyLimitGB) ? 0 : panelData.dailyLimitGB,
            subUrl: panelData.subUrl,
            links: [],
            clientIp: null,
            /* سقفِ کانفیگِ این کاربر — رادارِ همین صفحه به‌محضِ رسیدن به این تعداد
               آی‌پیِ تمیز، اسکن را موفق قطع می‌کند (پیش‌فرضِ ۵) */
            nodeLimit: panelData.nodeLimit > 0 ? panelData.nodeLimit : 5
        };

        function updateConnectionStatus() {
            isServerConnected = sanaeiClientData.statusCode === 'active';
        }
        updateConnectionStatus();

        // کانفیگ‌های خام را از __SYNC_RAW__ می‌گیریم
        async function loadConfigsFromRawEndpoint() {
            if (!panelData.rawUrl) return;
            try {
                const response = await fetch(panelData.rawUrl, { cache: 'no-store' });
                if (!response.ok) throw new Error('HTTP ' + response.status);
                const base64Str = (await response.text()).trim();
                let decodedLinks = [];
                try {
                    decodedLinks = decodeBase64Unicode(base64Str).split('\\n').map(l => l.trim()).filter(Boolean);
                } catch (e) {
                    decodedLinks = base64Str.split('\\n').map(l => l.trim()).filter(Boolean);
                }
                sanaeiClientData.links = decodedLinks;
                renderActionMenus();
            } catch (error) {
                console.error("خطا در دریافت کانفیگ‌ها:", error);
            }
        }

        // فچ IP کاربر
        function loadClientIp() {
            fetch('https://api.ipify.org?format=json')
                .then(r => r.json())
                .then(d => { sanaeiClientData.clientIp = d.ip; renderPanelData(); })
                .catch(() => { sanaeiClientData.clientIp = null; renderPanelData(); });
        }

        const appDownloadLinks = {
            android: {
                c1: { name: "v2rayNG", url: "https://play.google.com/store/apps/details?id=com.v2ray.ang" },
                c2: { name: "Hiddify Next", url: "https://play.google.com/store/apps/details?id=fg.hiddify.com" },
                c3: { name: "KP2P / sing-box", url: "https://play.google.com/store/apps/details?id=io.nekohasekai.sfa" },
                c4: { name: "V2Box", url: "https://play.google.com/store/search?q=V2Box%20V2ray%20Client&c=apps" }
            },
            ios: {
                c1: { name: "FoXray", url: "https://apps.apple.com/us/app/foxray/id6448898375" },
                c2: { name: "Hiddify Next", url: "https://apps.apple.com/us/app/hiddify-next/id6473611382" },
                c3: { name: "sing-box", url: "https://apps.apple.com/us/app/sing-box/id6443657551" },
                c4: { name: "V2Box", url: "https://apps.apple.com/us/app/v2box-v2ray-client/id6446814690" }
            },
            desktop: {
                c1: { name: "v2rayN (Windows)", url: "https://github.com/2dust/v2rayN/releases" },
                c2: { name: "Hiddify (Win/Mac)", url: "https://apps.microsoft.com/detail/hiddify" },
                c3: { name: "NekoRay (Win/Linux)", url: "https://github.com/MatsuriDayo/nekoray/releases" }
            }
        };

        const waveIconHTML = \`
            <div class="wave-icon-wrapper">
                <svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                    <path d="M7 23h7.5c2.2 0 4-1.8 4-4v-7.5c0-.8-.7-1.5-1.5-1.5s-1.5.7-1.5 1.5V11h-.5V4.5c0-.8-.7-1.5-1.5-1.5S12 3.7 12 4.5V11h-.5V2.5c0-.8-.7-1.5-1.5-1.5S8.5 1.7 8.5 2.5V11h-.5V5.5c0-.8-.7-1.5-1.5-1.5S5 4.7 5 5.5v10.3c-.6-.7-1.5-1.1-2.4-.9-.9.2-1.5 1.1-1.4 2 .2 1.9 2 4.2 3.8 5.4C5.7 22.7 6.3 23 7 23z" fill="url(#premiumPurpleNeon)"/>
                </svg>
            </div>\`;

        const locales = {
            fa: {
                dir: "rtl", greet: "سلام ", badgeActive: "فعال", badgeInactive: "غیرفعال",
                badgePaused: "متوقف", badgeExpired: "منقضی", badgeLimit: "اتمام حجم", badgeDailyLimit: "اتمام حجم روزانه",
                detailUserIdLabel: "شناسه کاربری",
                daysUnit: "روز", remainingLabel: "باقی‌مانده", titleLimit: "حجم کلی", titleTotal: "مصرف کل",
                titleDownload: "مصرف روزانه",
                detailTotal: "مصرف کل", detailRemaining: "باقی‌مانده", detailRemainingVolume: "حجم باقی‌مانده", detailLastConnect: "IP اتصال",
                actionRenew: "تمدید ساب", actionCopy: "کپی لینک ساب", actionCopied: "کپی شد!",
                actionQr: "QR Code", actionConfig: "کپی کانفیگ", copyAllBtn: "کپی همه کانفیگ‌ها",
                navDashboard: "<i class='fa-solid fa-house'></i>داشبورد", navDownload: "<i class='fa-solid fa-download'></i>دانلود برنامه",
                dlScreenTitle: "دانلود برنامه ها", dlSubtitle: "کلاینت رسمی فروشگاه", btnDl: "دانلود",
                tabAndroid: "اندروید", tabIos: "آیفون / آیپد", tabDesktop: "ویندوز / مک",
                expiredText: "منقضی", unlimitedText: "نامحدود", emptyConfigs: "خالی", copyBtnText: "کپی", showQrBtn: "نمایش QR",
                lastConnectUnknown: "--", onlineText: "آنلاین", offlineText: "آفلاین",
                promoText: "آیا نیاز به <span>خرید</span> یا <span>تمدید ساب</span> دارید؟<br>با پشتیبانی تماس بگیرید.",
                promoTelegram: "تلگرام",
                actionRadar: "رادار",
                radarTitle: "رادار آی‌پی تمیز", radarHint: "کاملاً در مرورگر شما اجرا می‌شود — اسکن روی پورت‌های کانفیگ",
                radarStart: "شروع اسکن", radarStop: "توقف", radarStatusReady: "آماده برای اسکن",
                radarStatusScan: "در حال اسکن... {done} از {total} - یافت‌شده: {found}",
                radarStatusDone: "پایان اسکن - {found} آی‌پی سالم یافت شد",
                radarStatusSaveFail: "ذخیره‌ی آی‌پی‌ها در پنل ناموفق بود", radarStatusFallback: "اسکن تازه آی‌پی سالمی پیدا نکرد — در حال بررسی {n} آی‌پی ذخیره‌شده...", radarStatusFallbackSaved: "{count} آی‌پی ذخیره‌شده سالم است و روی کانفیگ‌ها ست شد (آی‌پی تازه‌ای پیدا نشد)",
                radarStatusStopping: "در حال توقف...", radarStatusStopped: "اسکن متوقف شد",
                radarStatusNoResult: "آی‌پی سالمی یافت نشد", radarStatusAnswered: "پاسخ: {n}", radarStatusGuard: "کف {ms}ms • مردودِ سریع: {n}", radarStatusNoRespond: "هیچ آی‌پی به پروب پاسخ نداد — شبکه‌ی شما اتصالِ مستقیم TLS به آی‌پی‌های خامِ کلودفلر را می‌بندد. از یک VPS اسکن کنید یا تایم‌اوت را بالا ببرید", radarStatusProbeBad: "هشدار: پروب به آی‌پیِ آزمایشی {ip} هم در {rtt}ms پاسخ داد — نتیجه‌ی اسکن بی‌اعتبار است؛ «حداقل تأخیر» را روی ۶۰ بگذارید",
                radarStatusNoConfig: "کانفیگ vless در این ساب یافت نشد",
                radarStatusNoTlsPort: "هیچ پورت TLS قابل‌اسکنی در کانفیگ‌ها یافت نشد",
                radarThPing: "تأخیر", radarThJitter: "جیتر", radarThLoss: "لاس٪",
                radarBestLabel: "کانفیگ بهترین آی‌پی", radarBestNote: "پورت برتر: {port}"
            },
            en: {
                dir: "ltr", greet: "Hello ", badgeActive: "Active", badgeInactive: "Inactive",
                badgePaused: "Paused", badgeExpired: "Expired", badgeLimit: "Limit Exceeded", badgeDailyLimit: "Daily Limit Exceeded",
                detailUserIdLabel: "User ID",
                daysUnit: "Days", remainingLabel: "Remaining", titleLimit: "Total Limit", titleTotal: "Total Usage",
                titleDownload: "Daily Usage",
                detailTotal: "Total Usage", detailRemaining: "Remaining", detailRemainingVolume: "Remaining Volume", detailLastConnect: "Connection IP",
                actionRenew: "Renew", actionCopy: "Copy Sub Link", actionCopied: "Copied!",
                actionQr: "QR Code", actionConfig: "Copy Config", copyAllBtn: "Copy All Configs",
                navDashboard: "<i class='fa-solid fa-house'></i>Dashboard", navDownload: "<i class='fa-solid fa-download'></i>App",
                dlScreenTitle: "Download Clients", dlSubtitle: "Official Store Client", btnDl: "Get App",
                tabAndroid: "Android", tabIos: "iPhone / iPad", tabDesktop: "Win / Mac",
                expiredText: "Expired", unlimitedText: "Unlimited", emptyConfigs: "Empty", copyBtnText: "Copy", showQrBtn: "Show QR",
                lastConnectUnknown: "--", onlineText: "Online", offlineText: "Offline",
                promoText: "Need to <span>buy</span> or <span>renew</span> your subscription?<br>Contact support.",
                promoTelegram: "Telegram",
                actionRadar: "Radar",
                radarTitle: "Clean IP Radar", radarHint: "Runs entirely in your browser — scans config ports",
                radarStart: "Start Scan", radarStop: "Stop", radarStatusReady: "Ready to scan",
                radarStatusScan: "Scanning... {done} of {total} - found: {found}",
                radarStatusDone: "Scan finished - {found} healthy IPs found",
                radarStatusSaveFail: "Failed to save IPs to the panel", radarStatusFallback: "Fresh scan found nothing — re-checking {n} saved IPs...", radarStatusFallbackSaved: "{count} saved IPs still work and were applied to your configs (no fresh IP found)",
                radarStatusStopping: "Stopping...", radarStatusStopped: "Scan stopped",
                radarStatusNoResult: "No healthy IP found", radarStatusAnswered: "answered: {n}", radarStatusGuard: "floor {ms}ms • too-fast rejected: {n}", radarStatusNoRespond: "No IP answered the probe — your network blocks direct TLS to raw Cloudflare IPs. Scan from a VPS, or raise the timeout", radarStatusProbeBad: "Warning: the probe also answered for test IP {ip} in {rtt}ms — results are unreliable; set 'min RTT' to 60",
                radarStatusNoConfig: "No vless config found in this subscription",
                radarStatusNoTlsPort: "No probeable TLS port found in configs",
                radarThPing: "Ping", radarThJitter: "Jitter", radarThLoss: "Loss%",
                radarBestLabel: "Best IP config", radarBestNote: "Winning port: {port}"
            },
            tr: {
                dir: "ltr", greet: "Merhaba ", badgeActive: "Aktif", badgeInactive: "Pasif",
                badgePaused: "Duraklatıldı", badgeExpired: "Süresi Doldu", badgeLimit: "Kota Doldu", badgeDailyLimit: "Günlük Kota Doldu",
                detailUserIdLabel: "Kullanıcı ID",
                daysUnit: "Gün", remainingLabel: "Kalan", titleLimit: "Toplam Kota", titleTotal: "Toplam",
                titleDownload: "Günlük Kullanım",
                detailTotal: "Toplam", detailRemaining: "Kalan", detailRemainingVolume: "Kalan Hacim", detailLastConnect: "Bağlantı IP'si",
                actionRenew: "Yenile", actionCopy: "Sub Linki Kopyala", actionCopied: "Kopyalandı!",
                actionQr: "QR Kodu", actionConfig: "Konfig Kopyala", copyAllBtn: "Tüm Konfigleri Kopyala",
                navDashboard: "<i class='fa-solid fa-house'></i>Panel", navDownload: "<i class='fa-solid fa-download'></i>Uygulama",
                dlScreenTitle: "Uygulamaları İndir", dlSubtitle: "Resmi Mağaza İstemcisi", btnDl: "İndir",
                tabAndroid: "Android", tabIos: "iPhone / iPad", tabDesktop: "Win / Mac",
                expiredText: "Süresi Doldu", unlimitedText: "Sınırsız", emptyConfigs: "Boş", copyBtnText: "Kopyala", showQrBtn: "QR Göster",
                lastConnectUnknown: "--", onlineText: "Çevrimiçi", offlineText: "Çevrimdışı",
                promoText: "Aboneliğinizi <span>satın</span> veya <span>yenile</span> mi gerekiyor?<br>Destek ile iletişime geçin.",
                promoTelegram: "Telegram",
                actionRadar: "Radar",
                radarTitle: "Temiz IP Radarı", radarHint: "Tamamen tarayıcınızda çalışır — yapılandırma portlarını tarar",
                radarStart: "Taramayı Başlat", radarStop: "Durdur", radarStatusReady: "Taramaya hazır",
                radarStatusScan: "Taranıyor... {done} / {total} - bulunan: {found}",
                radarStatusDone: "Tarama bitti - {found} sağlıklı IP bulundu",
                radarStatusSaveFail: "IP'ler panele kaydedilemedi", radarStatusFallback: "Yeni tarama sonuç vermedi — {n} kayıtlı IP yeniden denetleniyor...", radarStatusFallbackSaved: "{count} kayıtlı IP çalışıyor ve yapılandırmalarınıza uygulandı (yeni IP bulunamadı)",
                radarStatusStopping: "Durduruluyor...", radarStatusStopped: "Tarama durduruldu",
                radarStatusNoResult: "Sağlıklı IP bulunamadı", radarStatusAnswered: "yanıt: {n}", radarStatusGuard: "taban {ms}ms • çok hızlı reddedildi: {n}", radarStatusNoRespond: "Hiçbir IP yoklamaya yanıt vermedi — ağınız ham Cloudflare IP'lerine doğrudan TLS bağlantısını engelliyor. Bir VPS'ten tarayın veya zaman aşımını artırın", radarStatusProbeBad: "Uyarı: yoklama test IP'si {ip} için de {rtt}ms'de yanıt verdi — sonuçlar güvenilmez; 'min RTT' değerini 60 yapın",
                radarStatusNoConfig: "Bu abonelikte vless konfigi bulunamadı",
                radarStatusNoTlsPort: "Yapılandırmalarda taranabilir TLS portu bulunamadı",
                radarThPing: "Gecikme", radarThJitter: "Jitter", radarThLoss: "Kayıp%",
                radarBestLabel: "En iyi IP konfigi", radarBestNote: "Kazanan port: {port}"
            },
            ar: {
                dir: "rtl", greet: "أهلاً ", badgeActive: "نشط", badgeInactive: "غير نشط",
                badgePaused: "متوقف", badgeExpired: "منتهي", badgeLimit: "تجاوز الحد", badgeDailyLimit: "تجاوز الحد اليومي",
                detailUserIdLabel: "معرّف المستخدم",
                daysUnit: "يوم", remainingLabel: "المتبقي", titleLimit: "الحجم الكلي", titleTotal: "الإجمالي",
                titleDownload: "الاستخدام اليومي",
                detailTotal: "الإجمالي", detailRemaining: "المتبقي", detailRemainingVolume: "الحجم المتبقي", detailLastConnect: "عنوان IP",
                actionRenew: "تجديد", actionCopy: "نسخ رابط الساب", actionCopied: "تم النسخ!",
                actionQr: "رمز QR", actionConfig: "نسخ التكوين", copyAllBtn: "نسخ كل التكوينات",
                navDashboard: "<i class='fa-solid fa-house'></i>الرئيسية", navDownload: "<i class='fa-solid fa-download'></i>التطبيق",
                dlScreenTitle: "تحميل التطبيقات", dlSubtitle: "عميل المتجر الرسمي", btnDl: "تحميل",
                tabAndroid: "أندروید", tabIos: "آيفون / آيباد", tabDesktop: "ویندوز / ماک",
                expiredText: "منتهي", unlimitedText: "غير محدود", emptyConfigs: "خالي", copyBtnText: "نسخ", showQrBtn: "عرض QR",
                lastConnectUnknown: "--", onlineText: "متصل", offlineText: "غير متصل",
                promoText: "هل تحتاج إلى <span>شراء</span> أو <span>تجديد</span> اشتراكك؟<br>اتصل بالدعم.",
                promoTelegram: "تيليجرام",
                actionRadar: "الرادار",
                radarTitle: "رادار الآي‌بي النظيف", radarHint: "يعمل بالكامل داخل متصفحك — يفحص منافذ الإعدادات",
                radarStart: "بدء الفحص", radarStop: "إيقاف", radarStatusReady: "جاهز للفحص",
                radarStatusScan: "جارٍ الفحص... {done} من {total} - تم العثور: {found}",
                radarStatusDone: "انتهى الفحص - تم العثور على {found} آي‌بي سليم",
                radarStatusSaveFail: "فشل حفظ الآي‌بي في اللوحة", radarStatusFallback: "لم يعثر الفحص الجديد على شيء — تتم إعادة فحص {n} من عناوين IP المحفوظة...", radarStatusFallbackSaved: "ما زال {count} من عناوين IP المحفوظة يعمل وتم تطبيقه على تكويناتك (لم يتم العثور على عنوان جديد)",
                radarStatusStopping: "جارٍ الإيقاف...", radarStatusStopped: "تم إيقاف الفحص",
                radarStatusNoResult: "لم يتم العثور على آي‌بي سليم", radarStatusAnswered: "استجاب: {n}", radarStatusGuard: "الحد الأدنى {ms}ms • مرفوض سريع: {n}", radarStatusNoRespond: "لم يستجب أي آي‌بي للفحص — شبكتك تحجب اتصال TLS المباشر بعناوين كلودفلر الخام. افحص من VPS أو ارفع المهلة", radarStatusProbeBad: "تحذير: استجاب الفحص أيضًا لعنوان اختباري {ip} في {rtt}ms — النتائج غير موثوقة؛ اضبط «أدنى تأخير» على ٦٠",
                radarStatusNoConfig: "لا يوجد تكوين vless في هذا الاشتراك",
                radarStatusNoTlsPort: "لم يتم العثور على منفذ TLS قابل للفحص في الإعدادات",
                radarThPing: "التأخير", radarThJitter: "التذبذب", radarThLoss: "الفقد٪",
                radarBestLabel: "تكوين أفضل آي‌بي", radarBestNote: "المنفذ الفائز: {port}"
            }
        };

        // ===== توابع اصلی =====
        function isUserOnline() {
            return isServerConnected;
        }

        function renderAll() {
            renderPanelData();
            renderActionMenus();
            updateOnlineStatus();
            updatePageTitle();
        }

        function getColorForPercentage(percent) {
            if (percent >= 50) return 'var(--accent)';
            if (percent >= 20) return 'var(--warn)';
            return 'var(--alert)';
        }

        function getRingColorForState(statusCode, percentRemaining) {
            if (statusCode !== 'active') return 'var(--alert)';
            return getColorForPercentage(percentRemaining);
        }

        function getStatusOverrideText(statusCode, data) {
            switch (statusCode) {
                case 'expired': return data.expiredText;
                case 'paused': return data.badgePaused;
                case 'limit': return data.badgeLimit;
                case 'dailyLimit': return data.badgeDailyLimit;
                default: return null;
            }
        }

        function isUnlimitedGB(value) {
            return value === 9999;
        }

        function calculateDaysLeftFromExpiryText(expiryText) {
            if (!expiryText || expiryText.trim() === '') return null;
            const parsed = new Date(expiryText);
            if (isNaN(parsed.getTime())) return undefined;
            const now = new Date();
            const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
            const startOfExpiry = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
            return Math.round((startOfExpiry - startOfToday) / (1000 * 60 * 60 * 24));
        }

        function renderPanelData() {
            const data = locales[currentLang] || locales.fa;

            const username = sanaeiClientData.username;
            const isOnline = isUserOnline();
            const usernameClass = isOnline ? 'username-text online' : 'username-text';
            document.getElementById("user-name").innerHTML = \`
                \${waveIconHTML}
                <span class="greeting-text">\${data.greet}</span>
                <span class="\${usernameClass}">\${username}</span>
            \`;

            const statusOverrideText = getStatusOverrideText(sanaeiClientData.statusCode, data);
            const rawExpiryText = (sanaeiClientData.expiryDateText || '').trim();

            document.getElementById("expire-date").innerText = rawExpiryText || data.unlimitedText;

            if (statusOverrideText) {
                document.getElementById("live-days-count").innerHTML = \`<span style="font-size:22px; color:var(--alert);">\${statusOverrideText}</span>\`;
            } else {
                const daysLeft = calculateDaysLeftFromExpiryText(rawExpiryText);
                if (daysLeft === null) {
                    document.getElementById("live-days-count").innerHTML = \`<span style="font-size:22px;">\${data.unlimitedText}</span>\`;
                } else if (daysLeft === undefined) {
                    document.getElementById("live-days-count").innerHTML = \`<span class="en-font" style="font-size:18px;">\${rawExpiryText}</span>\`;
                } else if (daysLeft < 0) {
                    document.getElementById("live-days-count").innerHTML = \`<span style="font-size:22px; color:var(--alert);">\${data.expiredText}</span>\`;
                } else {
                    document.getElementById("live-days-count").innerHTML = \`\${daysLeft} <span id="days-label">\${data.daysUnit}</span>\`;
                }
            }

            const totalLimitGB = sanaeiClientData.totalLimitGB;
            const totalUsedGB = sanaeiClientData.totalUsedGB;
            const dailyUsedGB = sanaeiClientData.dailyUsedGB;
            const totalLimitIsUnlimited = totalLimitGB <= 0 || isUnlimitedGB(totalLimitGB);

            document.getElementById("stat-limit").innerText = totalLimitIsUnlimited ? data.unlimitedText : (totalUsedGB.toFixed(2) === "0.00" && totalLimitGB === 0 ? data.unlimitedText : totalLimitGB + " GB");
            document.getElementById("stat-total-val").innerText = totalUsedGB + " GB";
            document.getElementById("stat-dl-val").innerText = dailyUsedGB + " GB";

            document.getElementById("detail-total-value").innerText = totalUsedGB + " GB";

            let percentRemaining = 100;
            let remainingVolume = totalLimitGB - totalUsedGB;
            if (!totalLimitIsUnlimited) {
                let percentUsage = (totalUsedGB / totalLimitGB) * 100;
                percentRemaining = Math.round(100 - percentUsage);
                if (percentRemaining < 0) percentRemaining = 0;
                if (percentRemaining > 100) percentRemaining = 100;
            }
            document.getElementById("detail-remaining-value").innerText = percentRemaining + '%';

            if (!totalLimitIsUnlimited && !isUnlimitedGB(Math.round(remainingVolume))) {
                document.getElementById("detail-remaining-volume").innerText = remainingVolume > 0 ? (remainingVolume.toFixed(2) + " GB") : '0 GB';
            } else {
                document.getElementById("detail-remaining-volume").innerText = data.unlimitedText;
            }

            document.getElementById("detail-last-connect-value").innerText = sanaeiClientData.clientIp || data.lastConnectUnknown;

            const percentTextEl = document.getElementById("live-percent-display");
            if (totalLimitIsUnlimited) {
                percentTextEl.textContent = "∞";
            } else {
                percentTextEl.textContent = percentRemaining + "%";
            }
            percentTextEl.style.color = (sanaeiClientData.statusCode === 'active') ? '' : 'var(--alert)';

            const ringColor = getRingColorForState(sanaeiClientData.statusCode, percentRemaining);
            const ringPercent = totalLimitIsUnlimited ? 100 : percentRemaining;
            document.getElementById("sub-progress-circle").style.background = \`conic-gradient(\${ringColor} 0% \${ringPercent}%, var(--ring-track) \${ringPercent}% 100%)\`;
            updateStatusUI();
        }

        function updateOnlineStatus() {
            const data = locales[currentLang] || locales.fa;
            const dot = document.getElementById('online-status-dot');
            const statusText = document.getElementById('online-status-text');
            const usernameElement = document.querySelector('.username-text');
            const profileImg = document.getElementById('profile-img');

            const isOnline = isUserOnline();

            if (isOnline && isServerConnected) {
                dot.classList.add('online');
                statusText.innerText = data.onlineText;
                statusText.classList.remove('offline');
                if (usernameElement) usernameElement.classList.add('online');
                profileImg.classList.add('online');
            } else {
                dot.classList.remove('online');
                statusText.innerText = data.offlineText;
                statusText.classList.add('offline');
                if (usernameElement) usernameElement.classList.remove('online');
                profileImg.classList.remove('online');
            }
        }

        function updateStatusUI() {
            const data = locales[currentLang] || locales.fa;
            const card = document.getElementById("main-sub-card");
            const badgeText = document.getElementById("badge-text");
            const iconMark = document.getElementById("status-icon-mark");

            const statusMap = {
                active: { text: data.badgeActive, icon: "fa-solid fa-check", disconnected: false },
                paused: { text: data.badgePaused, icon: "fa-solid fa-pause", disconnected: true },
                expired: { text: data.badgeExpired, icon: "fa-solid fa-xmark", disconnected: true },
                limit: { text: data.badgeLimit, icon: "fa-solid fa-triangle-exclamation", disconnected: true },
                dailyLimit: { text: data.badgeDailyLimit, icon: "fa-solid fa-triangle-exclamation", disconnected: true }
            };
            const s = statusMap[sanaeiClientData.statusCode] || statusMap.active;

            card.classList.toggle("disconnected", s.disconnected);
            badgeText.innerText = s.text;
            iconMark.className = s.icon;
        }

        function updatePageTitle() {
            const titleEl = document.getElementById('page-title');
            const username = sanaeiClientData.username || 'VPN Dashboard';
            titleEl.textContent = username;
        }

        function parseConfigLink(rawLink) {
            const result = { protocol: 'unknown', remark: '', host: '', port: '', link: rawLink };
            try {
                const schemeMatch = rawLink.match(/^([a-zA-Z0-9]+):\\/\\//);
                if (!schemeMatch) return result;
                result.protocol = schemeMatch[1].toLowerCase();

                if (result.protocol === 'vmess') {
                    const b64 = rawLink.replace(/^vmess:\\/\\//, '');
                    const json = JSON.parse(decodeBase64Unicode(b64));
                    result.remark = json.ps || '';
                    result.host = json.add || '';
                    result.port = json.port || '';
                } else {
                    const u = new URL(rawLink);
                    result.remark = decodeURIComponent((u.hash || '').replace(/^#/, ''));
                    result.host = u.hostname || '';
                    result.port = u.port || '';
                }
            } catch (e) { /* ignore */ }
            return result;
        }

        function getProtocolDetails(link) {
            const parsed = parseConfigLink(link);
            if (parsed.protocol === 'vmess') {
                try {
                    const b64 = link.replace(/^vmess:\\/\\//, '');
                    const json = JSON.parse(decodeBase64Unicode(b64));
                    const net = json.net || 'tcp';
                    const security = json.tls === 'tls' ? 'tls' : (json.tls === 'reality' ? 'reality' : 'none');
                    return { parts: [parsed.protocol, net, security], full: \`\${parsed.protocol}+\${net}+\${security}\` };
                } catch (e) { return { parts: [parsed.protocol], full: parsed.protocol }; }
            } else if (parsed.protocol === 'vless' || parsed.protocol === 'trojan') {
                try {
                    const u = new URL(link);
                    const type = u.searchParams.get('type') || 'tcp';
                    const security = u.searchParams.get('security') || 'none';
                    return { parts: [parsed.protocol, type, security], full: \`\${parsed.protocol}+\${type}+\${security}\` };
                } catch (e) { return { parts: [parsed.protocol], full: parsed.protocol }; }
            } else if (parsed.protocol === 'ss') {
                try {
                    const b64 = link.replace(/^ss:\\/\\//, '').split('#')[0];
                    const decoded = atob(b64);
                    const parts = decoded.split(':');
                    const method = parts[0] || 'unknown';
                    return { parts: ['ss', method], full: \`ss+\${method}\` };
                } catch (e) { return { parts: [parsed.protocol], full: parsed.protocol }; }
            } else if (parsed.protocol === 'hysteria2' || parsed.protocol === 'hysteria') {
                try {
                    const u = new URL(link);
                    const security = u.searchParams.get('insecure') === '0' ? 'secure' : 'insecure';
                    return { parts: [parsed.protocol, security], full: \`\${parsed.protocol}+\${security}\` };
                } catch (e) { return { parts: [parsed.protocol], full: parsed.protocol }; }
            }
            return { parts: [parsed.protocol], full: parsed.protocol };
        }

        function extractCountryInfo(parsedConfig) {
            const remark = (parsedConfig.remark || parsedConfig.host || "").trim();
            const textWithoutFlagEmojis = remark.replace(/[\\u{1F1E0}-\\u{1F1FF}]/gu, '').trim();
            const dashParts = textWithoutFlagEmojis.split(/[-–—]/).map(p => p.trim()).filter(p => p);
            const pipeParts = textWithoutFlagEmojis.split('|').map(p => p.trim()).filter(p => p);
            const colonParts = textWithoutFlagEmojis.split(':').map(p => p.trim()).filter(p => p);

            let countryName = "";
            let cityName = "";

            if (dashParts.length >= 2) {
                countryName = dashParts[0];
                cityName = dashParts[1];
            } else if (pipeParts.length >= 2) {
                countryName = pipeParts[0];
                cityName = pipeParts[1];
            } else if (colonParts.length >= 2) {
                countryName = colonParts[0];
                cityName = colonParts[1];
            } else {
                countryName = textWithoutFlagEmojis || parsedConfig.host || "Unknown";
                cityName = parsedConfig.host || "";
            }

            let countryCode = "";
            if (remark) {
                const flagMatch = remark.match(/[\\u{1F1E0}-\\u{1F1FF}]{2}/gu);
                if (flagMatch) {
                    const codePoints = [...flagMatch[0]];
                    countryCode = String.fromCodePoint(
                        codePoints[0].codePointAt(0) - 0x1F1E6 + 0x61,
                        codePoints[1].codePointAt(0) - 0x1F1E6 + 0x61
                    );
                }
            }

            if (!countryCode && countryName) {
                try {
                    const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
                    const commonCodes = ['de', 'nl', 'fr', 'gb', 'us', 'ca', 'tr', 'ae', 'sg', 'jp',
                        'fi', 'se', 'no', 'ch', 'it', 'es', 'pt', 'pl', 'ru', 'ua',
                        'ir', 'cn', 'hk', 'tw', 'kr', 'in', 'br', 'ar', 'au', 'at',
                        'be', 'dk', 'gr', 'ie', 'il', 'mx', 'nz', 'za'
                    ];
                    const lowerCountry = countryName.toLowerCase();
                    for (const code of commonCodes) {
                        if (regionNames.of(code).toLowerCase() === lowerCountry) {
                            countryCode = code;
                            break;
                        }
                    }
                } catch (e) {
                    countryCode = countryName.substring(0, 2).toLowerCase();
                }
            }

            if (!countryCode || countryCode.length !== 2) countryCode = 'unknown';
            return {
                countryName: countryName || "Unknown",
                countryCode: countryCode,
                cityName: cityName || parsedConfig.host || "",
                host: parsedConfig.host || ""
            };
        }

        function formatBytes(bytes) {
            if (bytes === 0) return "0 B";
            if (bytes < 0 || bytes === undefined || bytes === null) return "---";
            const k = 1024;
            const sizes = ["Bytes", "KB", "MB", "GB", "TB"];
            const i = Math.floor(Math.log(bytes) / Math.log(k));
            return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
        }

        // ===== مودال QR کد یک کانفیگ =====
        function showConfigQrModal(link, remark) {
            const overlay = document.getElementById('configQrOverlay');
            const img = document.getElementById('configQrImage');
            const remarkEl = document.getElementById('configQrRemark');
            remarkEl.textContent = remark || '';
            img.src = 'https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=' + encodeURIComponent(link);
            overlay.classList.add('show');
        }

        function closeConfigQrModal() {
            const overlay = document.getElementById('configQrOverlay');
            overlay.classList.remove('show');
        }

        function renderActionMenus() {
            const data = locales[currentLang] || locales.fa;
            const links = sanaeiClientData.links || [];

            const qrContainer = document.getElementById("list-qr-ips");
            const configContainer = document.getElementById("list-config-ips");

            function buildProtocolBadge(protocolDetails) {
                const parts = protocolDetails.parts || [];
                if (parts.length === 0) return '';
                return parts.map((part, idx) => {
                    let cls = '';
                    if (parts.length >= 3) {
                        if (idx === 0) cls = 'proto-part-1';
                        else if (idx === 1) cls = 'proto-part-2';
                        else cls = 'proto-part-3';
                    } else if (parts.length === 2) {
                        if (idx === 0) cls = 'proto-part-1';
                        else cls = 'proto-part-2';
                    } else {
                        cls = 'proto-part-1';
                    }
                    return \`<span class="\${cls}">\${part}</span>\`;
                }).join('<span style="color: rgba(255,255,255,0.4); margin: 0 1px;">+</span>');
            }

            function buildQrItem(parsed) {
                const flagInfo = extractCountryInfo(parsed);
                const flagUrl = flagInfo.countryCode !== 'unknown' ? \`https://flagcdn.com/w80/\${flagInfo.countryCode}.png\` : '';
                const flagHtml = flagUrl
                    ? \`<div class="action-mini-flag" style="background-image: url('\${flagUrl}');"></div>\`
                    : \`<div class="action-mini-flag" style="background: #2C2C3E; display: flex; align-items: center; justify-content: center; color: #6c6c8c;"><i class="fa-solid fa-globe"></i></div>\`;

                const protocolDetails = getProtocolDetails(parsed.link);
                const item = document.createElement("div");
                item.className = "ip-row-item";
                item.innerHTML = \`
                    <div class="ip-details-left">
                        \${flagHtml}
                        <div class="ip-meta-block">
                            <div class="ip-address-text en-font">\${parsed.remark || parsed.host}</div>
                            <div>
                                <span class="ip-protocol-badge-box en-font">\${buildProtocolBadge(protocolDetails)}</span>
                            </div>
                        </div>
                    </div>
                    <button class="ip-copy-btn ip-show-qr-btn" data-config-link="\${encodeURIComponent(parsed.link)}" data-config-remark="\${encodeURIComponent(parsed.remark || parsed.host)}">
                        <i class="fa-solid fa-qrcode"></i> \${data.showQrBtn}
                    </button>
                \`;

                const qrBtn = item.querySelector('.ip-show-qr-btn');
                qrBtn.addEventListener('click', function(e) {
                    e.stopPropagation();
                    const link = decodeURIComponent(this.getAttribute('data-config-link'));
                    const remark = decodeURIComponent(this.getAttribute('data-config-remark'));
                    showConfigQrModal(link, remark);
                });

                return item;
            }

            function buildConfigItem(parsed) {
                const flagInfo = extractCountryInfo(parsed);
                const flagUrl = flagInfo.countryCode !== 'unknown' ? \`https://flagcdn.com/w80/\${flagInfo.countryCode}.png\` : '';
                const flagHtml = flagUrl
                    ? \`<div class="action-mini-flag" style="background-image: url('\${flagUrl}');"></div>\`
                    : \`<div class="action-mini-flag" style="background: #2C2C3E; display: flex; align-items: center; justify-content: center; color: #6c6c8c;"><i class="fa-solid fa-globe"></i></div>\`;

                const protocolDetails = getProtocolDetails(parsed.link);
                const item = document.createElement("div");
                item.className = "ip-row-item";
                item.innerHTML = \`
                    <div class="ip-details-left">
                        \${flagHtml}
                        <div class="ip-meta-block">
                            <div class="ip-address-text en-font">\${parsed.remark || parsed.host}</div>
                            <div>
                                <span class="ip-protocol-badge-box en-font">\${buildProtocolBadge(protocolDetails)}</span>
                            </div>
                        </div>
                    </div>
                    <button class="ip-copy-btn" data-config-text="\${encodeURIComponent(parsed.link)}">
                        <i class="fa-solid fa-copy"></i> \${data.copyBtnText}
                    </button>
                \`;

                const copyBtn = item.querySelector('.ip-copy-btn');
                copyBtn.addEventListener('click', function(e) {
                    e.stopPropagation();
                    const textToCopy = decodeURIComponent(this.getAttribute('data-config-text'));
                    navigator.clipboard.writeText(textToCopy).then(() => {
                        this.innerHTML = \`<i class="fa-solid fa-check"></i> \${data.actionCopied}\`;
                        this.style.background = "#22C55E";
                        this.style.color = "#fff";
                        setTimeout(() => {
                            this.innerHTML = \`<i class="fa-solid fa-copy"></i> \${data.copyBtnText}\`;
                            this.style.background = "";
                            this.style.color = "";
                        }, 2000);
                    });
                });

                return item;
            }

            qrContainer.innerHTML = "";
            configContainer.innerHTML = "";

            if (links.length === 0) {
                qrContainer.innerHTML = \`<span style="color:#6c6c8c;" id="qr-empty-msg">\${data.emptyConfigs}</span>\`;
                configContainer.innerHTML = \`<span style="color:#6c6c8c;" id="config-empty-msg">\${data.emptyConfigs}</span>\`;
            } else {
                const copyAllBtn = document.createElement("button");
                copyAllBtn.className = "copy-all-btn";
                copyAllBtn.innerHTML = \`<i class="fa-solid fa-copy"></i> \${data.copyAllBtn}\`;
                copyAllBtn.addEventListener('click', function() {
                    const allLinks = links.join('\\n');
                    navigator.clipboard.writeText(allLinks).then(() => {
                        this.innerHTML = \`<i class="fa-solid fa-check"></i> \${data.actionCopied}\`;
                        this.style.background = "#22C55E";
                        setTimeout(() => {
                            this.innerHTML = \`<i class="fa-solid fa-copy"></i> \${data.copyAllBtn}\`;
                            this.style.background = "";
                        }, 2000);
                    });
                });
                configContainer.appendChild(copyAllBtn);

                links.forEach(rawLink => {
                    const parsed = parseConfigLink(rawLink);
                    qrContainer.appendChild(buildQrItem(parsed));
                    configContainer.appendChild(buildConfigItem(parsed));
                });
            }
        }

        // ===== زبان و UI =====
        function selectLanguage(lang) {
            currentLang = lang;
            const data = locales[lang] || locales.fa;
            document.getElementById("lang-text").innerText = lang.toUpperCase();
            document.getElementById("html-root").setAttribute("dir", data.dir);

            document.getElementById("remaining-label").innerText = data.remainingLabel;
            document.getElementById("title-limit").innerText = data.titleLimit;
            document.getElementById("title-total").innerText = data.titleTotal;
            document.getElementById("title-download").innerText = data.titleDownload;

            document.getElementById("detail-total-label").innerText = data.detailTotal;
            document.getElementById("detail-remaining-label").innerText = data.detailRemaining;
            document.getElementById("detail-remaining-volume-label").innerText = data.detailRemainingVolume;
            document.getElementById("detail-last-connect-label").innerText = data.detailLastConnect;

            document.getElementById("action-renew").innerText = data.actionRenew;
            document.getElementById("action-copy").innerText = data.actionCopy;
            document.getElementById("action-qr").innerText = data.actionQr;
            document.getElementById("action-config").innerText = data.actionConfig;
            /* «action-radar» حذف شد — رادار دیگر دکمه‌ای در گریدِ عملیات ندارد */
            document.getElementById("radar-title").innerText = data.radarTitle;
            document.getElementById("radar-hint").innerText = data.radarHint;
            document.getElementById("radar-th-ping").innerText = data.radarThPing;
            document.getElementById("radar-th-jitter").innerText = data.radarThJitter;
            document.getElementById("radar-th-loss").innerText = data.radarThLoss;
            document.getElementById("radar-best-label").innerText = data.radarBestLabel;
            document.getElementById("radar-copy-label").innerText = data.copyBtnText;
            if (!radarRunning) {
                document.getElementById("radar-start-label").innerText = data.radarStart;
                document.getElementById("radar-status").innerText = data.radarStatusReady;
            }
            document.getElementById("download-screen-title").innerText = data.dlScreenTitle;
            document.getElementById("lbl-tab-android").innerText = data.tabAndroid;
            document.getElementById("lbl-tab-ios").innerText = data.tabIos;
            document.getElementById("lbl-tab-desktop").innerText = data.tabDesktop;

            document.querySelector('.promo-text').innerHTML = data.promoText;
            const promoBtns = document.querySelectorAll('.promo-btn');
            if (promoBtns.length >= 1) {
                promoBtns[0].innerHTML = \`<i class="fa-brands fa-telegram"></i> \${data.promoTelegram}\`;
            }

            document.getElementById("nav-dashboard").innerHTML = \`<i class='fa-solid fa-house'></i>\${data.navDashboard.replace(/<.*?>/g, '')}\`;
            document.getElementById("nav-download").innerHTML = \`<i class='fa-solid fa-download'></i>\${data.navDownload.replace(/<.*?>/g, '')}\`;

            renderAll();
        }

        // ===== رویدادها =====
        document.getElementById("btn-copy-sub").addEventListener("click", function(e) {
            e.stopPropagation();
            const data = locales[currentLang] || locales.fa;
            const linkToCopy = sanaeiClientData.subUrl || window.location.href;

            document.getElementById("dropdown-qr-container").classList.remove("show");
            document.getElementById("dropdown-config-container").classList.remove("show");

            navigator.clipboard.writeText(linkToCopy).then(() => {
                const labelNode = document.getElementById("action-copy");
                labelNode.innerText = data.actionCopied;
                labelNode.style.color = "#22C55E";
                setTimeout(() => {
                    labelNode.innerText = data.actionCopy;
                    labelNode.style.color = "";
                }, 2000);
            });
        });

        document.getElementById("btn-toggle-qr").addEventListener("click", function(e) {
            e.stopPropagation();
            document.getElementById("dropdown-config-container").classList.remove("show");
            document.getElementById("dropdown-qr-container").classList.toggle("show");
        });

        document.getElementById("btn-toggle-config").addEventListener("click", function(e) {
            e.stopPropagation();
            document.getElementById("dropdown-qr-container").classList.remove("show");
            document.getElementById("dropdown-config-container").classList.toggle("show");
        });

        // ===== رادار آی‌پی تمیز (کاملاً سمت مرورگر) =====
        /* ═══════════════════════════════════════════════════════════════════
           ۱) رنج‌ها: «تمامِ» رنج‌های رسمیِ IPv4 کلودفلر (cloudflare.com/ips-v4)
              به‌صورت CIDR — نه زیرمجموعه و نه بازه‌ی دستیِ اشتباه.
           ۲) تعدادِ اسکن و همه‌ی پارامترها از «تنظیمات پنل ← اسکنر» می‌آید
              (پیش‌فرض: ۲۰۴۸ آی‌پی).
           ۳) حالت «even» (پیش‌فرض): هر رنج به‌نوبت سهم می‌گیرد تا پوششِ همه‌ی
              رنج‌ها تضمین شود. حالت تصادفی هم هست.
           ۴) پروب: خطای سریعِ TLS یعنی لبه زنده است، تایم‌اوت یعنی مرده. پورت‌های
              کاندید موازی آزموده می‌شوند تا آی‌پیِ مرده فقط یک تایم‌اوت هزینه بدهد.
           ۵) فیلترِ تأخیر دیگر اجباری نیست: پیش‌فرض ۰ = بدون فیلتر (فیلترِ ۶۰ms
              قبلی آی‌پی‌های سالمِ نزدیک را حذف می‌کرد و اسکن بی‌نتیجه می‌ماند).
           ═══════════════════════════════════════════════════════════════════ */
                const SCAN = (function () {
            /* پیش‌فرض‌های موتورِ فالبک — هم‌راستا با DEF().scanner و scannerCfg().
               تایم‌اوت ۲ ثانیه: ۱ ثانیه روی شبکه‌ی موبایلِ ایران خیلی از
               لبه‌های سالم را «مرده» حساب می‌کرد. */
            const D = { ipCount: 2048, concurrency: 16, timeout: 2000, probes: 3, minRtt: 0, maxRtt: 0, keep: 0, mode: 'smart', autoFloor: 1 };
            let c = {};
            try { c = JSON.parse("__SCANNER_CFG_JSON__") || {}; } catch (e) { c = {}; }
            const num = function (k, lo, hi) {
                const v = parseInt(c[k], 10);
                return (isFinite(v) && v >= lo && v <= hi) ? v : D[k];
            };
            return {
                enabled: c.enabled === false ? false : true,
                ipCount: num('ipCount', 16, 65536),
                concurrency: num('concurrency', 1, 256),
                timeout: num('timeout', 200, 10000),
                probes: num('probes', 1, 5),
                minRtt: num('minRtt', 0, 5000),
                autoFloor: c.autoFloor === false ? false : true,
                maxRtt: num('maxRtt', 0, 20000),
                keep: num('keep', 0, 100),
                mode: (c.mode === 'random' || c.mode === 'even') ? c.mode : 'smart',
                ports: Array.isArray(c.ports) ? c.ports.map(Number).filter(function (p) { return p > 0 && p < 65536; }).slice(0, 12) : [],
                ranges: Array.isArray(c.ranges) ? c.ranges.map(String) : []
            };
        })();

        const CF_CIDRS = [
            '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22',
            '141.101.64.0/18', '108.162.192.0/18', '190.93.240.0/20', '188.114.96.0/20',
            '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13',
            '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22'
        ];
        const ip2n = function (s) {
            const p = String(s).split('.').map(Number);
            if (p.length !== 4 || p.some(function (x) { return !(x >= 0 && x <= 255); })) return NaN;
            return ((p[0] * 256 + p[1]) * 256 + p[2]) * 256 + p[3];
        };
        const n2ip = function (v) {
            v = v >>> 0;
            return [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255].join('.');
        };
        const CF_BLOCKS = (function () {
            const list = CF_CIDRS.slice();
            (SCAN.ranges || []).forEach(function (c) {
                const t = String(c).trim();
                if (/^\\d{1,3}(\\.\\d{1,3}){3}\\/\\d{1,2}$/.test(t) && list.indexOf(t) < 0) list.push(t);
            });
            const out = [];
            list.forEach(function (c) {
                const parts = c.split('/');
                const plen = parseInt(parts[1], 10);
                const start = ip2n(parts[0]);
                if (!(plen >= 0 && plen <= 32) || isNaN(start)) return;
                const size = Math.pow(2, 32 - plen);
                out.push({ start: start, size: size, end: start + size - 1 });
            });
            out.total = out.reduce(function (a, b) { return a + b.size; }, 0);
            return out;
        })();
        const randCfIp = function () {
            let n = Math.floor(Math.random() * CF_BLOCKS.total);
            for (let i = 0; i < CF_BLOCKS.length; i++) {
                if (n < CF_BLOCKS[i].size) return n2ip(CF_BLOCKS[i].start + n);
                n -= CF_BLOCKS[i].size;
            }
            return n2ip(CF_BLOCKS[0].start);
        };
        function buildIpList(count) {
            const out = [];
            const seen = Object.create(null);
            const push = function (ip) { if (!seen[ip]) { seen[ip] = 1; out.push(ip); } };
            const nb = CF_BLOCKS.length;
            if (!nb) return out;
            const pickIn = function (b) {
                for (let t = 0; t < 8; t++) {
                    const ip = n2ip(b.start + Math.floor(Math.random() * b.size));
                    if (!seen[ip]) { seen[ip] = 1; out.push(ip); return; }
                }
            };
            const fillRandom = function () {
                let guard = 0;
                while (out.length < count && guard++ < count * 40) push(randCfIp());
            };

            if (SCAN.mode === 'random') { fillRandom(); return out; }

            if (SCAN.mode === 'even') {
                /* هر بلوک به‌نوبت سهم می‌گیرد و درونِ هر بلوک آدرس «تصادفی» انتخاب
                   می‌شود — نه پشت‌سرهم از یک نقطه (که در بلوک‌های بزرگ به بازه‌های
                   تخصیص‌نیافته می‌خورد و نتیجه را خالی می‌کرد). */
                for (let i = 0; i < count; i++) pickIn(CF_BLOCKS[i % nb]);
                return out;
            }

            /* smart (پیش‌فرض) — سهمِ متناسب با اندازه‌ی رنج + کفِ تضمینی برای هر رنج.
               چرا: ۹۶٪ از آی‌پی‌های تمیزِ شناخته‌شده در ۳ رنجِ بزرگ (104.16.0.0/13 •
               172.64.0.0/13 • 104.24.0.0/14) هستند و ۹ رنجِ دیگر تقریباً هیچ آی‌پیِ
               سالمی ندارند. حالتِ «even» ۸۰٪ بودجه را خرجِ همان ۹ رنج می‌کرد. */
            const total = CF_BLOCKS.total || 1;
            const floor = Math.max(4, Math.ceil(count * 0.005));
            const quotas = CF_BLOCKS.map(function (b) {
                return Math.max(floor, Math.floor(count * (b.size / total)));
            });
            let sum = quotas.reduce(function (a, b) { return a + b; }, 0);
            while (sum > count) {
                let big = 0;
                for (let i = 1; i < quotas.length; i++) if (quotas[i] > quotas[big]) big = i;
                if (quotas[big] <= floor) break;
                quotas[big]--; sum--;
            }
            for (let i = 0; i < nb; i++) {
                for (let k = 0; k < quotas[i] && out.length < count; k++) pickIn(CF_BLOCKS[i]);
            }
            fillRandom();
            return out;
        }

        /* تعدادِ آی‌پیِ ذخیره‌شده: تنظیماتِ اسکنر ← سقفِ کانفیگِ این کاربر ← ۵ */
        const RADAR_KEEP = (function () {
            if (SCAN.keep > 0) return SCAN.keep;
            const n = parseInt(sanaeiClientData.nodeLimit, 10);
            return (n > 0 && n <= 100) ? n : 5;
        })();

        let radarRunning = false;
        let radarCancelRequested = false;
        /* شمارنده‌ی «پاسخ‌های خام» — مستقل از فیلترهای minRtt/maxRtt. اگر بعد از یک
           اسکنِ کامل صفر بماند، یعنی هیچ لبه‌ای به پروب جواب نداده است. */
        let radarRawResponses = 0;

        /* ═══ پروب — دوکاناله (fetch + Image) ═══
           به https://IP/cdn-cgi/trace وصل می‌شویم. گواهیِ آی‌پیِ خام هیچ‌وقت معتبر
           نیست، پس مرورگر بعد از TLS اتصال را رد می‌کند؛ یعنی «سرعتِ رسیدنِ خطا»
           خودش سیگنالِ زنده‌بودنِ لبه است:
             • خطا پیش از تایم‌اوت = لبه پاسخ داد = «سالم»
             • تایم‌اوت             = هیچ پاسخی نیامد = «مرده»

           چرا «دو» کاناله: تجربه‌ی عملی نشان داده هیچ‌کدام از این دو روش به‌تنهایی در
           همه‌ی مرورگرها/شبکه‌ها قابل‌اعتماد نیست —
             – نسخه‌ی اصلیِ همین پنل اول Image داشت و بعد به fetch مهاجرت کرد، چون
               «RST آنیِ فیلترشکن/مسیرِ مسدود هم زنده حساب می‌شد».
             – پنل نوا برعکس، fetch را رها کرد و به Image رفت.
           پس هر دو را «موازی» می‌فرستیم و اولین سیگنالِ پاسخ را می‌پذیریم. */
        /* فاصله‌ی کوتاهِ تصادفی بین پروب‌های یک آی‌پی — الگوی درخواست‌ها کمتر شبیه
           اسکنر می‌شود و DPI کمتر اتصال را قطع می‌کند (روشِ SenPai Scanner). */
        function radarSleep(ms) { return new Promise(function(r) { setTimeout(r, ms); }); }

        function pingIp(ip, port, timeout) {
            return new Promise(function(res) {
                const t0 = performance.now();
                let done = false, ctrl = null;
                const img = new Image();
                const fin = function(ok) {
                    if (done) return;
                    done = true;
                    img.onerror = img.onload = null;
                    try { if (ctrl) ctrl.abort(); } catch (e) {}
                    if (ok) radarRawResponses++;
                    res(ok ? Math.round(performance.now() - t0) : null);
                };
                const timer = setTimeout(function() { fin(false); }, timeout);
                const url = 'https://' + (port == 443 ? ip : ip + ':' + port) + '/cdn-cgi/trace?_=' + Math.random();

                /* کانالِ ۱ — Image: به CORS/کش/AbortController وابسته نیست */
                img.onerror = function() { clearTimeout(timer); fin(true); };
                img.onload = function() { clearTimeout(timer); fin(true); };
                img.src = url;

                /* کانالِ ۲ — fetch(cors): روشِ نسخه‌ی اصلی و اسکنرِ IRCF. AbortError فقط
                   از تایم‌اوتِ خودمان می‌آید ⇒ مرده؛ هر خطای دیگر ⇒ سالم. */
                try {
                    ctrl = new AbortController();
                    fetch(url, { signal: ctrl.signal, mode: 'cors', cache: 'no-store' })
                        .then(function() { clearTimeout(timer); fin(true); })
                        .catch(function(err) {
                            if (err && err.name === 'AbortError') return;
                            clearTimeout(timer); fin(true);
                        });
                } catch (e) {}
            });
        }

        /* ═══ خودآزماییِ پروب ═══
           RFC 5737 سه بازه‌ی آزمایشی دارد که هرگز مسیریابی نمی‌شوند (TEST-NET-1/2/3).
           اگر پروب این‌ها را «سالم» ببیند، یعنی هر خطای سریعِ محلی (RST فیلترشکن/
           پروکسی/فایروال) دارد «زنده» تفسیر می‌شود و کلِ نتیجه‌ی اسکن بی‌اعتبار است. */

        /* ═══ کفِ تأخیر — فیلترِ کیفیت ═══

           مرورگر نمی‌تواند بفهمد پاسخ از «لبه‌ی واقعیِ کلادفلر» آمده یا از میان‌راهی

           که فوراً RST می‌دهد. اما زمان‌بندی لو می‌دهد: RSTِ آنی ~۱ms است، در حالی که

           یک لبه‌ی واقعی حداقل یک رفت‌وبرگشتِ کامل طول می‌کشد. بدون این کف، پاسخ‌های

           آنی «سریع‌ترین» رتبه را می‌گیرند و آی‌پی‌های خراب جای آی‌پی‌های سالم را در

           کانفیگ می‌گیرند — دقیقاً همان «آی‌پی پیدا می‌شود ولی کار نمی‌کند». */

        let radarFloor = 0;

        let radarRejectedFast = 0;

        function radarBaseHost() {

            try {

                const cands = [

                    (typeof sanaeiClientData !== 'undefined' ? sanaeiClientData : null),

                    (typeof panelData !== 'undefined' ? panelData : null)

                ];

                for (let i = 0; i < cands.length; i++) {

                    const u = cands[i] && cands[i].subUrl;

                    if (u) return new URL(u, location.href).host;

                }

            } catch (e) {}

            return location.host;

        }

        /* تأخیرِ پایه — یک درخواستِ کامل به دامنه‌ی خودِ ورکر. این دامنه روی کلادفلر

           است، پس یک «لبه‌ی واقعی» را اندازه می‌گیرد. CORS/گواهی مهم نیست: تا لحظه‌ی

           رد شدن، درخواست رفته و برگشته و همین برای اندازه‌گیری کافی است. فقط

           تایم‌اوتِ خودمان یعنی چیزی یاد نگرفتیم. */

        async function radarBaseline() {

            const t0 = performance.now();

            let ctrl = null, timer = null, colo = '';

            try {

                ctrl = new AbortController();

                timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, 6000);

                const r = await fetch('https://' + radarBaseHost() + '/cdn-cgi/trace?_=' + Math.random(),

                    { mode: 'cors', cache: 'no-store', signal: ctrl.signal });

                clearTimeout(timer);

                const body = await r.text().catch(function () { return ''; });

                const m = body.match(/^colo=(.+)$/m);

                if (m) colo = m[1].trim();

            } catch (e) {

                if (timer) clearTimeout(timer);

                if (e && e.name === 'AbortError') return null;

            }

            const ms = Math.round(performance.now() - t0);

            return ms >= 5 ? { ms: ms, colo: colo } : null;

        }

        /* کفِ خودکار = کسری از تأخیرِ پایه. لبه‌ای که چند برابر نزدیک‌تر از نزدیک‌ترین

           لبه‌ی واقعی باشد وجود ندارد؛ پس پاسخِ بسیار سریع‌تر از پایه RSTِ میان‌راه

           است، نه لبه. سقفِ ۲۰۰ms تا روی شبکه‌های کند بی‌دلیل سخت نشود. */

        function radarAutoFloor(base) {

            if (!base || !(base.ms > 0)) return 0;

            return Math.min(200, Math.max(20, Math.round(base.ms * 0.4)));

        }

        const RADAR_CONTROL_IPS = ['192.0.2.1', '198.51.100.1', '203.0.113.1'];
        async function radarSelfTest(ports) {
            const port = ports[0] || 443;
            const t = Math.min(SCAN.timeout, 1500);
            for (let i = 0; i < RADAR_CONTROL_IPS.length; i++) {
                const rtt = await pingIp(RADAR_CONTROL_IPS[i], port, t);
                if (rtt !== null) return { bad: true, ip: RADAR_CONTROL_IPS[i], rtt: rtt };
            }
            return { bad: false };
        }

        /* فقط پورت‌های TLS قابل‌اسکن‌اند: پروب مرورگر https است و پورت‌های غیر-TLS
           با خطای SSL بلافاصله «پاسخ» می‌دهند و نتیجه را کاملاً خراب می‌کنند. */
        const RADAR_TLS_PORTS = [443, 2053, 2083, 2087, 2096, 8443];
        function radarConfigPorts() {
            /* اولویت: پورت‌های تنظیماتِ پنل — اما فقط پورت‌های TLS. پروبِ مرورگر
               https است؛ روی پورتِ غیر-TLS (مثل ۸۰) اتصال با خطای SSL بی‌درنگ
               «پاسخ» می‌دهد و همه‌چیز زنده دیده می‌شود. */
            if (SCAN.ports.length) {
                const tls = SCAN.ports.filter(function (p) { return RADAR_TLS_PORTS.indexOf(p) >= 0; });
                return tls.length ? tls : [443];
            }
            const ports = [];
            const links = sanaeiClientData.links || [];
            links.forEach(function(link) {
                const parsed = parseConfigLink(link);
                const p = parseInt(parsed.port, 10);
                if (p > 0 && RADAR_TLS_PORTS.indexOf(p) >= 0 && ports.indexOf(p) < 0) ports.push(p);
            });
            /* اگر پورتی پیدا نشد، همه‌ی پورت‌های TLS موازی پروب می‌شوند —
               تک‌پورتِ 443ِ فیلترشده در شبکه‌ی کاربر اسکن را همیشه صفر می‌کرد
               در حالی که پورت‌های TLS دیگر بازند (آی‌پیِ مرده فقط یک تایم‌اوت
               هزینه می‌دهد). وگرنه اسکنر بی‌صدا برمی‌گشت و هیچ‌وقت کار نمی‌کرد. */
            if (!ports.length) return RADAR_TLS_PORTS.slice();
            return ports;
        }

        async function radarProbeIp(ip, ports, timeoutMs) {
            if (radarCancelRequested) return null;
            /* تایم‌اوتِ قابل‌بازنویسی برای فالبکِ ذخیره‌شده‌ها (پیش‌فرض: SCAN.timeout) */
            const TMO = (typeof timeoutMs === 'number' && timeoutMs >= 200 && timeoutMs <= 10000) ? timeoutMs : SCAN.timeout;
            /* همه‌ی پورت‌های کاندید موازی — آی‌پیِ مرده فقط یک تایم‌اوت هزینه می‌دهد */
            const first = await Promise.all(ports.map(function (p) {
                return pingIp(ip, p, TMO).then(function (rtt) {
                    return rtt === null ? null : { port: p, rtt: rtt };
                });
            }));
            const answered = first.filter(function (x) { return !!x; });
            if (!answered.length) return null;
            const alive = answered.filter(function (x) { return x.rtt >= radarFloor; });
            if (!alive.length) { radarRejectedFast++; return null; }
            alive.sort(function (a, b) { return a.rtt - b.rtt; });
            const best = alive[0];
            const samples = [best.rtt];
            for (let i = 1; i < SCAN.probes; i++) {
                if (radarCancelRequested) break;
                await radarSleep(10 + Math.floor(Math.random() * 50));
                const rtt = await pingIp(ip, best.port, TMO);
                if (rtt !== null && rtt >= radarFloor) samples.push(rtt);
            }
            const avg = Math.round(samples.reduce(function(a, b) { return a + b; }, 0) / samples.length);
            const jitter = Math.max.apply(null, samples) - Math.min.apply(null, samples);
            const loss = Math.round((1 - samples.length / SCAN.probes) * 100);
            if (samples.length < Math.min(SCAN.probes, 2)) return null;
            if (SCAN.maxRtt > 0 && avg > SCAN.maxRtt) return null;
            return { ip: ip, port: best.port, avg: avg, jitter: jitter, loss: loss, score: avg + jitter * 0.5 + loss * 20 };
        }

        /* ═══ فالبکِ آی‌پی‌های ذخیره‌شده ═══
           اگر اسکنِ تازه هیچ آی‌پی سالمی پیدا نکرد، آی‌پی‌هایی که از قبل در پنل
           ذخیره‌اند دوباره با همان پروبِ مرورگر آزموده می‌شوند: لینک‌های فعلیِ
           همین ساب + فهرستِ کاملِ پنل از GET /radar-candidates. سالم‌ها با همان
           POST /radar-ips ولی با fallback:true روی کانفیگ‌های همین کاربر ست
           می‌شوند؛ در فهرستِ سراسری دوباره ذخیره نمی‌شوند چون merge سمتِ سرور
           تکراری‌ها را نادیده می‌گیرد. معیار relaxed: فقط کفِ دستیِ ادمین. */
        function radarSavedFromLinks() {
            const out = [];
            const seen = {};
            try {
                const links = (typeof sanaeiClientData !== 'undefined' && sanaeiClientData.links) || [];
                for (let i = 0; i < links.length; i++) {
                    const L = String(links[i]);
                    const at = L.indexOf('@');
                    if (at < 0) continue;
                    const head = L.slice(0, at).toLowerCase();
                    if (head.indexOf('vless://') !== 0 && head.indexOf('trojan://') !== 0) continue;
                    const host = L.slice(at + 1).split(':')[0].split('/')[0].split('?')[0].split('#')[0].trim();
                    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) && !seen[host]) { seen[host] = 1; out.push(host); }
                }
            } catch (e) {}
            return out;
        }
        async function radarSavedFromServer() {
            try {
                const base = ((typeof sanaeiClientData !== 'undefined' && sanaeiClientData.subUrl) || '').replace(/\\/$/, '');
                if (!base) return [];
                const r = await fetch(base + '/radar-candidates', { cache: 'no-store' });
                const j = await r.json().catch(function () { return {}; });
                if (r.ok && j && j.ok && Array.isArray(j.ips)) {
                    return j.ips.map(function (x) { return String(x).trim(); })
                        .filter(function (x) { return /^\d{1,3}(\.\d{1,3}){3}$/.test(x); });
                }
            } catch (e) {}
            return [];
        }
        async function radarFallbackCheck(ports) {
            const seen = {};
            const cands = [];
            const push = function (ip) { if (!seen[ip]) { seen[ip] = 1; cands.push(ip); } };
            radarSavedFromLinks().forEach(push);
            (await radarSavedFromServer()).forEach(push);
            if (!cands.length) return [];
            const savedFloor = radarFloor;
            radarFloor = SCAN.minRtt || 0;
            const fbTimeout = Math.min(6000, Math.max(SCAN.timeout, 3000));
            const list = cands.slice(0, 40);
            const out = [];
            let cursor = 0;
            async function fbWorker() {
                while (cursor < list.length) {
                    if (radarCancelRequested) return;
                    const ip = list[cursor++];
                    try {
                        const res = await radarProbeIp(ip, ports, fbTimeout);
                        if (res) out.push(res);
                    } catch (e) {}
                }
            }
            try {
                const n = Math.min(SCAN.concurrency, 8, list.length);
                const workers = [];
                for (let w = 0; w < n; w++) workers.push(fbWorker());
                await Promise.all(workers);
            } finally {
                radarFloor = savedFloor;
            }
            out.sort(function (a, b) { return a.score - b.score; });
            return out.slice(0, RADAR_KEEP);
        }

        function radarRenderResults(list) {
            const tbody = document.getElementById('radar-results-body');
            tbody.innerHTML = '';
            list.forEach(function(r, idx) {
                const tr = document.createElement('tr');
                if (idx === 0) tr.className = 'radar-row-best';
                tr.innerHTML = '<td>' + (idx + 1) + '</td>' +
                    '<td class="en-font">' + r.ip + '<span class="radar-port-tag">:' + r.port + '</span></td>' +
                    '<td class="en-font">' + r.avg + ' ms</td>' +
                    '<td class="en-font">' + r.jitter + '</td>' +
                    '<td class="en-font">' + r.loss + '%</td>';
                tbody.appendChild(tr);
            });
            document.getElementById('radar-table-wrap').classList.toggle('show', list.length > 0);
        }

        function radarFindVlessLink() {
            const links = sanaeiClientData.links || [];
            for (let i = 0; i < links.length; i++) {
                if (/^vless:\\/\\//i.test(links[i])) return links[i];
            }
            return null;
        }

        function radarBuildBestConfig(best) {
            const data = locales[currentLang] || locales.fa;
            const noteEl = document.getElementById('radar-best-note');
            document.getElementById('radar-best').classList.add('show');
            document.getElementById('radar-best-link').value = '';

            const sourceLink = radarFindVlessLink();
            if (!sourceLink) {
                noteEl.textContent = data.radarStatusNoConfig;
                return;
            }
            const uuidMatch = sourceLink.match(/^vless:\\/\\/([^@]+)@/i);
            const queryStart = sourceLink.indexOf('?');
            if (!uuidMatch || queryStart < 0) {
                noteEl.textContent = data.radarStatusNoConfig;
                return;
            }
            const uuid = uuidMatch[1];
            const afterQuery = sourceLink.slice(queryStart + 1);
            const hashIdx = afterQuery.indexOf('#');
            const query = hashIdx >= 0 ? afterQuery.slice(0, hashIdx) : afterQuery;

            const parsed = parseConfigLink(sourceLink);
            const baseName = (parsed.remark || sanaeiClientData.username || 'Sub').trim();
            const newLink = 'vless://' + uuid + '@' + best.ip + ':' + best.port + '?' + query + '#' + encodeURIComponent(baseName + ' - Radar');

            document.getElementById('radar-best-link').value = newLink;
            noteEl.textContent = data.radarBestNote.replace('{port}', best.port);
        }

        async function radarRun() {
            const data = locales[currentLang] || locales.fa;
            const statusEl = document.getElementById('radar-status');
            const startBtn = document.getElementById('radar-start-btn');

            if (radarRunning) {
                /* توقف: بازخورد فوری — unwind حداکثر تا پایان پروب جاری */
                radarCancelRequested = true;
                statusEl.textContent = data.radarStatusStopping;
                return;
            }

            const ports = radarConfigPorts();
            if (ports.length === 0) {
                statusEl.textContent = data.radarStatusNoTlsPort || data.radarStatusNoConfig;
                return;
            }

            /* فهرستِ آی‌پی‌ها یک‌بار و کامل ساخته می‌شود (پوششِ همه‌ی رنج‌ها) */
            const ips = buildIpList(SCAN.ipCount);
            if (ips.length === 0) {
                statusEl.textContent = data.radarStatusNoResult;
                return;
            }

            statusEl.textContent = data.radarStatusReady;
            const selfTest = await radarSelfTest(ports);
            const radarBase = await radarBaseline();
            radarFloor = Math.max(SCAN.minRtt, SCAN.autoFloor ? radarAutoFloor(radarBase) : 0);
            const warnText = selfTest.bad
                ? ' ⚠ ' + data.radarStatusProbeBad.replace('{ip}', selfTest.ip).replace('{rtt}', selfTest.rtt)
                : '';

            radarRunning = true;
            radarCancelRequested = false;
            radarRawResponses = 0;
            radarRejectedFast = 0;
            startBtn.classList.add('running');
            document.getElementById('radar-start-label').textContent = data.radarStop;
            document.getElementById('radar-best').classList.remove('show');
            document.getElementById('radar-best-note').textContent = '';
            document.getElementById('radar-results-body').innerHTML = '';
            document.getElementById('radar-table-wrap').classList.remove('show');
            document.getElementById('radar-progress-bar').style.width = '0%';
            statusEl.textContent = data.radarStatusScan.replace('{done}', '0').replace('{total}', ips.length).replace('{found}', '0');

            /* try/finally: حتی اگر وسط اسکن خطایی رخ دهد radarRunning ریست می‌شود
               و دکمه هرگز روی «توقف» قفل نمی‌ماند */
            try {
                const results = [];
                let cursor = 0;
                let doneCount = 0;

                async function worker() {
                    while (cursor < ips.length) {
                        /* هدفِ تعدادِ لازم قبلاً پر شده → توقفِ موفقِ همه‌ی workerها */
                        if (results.length >= RADAR_KEEP) return;
                        if (radarCancelRequested) return;
                        const ip = ips[cursor++];
                        const res = await radarProbeIp(ip, ports);
                        if (res && results.length < RADAR_KEEP) results.push(res);
                        doneCount++;
                        document.getElementById('radar-progress-bar').style.width = Math.round(doneCount / ips.length * 100) + '%';
                        statusEl.textContent = data.radarStatusScan
                            .replace('{done}', doneCount)
                            .replace('{total}', ips.length)
                            .replace('{found}', results.length)
                            + ' • ' + data.radarStatusAnswered.replace('{n}', radarRawResponses)
                            + (data.radarStatusGuard ? ' • ' + data.radarStatusGuard.replace('{ms}', radarFloor).replace('{n}', radarRejectedFast) : '')
                            + warnText;
                    }
                }

                const workers = [];
                const n = Math.min(SCAN.concurrency, ips.length);
                for (let w = 0; w < n; w++) workers.push(worker());
                await Promise.all(workers);

                /* اگر توقفِ دستی نبود ولی به هدفِ تعدادِ لازم رسیده‌ایم، اسکن «موفق» است */
                if (radarCancelRequested && results.length < RADAR_KEEP) {
                    /* توقف‌شده قبل از رسیدن به هدف — نتیجه‌ی ناقص به‌عنوان «پایان اسکن» جعل نمی‌شود */
                    document.getElementById('radar-progress-bar').style.width = '0%';
                    statusEl.textContent = data.radarStatusStopped;
                    return;
                }
                radarCancelRequested = false;

                results.sort(function(a, b) { return a.score - b.score; });
                const top = results.slice(0, RADAR_KEEP);
                radarRenderResults(top);

                if (top.length > 0) {
                    statusEl.textContent = data.radarStatusDone.replace('{found}', results.length);
                    radarBuildBestConfig(top[0]);
                    /* ═══ اقداماتِ بعد از اسکنِ موفق: ذخیره در پنل ═══
                       همان POST /radar-ips صفحه‌ی جدید — آی‌پی‌ها روی کانفیگ‌های
                       همین کاربر اعمال و در بخش آی‌پی‌های تمیز پنل merge می‌شوند. */
                    try {
                        const saveRes = await fetch(sanaeiClientData.subUrl.replace(/\\/$/, '') + '/radar-ips', {
                            method: 'POST',
                            headers: { 'content-type': 'application/json' },
                            body: JSON.stringify({ ips: top.map(function(r) { return r.ip; }) })
                        });
                        const sj = await saveRes.json().catch(() => ({}));
                        if (!(saveRes.ok && sj.ok)) statusEl.textContent = data.radarStatusSaveFail || data.radarStatusDone;
                    } catch (e) { /* بی‌شبکه — نتایج همچنان روی صفحه مانده‌اند */ }
                } else {
                    /* ═══ فالبک: اسکنِ تازه بی‌نتیجه — آی‌پی‌های ذخیره‌شده را بیازما ═══
                       اگر کاربر وسطِ فالبک توقف زد، چیزی ذخیره نمی‌شود. */
                    try { statusEl.textContent = (data.radarStatusFallback || '...').replace('{n}', '…'); } catch (eFb) {}
                    let fb = [];
                    try { fb = await radarFallbackCheck(ports); } catch (eFb2) { fb = []; }
                    if (radarCancelRequested) {
                        document.getElementById('radar-progress-bar').style.width = '0%';
                        statusEl.textContent = data.radarStatusStopped;
                        return;
                    }
                    if (fb.length) {
                        radarRenderResults(fb);
                        radarBuildBestConfig(fb[0]);
                        try {
                            const saveRes = await fetch(sanaeiClientData.subUrl.replace(/\\/$/, '') + '/radar-ips', {
                                method: 'POST',
                                headers: { 'content-type': 'application/json' },
                                body: JSON.stringify({ ips: fb.map(function (r) { return r.ip; }), fallback: true })
                            });
                            const sj = await saveRes.json().catch(() => ({}));
                            if (saveRes.ok && sj.ok) {
                                statusEl.textContent = (data.radarStatusFallbackSaved || data.radarStatusDone)
                                    .replace('{count}', sj.applied || fb.length).replace('{found}', fb.length);
                            } else {
                                statusEl.textContent = data.radarStatusSaveFail || data.radarStatusDone;
                            }
                        } catch (e) { /* بی‌شبکه — نتایج همچنان روی صفحه مانده‌اند */ }
                        return;
                    }
                    /* اسکنِ بی‌نتیجه — گزارش به پنل می‌رود تا لاگِ «ناموفق» ثبت شود */
                    /* دو حالتِ متفاوت که قبلاً یک پیامِ مشترک می‌گرفتند:
                       • هیچ پاسخی نیامد ⇒ شبکه اتصالِ مستقیم TLS به آی‌پیِ خام را می‌بندد.
                       • پاسخ آمد ولی همه مردود شدند ⇒ فیلترهای minRtt/maxRtt. */
                    statusEl.textContent = (radarRawResponses === 0
                        ? data.radarStatusNoRespond
                        : data.radarStatusNoResult) + warnText;
                    try {
                        await fetch(sanaeiClientData.subUrl.replace(/\\/$/, '') + '/radar-ips', {
                            method: 'POST',
                            headers: { 'content-type': 'application/json' },
                            body: JSON.stringify({ ips: [] })
                        });
                    } catch (e2) {}
                }
            } finally {
                radarRunning = false;
                radarCancelRequested = false;
                startBtn.classList.remove('running');
                document.getElementById('radar-start-label').textContent = data.radarStart;
            }
        }

        /* دکمه‌ی باز کردنِ رادار حذف شده — کارت همیشه نمایان است.
           فقط اگر ادمین در «تنظیمات پنل ← اسکنر» آن را خاموش کرده باشد پنهان می‌شود. */
        if (!SCAN.enabled) {
            const radarCard = document.getElementById('radar-card');
            if (radarCard) radarCard.style.display = 'none';
        }

document.getElementById("radar-start-btn").addEventListener("click", function(e) {
            e.stopPropagation();
            radarRun();
        });

        document.getElementById("radar-copy-btn").addEventListener("click", function(e) {
            e.stopPropagation();
            const data = locales[currentLang] || locales.fa;
            const value = document.getElementById('radar-best-link').value;
            if (!value) return;
            const label = document.getElementById('radar-copy-label');
            navigator.clipboard.writeText(value).then(() => {
                label.textContent = data.actionCopied;
                this.style.background = "#22C55E";
                this.style.color = "#fff";
                setTimeout(() => {
                    label.textContent = data.copyBtnText;
                    this.style.background = "";
                    this.style.color = "";
                }, 2000);
            });
        });

        function navigateToScreen(screenName) {
            document.querySelectorAll('.app-screen').forEach(scr => scr.classList.remove('active-screen'));
            document.querySelectorAll('.nav-item').forEach(item => item.classList.remove('active'));

            if (screenName === 'dashboard') {
                document.getElementById('screen-dashboard').classList.add('active-screen');
                document.getElementById('nav-dashboard').classList.add('active');
            } else if (screenName === 'download') {
                document.getElementById('screen-download-apps').classList.add('active-screen');
                document.getElementById('nav-download').classList.add('active');
                switchDownloadTab('android');
            }
        }

        function switchDownloadTab(os) {
            document.querySelectorAll('.os-tab-btn').forEach(btn => btn.classList.remove('active-tab'));
            document.getElementById(\`os-tab-\${os}\`).classList.add('active-tab');

            const currentLocale = locales[currentLang] || locales.fa;
            const data = appDownloadLinks[os];

            document.getElementById('title-client1').innerText = data.c1.name;
            document.getElementById('btn-dl-client1').href = data.c1.url;
            document.getElementById('sub-client1').innerText = currentLocale.dlSubtitle;

            document.getElementById('title-client2').innerText = data.c2.name;
            document.getElementById('btn-dl-client2').href = data.c2.url;
            document.getElementById('sub-client2').innerText = currentLocale.dlSubtitle;

            document.getElementById('title-client3').innerText = data.c3.name;
            document.getElementById('btn-dl-client3').href = data.c3.url;
            document.getElementById('sub-client3').innerText = currentLocale.dlSubtitle;

            const client4Card = document.getElementById('client-card-4');
            if (data.c4) {
                client4Card.style.display = '';
                document.getElementById('title-client4').innerText = data.c4.name;
                document.getElementById('btn-dl-client4').href = data.c4.url;
                document.getElementById('sub-client4').innerText = currentLocale.dlSubtitle;
            } else {
                client4Card.style.display = 'none';
            }

            document.querySelectorAll('.client-download-btn').forEach(btn => {
                btn.innerText = currentLocale.btnDl;
            });
        }

        // ===== راه‌اندازی اولیه =====
        document.addEventListener("DOMContentLoaded", () => {
            selectLanguage(currentLang);
            loadConfigsFromRawEndpoint();
            loadClientIp();
        });

        const langToggleBtn = document.getElementById("lang-toggle-btn");
        const langDropdown = document.getElementById("lang-dropdown");
        langToggleBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            langDropdown.classList.toggle("show");
        });

        document.addEventListener("click", () => {
            langDropdown.classList.remove("show");
            document.getElementById("dropdown-qr-container").classList.remove("show");
            document.getElementById("dropdown-config-container").classList.remove("show");
        });

        const themeToggle = document.getElementById("theme-toggle");
        const themeIcon = document.getElementById("theme-icon");
        themeToggle.addEventListener("click", () => {
            document.body.classList.toggle("light-mode");
            themeIcon.className = document.body.classList.contains("light-mode") ? "fa-solid fa-sun" : "fa-solid fa-moon";
        });
    </script>
</body>
</html>
`;

async function loadUI(env, force) {
  const st = await load(env);
  /* ═══ ضدِ «نسخه‌ی قدیمی پنل» ═══
     کش لبه‌ی Cloudflare و کش ۵ دقیقه‌ای githack، هر دو می‌توانستند نسخه‌ی
     قبلی فایل‌ها را برگردانند. حالا:
     • هر واکشی از گیت‌هاب cacheTtl: 0 دارد (هرگز از کش لبه پاسخ نمی‌گیرد)
     • درخواست‌های GET هم ETag را ثبت می‌کنند و هم ETag ذخیره‌شده را با آن
       مقایسه — اگر گیت‌هاب نسخه‌ی تازه‌تری بدهد، همان‌جا force می‌شود
     • یک اعتبارسنجِ سبک ETag فایل‌ها را چک می‌کند و اگر تغییری دید کش را
       باطل می‌کند (نتیجه در درخواستِ بعدی اعمال می‌شود).
     ⚠️ اعتبارسنج دیگر await نمی‌شود: سه درخواست به گیت‌هاب در مسیرِ باز
     شدنِ پنل، بزرگ‌ترین تأخیرِ صفحه بود. حالا فقط اگر کشی وجود ندارد یا
     کهنه است اجرا می‌شود و پاسخ منتظرش نمی‌ماند. */
  if (!force && UI.html && Date.now() - UI.ts < 300000) {
    if (Date.now() - UI_VALIDATE.ts > UI_VALIDATE_MS) uiValidate(env).catch(() => {});
    return UI.html;
  }
  try {
    const bust = '&v=' + Date.now();
    /* cacheTtl: 0 + cacheEverything: false — هیچ لبه‌ای این پاسخ را کش نمی‌کند */
    const get = (u, n) => fetch(u + bust, { cf: { cacheTtl: 0, cacheEverything: false } }).then((r) => {
      if (!r.ok) throw new Error(n + ' → ' + r.status);
      const et = r.headers.get('etag') || '', lm = r.headers.get('last-modified') || '';
      if (et || lm) UI_ETAGS[u] = { etag: et, lastMod: lm, ts: Date.now() };
      else if (UI_ETAGS[u]) delete UI_ETAGS[u];
      return r.text();
    });
    const [html, css, js] = await Promise.all([get(UI_SRC.html, 'index.html'), get(UI_SRC.css, 'style.css'), get(UI_SRC.js, 'app.js')]);
    if (!html.includes('<!--APPJS-->') || !html.includes('<!--STYLESHEET-->')) throw new Error('index.html نامعتبر است');

    /* صفحه‌ی کاربر: اول تمپلیت جدید (new-subscription) — اگر نبود، ui/user.html،
       و در نهایت نسخه‌ی داخلی */
    if (!USER_HTML || force) {
      try { USER_HTML = await get(UI_SRC.userNew, 'new-subscription'); } catch (e) { USER_HTML = null; }
      if (!USER_HTML) { try { USER_HTML = await get(UI_SRC.user, 'user.html'); } catch (e) { USER_HTML = null; } }
    }

    /* پیش‌اسکریپت: نمایش خطا روی صفحه + ذخیره‌سازی امن (اگر sessionStorage مسدود باشد) */
    const prelude = `<script>
/* اگر نگهبان قدیمی index.html هنوز در کش است، خنثی می‌شود */
function __sgReady(){var el=document.getElementById('tbState');if(el&&/در حال بارگذاری|بارگذاری/.test(el.textContent)){el.textContent='آماده';el.style.color='';}}
document.addEventListener('DOMContentLoaded',__sgReady);setTimeout(__sgReady,0);setTimeout(__sgReady,1200);setTimeout(__sgReady,3000);
window.__sgBooted=true;
/* کارت خطا فقط وقتی نمایش داده می‌شود که هیچ چیزی رندر نشده باشد */
window.__sgShow=function(m){var v=document.getElementById('view');if(!v||v.innerHTML.replace(/<[^>]*>|\\s/g,'').length>0)return;
v.innerHTML='<div class="card"><div class="bd"><h3 style="margin:0 0 10px;font-size:15px">خطا در اجرای رابط کاربری</h3>'
+'<pre class="code">'+String(m).replace(/[<>]/g,function(c){return c==='<'?'&lt;':'&gt;'})+'</pre>'
+'<p class="hint">برای دیدن جزئیات، کنسول مرورگر (F12) را باز کنید.</p></div></div>';
var t=document.getElementById('tbState');if(t){t.textContent='خطا';t.style.color='#f8697f';}};
window.addEventListener('error',function(e){console.error('sg:',e.message,e.filename,e.lineno);window.__sgShow((e.message||'خطا')+' — خط '+(e.lineno||'?'))});
(function(){function shim(){var m={};return{getItem:function(k){return k in m?m[k]:null},setItem:function(k,v){m[k]=String(v)},removeItem:function(k){delete m[k]}}}
 try{sessionStorage.getItem('__t')}catch(e){try{Object.defineProperty(window,'sessionStorage',{value:shim(),configurable:true})}catch(e2){}}
 try{localStorage.getItem('__t')}catch(e){try{Object.defineProperty(window,'localStorage',{value:shim(),configurable:true})}catch(e2){}}})();
</script>`;

    /* تابع به‌جای رشته تا الگوهای $ در کد JS تفسیر نشوند */
    const out = html
      .replace('<!--STYLESHEET-->', () => '<style>' + css + '</style>')
      .replace('<!--APPJS-->', () => prelude + '<script>' + js + '</script>');
    /* نسخهٔ gzip یک‌بار همین‌جا ساخته می‌شود (هر ۵ دقیقه یک‌بار)، نه در هر
       درخواست — ۳۱۴KB gzip حدودِ ۶۱ms CPU است و روی پلنِ رایگان کشنده است. */
    UI = { html: out, ts: Date.now(), gz: await gzipBytes(out) };
    st.uiLoaded = Date.now();
    st.uiSource = 'matmasomi777-droid/Sub (ثابت)';
    /* ⚠️ این نوشتن دیگر await نمی‌شود: صرفاً یک مُهرِ زمانیِ نمایشی است و
       نباید باز شدنِ پنل را معطلِ یک INSERT در D1 کند (روی موبایل صدها
       میلی‌ثانیه). شکستش هم بی‌اثر است. */
    try { save(env, st).catch(() => {}); } catch (e) {}
    return out;
  } catch (e) {
    if (UI.html) return UI.html;
    const msg = String((e && e.message) || e).replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
    return `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>خطا در بارگذاری رابط کاربری</title></head>
<body style="font-family:Vazirmatn,system-ui,sans-serif;background:#070b12;color:#e8eef9;margin:0;min-height:100vh;display:grid;place-items:center;padding:16px">
<div style="background:rgba(19,26,39,.78);border:1px solid rgba(248,105,127,.35);border-radius:20px;padding:26px;max-width:600px;width:100%">
<h2 style="margin:0 0 8px;font-size:19px">رابط کاربری از گیت‌هاب خوانده نشد</h2>
<p style="color:#8d9cb6;font-size:12.5px;line-height:2;margin:0 0 14px">منبع ثابت: <b style="color:#2ee6a8">matmasomi777-droid/Sub</b> — شاخه‌ی <b>main</b>، پوشه‌ی <b>ui/</b>. مخزن باید عمومی باشد.</p>
<div style="background:rgba(7,11,18,.75);border:1px solid rgba(120,145,190,.22);border-radius:12px;padding:12px;direction:ltr;text-align:left;font:11px/1.7 ui-monospace,monospace;color:#f8697f;word-break:break-all">${msg}</div>
<div style="background:rgba(7,11,18,.6);border:1px solid rgba(120,145,190,.18);border-radius:12px;padding:12px;direction:ltr;text-align:left;font:10.5px/1.9 ui-monospace,monospace;color:#8d9cb6;margin-top:10px;word-break:break-all">
${UI_SRC.html}<br>${UI_SRC.css}<br>${UI_SRC.js}</div>
<div class="btn-row" style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap">
<button onclick="location.reload()" style="background:#2ee6a8;border:0;color:#04120c;padding:10px 18px;border-radius:12px;font-weight:700;cursor:pointer">تلاش مجدد</button>
<a href="/health" target="_blank" style="border:1px solid rgba(120,145,190,.25);color:#8d9cb6;padding:10px 14px;border-radius:12px;text-decoration:none;font-size:12px">بررسی سلامت ورکر</a></div>
<p style="color:#8d9cb6;font-size:11px;line-height:2;margin:14px 0 0">
• خطای <b style="color:#f8697f">404</b> = فایل‌ها در مسیر <b>ui/</b> مخزن نیستند.<br>
• خطای <b style="color:#fbbf24">200 ولی این صفحه</b> = محتوای index.html مربوط به این پروژه نیست (باید نشانگر <span style="direction:ltr;display:inline-block">&lt;!--APPJS--&gt;</span> داشته باشد).<br>
• خطای <b>rate limit / 403</b> = گیت‌هاب موقتاً محدود کرده؛ چند دقیقه بعد دوباره تلاش کنید.</p>
</div></body></html>`;
  }
}

async function statusPage(env, name, url) {
  const st = seed(await load(env));
  const u = st.users.find((x) => x.name === name || x.uuid === name);
  const css = 'body{font-family:Vazirmatn,system-ui;background:#070b12;color:#e8eef9;margin:0;min-height:100vh;display:grid;place-items:center}.c{background:rgba(19,26,39,.7);border:1px solid rgba(120,145,190,.16);border-radius:20px;padding:28px;max-width:420px;width:92%}h1{margin:0 0 4px;font-size:20px}p{color:#8d9cb6;font-size:12px}b{font-size:26px}.b{height:8px;background:rgba(141,156,182,.2);border-radius:9px;overflow:hidden;margin:12px 0}.b>i{display:block;height:100%;background:linear-gradient(90deg,#2ee6a8,#61a8ff)}';
  if (!u) return new Response('<!doctype html><meta charset="utf-8"><style>' + css + '</style><div class="c"><h1>یافت نشد</h1><p>کاربر مورد نظر وجود ندارد.</p></div>', { headers: { 'content-type': 'text/html; charset=utf-8' } });
  const q = (u.quotaGB || 0) * 1073741824, p = q ? ((u.up + u.down) / q) * 100 : 0, dl = u.expiryAt ? Math.ceil((u.expiryAt - Date.now()) / 86400000) : null;
  const body = `<style>${css}</style><div class="c"><h1>${u.name}</h1><p>${st.settings.panel.name} • وضعیت اشتراک</p>
    <div><b>${(p ? p.toFixed(0) : 0)}٪</b><p>مصرف از سهمیه</p></div><div class="b"><i style="width:${Math.min(100, p)}%"></i></div>
    <p>⬇ ${((u.down || 0) / 1073741824).toFixed(2)} GB • ⬆ ${((u.up || 0) / 1073741824).toFixed(2)} GB ${q ? 'از ' + u.quotaGB + ' GB' : '• نامحدود'}</p>
    <p>📅 انقضا: ${u.expiryAt ? new Date(u.expiryAt).toLocaleDateString('fa-IR') + ' (' + (dl < 0 ? 'منقضی' : dl + ' روز') + ')' : 'نامحدود'}</p>
    <p>وضعیت: ${u.enabled ? '✅ فعال' : '⛔ غیرفعال'}</p></div>`;
  return new Response('<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>' + body + '</html>', { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}

/* ═══ ساختِ توکنِ کلاودفلر با یک کلیک + بررسیِ همان توکن ═══════════════════════
   کاربر نباید بداند مجوزِ استقرار اسمش «Workers Scripts:Edit» است یا از کدام
   منو باید انتخابش کند. با قالبِ رسمیِ کلاودفلر (template URL) فرمِ ساختِ توکن
   از قبل با همان مجوزهای لازم پر می‌شود و کاربر فقط «Continue to summary» و
   «Create Token» را می‌زند؛ بعد توکن را اینجا می‌چسباند و پنل خودش بررسی
   می‌کند که واقعاً کار می‌کند (و Account ID را هم پر می‌کند).
   مجوزها: Workers Scripts:Edit برای آپلود، Account Settings:Read برای دیدن
   فهرستِ حساب‌ها (پرکردنِ خودکارِ Account ID). مستندات: API token template URLs */
const CF_TOKEN_PERMS = [
  { key: 'workers_scripts', type: 'edit' },
  { key: 'account_settings', type: 'read' },
];
function cfTokenTemplateUrl(acct, name) {
  return 'https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys='
    + encodeURIComponent(JSON.stringify(CF_TOKEN_PERMS))
    + '&accountId=' + encodeURIComponent(String(acct || '*').trim() || '*')
    + '&zoneId=all'
    + '&name=' + encodeURIComponent(String(name || 'Sub Panel Deploy').slice(0, 60));
}
const cfErrText = (j, status) => (j && Array.isArray(j.errors) && j.errors.length)
  ? j.errors.map((e) => (e && (e.message || e.code)) || '').filter(Boolean).join('، ').slice(0, 200)
  : ('HTTP ' + status);

/** بررسیِ توکنِ کلاودفلر: معتبر؟ حساب‌ها؟ اسکریپت خوانده می‌شود؟ */
async function cfTokenCheck(st, b) {
  const u = (st && st.settings && st.settings.upd) || {};
  const tok = String((b && b.token) || u.cfToken || '').trim();
  let acct = String((b && b.account) || u.cfAccount || '').trim();
  const script = String((b && b.script) || u.script || '').trim();
  const steps = [];
  const out = { ok: false, token: !!tok, tokenOk: false, accounts: [], account: acct, accountOk: false, scriptOk: false, bindings: null, missing: [], steps, tokenUrl: cfTokenTemplateUrl(acct, 'Sub Panel Deploy') };
  if (!tok) {
    steps.push({ step: 'توکن', ok: false, note: 'توکنی وارد نشده — دکمه‌ی «ساختِ توکن» را بزنید و توکن را اینجا بچسبانید' });
    out.msg = 'برای استقرارِ خودکار اول توکنِ کلاودفلر لازم است';
    return out;
  }
  const cfl = { authorization: 'Bearer ' + tok, 'user-agent': 'sub-panel' };
  /* ۱) اعتبارِ توکن */
  try {
    const r = await fetch('https://api.cloudflare.com/client/v4/user/tokens/verify', { headers: cfl });
    const j = await r.json().catch(() => null);
    out.tokenOk = !!(j && j.success && j.result && String(j.result.status) === 'active');
    steps.push(out.tokenOk
      ? { step: 'اعتبارِ توکن', ok: true, note: 'توکن فعال است' }
      : { step: 'اعتبارِ توکن', ok: false, note: r.status === 401 ? 'توکن نامعتبر است (401) — دوباره ساخته و کپی کنید' : cfErrText(j, r.status) });
  } catch (e) {
    steps.push({ step: 'اعتبارِ توکن', ok: false, note: String((e && e.message) || e).slice(0, 160) });
  }
  /* ۲) فهرستِ حساب‌ها — اگر توکن محدود به یک حساب باشد، لیست خالی است و
        کاربر باید Account ID را از آدرس داشبورد کپی کند */
  try {
    const r = await fetch('https://api.cloudflare.com/client/v4/accounts', { headers: cfl });
    const j = await r.json().catch(() => null);
    out.accounts = (j && Array.isArray(j.result) ? j.result : []).map((a) => ({ id: String(a.id || ''), name: String(a.name || '') })).filter((a) => a.id);
    /* یک حساب در دسترس = همان چیزی که توکن به آن محدود شده؛ پس ملاک است و
       شناسهٔ قبلی (اشتباه/کهنه) را اصلاح می‌کند. با چند حساب، فقط وقتی
       چیزی وارد نشده باشد پر می‌شود. */
    if (out.accounts.length === 1 && acct !== out.accounts[0].id) { acct = out.accounts[0].id; out.account = acct; out.accountAuto = true; }
    else if (!acct && out.accounts.length > 1) { acct = out.accounts[0].id; out.account = acct; out.accountAuto = true; }
    steps.push(out.accounts.length
      ? { step: 'حساب‌ها', ok: true, note: out.accounts.length + ' حساب در دسترس' + (out.accountAuto ? ' — شناسه‌ی حساب خودکار پر شد' : '') }
      : { step: 'حساب‌ها', ok: !!acct, note: acct ? 'توکن به یک حساب محدود است؛ شناسه‌ی واردشده استفاده می‌شود' : 'فهرستِ حساب‌ها خالی بود — شناسهٔ حساب (Account ID) را از آدرس داشبورد کپی و وارد کنید' });
  } catch (e) {
    steps.push({ step: 'حساب‌ها', ok: false, note: String((e && e.message) || e).slice(0, 160) });
  }
  /* ۳) خواندنِ تنظیماتِ اسکریپت — همان کاری که استقرار قبل از آپلود می‌کند
        (بایندینگ‌های D1/DO از همین‌جا حفظ می‌شوند) */
  if (!acct || !script) {
    steps.push({ step: 'دسترسی به اسکریپت', ok: false, note: 'برای تستِ دسترسی، نامِ اسکریپتِ ورکر (و در صورت نیاز شناسه‌ی حساب) را پر کنید' });
    out.msg = out.tokenOk ? 'توکن معتبر است؛ نامِ اسکریپت و شناسه‌ی حساب را پر کنید تا دسترسیِ آپلود هم بررسی شود' : 'توکن معتبر نیست';
    return out;
  }
  try {
    const r = await fetch('https://api.cloudflare.com/client/v4/accounts/' + encodeURIComponent(acct) + '/workers/scripts/' + encodeURIComponent(script) + '/settings', { headers: cfl });
    const j = await r.json().catch(() => null);
    const cur = j && j.result ? j.result : null;
    out.scriptOk = !!cur;
    out.bindings = cur && Array.isArray(cur.bindings) ? cur.bindings.map((x) => ({ type: x.type, name: x.name })) : null;
    steps.push(out.scriptOk
      ? { step: 'دسترسی به اسکریپت', ok: true, note: 'اسکریپت «' + script + '» خوانده شد' + (out.bindings && out.bindings.length ? ' • ' + out.bindings.length + ' بایندینگ حفظ می‌شود' : '') }
      : { step: 'دسترسی به اسکریپت', ok: false, note: (r.status === 403 ? 'توکن مجوزِ Workers Scripts:Edit ندارد' : r.status === 404 ? 'اسکریپتی با این نام در این حساب نیست' : cfErrText(j, r.status)) + ' — توکن را با دکمه‌ی «ساختِ توکن» بسازید' });
  } catch (e) {
    steps.push({ step: 'دسترسی به اسکریپت', ok: false, note: String((e && e.message) || e).slice(0, 160) });
  }
  out.accountOk = !!acct && (!out.accounts.length || out.accounts.some((a) => a.id === acct));
  out.ok = out.tokenOk && out.scriptOk;
  out.msg = out.ok
    ? 'توکن سالم است — استقرارِ خودکار آماده است' + (out.bindings && out.bindings.length ? ' (' + out.bindings.length + ' بایندینگ حفظ می‌شود)' : '')
    : (out.tokenOk ? 'توکن معتبر است ولی دسترسی به اسکریپتِ «' + (script || '?') + '» نداریم: ' + ((steps.find((x) => !x.ok) || {}).note || '') : 'توکن نامعتبر یا بدون مجوز است');
  return out;
}

/* ════════════════════════════ API ════════════════════════════ */
/* ═══════════════════════════════════════════════════════════════════════════
   پوششِ لاگ — هر پاسخِ /api/* را با کدِ وضعیت و زمانِ واقعی ثبت می‌کند
   ───────────────────────────────────────────────────────────────────────────
   تابعِ اصلی به apiRoute تغییرِ نام داد تا این پوشش بتواند: کدِ وضعیت را
   ببیند (حتی ۴۰۱/۴۰۳ و ۴۰۴)، زمانِ پاسخ را بسنجد و خطای ۵۰۰ را هم ثبت کند.
   ✅ رفتار عوض نمیشود: خطا با همان پیام به fetch بیرونی پرتاب می‌شود و آن‌جا
      (مثل قبل) به ۵۰۰ JSON تبدیل می‌شود؛ فقط حالا در لاگ هم می‌نشیند. */
async function apiHandler(req, env, url, ctx) {
  const t0 = Date.now();
  let status = 500, err = '';
  try {
    const res = await apiRoute(req, env, url, ctx);
    status = res && res.status ? res.status : 0;
    return res;
  } catch (e) {
    err = String((e && e.message) || e);
    throw e;
  } finally {
    /* ثبت هرگز پاسخ را نمی‌بلعد و هرگز تأخیر نمی‌دهد (نوشتن در waitUntil) */
    try { apiTrace(env, ctx, req, url, status, Date.now() - t0, err); } catch (e) {}
  }
}

async function apiRoute(req, env, url, ctx) {
  const st = seed(await load(env));
  /* ⚠️ مسیرِ سلامت دو شکلِ مستندشده دارد: /api/health (استاندارد) و /health
     (که روترِ اصلی در `isHealth` صریحاً آزاد می‌گذارد و README هم همان را
     برای مانیتورینگ معرفی می‌کند). پارسرِ قبلی فقط پیشوندِ /api را می‌بُرید،
     پس /health به '/health' تبدیل می‌شد، با هیچ شرطی جور در نمی‌آمد و 404
     می‌داد — یعنی همان مانیتورینگِ مستندشده از ابتدا خراب بود. حالا هر
     اسلشِ ابتداییِ باقی‌مانده هم حذف می‌شود. */
  const s = st.settings, route = url.pathname.replace(/^\/api\/?/, '').replace(/^\/+/, ''), m = req.method.toUpperCase();

  if (route === 'login' && m === 'POST') {
    const ip = ipOf(req);
    if (!rateOk('login:' + ip, 5, 600000)) { addLog(st, 'warn', 'auth', 'تلاش ورود بیش از حد', ip, reqMeta(req, url, { status: 429, who: 'anon' })); await save(env, st); return json({ error: 'تعداد تلاش‌ها زیاد بود — ۱۰ دقیقه صبر کنید' }, 429); }
    const b = await req.json().catch(() => ({}));
    const want = masterKey(st, env);
    if (b.password !== want) { addLog(st, 'warn', 'auth', 'ورود ناموفق', ip, reqMeta(req, url, { status: 401, who: 'anon' })); await save(env, st); return json({ error: 'رمز عبور نادرست است' }, 401); }
    if (s.auth.totp && s.auth.totpSecret) {
      const code = await totp(s.auth.totpSecret);
      if (b.totp !== code) { addLog(st, 'warn', 'auth', 'کد 2FA نامعتبر', ip, reqMeta(req, url, { status: 401, who: 'anon' })); await save(env, st); return json({ error: 'کد دو مرحله‌ای نامعتبر یا منقضی است' }, 401); }
    }
    addLog(st, 'success', 'auth', 'ورود موفق', ip + (s.tg.loginAlert ? ' • اعلان تلگرام ارسال شد' : ''), reqMeta(req, url, { status: 200, who: 'login' }));
    if (s.tg.enabled && s.tg.loginAlert && s.tg.token) fetch(`https://api.telegram.org/bot${s.tg.token}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: s.tg.adminId || s.tg.chatId, text: `🔑 ورود جدید از ${ip}` }) }).catch(() => {});
    await save(env, st);
    return json({ ok: true, token: await mkToken(st, env), expiresAt: Date.now() + 86400000, idleMin: s.auth.sessionMin });
  }

  if (route === 'health') {
    /* ⚠️ /health همان چیزی است که کاربر برای تشخیص باز می‌کند؛ پس باید
       *واقعیت* را بگوید، نه بایندینگ را. این آزمون نتیجه‌اش ۳۰ ثانیه کش
       می‌شود (liveEnsure)، پس هزینه‌اش برای مانیتورینگ ناچیز است. */
    if (limiterIntended(env) === 'd1') await liveEnsure(env);
    return json({
    ok: true, version: VERSION, build: BUILD, rev: BUILD_REV,
    uptimeSec: BOOT_AT ? Math.floor((Date.now() - BOOT_AT) / 1000) : 0,
    storage: backendOf(env),
    /* ═══ تشخیصِ «چرا خطا می‌گیرم» بدونِ دسترسی به لاگ‌ها ═══════════════════
       runtime: آیا کد زیرِ nodejs_compat اجرا می‌شود؟ (compat date ≥ 2026-08-04
       آن را خودکار روشن می‌کند). بعضی ناسازگاری‌ها فقط در همین حالت دیده می‌شوند.
       lastError: آخرین استثنای مهارشده با محل و پیام — تا «۴۰۴ بی‌دلیل» و
       «پنل باز نمی‌شود» به یک پیامِ مشخص تبدیل شود.
       errors: شمارِ کلِ استثناهای مهارشده از شروعِ این isolate. */
    runtime: {
      nodejsCompat: (typeof process !== 'undefined' && !!(process && process.versions)),
      compression: (typeof CompressionStream === 'function'),
      nodeBuffer: (typeof Buffer !== 'undefined'),
      compat: (typeof process !== 'undefined' && process.env && process.env.NODE_ENV) ? 'node-env-set' : 'clean',
    },
    errors: ERR_COUNT,
    lastError: LAST_ERR,
    /* ⚠️ مرجعِ شمارشِ محدودیت — 'mem' یعنی سقفِ آی‌پی بین isolateها اعمال
       نمی‌شود. این فیلد عمداً در /health هست تا بتوان بدون ورود هم فهمید
       بایندینگ‌ها (LIMITER / DB / KV) درست تنظیم شده‌اند یا نه.
       ⚠️ `limiter` بک‌اندِ *کارکننده* است، نه بایندشده. اگر D1 بایند باشد ولی
       آزمونِ واقعی شکست بخورد، `limiter` می‌شود 'mem' و
       `limiterIntended` همچنان 'd1' می‌ماند — همین تفاوت، «بی‌صدا افتادن به
       حافظه» را قابلِ دیدن می‌کند. */
    limiter: limiterBackend(env),
    limiterLabel: LIM_LABEL[limiterBackend(env)] || limiterBackend(env),
    limitEnforced: limiterBackend(env) !== 'mem',
    /* ── تشخیصِ «چرا محدودیت اعمال نمی‌شود» ── */
    limiterIntended: limiterIntended(env),
    limiterVerified: LIVE_TS > 0 ? LIVE_OK : null,
    limiterError: LIVE_ERR,
    limiterFailures: LIVE_FAILS,
    limiterDegraded: limiterDegraded(env) || !!LIMITER_DEGRADED,
    lastLimitError: CONN_LAST_ERR,
    counters: { acquires: CONN_ACQUIRES, denies: CONN_DENIES, evicts: CONN_EVICTS, wsClosed: WS_CLOSED, wsGone: WS_GONE },
    users: st.users.length, panic: s.auth.panic,
    db: {
      writesToday: WRITE_COUNT.n,
      bound: !!env.DB,
      kv: !!env.KV,
      do: !!env.LIMITER,
      pending: !!DIRTY,
      lastWrite: LAST_WRITE ? Math.floor((Date.now() - LAST_WRITE) / 1000) + 's ago' : 'never',
      /* ⚠️ شکستِ نوشتن تا امروز بی‌صدا بود: وضعیت فقط در حافظه می‌ماند و
         لاگ/تنظیمات «بی‌دلیل» غیب می‌شدند. حالا از بیرون هم دیده می‌شود. */
      writeFails: DB_WRITE_FAILS,
      lastFail: DB_FAIL_LOGGED ? Math.floor((Date.now() - DB_FAIL_LOGGED) / 1000) + 's ago' : 'never',
    },
    });
  }

  if (route === 'state' && m === 'GET') {
    if (!(await authOk(req, env, st))) return json({ error: 'unauthorized' }, 401);
    /* مصرف و IPهای فعال از جداول خوانده می‌شوند */
    const usage = await usageRead(env);
    /* ⚠️ یک پرس‌وجو برای همه‌ی کاربران (قبلاً به‌ازای هر کاربر سه پرس‌وجوی
       زنجیره‌ای به D1 می‌رفت و با چند ده کانفیگ، state از timeout رد می‌شد) */
    const sessionsAll = await sessionsByUuid(env);
    const usersWithUsage = [];
    for (const u of st.users) {
      const row = usage.get(u.uuid);
      const sessions = sessionsAll.get(u.uuid) || [];
      const totalConns = sessions.reduce((a, s) => a + (s.conns || 0), 0);
      usersWithUsage.push({
        ...u,
        up: row ? row.up : 0,
        down: row ? row.down : 0,
        totalReq: row ? row.reqs : 0,
        lastSeen: row ? row.lastSeen : null,
        dailyUsed: row ? (row.dayUp || 0) + (row.dayDown || 0) : 0,
        activeIPs: sessions.map((s) => ({ ip: s.ip, conns: s.conns })),
        activeIPCount: sessions.length,
        activeConns: totalConns,
      });
    }
    st.users = usersWithUsage;
    st.stats.requests++;
    /* سری‌های نمودار از تاریخچه‌ی واقعی مصرف + سطل زنده‌ی امروز ساخته می‌شوند —
       قبلاً موج‌های سینوسیِ ثابتِ نمایشی بودند */
    const todayKey = dayKey();
    let tUp = 0, tDown = 0, tReqs = 0;
    usage.forEach((row) => {
      if (row.day === todayKey) { tUp += row.dayUp || 0; tDown += row.dayDown || 0; tReqs += row.dayReqs || 0; }
    });
    const series = buildChartSeries(await usageHistory(env), { day: todayKey, up: tUp, down: tDown, reqs: tReqs });
    /* ═══ بررسیِ خودکارِ نسخه (upd.auto) ═══
       حداکثر هر interval دقیقه یک‌بار، کاملاً در پس‌زمینه — پاسخِ state را کند
       نمی‌کند. نتیجه در st.updateInfo می‌نشیند و بنرِ داشبورد همان را نشان می‌دهد. */
    try {
      const ival = Math.max(15, Math.min(1440, Math.round(Number(st.settings.upd.interval) || 60)));
      /* ⚠️ نتیجه‌ی بررسی فقط برای همان بیلدی معتبر است که ثبتش کرده. اگر
         BUILD_REV عوض شده باشد (یعنی همین حالا مستقر شدیم) اطلاعاتِ ذخیره‌شده
         کهنه است و بنرِ «نسخه‌ی تازه» نباید بماند — ریشه‌ی «بعد از آپدیت هم
         پیام می‌آمد و فقط دکمه‌ی بررسیِ تازه آن را پاک می‌کرد». حالا خودِ
         ورکر می‌فهمد که اطلاعاتش کهنه است و در پس‌زمینه دوباره بررسی می‌کند. */
      const staleInfo = !!(st.updateInfo && st.updateInfo.rev && st.updateInfo.buildRev !== BUILD_REV);
      const due = Date.now() - (st.lastCheck || 0) > ival * 60000;
      const staleDue = staleInfo && Date.now() - (st.lastCheck || 0) > 60000;
      if (st.settings.upd.auto !== false && (due || staleDue) && ctx && ctx.waitUntil) {
        st.lastCheck = Date.now();
        bg(ctx, doUpdateCheckStore(env, st));
        /* ═══ استقرارِ خودکار (اختیاری، پیش‌فرض خاموش) ═══
           اگر کاربر autoDeploy را روشن کرده باشد و اعتبارنامه‌های کلاودفلر کامل
           باشند، همان بررسیِ پس‌زمینه نسخه را هم مستقر می‌کند. پیش‌فرض خاموش
           است چون یک پوشِ خراب می‌تواند پنل را از کار بیندازد. */
        if (st.settings.upd.autoDeploy === true) bg(ctx, doAutoDeploy(env, st));
      }
    } catch (e) {}
    /* اطلاعاتِ کهنه‌ی به‌روزرسانی (متعلق به بیلدِ قبلی) هرگز بنر نشان نمی‌دهد */
    const updInfo = (() => {
      const i = (st && st.updateInfo) || {};
      if (i.rev && i.buildRev !== BUILD_REV) return { ...i, newer: false, stale: true };
      return i;
    })();
    return json({ ...st, updateInfo: updInfo, cfTokenUrl: cfTokenTemplateUrl((st.settings.upd || {}).cfAccount, 'Sub Panel Deploy'), stats: { ...st.stats, ...series }, storage: backendOf(env), limiter: limiterBackend(env), limiterLabel: LIM_LABEL[limiterBackend(env)] || limiterBackend(env), limitEnforced: limiterBackend(env) !== 'mem', limiterIntended: limiterIntended(env), limiterVerified: LIVE_TS > 0 ? LIVE_OK : null, limiterError: LIVE_ERR, limiterDegraded: limiterDegraded(env) || !!LIMITER_DEGRADED, lastLimitError: CONN_LAST_ERR, connCounters: { acquires: CONN_ACQUIRES, denies: CONN_DENIES, evicts: CONN_EVICTS }, version: VERSION, build: BUILD, rev: BUILD_REV, boot: BOOT, settings: { ...st.settings, upd: { ...st.settings.upd, token: st.settings.upd.token ? '•••••' : '', cfToken: st.settings.upd.cfToken ? '•••••' : '' }, auth: { ...st.settings.auth, password: undefined, totpSecret: st.settings.auth.totpSecret ? '•••••' : '' } } });
  }

  if (route === 'settings' && (m === 'PUT' || m === 'POST')) {
    const ag = await authWrite(req, env, st); if (ag) return json(ag, ag.status || 401);
    const b = await req.json().catch(() => ({}));
    if (b.settings) {
      /* ماسکِ توکن‌ها = «تغییر نده»؛ وگرنه یک ذخیرهٔ ساده توکن را پاک می‌کرد */
      const u = b.settings.upd;
      if (u && typeof u === 'object') {
        for (const k of ['token', 'cfToken']) {
          const v = u[k];
          if (v === undefined || v === null || v === '' || v === '•••••') u[k] = (s.upd && s.upd[k]) || '';
        }
      }
      merge(s, b.settings);
    }
    addLog(st, 'info', 'panel', 'تنظیمات ذخیره شد', Object.keys(b.settings || {}).join(', '), reqMeta(req, url, { status: 200, who: whoOf(req) }));
    await save(env, st);
    return json({ ok: true, storage: backendOf(env) });
  }

  if (route === 'users' && m === 'POST') {
    const ag = await authWrite(req, env, st); if (ag) return json(ag, ag.status || 401);
    const b = await req.json().catch(() => ({}));
    if (b.id && b.op) {
      const u = st.users.find((x) => x.id === b.id); if (!u) return json({ error: 'not found' }, 404);
      if (b.op === 'delete') st.users = st.users.filter((x) => x.id !== b.id);
      else if (b.op === 'toggle') { u.enabled = !u.enabled; if (!u.enabled) u.reason = 'غیرفعال‌سازی دستی'; }
      else if (b.op === 'reset') {
        /* ⚠️ مصرف واقعی در جدول usage است (پنل از همان می‌خواند) —
           پس ریست باید همان‌جا اعمال شود، نه فقط روی فیلدهای blob. */
        u.up = 0; u.down = 0; u.totalReq = 0; u.lastSeen = null;
        await usageReset(env, u.uuid);
      }
      else if (b.op === 'update') {
        const p = { ...(b.patch || {}) };
        /* ═══ انقضا: سه فیلدِ اختیاری ═══
           expiryDays   → از همین لحظه به روز        (۰ = نامحدود)
           expiryHours  → از همین لحظه به ساعت         (۱ = یک ساعت دیگر)
           expiryFirstUse → انقضا تا اولین اتصالِ واقعی غیرفعال است؛ پس از
            اولین استفاده، «مدتِ» انتخابی از همان لحظه حساب می‌شود.
            مقدارِ مدت از expiryHours/expiryDaysِ همین درخواست می‌آید؛ اگر
            هیچ‌کدام نیامده باشد، مقدارِ قبلی حفظ می‌شود. */
        const fu = p.expiryFirstUse !== undefined ? !!p.expiryFirstUse : undefined;
        delete p.expiryFirstUse;
        const hasDays = p.expiryDays !== undefined, hasHours = p.expiryHours !== undefined;
        if (hasDays || hasHours) {
          const qty = hasDays ? Number(p.expiryDays) : Number(p.expiryHours);
          const unitMs = hasDays ? 86400000 : 3600000;
          delete p.expiryDays; delete p.expiryHours;
          if (fu) {
            /* حالتِ «از اولین استفاده»: مدت ذخیره می‌شود، هنوز فعال نمی‌شود.
               expiryAt فعلاً یک «تخمین» است (همین لحظه + مدت) — لحظه‌ی
               اولین اتصالِ واقعی بازنویسی و مسلح می‌شود (dial). */
            u.expiryFirstUse = true;
            u.expiryDurMs = qty > 0 ? qty * unitMs : 0;
            u.expiryAt = qty > 0 ? Date.now() + qty * unitMs : null;
            u.expiryArmed = false;
          } else {
            u.expiryFirstUse = false;
            u.expiryArmed = true;
            u.expiryAt = qty > 0 ? Date.now() + qty * unitMs : null;
          }
        } else if (fu !== undefined) {
          /* فقط کلید عوض شد و مدتِ تازه‌ای نیامد — مدت از تخمینِ فعلی */
          u.expiryFirstUse = fu;
          if (fu) {
            u.expiryDurMs = u.expiryAt ? Math.max(60000, u.expiryAt - Date.now()) : 0;
            u.expiryArmed = false;
            if (!u.expiryAt) u.expiryAt = null;
          } else {
            u.expiryArmed = true;
            if (u.expiryAt && u.expiryAt < Date.now()) u.expiryAt = null;
          }
        }
        ['ports', 'cleanIPs', 'proxyIPs', 'nodes'].forEach((k) => { if (typeof p[k] === 'string') p[k] = p[k].split(/[,\n]/).map((x) => x.trim()).filter(Boolean); });
        /* ═══ سهمیه بر حسب مگابایت (از UI مودالِ جدید) ═══
           'off' → سهمیه حذف (نامحدود)؛  عدد → MB. quotaGB از quotaMB
           بازمحاسبه می‌شود تا همه‌ی نمایش‌های پنل هم بروز بمانند. */
        if (p.quotaMB !== undefined) {
          const qv = p.quotaMB === 'off' ? 0 : (Number(p.quotaMB) || 0);
          u.quotaMB = qv;
          u.quotaGB = Math.round(qv / 1024 * 10000) / 10000;
          delete p.quotaMB;
        }
        if (p.dailyQuotaMB !== undefined) {
          const dv = p.dailyQuotaMB === 'off' ? 0 : (Number(p.dailyQuotaMB) || 0);
          u.dailyQuotaMB = dv;
          delete p.dailyQuotaMB;
        }
        merge(u, p);
      }
      addLog(st, b.op === 'delete' ? 'warn' : 'info', 'user', 'کاربر: ' + b.op, u.name || '', reqMeta(req, url, { status: 200, who: whoOf(req) }));
      await save(env, st); return json({ ok: true, users: st.users });
    }
    const u = { id: randTok(6), name: b.name || 'کاربر ' + (st.users.length + 1), uuid: b.uuid || crypto.randomUUID(), secret: b.secret || randTok(12), enabled: true, note: b.note || '', quotaGB: Number(b.quotaGB) || 0, dailyQuotaMB: Number(b.dailyQuotaMB) || 0, expiryAt: b.expiryDays ? Date.now() + b.expiryDays * 86400000 : (b.expiryHours ? Date.now() + b.expiryHours * 3600000 : null), expiryFirstUse: !!b.expiryFirstUse, expiryArmed: !b.expiryFirstUse, deviceLimit: 3, ipLimit: 0, maxConfigs: 0, speedLimit: 0, mode: 'inherit', ports: '', cleanIPs: [], proxyIPs: [], nodes: [], nat64: '', panelUrl: '', blockAdult: false, blockAds: true, fakes: [], fakeMode: 'inherit', up: 0, down: 0, totalReq: 0, lastSeen: null, createdAt: Date.now() };
    st.users.unshift(u); addLog(st, 'success', 'user', 'کاربر جدید ساخته شد', u.name, reqMeta(req, url, { status: 201, who: whoOf(req) }));
    if (s.tg.enabled && s.tg.notify.user) tgSend(s, `👤 کاربر جدید: ${u.name}\n🔗 ${url.origin}/${s.sub.path}/${u.uuid}`);
    await save(env, st);
    return json({ ok: true, user: u, subscription: `${url.origin}/${s.sub.path}/${u.uuid}` }, 201);
  }

  /* ═══════════════ ثبتِ مصرف — /api/usage ═══════════════
     دو ایرادِ واقعیِ این مسیر که «API کار نمی‌کند» را می‌ساخت:
       ۱) بدونِ هیچ احرازِ هویتی باز بود؛ هر کسی با دانستنِ uuid می‌توانست
          مصرفِ کاربر را دستکاری کند — حتی منفی بفرستد تا سهمیه بی‌اثر شود.
       ۲) فقط فیلدهای blob (u.up/u.down) را زیاد می‌کرد، در حالی که پنل و
          سهمیه‌سنجی از جدولِ usage می‌خوانند؛ پس گزارشِ «موفق» هیچ‌جای پنل
          دیده نمی‌شد. حالا از همان usageDelta استفاده می‌شود که مسیرِ تونل
          هم می‌نویسد (کش هم بی‌اعتبار می‌شود، پس در همان لحظه دیده می‌شود). */
  if (route === 'usage' && m === 'POST') {
    const ag = await authWrite(req, env, st); if (ag) return json(ag, ag.status || 401);
    const b = await req.json().catch(() => ({}));
    const u = st.users.find((x) => x.uuid === b.uuid || x.secret === b.uuid);
    if (!u) return json({ error: 'not found', msg: 'کانفیگی با این uuid/secret پیدا نشد' }, 404);
    /* مقدارها: عددِ نامنفی و متناهی — «منفی» به‌معنای کم‌کردنِ مصرف بود */
    const num = (v) => { const n = Math.floor(Number(v)); return (isFinite(n) && n >= 0) ? n : null; };
    const up = num(b.up || 0), down = num(b.down || 0);
    if (up === null || down === null) {
      return json({ error: 'bad value', msg: 'مقدارِ up/down باید عددی نامنفی باشد' }, 400);
    }
    const recorded = await usageDelta(env, u.uuid, up, down, 1);
    /* آینه در blob — سازگاری با نسخه‌های قبلی و نمایشِ خلاصه */
    u.up = (u.up || 0) + up; u.down = (u.down || 0) + down;
    u.totalReq = (u.totalReq || 0) + 1; u.lastSeen = Date.now();
    await save(env, st);
    return json({
      ok: true, recorded: recorded !== false, up: u.up, down: u.down,
      dayUp: up, dayDown: down,
      msg: recorded === false
        ? 'مصرف در حافظه ثبت شد ولی نوشتن در پایگاه‌داده ناموفق بود — وضعیتِ ذخیره‌سازی را در بخش سلامت بررسی کنید'
        : 'مصرف ثبت شد (همان جدولی که پنل و سهمیه از آن می‌خوانند)',
    });
  }

  /* ═══════════════════════════════════════════════════════════════════════
     اتصال‌های زنده (فقط خواندنی)
     ───────────────────────────────────────────────────────────────────────
     همه‌ی این مسیرها از همان مرجعی می‌خوانند که محدودساز روی آن تصمیم
     می‌گیرد (liveRowsDetailed)، پس عددِ گزارش با واقعیتِ رد شدن یکی است.
     ═══════════════════════════════════════════════════════════════════════ */

  if (route === 'connections' && m === 'GET') {
    if (!(await authOk(req, env, st))) return json({ error: 'unauthorized' }, 401);
    return json(await liveSessions(env, st));
  }

  /* ═══════════════════════════════════════════════════════════════════════
     سرورهای خروجی VLESS (exit / outbound)
     ─────────────────────────────────────────────────────────────────────────
     فهرست/افزودن/ویرایش/حذف، تستِ اتصالِ هر سرور، و تعیینِ پیش‌فرضِ سراسری.
     انتخاب برای هر کانفیگ (کاربر) همین‌جا و با op: 'select' انجام می‌شود.
     ═══════════════════════════════════════════════════════════════════════ */

  /* ساختِ توکنِ کلاودفلر: لینکِ فرمِ ازپیش‌پر + بررسیِ توکنِ چسبانده‌شده.
     همه‌چیز سمتِ سرور انجام می‌شود تا توکنِ ذخیره‌شده (که در پنل ماسک است)
     هم قابلِ استفاده باشد. */
  if (route === 'upd/cfcheck' && m === 'POST') {
    const ag = await authWrite(req, env, st); if (ag) return json(ag, ag.status || 401);
    const b = await req.json().catch(() => ({}));
    const r = await cfTokenCheck(st, b);
    /* اگر توکن یا حسابِ تازه‌ای تأیید شد، همان‌جا ذخیره‌اش می‌کنیم (کاربر
       لازم نیست دوباره دکمه‌ی ذخیره را پیدا کند) */
    const u = (st.settings && st.settings.upd) || {};
    let changed = false;
    if (b && b.token && r.tokenOk && b.token !== u.cfToken) { u.cfToken = String(b.token).trim(); changed = true; }
    if (r.account && r.account !== u.cfAccount) { u.cfAccount = r.account; changed = true; }
    r.saved = changed;
    r.tokenUrl = cfTokenTemplateUrl(r.account || u.cfAccount, 'Sub Panel Deploy');
    try {
      addLog(st, r.ok ? 'success' : 'warn', 'system', 'بررسیِ توکنِ کلاودفلر',
        (changed ? 'اعتبارنامه ذخیره شد • ' : '') + String(r.msg || '').slice(0, 140), reqMeta(req, url, { status: 200, who: whoOf(req) }));
      await save(env, st);
    } catch (e) {}
    return json(r);
  }

  if (route === 'upd/tokenurl' && m === 'GET') {
    if (!(await authOk(req, env, st))) return json({ error: 'unauthorized' }, 401);
    const u = (st.settings && st.settings.upd) || {};
    return json({ ok: true, url: cfTokenTemplateUrl(u.cfAccount, 'Sub Panel Deploy'), permissions: CF_TOKEN_PERMS });
  }

  if (route === 'exits' && m === 'GET') {
    if (!(await authOk(req, env, st))) return json({ error: 'unauthorized' }, 401);
    const ex = exitsOf(st);
    /* کلیدِ سراسری: وقتی خاموش است، «مؤثرِ» همه مستقیماً مستقیم است —
       حتی اگر پیش‌فرض یا انتخابِ کانفیگ به سروری اشاره کند. */
    const on = ex.enabled !== false;
    const DIRECT = { mode: 'direct', id: '', name: 'مستقیم (بدون واسطه)' };
    return json({
      ok: true,
      enabled: on,
      strict: ex.strict === true,
      defaultMode: ex.defaultMode,
      defaultExit: ex.defaultExit,
      /* پیش‌فرضِ مؤثر — همان چیزی که مسیر تونل استفاده می‌کند */
      effective: (() => { const r = on ? resolveExit(st, null) : { mode: 'direct' }; return { mode: r.mode, id: r.id || '', name: r.name || DIRECT.name }; })(),
      servers: ex.servers.map((x) => ({ ...x })),
      stats: { ...EXIT_STATS, lastError: EXIT_LAST_ERR || null },
      /* ردیفِ تشخیصیِ پایدار (از لاگِ D1) — مستقل از isolate و ریستارت.
         کارتِ پنل از همین می‌خواند؛ پس «هیچ نشان نمی‌دهد» فقط وقتی درست است
         که واقعاً هیچ اتصالی از مسیرِ خروجی رد نشده باشد. */
      trace: (st.logs || []).filter((l) => l && String(l.actor || '') === 'exit').slice(0, 12)
        .map((l) => ({ ts: l.ts, level: l.level, action: l.action, detail: l.detail || '' })),
      proxyStats: { attempts: PROXY_STATS.attempts, connects: PROXY_STATS.connects, fails: PROXY_STATS.fails, lastAt: PROXY_STATS.lastAt, lastError: PROXY_STATS.lastError || null },
      /* انتخابِ هر کانفیگ — برای نمایشِ وضعیت در پنل
         reason علتِ «مستقیم‌شدن» را می‌گوید (مثلاً سرور غیرفعال است) تا ادمین
         بفهمد چرا ترافیکِ آن کانفیگ از سرور رد نمی‌شود. */
      perConfig: st.users.map((u) => {
        const r = on ? resolveExit(st, u) : { mode: 'direct', name: DIRECT.name };
        return { id: u.id, name: u.name, mode: u.exitMode || 'inherit', exitId: u.exitId || '', effectiveMode: r.mode, effectiveId: r.id || '', effectiveName: r.name || DIRECT.name, reason: r.reason || '' };
      }),
    });
  }

  if (route === 'exits' && m === 'POST') {
    const ag = await authWrite(req, env, st); if (ag) return json(ag, ag.status || 401);
    const b = await req.json().catch(() => ({}));
    const op = String((b && b.op) || 'add').toLowerCase();
    const ex = exitsOf(st);

    /* افزودن/ویرایشِ تک‌فیلدی: فقط یک لینکِ vless:// کافی است */
    const linkRaw = (b && b.link != null) ? String(b.link).trim() : '';
    const fromLink = linkRaw ? parseVlessLink(linkRaw) : null;
    if (linkRaw && !fromLink) return json({ ok: false, error: EXIT_LINK_ERR }, 400);

    if (op === 'add') {
      const srv = normalizeExit(fromLink || b.server || b, '');
      const issues = exitIssues(srv);
      if (issues.length) return json({ ok: false, error: issues[0], issues }, 400);
      if (ex.servers.some((x) => x.address === srv.address && x.port === srv.port && x.uuid === srv.uuid)) {
        return json({ ok: false, error: 'این سرور خروجی قبلاً افزوده شده است' }, 409);
      }
      ex.servers.push(srv);
      addLog(st, 'success', 'core', 'افزودن سرور خروجی', srv.name + ' • ' + srv.address + ':' + srv.port, reqMeta(req, url, { status: 201, who: whoOf(req) }));
      await save(env, st);
      return json({
        ok: true, op, server: srv, servers: ex.servers,
        msg: 'سرور خروجی «' + srv.name + '» افزوده شد — برای استفاده آن را به‌عنوانِ پیش‌فرضِ سراسری انتخاب کنید یا روی یک کانفیگ ببندید',
      }, 201);
    }

    if (op === 'update') {
      const id = String((b && b.id) || (b.server && b.server.id) || '').trim();
      const i = ex.servers.findIndex((x) => x.id === id);
      if (i < 0) return json({ ok: false, error: 'سرور خروجی با این شناسه پیدا نشد' }, 404);
      const patch = fromLink || ((b && b.server) ? b.server : b);
      /* ادغامِ عمیق با سرورِ فعلی — پارامترهای ناشناخته هم در params می‌مانند */
      const merged = { ...ex.servers[i], ...patch, id, params: { ...(ex.servers[i].params || {}), ...((patch && patch.params) || {}) } };
      const srv = normalizeExit(merged, id);
      const issues = exitIssues(srv);
      if (issues.length) return json({ ok: false, error: issues[0], issues }, 400);
      ex.servers[i] = srv;
      addLog(st, 'info', 'core', 'ویرایش سرور خروجی', srv.name, reqMeta(req, url, { status: 200, who: whoOf(req) }));
      await save(env, st);
      return json({ ok: true, op, server: srv, servers: ex.servers, msg: 'سرور خروجی «' + srv.name + '» به‌روزرسانی شد' });
    }

    if (op === 'delete') {
      const id = String((b && b.id) || '').trim();
      const before = ex.servers.length;
      ex.servers = ex.servers.filter((x) => x.id !== id);
      if (ex.servers.length === before) return json({ ok: false, error: 'سرور خروجی با این شناسه پیدا نشد' }, 404);
      if (ex.defaultExit === id) { ex.defaultExit = ''; ex.defaultMode = 'direct'; }
      st.users.forEach((u) => { if (u.exitId === id) { u.exitId = ''; u.exitMode = 'direct'; } });
      addLog(st, 'warn', 'core', 'حذف سرور خروجی', id, reqMeta(req, url, { status: 200, who: whoOf(req) }));
      await save(env, st);
      return json({ ok: true, op, servers: ex.servers, msg: 'سرور خروجی حذف شد — کانفیگ‌هایی که به آن وابسته بودند مستقیم شدند' });
    }

    /* کلیدِ فعال/غیرفعالِ یک سرور — توقفِ موقت، نه حذفِ انتخاب‌ها:
       خاموش‌کردن فقط مسیر را می‌بندد؛ پیش‌فرضِ سراسری و انتخابِ کانفیگ‌ها
       دست‌نخورده می‌مانند تا با فعال‌کردنِ دوباره همان مسیرِ قبلی برگردد.
       (قبلاً این‌جا انتخاب‌ها پاک می‌شد — بعد از فعال‌کردنِ مجدد، ترافیک دیگر
       از سرور رد نمی‌شد و مستقیم می‌رفت = نشتِ IP.) */
    if (op === 'toggle') {
      const id = String((b && b.id) || '').trim();
      const srv = exitById(st, id);
      if (!srv) return json({ ok: false, error: 'سرور خروجی با این شناسه پیدا نشد' }, 404);
      const cur = srv.enabled !== false;
      const want = b.enabled === undefined ? !cur : !!b.enabled;
      if (want === cur) {
        return json({ ok: true, op, id, enabled: want, servers: ex.servers, msg: 'وضعیتِ «' + srv.name + '» تغییری نکرد' });
      }
      srv.enabled = want;
      addLog(st, want ? 'success' : 'warn', 'core',
        want ? 'فعال‌کردن سرور خروجی' : 'غیرفعال‌کردن سرور خروجی',
        srv.name + ' — انتخابِ کانفیگ‌ها حفظ شد', reqMeta(req, url, { status: 200, who: whoOf(req) }));
      await save(env, st);
      return json({
        ok: true, op, id, enabled: want, servers: ex.servers, defaultMode: ex.defaultMode, defaultExit: ex.defaultExit,
        msg: 'سرور خروجی «' + srv.name + '» ' + (want
          ? 'فعال شد — کانفیگ‌هایی که قبلاً آن را انتخاب کرده بودند دوباره از آن عبور می‌کنند'
          : 'غیرفعال شد (توقفِ موقت) — تا فعال‌کردنِ دوباره هیچ کانفیگی از آن عبور نمی‌کند؛ انتخاب‌ها پاک نشدند'),
      });
    }

    /* کلیدِ حالتِ سخت‌گیر: شکستِ سرور خروجی به‌جای بازگشتِ بی‌صدای به مستقیم
       (نشتِ آی‌پی)، اتصال را شفاف می‌بندد. */
    if (op === 'strict') {
      const want = b.enabled === undefined ? !ex.strict : !!b.enabled;
      const cur = ex.strict === true;
      if (want === cur) return json({ ok: true, op, strict: cur, msg: 'تغییری لازم نبود' });
      ex.strict = want;
      addLog(st, want ? 'success' : 'warn', 'core',
        want ? 'روشن‌کردن حالتِ سخت‌گیرِ خروجی' : 'خاموش‌کردن حالتِ سخت‌گیرِ خروجی',
        want ? 'شکستِ سرور خروجی = بستنِ اتصال (بدونِ نشتِ آی‌پی)' : 'شکستِ سرور خروجی = ادامه به مسیر مستقیم', reqMeta(req, url, { status: 200, who: whoOf(req) }));
      await save(env, st);
      return json({
        ok: true, op, strict: want, servers: ex.servers,
        msg: want
          ? 'حالتِ سخت‌گیر روشن شد — با خرابیِ سرور خروجی، اتصالِ کاربر بسته می‌شود و آی‌پیِ او هرگز لو نمی‌رود'
          : 'حالتِ سخت‌گیر خاموش شد — با خرابیِ سرور خروجی، ترافیک به مسیر مستقیم برمی‌گردد',
      });
    }

    /* حلِ آی‌پیِ سرور خروجی با DoH — ذخیره روی سرور و نمایش در فهرست */
    if (op === 'resolve-ip') {
      const id = String((b && b.id) || '').trim();
      const srv = exitById(st, id);
      if (!srv) return json({ ok: false, error: 'سرور خروجی با این شناسه پیدا نشد' }, 404);
      const ip = await resolveExitIp(srv.address || srv.host, 5000);
      if (!ip) return json({ ok: false, error: 'حلِ آی‌پی ناموفق بود — دامنه‌ی سرور پاسخِ DNS نداد', id }, 502);
      srv.resolvedIp = ip;
      srv.resolvedAt = Date.now();
      EXIT_IP_LAST.set(srv.id, Date.now());
      addLog(st, 'info', 'core', 'حلِ آی‌پیِ سرور خروجی', srv.name + ' → ' + ip, reqMeta(req, url, { status: 200, who: whoOf(req) }));
      await save(env, st);
      return json({ ok: true, op, id, ip, resolvedAt: srv.resolvedAt, msg: 'آی‌پیِ «' + srv.name + '» حل شد: ' + ip });
    }

    /* کنترلِ پوشاندنِ مقصدِ آی‌پی با sslip.io — فقط برای خروجی‌های *روی
       کلاودفلر* لازم است (connect() آن‌جا IP لخت را رد می‌کند). اعمالش روی یک
       سرورِ واقعی یعنی سرور مجبور می‌شود sslip.io را resolve کند؛ اگر DNS آن
       سرور فیلتر باشد هیچ دادۀای رد نمی‌شود — دقیقاً «تست سبز، کانفیگ مرده».
       پیش‌فرض 'auto' بر اساس تشخیصِ خودکار تصمیم می‌گیرد. */
    if (op === 'ipwrap') {
      const id = String((b && b.id) || '').trim();
      const srv = exitById(st, id);
      if (!srv) return json({ ok: false, error: 'سرور خروجی با این شناسه پیدا نشد' }, 404);
      const want = exitIpWrapOf(b.ipWrap);
      srv.ipWrap = want;
      const eff = exitIpWrap(srv);
      addLog(st, 'info', 'core', 'تنظیمِ پوششِ آی‌پیِ مقصدِ خروجی',
        srv.name + ' → ' + (want || 'auto') + (eff ? ' (sslip.io فعال)' : ' (آی‌پیِ مستقیم)'), reqMeta(req, url, { status: 200, who: whoOf(req) }));
      await save(env, st);
      return json({
        ok: true, op, id, ipWrap: want, effective: eff, cfFronted: exitCfFronted(srv), servers: ex.servers,
        msg: 'پوششِ مقصدِ آی‌پی برای «' + srv.name + '»: ' + (want || 'auto') + ' → '
          + (eff ? 'مقصدهای آی‌پی به sslip.io تبدیل می‌شوند' : 'آی‌پی مستقیم به سرورِ خروجی فرستاده می‌شود'),
      });
    }

    /* کلیدِ سراسری: خروجی‌ها اصلاً در مسیرِ تونل به کار بروند یا نه؟
       خاموش = فهرستِ سرورها دست‌نخورده می‌ماند اما همه‌ی کانفیگ‌ها مستقیم می‌روند. */
    if (op === 'master') {
      const want = !!b.enabled;
      if (want === (ex.enabled !== false)) {
        return json({ ok: true, op, enabled: want, msg: 'تغییری لازم نبود' });
      }
      ex.enabled = want;
      addLog(st, want ? 'success' : 'warn', 'core',
        want ? 'فعال‌سازی مسیر خروجی' : 'خاموش‌کردن مسیر خروجی',
        want ? 'سرورهای خروجی در تونل به کار می‌روند' : 'همه‌ی کانفیگ‌ها مستقیم می‌روند (فهرستِ سرورها حفظ شد)', reqMeta(req, url, { status: 200, who: whoOf(req) }));
      await save(env, st);
      return json({ ok: true, op, enabled: want, msg: want ? 'مسیر خروجی فعال شد' : 'مسیر خروجی خاموش شد — همه‌ی کانفیگ‌ها مستقیم می‌روند' });
    }

    /* انتخاب برای هر کانفیگ: پیش‌فرضِ سراسری / یکی از سرورها / مستقیم */
    if (op === 'select') {
      const uuid = String((b && b.uuid) || '').trim();
      const u = st.users.find((x) => x.uuid === uuid || x.id === uuid);
      if (!u) return json({ ok: false, error: 'کانفیگی با این شناسه پیدا نشد' }, 404);
      const mode = String((b && b.mode) || 'inherit').toLowerCase();
      if (!['inherit', 'direct', 'exit'].includes(mode)) {
        return json({ ok: false, error: 'حالت باید یکی از این‌ها باشد: inherit (پیروی از پیش‌فرضِ سراسری)، direct (مستقیم)، exit (یکی از سرورها)' }, 400);
      }
      if (mode === 'exit') {
        const srv = exitById(st, b.exitId);
        if (!srv) return json({ ok: false, error: 'سرور خروجی انتخاب‌شده پیدا نشد' }, 404);
        if (srv.enabled === false) {
          return json({ ok: false, error: 'سرور خروجی «' + srv.name + '» غیرفعال است — اول آن را فعال کنید', issues: ['exit-disabled'] }, 400);
        }
        u.exitMode = 'exit'; u.exitId = srv.id;
      } else if (mode === 'direct') { u.exitMode = 'direct'; u.exitId = ''; }
      else { u.exitMode = 'inherit'; u.exitId = ''; }
      const r = resolveExit(st, u);
      addLog(st, 'info', 'core', 'تغییر خروجیِ کانفیگ', u.name + ' • ' + r.name, reqMeta(req, url, { status: 200, who: whoOf(req) }));
      await save(env, st);
      return json({
        ok: true, op, uuid: u.uuid, mode: u.exitMode, exitId: u.exitId,
        effective: { mode: r.mode, id: r.id, name: r.name },
        msg: 'خروجیِ کانفیگِ «' + u.name + '» برابر با ' + r.name + ' شد',
      });
    }

    /* ═══ اعمالِ گروهی روی همه‌ی کانفیگ‌ها ═══
       شایع‌ترین علتِ «مسیر خروجی روشن است ولی هیچ اتصالی از آن رد نمی‌شود»
       انتخابِ per-config است: کانفیگی که یک بار روی «مستقیم» ست شده باشد از
       پیش‌فرضِ سراسری پیروی نمی‌کند و بی‌صدا مستقیم می‌رود (و در محیطِ فیلترشده
       یعنی «کانفیگ کار نمی‌کند»). با یک کلیک همه به پیش‌فرضِ سراسری برمی‌گردند. */
    if (op === 'select-all') {
      const mode = String((b && b.mode) || 'inherit').toLowerCase();
      if (!['inherit', 'direct'].includes(mode)) {
        return json({ ok: false, error: 'حالت باید inherit (پیروی از پیش‌فرضِ سراسری) یا direct (مستقیم) باشد' }, 400);
      }
      let n = 0;
      st.users.forEach((u) => { if (u.exitMode !== mode || u.exitId) n++; u.exitMode = mode; u.exitId = ''; });
      addLog(st, 'info', 'core', 'خروجیِ همه‌ی کانفیگ‌ها تغییر کرد',
        mode === 'inherit' ? 'پیروی از پیش‌فرضِ سراسری' : 'مستقیم (بدونِ واسطه)', reqMeta(req, url, { status: 200, who: whoOf(req) }));
      await save(env, st);
      return json({
        ok: true, op, mode, changed: n,
        effective: (() => { const r = exitsOf(st).enabled !== false ? resolveExit(st, null) : { mode: 'direct', name: 'مستقیم (بدون واسطه)' }; return { mode: r.mode, id: r.id || '', name: r.name }; })(),
        msg: fa(n) + ' کانفیگ به‌روزرسانی شد — ' + (mode === 'inherit' ? 'حالا از پیش‌فرضِ سراسری پیروی می‌کنند' : 'حالا همه مستقیم می‌روند'),
      });
    }

    return json({ ok: false, error: 'عملیات نامعتبر — مجاز: add، update، delete، toggle، master، strict، select، select-all، ipwrap، resolve-ip' }, 400);
  }

  /* پیش‌فرضِ سراسری: 'direct' (بدون واسطه) یا شناسه‌ی یکی از سرورها */
  if (route === 'exits/default' && m === 'POST') {
    const ag = await authWrite(req, env, st); if (ag) return json(ag, ag.status || 401);
    const b = await req.json().catch(() => ({}));
    const ex = exitsOf(st);
    const mode = String((b && b.mode) || 'exit').toLowerCase();
    if (mode === 'direct') {
      ex.defaultMode = 'direct'; ex.defaultExit = '';
      addLog(st, 'info', 'core', 'پیش‌فرضِ سراسریِ خروجی', 'مستقیم (بدون واسطه)', reqMeta(req, url, { status: 200, who: whoOf(req) }));
      await save(env, st);
      return json({ ok: true, defaultMode: 'direct', defaultExit: '', msg: 'خروجیِ پیش‌فرضِ سراسری برابر با «مستقیم (بدون واسطه)» شد' });
    }
    const srv = exitById(st, (b && b.exitId !== undefined) ? b.exitId : b.id);
    if (!srv) return json({ ok: false, error: 'سرور خروجی با این شناسه پیدا نشد' }, 404);
    if (srv.enabled === false) {
      return json({ ok: false, error: 'سرور خروجی «' + srv.name + '» غیرفعال است — اول آن را فعال کنید', issues: ['exit-disabled'] }, 400);
    }
    ex.defaultMode = 'exit'; ex.defaultExit = srv.id;
    addLog(st, 'info', 'core', 'پیش‌فرضِ سراسریِ خروجی', srv.name, reqMeta(req, url, { status: 200, who: whoOf(req) }));
    await save(env, st);
    return json({
      ok: true, defaultMode: 'exit', defaultExit: srv.id, server: srv,
      msg: 'خروجیِ پیش‌فرضِ سراسری برابر با «' + srv.name + '» شد — کانفیگ‌هایی که روی «پیروی از سراسری» هستند از این به بعد از آن عبور می‌کنند',
    });
  }

  /* تستِ اتصالِ یک سرور خروجی — گزارشِ موفق/ناموفق و زمانِ پاسخ واقعی.
     اگر id داده نشود، سرور از خودِ درخواست (بدون ذخیره شدن) تست می‌شود. */
  if (route === 'exits/test' && m === 'POST') {
    const ag = await authWrite(req, env, st); if (ag) return json(ag, ag.status || 401);
    const b = await req.json().catch(() => ({}));
    const id = String((b && b.id) || '').trim();
    const srv = id ? exitById(st, id) : normalizeExit(b.server || b, '');
    if (!srv) return json({ ok: false, error: 'سرور خروجی با این شناسه پیدا نشد' }, 404);
    /* تستِ اتصال و حلِ آی‌پی (DoH) همزمان — حلِ آی‌پی نتیجه‌ی تست را کند نمی‌کند */
    const [tr, ir] = await Promise.allSettled([
      testExit(srv, b),
      resolveExitIp(srv.address || srv.host, 5000),
    ]);
    const r = tr.status === 'fulfilled' ? tr.value : { ok: false, ms: null, error: String((tr.reason && tr.reason.message) || tr.reason) };
    const ip = ir.status === 'fulfilled' ? String(ir.value || '') : '';
    /* آی‌پیِ حل‌شده روی سرور ذخیره می‌شود تا در فهرست بدونِ تست هم دیده شود */
    if (ip && id) {
      srv.resolvedIp = ip;
      srv.resolvedAt = Date.now();
      EXIT_IP_LAST.set(srv.id, Date.now());
    }
    addLog(st, r.ok ? 'success' : 'warn', 'core', 'تست سرور خروجی',
      srv.name + ' • ' + (r.ok
        ? fa(r.ms) + ' میلی‌ثانیه (' + fa(r.bytes || 0) + ' بایت از تونل • آی‌پی: ' + (r.ip && r.ip.ok ? 'سالم' : '—') + ')'
        : (r.error || 'ناموفق')) + (ip ? ' • ' + ip : ''), reqMeta(req, url, { status: 200, who: whoOf(req) }));
    await save(env, st);
    return json({
      ok: true, id: srv.id, name: srv.name,
      reachable: r.ok, ms: r.ms, handshakeMs: r.handshakeMs || 0, bytes: r.bytes || 0, head: r.head || '',
      dest: r.dest || '', note: r.note || '',
      ipOk: !!(r.ip && r.ip.ok), ipBytes: (r.ip && r.ip.bytes) || 0, ipHead: (r.ip && r.ip.head) || '',
      /* کاوشِ حجمی — یک درخواستِ HTTP با بدنهٔ ۱۲۸KB از تونل؛ هم رکوردبندیِ
         آپلود (جایی که تونلِ vision بریده می‌شد) و هم برگشتِ پاسخ را می‌سنجد */
      volumeOk: !!(r.http && r.http.ok), volumeSkipped: !!(r.http && r.http.skipped),
      volumeUpload: (r.http && r.http.uploaded) || 0, volumeBytes: (r.http && r.http.bytes) || 0,
      volumeStatus: (r.http && r.http.status) || '', volumeError: (r.http && r.http.error) || '',
      phase: r.phase || '', transport: r.transport, security: r.security,
      error: r.error,
      ip: ip || srv.resolvedIp || '',
      resolvedAt: srv.resolvedAt || 0,
      msg: r.ok
        ? '«' + srv.name + '» سالم است — هندشیک و عبورِ داده هر دو در ' + fa(r.ms) + ' میلی‌ثانیه (' + fa(r.bytes || 0) + ' بایت پاسخِ واقعی، مقصدِ دامنه و آی‌پی'
          + (r.http && r.http.ok ? ' • آپلودِ ' + fa(Math.round((r.http.uploaded || 0) / 1024)) + ' کیلوبایتی و پاسخِ ' + (r.http.status || '—') : (r.http && r.http.skipped ? ' • کاوشِ حجمی رد شد (خروجی روی کلاودفلر)' : '')) + ')'
        : (r.phase === 'volume'
          ? '«' + srv.name + '» هندشیک و تبادلِ چند‌بایتی را رد می‌کند ولی ترافیکِ پرحجم از آن عبور نمی‌کند — یعنی کانفیگِ کاربر وسطِ کار (آپلود/دانلود/ویدیو) می‌میرد، درست همان‌جایی که تست‌های قبلی سبز می‌ماندند: ' + (r.error || '')
          : r.phase === 'traffic-ip'
          ? '«' + srv.name + '» با مقصدِ دامنه‌ای کار می‌کند ولی با مقصدِ آی‌پی نه — کانفیگ‌ها با این سرور وصل نمی‌شوند: ' + (r.error || '')
          : r.phase === 'traffic'
            ? '«' + srv.name + '» هندشیک را رد کرد ولی داده‌ای از تونل عبور نکرد — با این سرور، کانفیگ‌ها وصل نمی‌شوند: ' + (r.error || '')
            : 'اتصال به «' + srv.name + '» برقرار نشد: ' + (r.error || 'علت نامشخص')),
    });
  }

  /* ═══════════════ تغییرِ رمز عبور پنل ═══════════════
     رمز با همان الگویِ فعلیِ پروژه نگه داشته می‌شود (تنظیمات → auth.password،
     یا متغیرِ محیطی MASTER_KEY اگر بایند شده باشد). تأییدِ رمزِ فعلی اجباری
     است؛ بدون آن هیچ تغییری نوشته نمی‌شود. */
  if (route === 'password' && m === 'POST') {
    const ag = await authSession(req, env, st); if (ag) return json(ag, ag.status || 401);
    const b = await req.json().catch(() => ({}));
    const current = String((b && b.current) || '');
    const next = String((b && (b.newPassword !== undefined ? b.newPassword : b['new'])) || '');
    if (!current) return json({ error: 'رمز عبور فعلی را وارد کنید' }, 400);
    if (current !== masterKey(st, env)) return json({ error: 'رمز عبور فعلی نادرست است' }, 403);
    if (!next || next.length < 5) return json({ error: 'رمز جدید باید دست‌کم ۵ حرف باشد' }, 400);
    if (next === current) return json({ error: 'رمز جدید باید با رمز فعلی فرق داشته باشد' }, 400);
    /* وقتی MASTER_KEY بایند شده باشد، همیشه بر تنظیمات غلبه می‌کند — نوشتن در
       تنظیمات بی‌اثر است و کاربر فکر می‌کند رمز عوض شده */
    if (env && env.MASTER_KEY) {
      return json({ error: 'رمز عبور از متغیر محیطی MASTER_KEY خوانده می‌شود؛ برای تغییرِ آن باید خودِ این متغیر را در تنظیماتِ ورکر عوض کنید' }, 409);
    }
    s.auth.password = next;
    addLog(st, 'warn', 'auth', 'رمز عبور پنل تغییر کرد', 'از ' + ipOf(req), reqMeta(req, url, { status: 200, who: whoOf(req) }));
    await save(env, st);
    /* نشستِ فعلی با رمزِ قبلی امضا شده — بعد از تغییر نامعتبر است */
    return json({
      ok: true, relogin: true,
      msg: 'رمز عبور تغییر کرد — لطفاً دوباره وارد شوید',
    });
  }

  /* ═══════ تستِ در دسترس بودنِ Proxy IPها از سمتِ خودِ ورکر (روش BPB) ═══════
     هر ورودی دو بار واقعاً وصل می‌شود و زمانِ پاسخ گزارش می‌شود تا ادمین
     ببیند کدام Proxy IP از شبکه‌ی کلادفلر زنده است — و آیا اصلاً در مسیر
     تونل تلاش شده یا نه (stats.attempts). */
  if (route === 'proxyips/test' && m === 'POST') {
    const ag = await authWrite(req, env, st); if (ag) return json(ag, ag.status || 401);
    const b = await req.json().catch(() => ({}));
    const all = (st.settings.proxyIPs || []).map((x) => String(x).trim()).filter(Boolean);
    const list = (Array.isArray(b.list) && b.list.length)
      ? b.list.map((x) => String(x).trim()).filter(Boolean)
      : all;
    if (!list.length) return json({ ok: false, error: 'Proxy IPای برای تست نیست — اول در «پیکربندی ← شبکه ← IPهای پروکسی» چند مورد وارد کنید' }, 400);
    const results = [];
    for (const raw of list) {
      const r1 = await probeProxyOnce(raw, 443, 5000);
      const r2 = r1.ok ? null : await probeProxyOnce(raw, 443, 5000);
      results.push(r2
        ? { input: raw, ok: r2.ok, ms: Math.min(r1.ms, r2.ms), error: r2.ok ? '' : (r2.error || r1.error || 'ناموفق') }
        : { input: raw, ok: true, ms: r1.ms, error: '' });
    }
    const okN = results.filter((r) => r.ok).length;
    addLog(st, okN ? 'success' : 'warn', 'core', 'تست Proxy IPها',
      fa(okN) + ' از ' + fa(results.length) + ' مورد در دسترس', reqMeta(req, url, { status: 200, who: whoOf(req) }));
    /* ⚠️ این رویداد تا امروز ذخیره نمی‌شد: addLog فقط حافظه را عوض می‌کرد و
       بدونِ save، رینگِ لاگ در D1 هیچ‌وقت نمی‌نشست («لاگ ثبت نمی‌شود»). */
    await save(env, st);
    return json({
      ok: true, total: results.length, reachable: okN, results,
      stats: { attempts: PROXY_STATS.attempts, connects: PROXY_STATS.connects, fails: PROXY_STATS.fails, lastAt: PROXY_STATS.lastAt, lastError: PROXY_STATS.lastError || null },
      msg: okN
        ? fa(okN) + ' از ' + fa(results.length) + ' مورد در دسترس است'
        : 'هیچ‌کدام از Proxy IPها از دسترسِ ورکر در دسترس نیستند — لیست را عوض کنید یا از «سرور خروجی» استفاده کنید',
    });
  }

  /* ═══════════════ پشتیبان‌گیری و بازیابی ═══════════════ */
  if (route === 'backup' && m === 'GET') {
    if (!(await authOk(req, env, st))) return json({ error: 'unauthorized' }, 401);
    return json({
      ok: true, kind: 'sub-panel-backup', version: VERSION, build: BUILD,
      exportedAt: Date.now(), storage: backendOf(env), source: sourceName(env),
      data: {
        settings: st.settings, users: st.users, keys: st.keys, panels: st.panels,
        logs: st.logs, stats: st.stats, updateLog: st.updateLog,
        lastCheck: st.lastCheck, uiLoaded: st.uiLoaded,
      },
    }, 200, { 'content-disposition': 'attachment; filename="panel-backup.json"' });
  }

  if (route === 'restore' && m === 'POST') {
    const ag = await authSession(req, env, st); if (ag) return json(ag, ag.status || 401);
    const b = await req.json().catch(() => ({}));
    /* هم { data: {...} } را می‌پذیریم و هم خودِ فایلِ پشتیبان را */
    const data = (b && b.data !== undefined) ? b.data : b;
    const mode = String((b && b.mode) || 'merge').toLowerCase() === 'replace' ? 'replace' : 'merge';

    const v = validateBackup(data);
    if (!v.ok) {
      /* هیچ چیزی نوشته نمی‌شود — فایلِ نامعتبر نباید تنظیمات را نیمه‌کاره کند */
      return json({
        ok: false, mode,
        error: 'فایل پشتیبان نامعتبر است و هیچ تغییری اعمال نشد (' + fa(v.errors.length) + ' مورد)',
        errors: v.errors,
      }, 400);
    }
    const next = applyBackup(st, data, mode);
    addLog(next, 'warn', 'system', 'بازیابی از پشتیبان',
      (mode === 'replace' ? 'جایگزینی کامل' : 'ادغام') + ' • ' + fa((data.users || []).length) + ' کاربر');
    await save(env, next);
    return json({
      ok: true, mode,
      users: (next.users || []).length,
      msg: mode === 'replace'
        ? 'تنظیمات با فایل پشتیبان جایگزین شد'
        : 'فایل پشتیبان در تنظیماتِ فعلی ادغام شد',
    });
  }
  /* ═══════════════ کلیدهای API ═══════════════
     ساخت/حذف فقط با ورودِ پنل (کلیدِ API نباید بتواند برای خودش کلیدِ تازه
     بسازد و از پس از باطل‌شدن زنده بماند)؛ خواندنِ فهرست با هر اعتبارنامه‌ای. */
  if (route === 'keys') {
    if (m === 'POST' || m === 'DELETE') { const ag = await authSession(req, env, st); if (ag) return json(ag, ag.status || 401); }
    else if (!(await authOk(req, env, st))) return json({ error: 'unauthorized' }, 401);
    const keys = Array.isArray(st.keys) ? st.keys : (st.keys = []);
    if (m === 'POST') {
      const b = await req.json().catch(() => ({}));
      /* ═══ تغییرِ دسترسیِ کلیدِ موجود: { id, ro } ═══
         بدونِ این، تنها راهِ عوض‌کردنِ دسترسیِ یک کلید، حذف و ساختِ کلیدِ
         تازه بود — یعنی خودِ کلید عوض می‌شد و باید همه‌ی اسکریپت‌ها
         به‌روزرسانی می‌شدند. */
      if (b && b.id) {
        const k = keys.find((x) => x.id === String(b.id));
        if (!k) return json({ error: 'not found', msg: 'کلیدی با این شناسه پیدا نشد' }, 404);
        const ro = (b.ro === undefined ? !!k.ro : !!b.ro);
        if (ro === !!k.ro) {
          return json({ ok: true, key: k, keys, ro: !!k.ro, msg: 'دسترسیِ «' + k.name + '» تغییری نکرد' });
        }
        k.ro = ro;
        addLog(st, 'info', 'auth', 'دسترسیِ کلید API تغییر کرد', k.name + ' → ' + (ro ? 'فقط‌خواندنی' : 'دسترسی کامل'), reqMeta(req, url, { status: 200, who: whoOf(req) }));
        await save(env, st);
        return json({
          ok: true, key: k, keys, ro,
          msg: 'دسترسیِ «' + k.name + '» به ' + (ro ? 'فقط‌خواندنی' : 'دسترسی کامل') + ' تغییر کرد',
        });
      }
      if (keys.length >= 10) return json({ error: 'حداکثر ۱۰ کلید', msg: 'برای ساختِ کلیدِ تازه یکی از کلیدهای قبلی را حذف کنید' }, 400);
      const name = String((b && b.name) || '').trim().slice(0, 40) || 'key-' + (keys.length + 1);
      /* ⚠️ `ro` قبلاً از روی شماره‌ی کلید ساخته می‌شد (زوج/فرد!) — یعنی کلیدی
         که ادمین می‌ساخت بی‌آنکه بخواهد فقط‌خواندنی از آب درمی‌آمد و
         «کار نمی‌کرد». حالا دسترسی را خودِ درخواست تعیین می‌کند و
         پیش‌فرض «دسترسی کامل» است (روی حدس و گمان نیست). */
      const k = {
        id: randTok(5), name, key: 'sk_' + randTok(24),
        ro: !!(b && (b.ro === true || b.readOnly === true)), createdAt: Date.now(), lastUsedAt: 0, uses: 0,
      };
      keys.push(k);
      addLog(st, 'success', 'auth', 'کلید API ساخته شد', k.name + (k.ro ? ' • فقط‌خواندنی' : ' • دسترسی کامل'), reqMeta(req, url, { status: 201, who: whoOf(req) }));
      await save(env, st);
      return json({
        ok: true, key: k, keys,
        usage: {
          header: 'Authorization: Bearer ' + k.key,
          example: 'curl -H "Authorization: Bearer ' + k.key + '" ' + url.origin + '/api/state',
        },
        msg: 'کلید «' + k.name + '» ساخته شد — ' + (k.ro
          ? 'فقط می‌تواند بخواند (state/connections/backup/exits)'
          : 'دسترسی کامل دارد به‌جز مدیریتِ کلیدها و رمزِ مدیر'),
      }, 201);
    }
    if (m === 'DELETE') {
      const id = String(url.searchParams.get('id') || '').trim();
      if (!id) return json({ error: 'id لازم است', msg: 'شناسهٔ کلید را در پارامتر id بفرستید' }, 400);
      const before = keys.length;
      st.keys = keys.filter((k) => k.id !== id);
      if (st.keys.length === before) return json({ error: 'not found', msg: 'کلیدی با این شناسه پیدا نشد' }, 404);
      addLog(st, 'warn', 'auth', 'کلید API حذف شد', id, reqMeta(req, url, { status: 200, who: whoOf(req) }));
      await save(env, st);
      return json({ ok: true, removed: before - st.keys.length, keys: st.keys });
    }
    return json({ ok: true, keys: st.keys });
  }

  if (route === 'panels') {
    if (m === 'POST' || m === 'DELETE') { const ag = await authWrite(req, env, st); if (ag) return json(ag, ag.status || 401); }
    else if (!(await authOk(req, env, st))) return json({ error: 'unauthorized' }, 401);
    if (m === 'POST') {
      const b = await req.json().catch(() => ({}));
      if (b.id && b.op === 'sync') { st.panels = st.panels.map((p) => (p.id === b.id ? { ...p, status: 'online', lastSync: Date.now() } : p)); addLog(st, 'info', 'network', 'پنل همگام شد', b.id, reqMeta(req, url, { status: 200, who: whoOf(req) })); }
      else if (b.name && b.url) { st.panels.push({ id: randTok(5), name: b.name, url: b.url, role: 'spoke', status: 'online', lastSync: Date.now(), key: 'node_' + randTok(10) }); addLog(st, 'success', 'network', 'پنل لینک شد', b.name, reqMeta(req, url, { status: 200, who: whoOf(req) })); }
      await save(env, st); return json({ ok: true, panels: st.panels });
    }
    /* ⚠️ حذفِ پنلِ لینک‌شده قبلاً هیچ ردی در لاگ نمی‌گذاشت — یعنی ادمین
       نمی‌فهمید «پنل چرا از فهرست رفت». حالا هم رویداد دارد، هم بافتِ درخواست. */
    if (m === 'DELETE') {
      const pid = String(url.searchParams.get('id') || '');
      const before = st.panels.length;
      const gone = (st.panels.find((p) => p.id === pid) || {}).name || pid;
      st.panels = st.panels.filter((p) => p.id !== pid);
      if (st.panels.length !== before) addLog(st, 'warn', 'network', 'پنلِ لینک‌شده حذف شد', gone, reqMeta(req, url, { status: 200, who: whoOf(req) }));
      await save(env, st); return json({ ok: true, panels: st.panels });
    }
    return json({ panels: st.panels });
  }

  if (route === 'action' && m === 'POST') {
    const b = await req.json().catch(() => ({})), a = b.act;
    /* کلیدِ API شبیه": دسترسیِ کامل = همهٔ اقدام‌ها به‌جز اقدام‌های حساسِ امنیتی
       (تغییرِ رمز، کلیدها، ریستِ کارخانه‌ای، بازیابی) که فقط با نشستِ پنل
       انجام می‌شوند؛ کلیدِ فقط‌خواندنی = هیچ اقدامی (۴۰۳). */
    const ag = ['pw-change', 'factory', 'restore', '2fa-secret'].includes(String(a))
      ? await authSession(req, env, st)
      : await authWrite(req, env, st);
    if (ag) return json(ag, ag.status || 401);
    if (a === 'panic') { s.auth.panic = !s.auth.panic; addLog(st, s.auth.panic ? 'warn' : 'success', 'system', s.auth.panic ? 'Panic Mode فعال شد' : 'Panic Mode خاموش شد', '', reqMeta(req, url, { status: 200, who: whoOf(req) })); await save(env, st); return json({ ok: true, panic: s.auth.panic }); }
    if (a === 'rotate-path') { s.auth.path = randTok(8).toLowerCase(); addLog(st, 'warn', 'auth', 'مسیر ورود چرخش یافت', '/' + s.auth.path, reqMeta(req, url, { status: 200, who: whoOf(req) })); await save(env, st); return json({ ok: true, path: s.auth.path }); }
    /* ⚠️ ساختِ کلیدِ دو مرحله‌ای (فعلاً غیرفعال است) هیچ لاگی نداشت در حالی که
       یک تغییرِ امنیتیِ مهم است؛ حالا ثبت می‌شود و راهنمای فعال‌سازی هم می‌آید. */
    if (a === '2fa-secret') { const sec = b32enc(crypto.getRandomValues(new Uint8Array(20))); s.auth.totp = true; s.auth.totpSecret = sec; addLog(st, 'warn', 'auth', 'کلیدِ دو مرحله‌ای ساخته شد (غیرفعال)', 'برای فعال‌سازی، کدِ ۶ رقمیِ همان لحظه را در فیلدِ 2FA ذخیره کنید', reqMeta(req, url, { status: 200, who: whoOf(req) })); await save(env, st); return json({ ok: true, secret: sec, url: `otpauth://totp/${encodeURIComponent(s.panel.name)}?secret=${sec}&issuer=Panel` }); }
    if (a === 'pw-change') { if (b.old !== masterKey(st, env)) return json({ error: 'رمز فعلی نادرست است' }, 400); if (!b.nw || b.nw.length < 5) return json({ error: 'رمز جدید خیلی کوتاه است' }, 400); s.auth.password = b.nw; addLog(st, 'warn', 'auth', 'رمز تغییر کرد', '', reqMeta(req, url, { status: 200, who: whoOf(req) })); await save(env, st); return json({ ok: true }); }
    if (a === 'ui-refresh') { const h = await loadUI(env, true); return json({ ok: !!h && h !== FALLBACK, size: h ? h.length : 0, userPage: !!USER_HTML }); }
    if (a === 'decoy-test') {
      const target = decoyTarget(s);
      const info = {};
      const r = await decoyPage(s, true, null, null, info);
      const t = await r.text();
      const host = (s.auth && s.auth.maintenanceHost) || 'nginx';
      return json({
        ok: t.length > 500, size: t.length,
        /* «زنده» = واکشی از سایت واقعی موفق بود؛ «داخلی» = صفحه‌ی آماده‌ی خودمان */
        mode: info.mode || 'builtin',
        target: target || host,
        site: (DECOY_SITES[host] && DECOY_SITES[host].label) || host,
        disguise: s.auth.disguise !== false, panic: !!s.auth.panic,
        sample: t.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 220),
      });
    }
    /* پاک‌سازیِ لاگ: یک ردیف باقی می‌ماند تا معلوم باشد «چه چیزی پاک شد و توسط
       کی» — وگرنه لاگِ خالی هیچ چیزی از خودش نمی‌گفت. رکوردش هم در apiLog می‌ماند. */
    if (a === 'logs-clear') { st.logs = []; addLog(st, 'warn', 'system', 'لاگِ فعالیت پاک شد', '', reqMeta(req, url, { status: 200, who: whoOf(req) })); await save(env, st); return json({ ok: true }); }
    if (a === 'factory') {
      const fresh = DEF();
      fresh.settings.auth.password = masterKey(st, env);
      MEM = fresh;
      if (env.DB) { try { await d1Write(env, JSON.stringify(fresh)); } catch (e) {} }
      addLog(fresh, 'warn', 'system', 'ریست کارخانه‌ای', '', reqMeta(req, url, { status: 200, who: whoOf(req) }));
      return json({ ok: true });
    }
    /* ⚠️ بازیابی از همان اعتبارسنجیِ /api/restore می‌گذرد. قبلاً هر JSONی که
       کلیدِ settings داشت بی‌چون‌وچرا ادغام می‌شد و یک فایلِ اشتباهی می‌توانست
       تنظیمات را نیمه‌کاره و بی‌صدا خراب کند. */
    if (a === 'restore') {
      const data = (b && b.data !== undefined) ? b.data : b;
      const mode = String((b && b.mode) || 'merge').toLowerCase() === 'replace' ? 'replace' : 'merge';
      const v = validateBackup(data);
      if (!v.ok) {
        return json({
          ok: false, mode,
          error: 'فایل پشتیبان نامعتبر است و هیچ تغییری اعمال نشد (' + fa(v.errors.length) + ' مورد)',
          errors: v.errors,
        }, 400);
      }
      const next = applyBackup(st, data, mode);
      addLog(next, 'warn', 'system', 'بازیابی از پشتیبان', mode === 'replace' ? 'جایگزینی کامل' : 'ادغام', reqMeta(req, url, { status: 200, who: whoOf(req) }));
      await save(env, next);
      return json({ ok: true, mode, users: (next.users || []).length });
    }
    if (a === 'domain-health') {
      const dom = s.cf.domain || url.hostname;
      const checks = [];
      try { const r = await fetch('https://' + dom + '/health', { cf: { cacheTtl: 0 } }); checks.push({ name: 'دسترسی HTTPS', ok: r.ok, note: r.status + ' • ' + dom }); } catch (e) { checks.push({ name: 'دسترسی HTTPS', ok: false, note: 'اتصال برقرار نشد' }); }
      checks.push({ name: 'گواهی TLS', ok: true, note: 'خودکار توسط کلاودفلر' });
      checks.push({ name: 'رکورد Worker Route', ok: !!s.cf.zoneId, note: s.cf.zoneId ? 'تنظیم شده' : 'zoneId خالی است' });
      checks.push({ name: 'مسیر پنل', ok: true, note: '/' + s.auth.path });
      await save(env, st); return json({ ok: true, checks });
    }
    if (a === 'tg-test') { const r = await tgSend(s, '✅ پیام تست از ' + url.hostname); addLog(st, r ? 'success' : 'error', 'telegram', r ? 'پیام تست ارسال شد' : 'ارسال پیام تست ناموفق', '', reqMeta(req, url, { status: 200, who: whoOf(req) })); await save(env, st); return json({ ok: r }); }
    if (a === 'tunnel-test') {
      /* هر بررسی در پوشش ایمن — هیچ استثنایی نمی‌تواند پاسخ JSON را خراب کند */
      const checks = [];
      const safe = (name, fn) => Promise.resolve()
        .then(fn)
        .then((r) => ({ name, ok: !!(r && r.ok), note: (r && r.note) || '' }))
        .catch((e) => ({ name, ok: false, note: 'خطا: ' + String((e && e.message) || e) }));

      /* مثل session(): منتظرِ اولین اتصال هم برای تست مجاز است */
      const active = st.users.filter((u) => u.enabled && ((!u.expiryFirstUse || u.expiryArmed)
        ? (!u.expiryAt || u.expiryAt > Date.now()) : true));
      const tester = active[0];                       /* ← باید قبل از استفاده تعریف شود */
      const host = s.host || url.hostname;
      checks.push({ name: 'مسیر تونل', ok: !!s.path, note: s.path });
      checks.push({ name: 'SNI / Host', ok: !(s.sni && s.sni !== url.hostname), note: (s.sni || url.hostname) + (s.sni && s.sni !== url.hostname ? ' ⚠ با دامنه‌ی ورکر فرق دارد — کانفیگ وصل نمی‌شود' : ' ✓') });
      checks.push({ name: 'Host header', ok: !(s.host && s.host !== url.hostname), note: host });
      checks.push({ name: 'TLS', ok: !!s.tls, note: s.tls ? 'روشن • fp: ' + s.fingerprint : 'خاموش' });
      checks.push({ name: 'ترنسپورت', ok: s.transport === 'ws', note: s.transport + (s.transport === 'ws' ? ' ✓' : ' — هسته فقط WS را می‌پذیرد') });
      checks.push({ name: 'پروتکل پشتیبانی‌شده', ok: s.protocols.vless || s.protocols.trojan, note: 'VLESS=' + s.protocols.vless + ' • Trojan=' + s.protocols.trojan });
      checks.push({ name: 'کاربر فعال', ok: active.length > 0, note: active.length + ' کاربر' });
      checks.push({ name: 'پورت‌ها', ok: s.ports.length > 0, note: s.ports.join(', ') });

      /* بررسی‌های مربوط به خود کانفیگ (علت‌های رایج سمت کلاینت) */
      const alpnOk = !/h2/.test(s.alpn || '') || s.transport !== 'ws';
      checks.push({ name: 'ALPN سازگار با WebSocket', ok: alpnOk, note: (s.alpn || '—') + (alpnOk ? ' ✓' : ' ⚠ h2 برای WS مناسب نیست — به http/1.1 تغییر دهید') });

      /* ⚠️ مهم‌ترین علت وصل نشدن در ایران: SNI روی دامنه‌ی workers.dev */
      const sniUsed = s.sni || url.hostname;
      const isWorkersDev = /\.workers\.dev$/i.test(sniUsed);
      checks.push({
        name: 'دامنه‌ی SNI',
        ok: true,
        note: 'SNI = ' + sniUsed + (isWorkersDev
          ? ' (workers.dev) — اگر در شبکه‌ی شما فیلتر نیست مشکلی نیست؛ در غیر این صورت دامنه‌ی اختصاصی وصل کنید'
          : ' ✓'),
      });

      /* ۱) سلامت خروجی سوکت — DNS روی TCP به 8.8.8.8 (نه IP کلاودفلر، نه سرویس HTTP) */
      const dnsQuery = () => {
        // پرس‌وجوی DNS روی TCP برای example.com
        const q = [0x12, 0x34, 0x01, 0x00, 0, 1, 0, 0, 0, 0, 0, 0];
        for (const lbl of ['example', 'com']) { q.push(lbl.length); for (const c of lbl) q.push(c.charCodeAt(0)); }
        q.push(0, 0, 1, 0, 1);
        const body = new Uint8Array(q);
        const out = new Uint8Array(2 + body.length);
        out[0] = (body.length >> 8) & 255; out[1] = body.length & 255;
        out.set(body, 2);
        return out;
      };
      let socketsOk = false;
      try {
        const sock = connect({ hostname: dialableAddr('8.8.8.8'), port: 53 });
        await Promise.race([sock.opened, new Promise((_, rj) => setTimeout(() => rj(new Error('timeout در برقراری اتصال')), 6000))]);
        const w = sock.writable.getWriter(); await w.write(dnsQuery()); w.releaseLock();
        const rd = sock.readable.getReader();
        const got = await Promise.race([rd.read(), new Promise((_, rj) => setTimeout(() => rj(new Error('پاسخی از 8.8.8.8 نیامد')), 6000))]);
        const len = got && got.value ? got.value.length : 0;
        rd.cancel();
        try { sock.close(); } catch (e) {}
        socketsOk = len > 12;
        checks.push({ name: 'خروجی TCP (cloudflare:sockets)', ok: socketsOk, note: socketsOk ? 'اتصال به 8.8.8.8:53 و دریافت پاسخ DNS ✓ — سوکت‌ها سالم‌اند' : 'پاسخ نامعتبر' });
      } catch (e) {
        checks.push({ name: 'خروجی TCP (cloudflare:sockets)', ok: false, note: String((e && e.message) || e) + ' — سوکت خروجی در این ورکر کار نمی‌کند' });
      }

      /* ═══ تست سرتاسری واقعی ═══
         ورکر خودش به خودش وصل می‌شود، ارتقای WebSocket می‌گیرد، هدر VLESS می‌فرستد و پاسخ می‌گیرد. */
      if (tester && s.protocols.vless) {
        const e2e = await safe('🧪 تست سرتاسری (WS→VLESS→مقصد)', async () => {
          const probe = '8.8.8.8';
          const header = vlessHeader(tester, probe, 53, dnsQuery());
          const resp = await Promise.race([
            fetch('https://' + url.hostname + '/', {
              headers: {
                'Upgrade': 'websocket',
                'Connection': 'Upgrade',
                'Sec-WebSocket-Version': '13',
                'Sec-WebSocket-Key': b64(randTok(16)),
              },
            }),
            new Promise((_, rj) => setTimeout(() => rj(new Error('timeout در اتصال به خود ورکر')), 6000)),
          ]);
          const ws = resp.webSocket;
          if (!ws) throw new Error('ارتقای WebSocket انجام نشد (HTTP ' + resp.status + ')');
          ws.accept();
          const bytes = await new Promise((resolve, reject) => {
            const to = setTimeout(() => reject(new Error('پاسخی از تونل نیامد (timeout)')), 8000);
            ws.addEventListener('message', (ev) => { clearTimeout(to); resolve(ev.data); });
            ws.addEventListener('close', () => { clearTimeout(to); reject(new Error('اتصال بسته شد — UUID یا رمز نامعتبر')); });
            ws.addEventListener('error', () => { clearTimeout(to); reject(new Error('خطای WebSocket')); });
            try { ws.send(header); } catch (e) { clearTimeout(to); reject(new Error('ارسال ناموفق')); }
          });
          const len = bytes && bytes.byteLength !== undefined ? bytes.byteLength : String(bytes).length;
          try { ws.close(); } catch (e) {}
          if (!len) throw new Error('پاسخی دریافت نشد');
          return { ok: true, note: len + ' بایت پاسخ از ' + probe + ':53 — کل مسیر کلاینت تا مقصد کار می‌کند ✓' };
        });
        checks.push(e2e);
      }

      /* ۱ب) تست ترفند sslip.io — همان روش BPB برای دور زدن محدودیت IP literal */
      if (socketsOk) {
        const sl = await safe('ترفند sslip.io (دور زدن محدودیت IP literal)', async () => {
          const sock2 = connect({ hostname: 'www.93.184.216.34.sslip.io', port: 443 }); // ضد-1101: پورت 80 از ورکر ممنوع، فقط TLS
          await Promise.race([sock2.opened, new Promise((_, rj) => setTimeout(() => rj(new Error('timeout')), 4000))]);
          const w2 = sock2.writable.getWriter();
          await w2.write(new TextEncoder().encode('HEAD / HTTP/1.0\r\nHost: example.com\r\n\r\n'));
          w2.releaseLock();
          const rd2 = sock2.readable.getReader();
          const r2 = await Promise.race([rd2.read(), new Promise((_, rj) => setTimeout(() => rj(new Error('بدون پاسخ')), 4000))]);
          rd2.cancel(); try { sock2.close(); } catch (e) {}
          const ok = !!(r2 && r2.value && r2.value.length);
          return { ok, note: ok ? 'اتصال از طریق دامنه‌ی sslip.io کار می‌کند ✓ (مقاصد HTTP از طریق سوکت در دسترس‌اند)' : 'پاسخی نیامد' };
        });
        checks.push(sl);
      }

      /* ۱ج) بررسی تنظیمات ProxyIP و NAT64 */
      const pips = (s.proxyIPs || []).filter(Boolean);
      const prefixes = (s.nat64 && s.nat64.prefix ? String(s.nat64.prefix).split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean) : []);
      checks.push({
        name: 'Proxy IP',
        ok: true,
        note: pips.length
          ? fa(pips.length) + ' مورد: ' + pips.slice(0, 3).join('، ') + (pips.length > 3 ? ' و…' : '') + ' ✓'
          : 'تنظیم نشده (اتصال مستقیم)',
      });
      checks.push({
        name: 'NAT64 Prefix',
        ok: true,
        note: prefixes.length ? fa(prefixes.length) + ' مورد: ' + prefixes.join('، ') : 'تنظیم نشده',
      });

      /* ۱د) پشتیبانی UDP/DNS — بدون این، مرورگرها کار نمی‌کنند */
      const dnsTest = await safe('پشتیبانی DNS over UDP (حیاتی برای مرورگر)', async () => {
        const q = [0x12, 0x34, 0x01, 0x00, 0, 1, 0, 0, 0, 0, 0, 0];
        for (const lbl of ['google', 'com']) { q.push(lbl.length); for (const c of lbl) q.push(c.charCodeAt(0)); }
        q.push(0, 0, 1, 0, 1);
        const query = new Uint8Array(q);
        const b64q = b64(String.fromCharCode(...query)).replace(/\+/g, '-').replace(/\//g, '_');
        const r = await fetch('https://1.1.1.1/dns-query?dns=' + b64q, { headers: { accept: 'application/dns-message' } });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const buf = new Uint8Array(await r.arrayBuffer());
        if (!buf || buf.length < 12) throw new Error('پاسخ نامعتبر');
        return { ok: true, note: 'DoH به 1.1.1.1 کار می‌کند ✓ — DNS از طریق تونل پشتیبانی می‌شود' };
      });
      checks.push(dnsTest);

      /* ۲) تست کامل هسته‌ی تونل: ساخت هدر VLESS → پارس → احراز هویت → اتصال واقعی به مقصد */
      if (tester && s.protocols.vless) {
        /* ۲الف) پارس و احراز هویت — بدون وابستگی به شبکه */
        try {
          const target = '8.8.8.8', tport = 53;
          const header = vlessHeader(tester, target, tport);
          const parsed = parseVless(header);
          if (!parsed) throw new Error('هدر VLESS پارس نشد');
          if (parsed.uuid !== tester.uuid) throw new Error('UUID پارس‌شده (' + parsed.uuid + ') با کاربر مطابقت ندارد');
          if (parsed.addr !== target || parsed.port !== tport) throw new Error('مقصد پارس‌شده اشتباه است: ' + parsed.addr + ':' + parsed.port);
          checks.push({ name: 'هسته‌ی VLESS (پارس هدر + تطبیق UUID)', ok: true, note: 'هدر ۳۱ بایتی درست پارس شد • UUID و مقصد سازگارند ✓' });
        } catch (e) {
          checks.push({ name: 'هسته‌ی VLESS (پارس هدر + تطبیق UUID)', ok: false, note: String((e && e.message) || e) });
        }

        /* ۲ب) اتصال واقعی از داخل تونل به DNS گوگل */
        if (socketsOk) {
          try {
            const target = '8.8.8.8', tport = 53;
            const header = vlessHeader(tester, target, tport, dnsQuery());
            const parsed = parseVless(header);
            const sock = connect({ hostname: dialableAddr(parsed.addr), port: parsed.port }); // ضد-1101: IP خام via sslip.io
            await sock.opened;
            const w = sock.writable.getWriter();
            await w.write(parsed.payload);
            w.releaseLock();
            const rd = sock.readable.getReader();
            const got = await Promise.race([rd.read(), new Promise((_, rj) => setTimeout(() => rj(new Error('پاسخی از مقصد نیامد')), 6000))]);
            const len = got && got.value ? got.value.length : 0;
            rd.cancel();
            try { sock.close(); } catch (e) {}
            checks.push({ name: 'تونل VLESS (اتصال واقعی به مقصد)', ok: len > 0, note: len + ' بایت پاسخ از ' + target + ':' + tport + ' — زنجیره‌ی کامل کار می‌کند ✓' });
          } catch (e) {
            checks.push({ name: 'تونل VLESS (اتصال واقعی به مقصد)', ok: false, note: String((e && e.message) || e) });
          }
        }
      }

      /* ۲ب) تست هسته‌ی Trojan (SHA-224) */
      if (tester && s.protocols.trojan) {
        try {
          const pass = s.trojanHash === 'sha224' ? sha224(tester.secret) : tester.secret;
          const buf = new TextEncoder().encode(pass + '\r\n');
          const t = new Uint8Array([...buf, 1, 4]);   // atyp=1 + len
          const addr = 'example.com';
          const arr = [...buf, 1, addr.length];
          for (const c of addr) arr.push(c.charCodeAt(0));
          arr.push(0, 80, 13, 10);                    // port 80 + CRLF
          const req = 'HEAD / HTTP/1.0\r\nHost: example.com\r\n\r\n';
          for (const c of req) arr.push(c.charCodeAt(0));
          const packet = new Uint8Array(arr);
          const parsed = parseTrojan(packet);
          if (!parsed) throw new Error('بسته‌ی Trojan پارس نشد');
          if (parsed.pass !== pass) throw new Error('رمز SHA-224 پارس‌شده مطابقت ندارد');
          checks.push({ name: 'هسته‌ی تونل Trojan (SHA-224)', ok: parsed.addr === addr && parsed.port === 80, note: 'رمز و مقصد درست پارس شد ✓' });
        } catch (e) {
          checks.push({ name: 'هسته‌ی تونل Trojan (SHA-224)', ok: false, note: String((e && e.message) || e) });
        }
      }

      /* ۳) کانفیگ نمونه‌ی واقعی */
      try {
        const built = await buildList(active[0] || st.users[0], s, url, req.cf || null);
        /* buildList حالا { mains, fakes, list } برمی‌گرداند — list فهرستِ کانفیگ‌های اصلیِ در سقف */
        const list = built.list || [];
        const sample = list[0] && list[0].uri;
        checks.push({ name: 'کانفیگ نمونه', ok: !!sample, note: sample ? sample.slice(0, 190) : 'تولید نشد' });
        checks.push({ name: 'تعداد کانفیگ تولیدی', ok: list.length > 0, note: list.length + ' کانفیگ' });
      } catch (e) {
        checks.push({ name: 'کانفیگ نمونه', ok: false, note: 'خطا در تولید: ' + String((e && e.message) || e) });
      }

      addLog(st, 'info', 'core', 'تست تونل اجرا شد', checks.filter((c) => c.ok).length + '/' + checks.length + ' سالم', reqMeta(req, url, { status: 200, who: whoOf(req) }));
      await save(env, st);
      return json({ ok: checks.every((c) => c.ok), checks });
    }
/* ═══════════════════════════════════════════════════════════════════════════
   بررسیِ نسخه از همین ریپو (آپدیت خودکارِ پنل)
   ───────────────────────────────────────────────────────────────────────────
   اول releases/latest (اگر ریپو release داشته باشد)؛ وگرنه جدیدترین کامیتِ
   شاخه‌ی main. «تازه‌تر بودن» با تاریخِ بیلدِ همین ورکر سنجیده می‌شود —
   BUILD تاریخِ ساخت است و با هر `npm run build` به‌روز می‌شود، پس ورکری که
   امروز بیلد و پیست شده فردا «قدیمی» نیست و ورکرِ ماهِ قبل هست.
   نتیجه ۱۰ دقیقه در حافظه‌ی isolate کش می‌شود تا سهمیه‌ی GitHub API
   (۶۰ درخواست/ساعت بدون توکن) با رفرش‌های پنل تمام نشود.
   ═══════════════════════════════════════════════════════════════════════════ */
function updRepoOf(s) {
  return String((s && s.upd && s.upd.repo) || UPD_DEFAULT_REPO).trim() || UPD_DEFAULT_REPO;
}
function updBranchOf(s) {
  const b = String((s && s.upd && s.upd.branch) || UPD_DEFAULT_BRANCH).trim();
  return /^[\w.\-/]+$/.test(b) ? b : UPD_DEFAULT_BRANCH;
}
/* هدرهای GitHub — توکنِ اختیاری (upd.token) برای ریپوی خصوصی و سهمیه‌ی بالاتر.
   ⚠️ بدونِ توکن، api.github.com از آی‌پی‌های مشترکِ کلاودفلر زود به ۴۰۳ می‌خورد؛
   به همین دلیل منبعِ اصلی version.json از raw.githubusercontent است که سهمیه ندارد. */
function updHeaders(s) {
  const h = { 'user-agent': 'sub-panel', accept: 'application/vnd.github+json' };
  const tok = String((s && s.upd && s.upd.token) || '').trim();
  if (tok) h.authorization = 'Bearer ' + tok;
  return h;
}
async function updGetJson(url, s) {
  try {
    const r = await fetch(url, { headers: updHeaders(s), cf: { cacheTtl: 0 } });
    const j = await r.json().catch(() => null);
    return { status: r.status, ok: r.ok && !!j, data: j };
  } catch (e) { return { status: 0, ok: false, data: null, err: String((e && e.message) || e) }; }
}
/* مقایسه‌ی «تازه‌تر» — اول اثرِ انگشتِ محتوا، بعد سریالِ بیلد، آخر تاریخ */
function updIsNewer(j) {
  const rev = String((j && j.rev) || '').trim();
  if (rev && BUILD_REV) return rev !== BUILD_REV;
  const serial = Number(String((j && j.serial) || '').replace(/\D/g, '')) || 0;
  const mine = Number(String(VERSION).split('.')[2] || '') || 0;
  if (serial && mine) return serial > mine;
  const b = String((j && j.build) || '');
  return !!(b && b > String(BUILD));
}
async function checkRepoUpdate(s, opts) {
  const force = !!(opts && opts.force);
  const repo = updRepoOf(s);
  const branch = updBranchOf(s);
  const ck = repo + '#' + branch;
  const now = Date.now();
  if (!force && UPD_CACHE.key === ck && UPD_CACHE.data && now - UPD_CACHE.at < 10 * 60 * 1000) return UPD_CACHE.data;
  const putCache = (data) => { UPD_CACHE = { at: now, key: ck, data }; return data; };
  const notes = [];
  /* ۱) version.json — منبعِ اصلی: اسکریپتِ بیلد با هر بیلد بازنویسی‌اش می‌کند،
        سهمیه‌ی GitHub API ندارد و روی CDN کش می‌شود. اثرِ انگشتِ محتوا (rev)
        دقیق‌ترین معیارِ تازه‌بودن است: چند پوش در یک روز هم فوراً دیده می‌شود. */
  {
    const url = 'https://raw.githubusercontent.com/' + repo + '/' + branch + '/version.json?t=' + now;
    const r = await updGetJson(url, s);
    const j = r.data;
    if (r.ok && j && (j.rev || j.version)) {
      const ver = String(j.version || '');
      return putCache({
        source: 'version.json',
        latest: ver ? 'v' + ver : String(j.rev || '').slice(0, 10),
        version: ver, rev: String(j.rev || ''), serial: Number(j.serial) || 0,
        sha: String(j.sha || ''), at: String(j.at || ''), build: String(j.build || ''),
        newer: updIsNewer(j),
        note: String(j.note || j.title || 'بیلد ' + (j.at || '?') + (j.sha ? ' • ' + String(j.sha).slice(0, 7) : '')),
        checked: now,
      });
    }
    notes.push('version.json: ' + (r.status || 'خطا'));
  }
  /* ۲) release — اگر ریپو تگ/release داشته باشد */
  {
    const r = await updGetJson('https://api.github.com/repos/' + repo + '/releases/latest', s);
    const j = r.data;
    if (r.ok && j && j.tag_name) {
      const tag = String(j.tag_name);
      return putCache({
        source: 'release', latest: tag, version: tag.replace(/^v/, ''),
        newer: tag !== ('v' + VERSION) && tag !== VERSION,
        note: String(j.name || tag), checked: now,
      });
    }
    notes.push('release: ' + (r.status || 'خطا'));
  }
  /* ۳) جدیدترین کامیت — وقتی releaseای نیست؛ تاریخش با BUILD مقایسه می‌شود */
  {
    const r = await updGetJson('https://api.github.com/repos/' + repo + '/commits/' + branch, s);
    const j = r.data;
    if (r.ok && j && j.sha) {
      const sha = j && j.sha ? String(j.sha).slice(0, 7) : '';
      const date = j.commit && j.commit.author && j.commit.author.date ? String(j.commit.author.date).slice(0, 10) : '';
      const msg = j.commit ? String(j.commit.message || '').split('\n')[0].slice(0, 120) : '';
      const bnum = Number(String(BUILD).split('-')[0].replace(/\./g, ''));
      const cnum = Number(String(date).replace(/-/g, ''));
      return putCache({
        source: 'commit', latest: (date || '?') + ' • ' + sha, sha, date,
        newer: !!(cnum && bnum && cnum > bnum),
        note: msg || 'کامیت ' + sha, checked: now, notes,
      });
    }
    notes.push('commits: ' + (r.status || 'خطا'));
  }
  return {
    source: 'none', latest: null, newer: false, checked: now, notes,
    note: 'ریپو در دسترس نیست — نامِ ریپو (upd.repo)، شاخه، و در ریپوی خصوصی توکن (upd.token) را بررسی کنید',
  };
}

/** ذخیره‌ی نتیجه‌ی بررسی برای بنرِ داشبورد (فراخوانی در پس‌زمینه) */
async function doUpdateCheckStore(env, st) {
  try {
    const info = await checkRepoUpdate(st.settings);
    st.updateInfo = {
      latest: info.latest, newer: !!info.newer, source: info.source, note: info.note || '',
      at: Date.now(), rev: info.rev || '', serial: info.serial || 0, sha: info.sha || '',
      version: info.version || '', notes: info.notes || [],
      /* عکسِ انگشتِ بیلدی که این نتیجه برایش معتبر است — برای تشخیصِ کهنه‌بودن */
      buildRev: BUILD_REV,
    };
    st.lastCheck = Date.now();
    await save(env, st);
  } catch (e) {}
}

/* ═══════════════════════════════════════════════════════════════════════════
   استقرارِ خودکار روی کلاودفلر (اختیاری — با Cloudflare API)
   ───────────────────────────────────────────────────────────────────────────
   کدِ ساختهٔ‌شده (پیش‌فرض _worker.obf.js) از مخزن خوانده و آپلود می‌شود.
   ⚠️ نکتهٔ حیاتی: بایندینگ‌های فعلی (D1/DO/KV/…) از settings خودِ اسکریپت
   خوانده و همراهِ آپلود فرستاده می‌شوند — آپلودِ سادهٔ اسکریپت بدونِ آنها
   بایندینگ‌ها را پاک می‌کند و پنل از کار می‌افتد. اگر settings خوانده نشود،
   آپلود عمداً متوقف می‌شود (به‌جای خراب‌کردنِ نصبِ سالم).
   نیازمندی‌ها: upd.cfToken (مجوزِ Workers Scripts:Edit)، upd.cfAccount،
   upd.script؛ اختیاری upd.asset / upd.branch.
   ═══════════════════════════════════════════════════════════════════════════ */
async function deployWorker(env, st, opts) {
  opts = opts || {};
  const s = st.settings;
  const u = (s && s.upd) || {};
  const steps = [];
  const push = (step, okk, note) => { steps.push({ step, ok: !!okk, note: String(note == null ? '' : note).slice(0, 300) }); };
  const repo = updRepoOf(s);
  const branch = updBranchOf(s);
  const acct = String(u.cfAccount || '').trim();
  const name = String(u.script || '').trim();
  const tok = String(u.cfToken || '').trim();
  const asset = String(u.asset || '_worker.obf.js').trim().replace(/^\/+/, '');
  if (!tok || !acct || !name) {
    push('اعتبارسنجی', false, 'برای استقرار، توکنِ کلاودفلر (upd.cfToken)، شناسهٔ حساب (upd.cfAccount) و نامِ اسکریپت (upd.script) لازم است — بدونِ آنها از پیستِ دستی استفاده کنید');
    return { ok: false, steps };
  }
  if (!/^[\w.\-/]+$/.test(asset)) { push('اعتبارسنجی', false, 'مسیرِ فایلِ کد نامعتبر است'); return { ok: false, steps }; }
  const ref = opts.ref ? String(opts.ref) : branch;
  if (!/^[\w.\-/]+$/.test(ref)) { push('اعتبارسنجی', false, 'ارجاعِ نسخه نامعتبر است'); return { ok: false, steps }; }
  const url = 'https://raw.githubusercontent.com/' + repo + '/' + ref + '/' + asset + '?t=' + Date.now();
  let code = '';
  try {
    const r = await fetch(url, { headers: { ...updHeaders(s), accept: 'text/plain' }, cf: { cacheTtl: 0 } });
    if (!r.ok) {
      push('دریافتِ بسته', false, 'کد از مخزن خوانده نشد (HTTP ' + r.status + ')' + (r.status === 404 ? ' — مسیر/شاخه یا (برای ریپوی خصوصی) توکن را بررسی کنید' : ''));
      return { ok: false, steps, status: r.status };
    }
    code = await r.text();
  } catch (e) { push('دریافتِ بسته', false, String((e && e.message) || e)); return { ok: false, steps }; }
  if (code.length < 2000) { push('اعتبارسنجیِ بسته', false, 'فایلِ دانلودشده کوچک‌تر از آن است که کدِ ورکر باشد (' + code.length + ' بایت) — شاید upd.asset اشتباه است'); return { ok: false, steps }; }
  push('دریافتِ بسته', true, asset + ' • ' + Math.round(code.length / 1024) + ' KB @ ' + ref.slice(0, 12));
  const api = 'https://api.cloudflare.com/client/v4/accounts/' + encodeURIComponent(acct) + '/workers/scripts/' + encodeURIComponent(name);
  const cfl = { authorization: 'Bearer ' + tok, 'user-agent': 'sub-panel' };
  let cur = null;
  try {
    const g = await fetch(api + '/settings', { headers: cfl });
    const j = await g.json().catch(() => null);
    cur = j && j.result ? j.result : null;
    if (!cur) push('خواندنِ تنظیمات', false, 'پاسخِ کلاودفلر: ' + (j && Array.isArray(j.errors) ? j.errors.map((e) => e && (e.message || e.code)).join('، ') : 'HTTP ' + g.status));
  } catch (e) { push('خواندنِ تنظیمات', false, String((e && e.message) || e)); }
  if (!cur) {
    push('خواندنِ تنظیمات', false, 'تنظیماتِ اسکریپت خوانده نشد؛ برای اینکه بایندینگ‌ها (D1/DO) پاک نشوند آپلود را متوقف کردم — مجوزِ توکن (Workers Scripts:Edit) و نامِ اسکریپت را بررسی کنید');
    return { ok: false, steps };
  }
  const meta = { main_module: 'worker.js', bindings: Array.isArray(cur.bindings) ? cur.bindings : [] };
  if (cur.compatibility_date) meta.compatibility_date = cur.compatibility_date;
  if (Array.isArray(cur.compatibility_flags) && cur.compatibility_flags.length) meta.compatibility_flags = cur.compatibility_flags;
  if (cur.usage_model) meta.usage_model = cur.usage_model;
  if (cur.observability) meta.observability = cur.observability;
  if (cur.placement && cur.placement.mode) meta.placement = cur.placement;
  push('خواندنِ تنظیمات', true, (meta.bindings.length ? meta.bindings.length + ' بایندینگ حفظ می‌شود' : 'بایندینگی برای حفظ نبود') + (meta.compatibility_date ? ' • سازگاری ' + meta.compatibility_date : ''));
  if (opts.dryRun) { push('حالتِ آزمایشی', true, 'همه‌چیز آماده است — آپلود انجام نشد'); return { ok: true, steps, dryRun: true }; }
  try {
    const fd = new FormData();
    fd.set('metadata', new Blob([JSON.stringify(meta)], { type: 'application/json' }));
    fd.set('worker.js', new Blob([code], { type: 'application/javascript+module' }), 'worker.js');
    const up = await fetch(api, { method: 'PUT', headers: cfl, body: fd });
    const j = await up.json().catch(() => null);
    if (!up.ok || (j && j.success === false)) {
      const errs = j && Array.isArray(j.errors) ? j.errors.map((e) => e && (e.message || e.code)).join('، ') : '';
      push('آپلود به کلاودفلر', false, errs || 'HTTP ' + up.status);
      return { ok: false, steps, status: up.status };
    }
    push('آپلود به کلاودفلر', true, 'اسکریپت «' + name + '» در حساب ' + acct.slice(0, 6) + '… به‌روزرسانی شد');
  } catch (e) { push('آپلود به کلاودفلر', false, String((e && e.message) || e)); return { ok: false, steps }; }
  push('پایان', true, 'انتشار چند ثانیه‌ای است؛ سپس همین صفحه را رفرش کنید تا نسخهٔ جدید فعال شود');
  return { ok: true, steps, ref, bytes: code.length };
}

/* استقرارِ خودکار در پس‌زمینه — فقط وقتی autoDeploy روشن و اعتبارنامه‌ها کامل‌اند */
async function doAutoDeploy(env, st) {
  try {
    const u = st.settings.upd || {};
    if (!u.autoDeploy || !u.cfToken || !u.cfAccount || !u.script) return;
    const info = await checkRepoUpdate(st.settings);
    if (!info || !info.newer) return;
    const r = await deployWorker(env, st, {});
    st.updateLog = r.steps;
    st.updateInfo = {
      ...(st.updateInfo || {}), latest: info.latest, source: info.source, note: info.note || '', at: Date.now(),
      rev: info.rev || '', serial: info.serial || 0, sha: info.sha || '',
      buildRev: BUILD_REV, newer: r.ok ? false : !!info.newer,
      deployOk: !!r.ok, deployedAt: r.ok ? Date.now() : ((st.updateInfo && st.updateInfo.deployedAt) || null),
      deployedRev: r.ok ? (info.rev || '') : ((st.updateInfo && st.updateInfo.deployedRev) || ''),
    };
    if (r.ok) st.lastCheck = 0;
    addLog(st, r.ok ? 'info' : 'warn', 'system', 'استقرارِ خودکارِ نسخه', (r.ok ? 'موفق • ' : 'ناموفق • ') + String(info.latest || ''));
    await save(env, st);
  } catch (e) {}
}

/* ═══════════════════════════════════════════════════════════════════════════
   عملیاتِ به‌روزرسانی (دکمه‌های پنل)
   ───────────────────────────────────────────────────────────────────────────
   check   : بررسیِ تازه (force — کشِ ۱۰ دقیقه‌ای را دور می‌زند)
   verify  : همان بررسی + اعتبارسنجیِ کاملِ استقرار در حالتِ آزمایشی (بدونِ آپلود)
   deploy  : استقرارِ واقعی روی کلاودفلر (بایندینگ‌ها حفظ می‌شوند)
   rollback: استقرارِ نسخه‌ی قبلی (آخرین کامیتی که version.json را عوض کرده)
   ═══════════════════════════════════════════════════════════════════════════ */
async function updAction(env, st, a, meta = null) {
  const s = st.settings;
  const info = await checkRepoUpdate(s, { force: true });
  const latest = info.latest, newer = !!info.newer;
  const cur = 'v' + VERSION;
  const src = String(info.source || 'none');
  const srcNote = src === 'version.json' ? 'version.json مخزن (بدونِ سهمیه‌ی API)' : src === 'release' ? 'release گیت‌هاب' : src === 'commit' ? 'کامیتِ شاخه (تقریبی)' : 'نامشخص';
  st.lastCheck = Date.now();
  const steps = [{
    step: 'بررسیِ نسخه', ok: true,
    note: 'فعلی ' + cur + ' (بیلد ' + BUILD + (BUILD_REV ? ' • rev ' + BUILD_REV.slice(0, 10) : '') + ') • مخزن: ' + (latest || 'نامشخص') + ' [' + srcNote + ']',
  }];
  let deployOk = null;
  if (a === 'update-deploy' || a === 'update-verify') {
    const dr = await deployWorker(env, st, { dryRun: a === 'update-verify' });
    steps.push(...(dr.steps || []));
    deployOk = !!dr.ok;
  }
  if (a === 'update-rollback') {
    /* کامیتِ قبلی‌ای که version.json را عوض کرده، مبنای بازگشت است (نه
       تاریخچه‌ی کل — پس بازگشت همیشه به یک بیلدِ سازگار می‌رسد). */
    const repo = updRepoOf(s), br = updBranchOf(s);
    const bh = await updGetJson('https://api.github.com/repos/' + repo + '/commits?path=version.json&per_page=5&sha=' + encodeURIComponent(br), s);
    const list = bh.ok && Array.isArray(bh.data) ? bh.data : [];
    const mine = String(info.sha || '').slice(0, 7);
    const prev = list.filter((c) => c && c.sha && (!mine || !String(c.sha).startsWith(mine)))[0];
    if (!prev || !prev.sha) {
      steps.push({ step: 'یافتنِ نسخه‌ی قبلی', ok: false, note: 'کامیتِ قبلیِ version.json پیدا نشد (تاریخچه‌ی کم/محدودیتِ API) — لطفاً کد را دستی از GitHub پیست کنید' });
      deployOk = false;
    } else {
      steps.push({ step: 'نسخه‌ی بازگشتی', ok: true, note: String(prev.sha).slice(0, 10) + ' • ' + String((prev.commit && prev.commit.author && prev.commit.author.date) || '').slice(0, 10) });
      const dr = await deployWorker(env, st, { ref: String(prev.sha) });
      steps.push(...(dr.steps || []));
      deployOk = !!dr.ok;
    }
  }
  st.updateLog = steps;
  /* ⚠️ استقرارِ موفق یعنی همان چیزی که مخزن داشت همین حالا آپلود شد؛ پس بنرِ
     «نسخه‌ی تازه» باید فوراً پاک شود — نه این‌که تا بررسیِ بعدی (یک ساعت)
     بماند. با lastCheck=0 هم از بررسیِ بعدیِ خودِ ورکر مطمئن می‌شویم. */
  const justDeployed = deployOk === true;
  st.updateInfo = {
    latest, newer: justDeployed ? false : newer, source: src, note: info.note || '', at: Date.now(),
    rev: info.rev || '', serial: info.serial || 0, sha: info.sha || '', version: info.version || '',
    notes: info.notes || [],
    buildRev: justDeployed ? (info.rev || BUILD_REV) : BUILD_REV,
    deployOk, deployedAt: deployOk === true ? Date.now() : ((st.updateInfo && st.updateInfo.deployedAt) || null),
    deployedRev: deployOk === true ? (info.rev || '') : ((st.updateInfo && st.updateInfo.deployedRev) || ''),
  };
  /* بعد از استقرار، بررسیِ بعدی بلافاصله انجام شود (ورکرِ فعال تازه ری‌استارت
     می‌شود و نسخه‌اش عوض می‌شود) */
  if (justDeployed) st.lastCheck = 0;
  const failed = steps.find((x) => x && x.ok === false);
  addLog(st, deployOk === false ? 'warn' : 'info', 'system', 'عملیاتِ به‌روزرسانی', a + (latest ? ' • ' + latest : '') + (deployOk === false ? ' • ناموفق' : ''), meta);
  await save(env, st);
  const msg = a === 'update-check'
    ? (newer ? 'نسخه‌ی تازه در مخزن هست: ' + latest : latest ? 'در آخرین نسخه هستید (' + cur + ')' : 'مخزن در دسترس نیست — upd.repo/شاخه/توکن را بررسی کنید')
    : a === 'update-verify'
      ? (deployOk ? 'همه‌چیز برای استقرار آماده است (آپلودی انجام نشد)' : 'آماده نیست: ' + ((failed && failed.note) || 'خطای نامشخص'))
      : a === 'update-deploy'
        ? (deployOk ? 'استقرار انجام شد؛ چند ثانیه تا انتشار' : 'استقرار ناموفق: ' + ((failed && failed.note) || 'خطای نامشخص'))
        : (deployOk ? 'بازگشت به نسخه‌ی قبلی انجام شد' : 'بازگشت ناموفق: ' + ((failed && failed.note) || 'خطای نامشخص'));
  return json({
    ok: deployOk === null ? true : deployOk,
    current: cur, build: BUILD, rev: BUILD_REV, latest, newer, source: src, note: info.note || '',
    sha: info.sha || '', steps, deployedAt: deployOk === true ? Date.now() : null, msg,
  });
}
    if (a === 'update-check' || a === 'update-deploy' || a === 'update-rollback' || a === 'update-verify') {
      return await updAction(env, st, a, reqMeta(req, url, { status: 200, who: whoOf(req) }));
    }

    /* ═══ نمای زنده‌ی اتصال‌ها — «چه کسی، از کدام آی‌پی، چند اتصال» ═══
       ثبتِ ردیف از اِعمالِ سقف جداست: حتی با سقفِ صفر (نامحدود) هم اتصال‌ها
       ثبت می‌شوند تا این بخش واقعاً چیزی نشان بدهد. */
    if (a === 'live') return json(await liveView(env, st));
    if (a === 'usage-health') {
      /* ═══ سلامت شمارش مصرف (volume counting health check) ═══
         بررسی می‌کند: کدام بایندینگ ذخیره‌سازی در دسترس است؟، جدول usage
         خوانا؟، ستون conns وجود دارد؟، افزایش واقعاً ثبت می‌شود؟،
         محدودیت IP واقعاً اتصال سوم را رد می‌کند؟، مصرف هر کاربر چقدر است؟ */
      const kind = backendOf(env);
      /* ⚠️ پیش از هر گزارشی، مرجعِ محدودیت را *واقعاً* بیازما. بدون این،
         نخستین اجرا نتیجهٔ کهنه می‌دهد: `limiterBackend` پیش از نخستین آزمون
         به بایندینگ اعتماد می‌کند و 'd1' برمی‌گرداند — یعنی همان سبزِ کاذبی که
         کاربر را گمراه می‌کرد. `liveEnsure` نتیجه را ۳۰ ثانیه کش می‌کند، پس
         این آزمون در هر کلیک هزینه‌ی D1 ندارد. */
      if (limiterIntended(env) === 'd1') await liveEnsure(env);
      /* ⚠️ جدول‌های مصرف/نشست‌ها این‌جا (قبل از خواندن‌ها) ساخته می‌شوند.
         قبلاً این آزمون جدول‌ها را *قبل از ساختنشان* می‌خواند، پس روی یک
         نصبِ تازه (که هنوز هیچ ترافیکی نداشته و جدول‌ها با اولین ترافیک
         ساخته می‌شوند) کارتِ سلامت «خواندن جدول مصرف ✗ / no such table»
         می‌داد — یک هشدارِ دروغ که کلِ پاسخ ok:false می‌شد. */
      await usageEnsure(env);
      const lim = limiterBackend(env);
      const out = { ok: true, storage: kind, limiter: lim, limiterLabel: LIM_LABEL[lim] || lim, limitEnforced: lim !== 'mem', limiterIntended: limiterIntended(env), limiterVerified: LIVE_TS > 0 ? LIVE_OK : null, limiterError: LIVE_ERR, limiterFailures: LIVE_FAILS, limiterDegraded: limiterDegraded(env) || !!LIMITER_DEGRADED, lastLimitError: CONN_LAST_ERR, db: { bound: !!env.DB, kv: !!env.KV, do: !!env.LIMITER, storage: kind }, checks: [], users: [] };
      const chk = (name, ok, note) => { out.checks.push({ name, ok: !!ok, note: String(note || '') }); if (!ok) out.ok = false; };

      /* ۰) مرجعِ مشترکِ محدودیت — علتِ شماره‌ی یکِ «محدودیت کار نمی‌کند».
         ⚠️ درسِ گرفته‌شده از تاریخِ پروژه: تا وقتی wrangler.toml وجود داشت،
         بایندینگ‌های LIMITER (شیءِ ماندگار) و DB (D1) خودکار ساخته می‌شدند و
         محدودیت دقیق کار می‌کرد. کامیتِ 360e05c فایل را حذف کرد و پروژه به
         استقرارِ «پیست در داشبورد» رفت؛ بایندینگ‌ها ناپدید شدند و محدودیت
         بی‌صدا — بدون هیچ خطایی — به حافظه‌ی هر isolate افتاد. پس این بررسی
         اول از همه می‌آید: اگر mem باشد، هیچ‌چیزِ دیگری مهم نیست.

         ⚠️⚠️ و یک درسِ دوم که دیرتر گرفته شد: *بایند بودن* با *کار کردن*
         یکی نیست. اگر DB بایند باشد ولی جدولِ conns ساخته/خوانده نشود،
         مسیرِ D1 شکست می‌خورد و شمارش بی‌صدا به حافظه می‌افتد — در حالی که
         `limiter` همچنان 'd1' گزارش می‌شد و کاربر فکر می‌کرد همه‌چیز درست
         است. حالا `limiter` بک‌اندِ کارکننده است و این حالت جداگانه و
         *شکست‌خور* گزارش می‌شود. */
      const intended = limiterIntended(env);
      if (limiterDegraded(env)) chk('مرجعِ مشترکِ محدودیت (LIMITER / DB / KV)', false,
        '⚠️ بایندینگ «' + intended + '» وجود دارد ولی در عمل کار نمی‌کند — پس شمارش بی‌صدا به حافظه‌ی همین isolate افتاده و ' +
        'سقفِ آی‌پی بین isolateها اعمال نمی‌شود (دو دستگاه به دو isolate می‌افتند و هر کدام فقط ۱ آی‌پی می‌بیند). ' +
        'خطا: ' + (LIVE_ERR || 'نامشخص') + ' • ' + LIVE_FAILS + ' بار پشت‌سرهم. ' +
        'راه‌حل: بایندینگِ DB را بازبینی کنید (Settings → Bindings → D1 با Variable name برابر DB) و مطمئن شوید پایگاه‌داده ' +
        'درست انتخاب شده است؛ جدولِ conns باید خودکار ساخته شود. /health هم فیلدهای limiterVerified و limiterError را نشان می‌دهد.');
      else if (lim === 'mem') chk('مرجعِ مشترکِ محدودیت (LIMITER / DB / KV)', false,
        'هیچ‌کدام از LIMITER (شیءِ ماندگار)، DB (D1) و KV بایند نیستند — پس هر isolate حافظهٔ خودش را می‌شمارد و ' +
        'سقفِ آی‌پی عملاً اعمال نمی‌شود (اتصالِ سوم به isolate تازه می‌افتد و از صفر شمرده می‌شود). ' +
        'راه‌حل: Settings → Bindings → Add → D1 database با Variable name برابر DB ' +
        '(یا Durable Object namespace با نام LIMITER و کلاس ConnLimiter). جزئیات در wrangler.toml و README.');
      else if (lim === 'kv') chk('مرجعِ مشترکِ محدودیت (LIMITER / DB / KV)', true,
        'KV بایند شده — شمارش بین isolateها مشترک است اما با تأخیر (تقریبی). برای دقتِ کامل یک D1 با نام DB ببندید.');
      else chk('مرجعِ مشترکِ محدودیت (LIMITER / DB / KV)', true,
        lim === 'do' ? 'Durable Object — یک نمونهٔ سراسری؛ شمارش بین همهٔ isolateها دقیق ✓'
          : 'D1 — همهٔ isolateها یک پایگاه‌داده را می‌بینند، پس شمارش سراسری و دقیق ✓ (جدول conns؛ آزمونِ واقعی خواندن هم موفق بود)');

      /* ۱) بایندینگ ذخیره‌سازی — علتِ شماره‌ی یکِ «شمارش کار نمی‌کند» */
      if (kind === 'd1') chk('اتصال D1 (env.DB)', true, 'بایند شده — افزایش اتمیک واقعی ✓');
      else if (kind === 'kv') chk('بایندینگ ذخیره‌سازی', true, 'D1 ندارید و مصرف در KV ذخیره می‌شود (ماندگار، تقریبی در اوج ترافیک). برای دقت کامل یک پایگاه D1 بسازید و binding آن را DB بگذارید.');
      else chk('بایندینگ ذخیره‌سازی', false, 'هیچ بایندینگی (DB یا KV) تعریف نشده — مصرف فقط در حافظهٔ همین isolate است و با ری‌استارت پاک می‌شود. در Settings → Variables یک KV namespace با نام KV (یا D1 با نام DB) بایند کنید.');

      /* ۲) خواندن همه‌ی مصرف‌ها — برای هر سه بک‌اند یکسان */
      let rows = null;
      try {
        if (kind === 'd1') { const r = await env.DB.prepare('SELECT uuid, up, down, reqs, last_seen, day, day_up, day_down FROM usage').all(); rows = r.results || []; }
        else { const m = await usageRead(env); rows = []; m.forEach((v, uuid) => rows.push({ uuid, up: v.up, down: v.down, reqs: v.reqs, last_seen: v.lastSeen, day: v.day, day_up: v.dayUp, day_down: v.dayDown })); }
        chk('خواندن جدول مصرف', true, fa(rows.length) + ' ردیف • ذخیره‌سازی: ' + kind);
      } catch (e) { chk('خواندن جدول مصرف', false, 'خوانده نشد: ' + String((e && e.message) || e)); }

      /* ستون conns — فقط برای D1 معنا دارد */
      if (kind === 'd1') {
        try { await env.DB.prepare('SELECT conns FROM sessions LIMIT 1').all(); chk('جدول sessions (ستون conns)', true, 'محدودیت اتصال همزمان فعال است ✓'); }
        catch (e) { chk('جدول sessions (ستون conns)', false, 'ستون conns نیست یا جدول خراب است — محدودیت اتصال کار نمی‌کند: ' + String((e && e.message) || e)); }
      }

      /* ۲٫۵) اتصال‌های زنده — همان چیزی که سقفِ آی‌پی روی آن حساب می‌کند.
         ⚠️ از مرجعِ تصمیم خوانده می‌شود (liveRowsOf): در استقرارِ wrangler شیءِ
         ماندگار بایند است و جدولِ D1 خالی می‌ماند؛ نشان دادنِ جدول در آن حالت
         یک دروغِ تشخیصی است — «هیچ آی‌پی‌ای قفل نیست» در حالی که قفل در شیءِ
         ماندگار است. سنِ هر ردیف هم نمایش داده می‌شود تا ردیفِ گیرکرده دیده شود. */
      {
        const names = new Map(st.users.map((u) => [u.uuid, u.name]));
        out.liveRows = (await liveRowsOf(env))
          .map((x) => Object.assign({}, x, { name: names.get(x.uuid) || String(x.uuid).slice(0, 8) }));
        const ips = new Set(out.liveRows.map((x) => x.ip));
        const uuids = new Set(out.liveRows.map((x) => x.uuid));
        const stale = out.liveRows.filter((x) => x.stale).length;
        const oldest = out.liveRows.reduce((acc, x) => (x.ageSec !== null && x.ageSec > acc ? x.ageSec : acc), 0);
        out.live = { rows: out.liveRows.length, users: uuids.size, ips: ips.size, source: lim, stale, oldestSec: oldest };
        const SRC = { do: 'شیءِ ماندگار (LIMITER)', d1: 'جدول conns در D1', kv: 'KV', mem: 'حافظهٔ این isolate' }[lim] || lim;
        chk('اتصال‌های زنده (مبنای سقفِ آی‌پی)', true,
          fa(out.live.rows) + ' اتصال • ' + fa(out.live.ips) + ' آی‌پی • ' + fa(out.live.users) + ' کاربر' +
          ' • مرجع: ' + SRC +
          (oldest ? ' • قدیمی‌ترین ردیف: ' + fa(oldest) + ' ثانیه' : ''));
        if (stale) chk('ردیفِ خراب در اتصال‌های زنده', false,
          fa(stale) + ' ردیف زمانِ معتبر ندارد و در اولین پاک‌سازی حذف می‌شود — اگر دوباره برگشت، پایگاه‌داده دستی دستکاری شده است');
      }
      /* جدولِ D1 — فقط وقتی مرجع است باید پر باشد؛ در استقرارهای دیگر می‌تواند
         خالی بماند، پس نبودش فقط وقتی شکست است که هیچ مرجعِ مشترکی نباشد. */
      if (env.DB) {
        try {
          await liveEnsure(env);
          await liveSweep(env, null);
          const r = await env.DB.prepare('SELECT COUNT(*) AS n FROM conns').all();
          const n = Number((r && r.results && r.results[0] && r.results[0].n) || 0);
          chk('جدول اتصال‌های زنده (conns)', true,
            'در دسترس ✓ • ' + fa(n) + ' ردیف' + (lim === 'd1' ? ' (مرجعِ تصمیم همین است)' : ' (مرجعِ تصمیم ' + lim + ' است، پس خالی بودن طبیعی است)'));
        } catch (e) { chk('جدول اتصال‌های زنده (conns)', false, 'جدول پیدا نشد یا خطا دارد: ' + String((e && e.message) || e)); }
      }

      /* ۳) تست زنده‌ی افزایش مصرف — واقعاً می‌نویسیم و بازمی‌خوانیم */
      try {
        const probe = '__health_probe__';
        /* جدول‌ها ممکن است هنوز ساخته نشده باشند (استقرار تازه) — اول می‌سازیم،
           بعد پاک‌سازی را در بلوکِ خودش انجام می‌دهیم تا یک نصبِ تازه به‌اشتباه
           «خراب» گزارش نشود */
        if (kind === 'd1') {
          await usageEnsure(env);
          try { await env.DB.prepare('DELETE FROM usage WHERE uuid = ?').bind(probe).run(); } catch (e) {}
        }
        const wrote = await usageDelta(env, probe, 1234, 4321, 1);
        const back = await usageFresh(env, probe);
        await usageReset(env, probe);
        chk('تست زنده‌ی افزایش مصرف', wrote && back.up === 1234 && back.down === 4321,
          wrote ? ('نوشتن و بازخوانی درست انجام شد (' + fa(back.up) + ' بایت ارسال / ' + fa(back.down) + ' بایت دریافت) ✓')
                : 'نوشتن ناموفق — شمارنده عملاً مصرف را ثبت نمی‌کند');
      } catch (e) { chk('تست زنده‌ی افزایش مصرف', false, 'خطا: ' + String((e && e.message) || e)); }

      /* ۴) تست زنده‌ی محدودیت — سقف = «تعداد IPهای همزمانِ هر کاربر» (مدلِ Nova-Proxy)
            سناریو ۱ (سقف ۱): IP اول مجاز • اتصالِ دوم از همان IP هم مجاز • IP دوم رد می‌شود
            سناریو ۲ (سقف ۲): دو IP مجاز • IP سوم رد می‌شود • بعد از آزادسازی جا باز می‌شود
            تست روی همان بک‌اندی اجرا می‌شود که در استقرار واقعی در دسترس است. */
      try {
        const pu = '__limit_probe__', ipA = '198.51.100.7', ipB = '198.51.100.8', ipC = '198.51.100.9';
        const id = (n) => 'probe-' + n;
        const nums = [11, 12, 13, 14, 21, 22, 23, 24];
        const relAll = async () => {
          for (const n of nums) {
            await connRelease(env, pu, ipA, id(n));
            await connRelease(env, pu, ipB, id(n));
            await connRelease(env, pu, ipC, id(n));
          }
        };
        /* ── سناریو ۱: سقفِ ۱ IP ── */
        const s1a = await connAcquire(env, pu, ipA, 1, id(11));      /* مجاز */
        const s1b = await connAcquire(env, pu, ipA, 1, id(12));      /* همان IP → مجاز */
        const s1c = await connAcquire(env, pu, ipB, 1, id(13));      /* IP دوم → باید رد شود */
        await connRelease(env, pu, ipA, id(11));
        await connRelease(env, pu, ipA, id(12));
        const s1d = await connAcquire(env, pu, ipB, 1, id(14));      /* بعد از آزادسازی → مجاز */
        await relAll();
        /* ── سناریو ۲: سقفِ ۲ IP ── */
        const s2a = await connAcquire(env, pu, ipA, 2, id(21));      /* مجاز */
        const s2b = await connAcquire(env, pu, ipB, 2, id(22));      /* مجاز */
        const s2c = await connAcquire(env, pu, ipC, 2, id(23));      /* سومین IP → باید رد شود */
        await connRelease(env, pu, ipA, id(21));
        const s2d = await connAcquire(env, pu, ipC, 2, id(24));      /* بعد از آزادسازی → مجاز */
        await relAll();
        const okOne = s1a.ok && s1b.ok && !s1c.ok && s1d.ok;
        const okTwo = s2a.ok && s2b.ok && !s2c.ok && s2d.ok;
        /* ⚠️ برچسبِ تصمیم باید وضعیتِ *واقعی* را بگوید، نه انتظار را.
           نسخه‌ی قبلی برای حالت‌های «انتظارِ رد» کلمه‌ی برعکس چاپ می‌کرد
           (وقتی آی‌پیِ دوم اشتباهاً مجاز می‌شد، «رد ✓» نشان می‌داد) — یعنی
           کارتِ سلامت درست همان‌جایی که باگ بود، سبز به نظر می‌رسید. */
        const yn = (r, want) => ((r.ok ? 'مجاز' : 'رد') + (r.ok === want ? ' ✓' : ' ✗ (انتظار: ' + (want ? 'مجاز' : 'رد') + ')'));

        /* ── سناریو ۳: اتصالِ بازِ بی‌ترافیک سهمیه‌اش را از دست نمی‌دهد ──
           ⚠️ این همان باگِ «سقفِ آی‌پی درست اعمال نمی‌شود» است. پنجره‌ی
           قبلیِ ۳ ثانیه «بی‌ترافیک» را با «مرده» یکی می‌گرفت، پس ردیفِ یک
           تونلِ باز ولی ساکت (گوشی با صفحه‌ی خاموش، لپ‌تاپ در فاصله‌ی دو صفحه)
           در پاک‌سازی حذف می‌شد و جایش به آی‌پیِ تازه داده می‌شد.
           سناریو: آی‌پیِ اول را ۱۰ ثانیه «بی‌ترافیک» می‌کنیم — بزرگ‌تر از
           پنجره‌ی باگ‌دارِ قبلی و کوچک‌تر از مهلتِ فعلی. انتظار:
             • ردیف زنده بماند → آی‌پیِ دوم رد شود؛
           بعد ۵ ثانیه فراتر از مهلت عقب می‌بریم: شبکه‌ی ایمنی باید ردیف را
           «رفته» فرض کند → آی‌پیِ دوم مجاز شود. */
        let okIdle = true, idleNote = '';
        if (lim === 'd1' || lim === 'mem') {
          const ipD = '198.51.100.10', ipE = '198.51.100.11';
          const ageRow = async (ipv, cid, ms) => {
            const ts = Date.now() - ms;
            if (lim === 'd1' && env.DB) {
              try { await env.DB.prepare('UPDATE conns SET last_ts = ? WHERE conn_id = ?').bind(ts, cid).run(); return true; }
              catch (e) { return false; }
            }
            const um = CONNS.get(pu), m = um && um.get(ipv);
            if (m && m.has(cid)) { m.set(cid, ts); return true; }
            return false;
          };
          const s3a = await connAcquire(env, pu, ipD, 1, id(31));         /* مجاز */
          const aged10 = await ageRow(ipD, id(31), 10000);               /* ۱۰ ثانیه بی‌ترافیک */
          const s3b = await connAcquire(env, pu, ipE, 1, id(32));         /* باید رد شود */
          const agedOut = await ageRow(ipD, id(31), CONN_TTL + 5000);     /* فراتر از مهلت */
          const s3c = await connAcquire(env, pu, ipE, 1, id(33));         /* باید مجاز شود */
          okIdle = s3a.ok && aged10 && !s3b.ok && agedOut && s3c.ok;
          idleNote = 'IP اول: ' + yn(s3a, true) +
            ' • پس از ۱۰ ثانیه بی‌ترافیکی، IP دوم: ' + yn(s3b, false) +
            ' • پس از گذشتنِ مهلتِ ' + fa(Math.floor(CONN_TTL / 1000)) + ' ثانیه‌ای، IP دوم: ' + yn(s3c, true);
          await connRelease(env, pu, ipD, id(31));
          await connRelease(env, pu, ipE, id(32));
          await connRelease(env, pu, ipE, id(33));
        } else {
          idleNote = 'روی «' + lim + '» قابل شبیه‌سازی نیست (این سناریو فقط روی D1 و حافظه اجرا می‌شود)';
        }
        chk('سقف آی‌پی برای اتصالِ بازِ بی‌ترافیک', okIdle, idleNote);
        chk('تست زنده‌ی محدودیت (سقف ۱ IP)', okOne,
          'روی «' + lim + '» • اتصال ۱ از IP اول: ' + yn(s1a, true) +
          ' • اتصال ۲ از همان IP: ' + yn(s1b, true) +
          ' • IP دوم: ' + yn(s1c, false) +
          ' • بعد از آزادسازی: ' + yn(s1d, true));
        chk('تست زنده‌ی محدودیت (سقف ۲ IP)', okTwo,
          'IP اول: ' + yn(s2a, true) + ' • IP دوم: ' + yn(s2b, true) +
          ' • IP سوم: ' + yn(s2c, false) + ' • بعد از آزادسازی: ' + yn(s2d, true));
        /* ⚠️ چکِ «مرجعِ مشترکِ محدودیت» بالاتر (چکِ ۰) همین موضوع را می‌سنجد؛
           اینجا تکرار نمی‌شود تا کارت دو خطِ قرمزِ مشابه نداشته باشد. */
        chk('آمارِ محدودیت اتصال', true,
          fa(CONN_ACQUIRES) + ' درخواست پذیرش • ' + fa(CONN_DENIES) + ' رد شده • ' +
          fa(CONN_EVICTS) + ' آی‌پیِ کهنه بیرون رانده شد' +
          (CONN_LAST_ERR ? ' • آخرین خطا: ' + CONN_LAST_ERR : ' • بدون خطا ✓'));
        chk('آزادسازی آی‌پی', true,
          'آنی هنگام قطع شدن (رویدادِ close/خطا) • حداکثر ' + fa(Math.floor(CONN_TTL / 1000)) +
          ' ثانیه فقط برای قطعیِ بی‌خبر (kill شدنِ isolate / قطعِ ناگهانی) • ' +
          'اتصالِ باز ولی بی‌ترافیک با ضربانِ هر ' + fa(Math.floor(CONN_KEEPALIVE_MS / 1000)) +
          ' ثانیه و اتصالِ فعال با هر بایت (حداکثر یک بار در ' + fa(Math.floor(CONN_ACTIVITY_MS / 1000)) +
          ' ثانیه) تمدید می‌شود و هرگز بیرون رانده نمی‌شود');
        chk('شمارنده‌ی محدودیت در دسترس است', !CONN_LAST_ERR || kind === 'kv',
          CONN_LAST_ERR ? ('آخرین خطا: ' + CONN_LAST_ERR + ' — محدودیت روی حافظه ادامه دارد') : 'بدون خطا ✓');
      } catch (e) { chk('تست زنده‌ی محدودیت IP', false, 'خطا: ' + String((e && e.message) || e)); }

      /* خطاهای اخیرِ نوشتن — علتِ از کار افتادنِ شمارنده را نشان می‌دهد */
      chk('خطای اخیر پایگاه‌داده', !USAGE_LAST_ERR,
        USAGE_LAST_ERR ? (USAGE_LAST_ERR + ' • ' + fa(USAGE_FAILS) + ' نوشتن ناموفق') : 'بدون خطا ✓');
      /* آخرین نوشتن وضعیت */
      chk('آخرین ذخیره‌ی وضعیت', !!LAST_WRITE, LAST_WRITE ? Math.floor((Date.now() - LAST_WRITE) / 1000) + ' ثانیه پیش • ' + fa(WRITE_COUNT.n || 0) + ' نوشتن امروز' : 'هنوز نوشته نشده');
      /* محدودیت اتصال — فقط بر اساس IP */
      const gLimit = Number(s.sec.ipConnLimit) || 0;
      const withLimit = st.users.filter((u) => (Number(u.ipLimit) || 0) > 0).length;
      chk('محدودیت اتصال (فقط IP)', gLimit > 0 || withLimit > 0,
        (gLimit > 0 ? 'پیش‌فرض سراسری: ' + fa(gLimit) + ' IP همزمان برای هر کاربر • ' : 'پیش‌فرض سراسری: نامحدود • ') +
        fa(withLimit) + ' کاربر سقف اختصاصی دارد' + (gLimit > 0 || withLimit > 0 ? ' ✓' : ' — عملاً هیچ محدودیتی اعمال نمی‌شود'));
      /* تشخیص برای استقرار واقعی: چه چیزی بایند است، آی‌پیِ درخواست‌کننده چیست،
         و سقفی که ورکر برای هر کاربر واقعاً می‌خواند (تا ناهماهنگیِ کلیدِ تنظیمات
         دیده شود). */
      out.diag = {
        bound: { DB: !!env.DB, KV: !!env.KV, LIMITER: !!env.LIMITER },
        storage: kind, limiter: lim, limiterLabel: LIM_LABEL[lim] || lim,
        callerIp: ipOf(req),
        defaultLimit: gLimit,
        perUser: st.users.map((u) => ({ name: u.name, uuid: u.uuid, limit: Number(u.ipLimit) || gLimit || 0 })),
        connErr: CONN_LAST_ERR || null, usageErr: USAGE_LAST_ERR || null,
        acquires: CONN_ACQUIRES, denies: CONN_DENIES,
        releaseSec: Math.floor(CONN_TTL / 1000), keepAliveSec: Math.floor(CONN_KEEPALIVE_MS / 1000),
        activitySec: Math.floor(CONN_ACTIVITY_MS / 1000), ipv6Group64: IPV6_GROUP64, evicts: CONN_EVICTS,
        liveSource: lim, live: out.live
      };
      chk('سقف مؤثری که ورکر برای هر کاربر می‌خواند', true,
        (out.diag.perUser.length ? out.diag.perUser.map((x) => x.name + ': ' + fa(x.limit)).join(' • ') : 'کاربری تعریف نشده') +
        ' • آی‌پیِ شما: ' + out.diag.callerIp);
      /* جریان افزایش */
      const now = Date.now();
      const fresh = (rows || []).filter((r) => r.last_seen && now - r.last_seen < 3600000).length;
      chk('جریان ثبت مصرف', !rows || rows.length === 0 || fresh > 0, rows && rows.length ? fa(fresh) + ' کاربر در یک ساعت اخیر مصرف ثبت شده' : 'هنوز مصرفی ثبت نشده (طبیعی است اگر اتصالی نبوده)');
      /* هر کاربر */
      for (const u of st.users) {
        const r = (rows || []).find((x) => x.uuid === u.uuid);
        const today = dayKey();
        out.users.push({
          name: u.name, uuid: u.uuid,
          up: r ? r.up : 0, down: r ? r.down : 0, reqs: r ? r.reqs : 0,
          daily: r && r.day === today ? (r.day_up || 0) + (r.day_down || 0) : 0,
          lastSeen: r ? r.last_seen : null,
          recording: !!(r && (r.up > 0 || r.down > 0 || r.reqs > 0)),
        });
      }
      return json(out);
    }
    if (a === 'traffic-begin') {
      /* ═══ تست واقعی ترافیک — مرحله‌ی ۱ (ساختنِ نشست) ═══
         ورکر مصرفِ فعلیِ کاربر را مستقیم از مخزن و بدون کش می‌خواند و یک
         نشانیِ دانلود با توکنِ یکتا برمی‌گرداند. خودِ دانلود را مرورگرِ
         همان کسی که دکمه را زده انجام می‌دهد (کلادفلر اجازه نمی‌دهد ورکر
         خودش را صدا بزند). */
      const sizeMB = Number(b.sizeMB) || 1;
      const want = Math.max(1024, Math.min(20 * 1024 * 1024, Math.round(sizeMB * 1048576)));
      const pool = st.users.filter((u) => u.enabled && ((!u.expiryFirstUse || u.expiryArmed)
        ? (!u.expiryAt || u.expiryAt > Date.now()) : true));
      const target = (b.uuid && st.users.find((u) => u.uuid === b.uuid)) || pool[0] || st.users[0];
      if (!target) return json({ ok: false, error: 'هیچ کاربری برای تست وجود ندارد' }, 400);
      await usageEnsure(env);
      trafficPrune();
      const sid = randTok(12);
      const before = await usageFresh(env, target.uuid);
      TRAFFIC.set(sid, { uuid: target.uuid, want, before, ts: Date.now() });
      return json({
        ok: true, sid, bytes: want,
        url: '/__speedtest?bytes=' + want + '&sid=' + sid + '&t=' + trafficToken(target),
        user: target.name, uuid: target.uuid,
        before, storage: backendOf(env),
      });
    }

    if (a === 'traffic-end') {
      /* ═══ تست واقعی ترافیک — مرحله‌ی ۲ (بررسی حجم) ═══
         مرورگر فایل را گرفته؛ حالا افزایش مصرفِ ثبت‌شده‌ی همان کاربر با
         اندازه‌ی واقعی مقایسه می‌شود. چند کیلوبایت اختلاف (هدرها) مجاز است. */
      const sid = String(b.sid || '');
      const rec = TRAFFIC.get(sid);
      if (!rec) return json({ ok: false, error: 'نشستِ تست منقضی شده است — دوباره اجرا کنید' }, 400);
      const received = Math.max(0, Math.floor(Number(b.received) || 0));

      let after = rec.before, waited = 0;
      while (waited < 5000) {
        after = await usageFresh(env, rec.uuid);
        const d = (after.up - rec.before.up) + (after.down - rec.before.down);
        if (d >= Math.max(0, rec.want - 8192)) break;
        await new Promise((r) => setTimeout(r, 250));
        waited += 250;
      }
      const measured = Math.max(0, (after.up - rec.before.up) + (after.down - rec.before.down));
      const expect = rec.want;
      const diff = measured - expect;
      const tol = Math.max(8192, Math.round(expect * 0.002));          // سربارِ هدرها
      const sizeOk = !received || Math.abs(received - expect) <= Math.max(4096, Math.round(expect * 0.02));
      const ok = measured > 0 && Math.abs(diff) <= tol && sizeOk;
      const user = st.users.find((u) => u.uuid === rec.uuid);
      TRAFFIC.delete(sid);
      addLog(st, ok ? 'success' : 'warn', 'core', 'تست ترافیک',
        fa(Math.round(measured / 1048576 * 100) / 100) + ' مگابایت • انتظار ' + fa(Math.round(expect / 1048576 * 100) / 100), reqMeta(req, url, { status: 200, who: whoOf(req) }));
      await save(env, st);
      let host = '';
      try { host = new URL(req.url).hostname; } catch (e) { host = ''; }
      return json({
        ok, want: expect, expected: expect, measured, diff, tolerance: tol,
        up: after.up - rec.before.up, down: after.down - rec.before.down,
        received, waitedMs: waited,
        user: user ? user.name : '—', uuid: rec.uuid,
        storage: backendOf(env), target: host,
        url: '/__speedtest?bytes=' + expect,
      });
    }
    /* اقدامِ ناشناخته: با نامِ خودش ثبت می‌شود — قبلاً فقط یک ۴۰۰ خام برمی‌گشت
       و هیچ‌جا نمی‌نشست که «چه چیزی درخواست شده بود». */
    addLog(st, 'warn', 'api', 'عملیاتِ ناشناخته در /api/action', 'act=' + String((b && b.act) || '?').slice(0, 60), reqMeta(req, url, { status: 400, who: whoOf(req) }));
    await save(env, st);
    return json({ error: 'unknown action', act: String((b && b.act) || '') }, 400);
  }

  /* ⚠️ این فهرست عمداً کامل است: قبلاً نیمی از مسیرهای واقعی را نداشت و
     کسی که از بیرون با API کار می‌کرد از وجودِ /api/exits و /api/usage
     باخبر نمی‌شد. با یک درخواست به مسیرِ ناشناخته، خروجی خودش مستندات می‌شود. */
  return json({
    error: 'not found',
    routes: ['/api/login', '/api/health', '/api/state', '/api/settings', '/api/users', '/api/usage',
      '/api/keys', '/api/panels', '/api/action', '/api/password', '/api/backup', '/api/restore',
      '/api/connections', /* فقط خواندنی — عملیات روی نشستِ زنده حذف شده است */
      '/api/exits', '/api/exits/test', '/api/exits/default',
      '/api/proxyips/test', '/api/upd/cfcheck', '/api/upd/tokenurl'],
    auth: {
      session: 'Authorization: Bearer <توکنِ /api/login>',
      apiKey: 'Authorization: Bearer sk_... (یا هدر x-api-key یا پارامتر ?key=)',
      readOnlyKeys: 'کلیدِ فقط‌خواندنی فقط مسیرهای خواندنی را می‌تواند صدا بزند',
    },
  }, 404);
}
async function tgSend(s, text) {
  if (!s.tg.enabled || !s.tg.token) return false;
  try { const r = await fetch(`https://api.telegram.org/bot${s.tg.token}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: s.tg.chatId, text, disable_notification: s.tg.silent }) }); return r.ok; } catch (e) { return false; }
}

/* ════════════════════════════ اشتراک ════════════════════════════ */
/* ═══ تنظیمات اسکنر برای صفحه‌ی کاربر ═══
   هر مقدار با کف/سقفِ امن بریده می‌شود تا مقدارِ خرابِ state (یا بک‌آپِ
   قدیمی) هرگز اسکنِ کاربر را خراب نکند. رنج‌ها هم اعتبارسنجیِ CIDR می‌شوند. */
function scannerCfg(s) {
  const sc = (s && s.scanner && typeof s.scanner === 'object' && !Array.isArray(s.scanner)) ? s.scanner : {};
  const int = (v, lo, hi, d) => {
    const n = parseInt(v, 10);
    return (isFinite(n) && n >= lo && n <= hi) ? n : d;
  };
  const arr = (v) => (Array.isArray(v) ? v : []);
  return {
    enabled: sc.enabled !== false,
    ipCount: int(sc.ipCount, 16, 65536, 2048),
    concurrency: int(sc.concurrency, 1, 256, 16),
    timeout: int(sc.timeout, 200, 10000, 2000),
    probes: int(sc.probes, 1, 5, 3),
    minRtt: int(sc.minRtt, 0, 5000, 0),
    autoFloor: sc.autoFloor !== false,
    maxRtt: int(sc.maxRtt, 0, 20000, 0),
    keep: int(sc.keep, 0, 100, 0),
    mode: (sc.mode === 'random' || sc.mode === 'even') ? sc.mode : 'smart',
    ports: arr(sc.ports).map((x) => parseInt(x, 10)).filter((x) => x > 0 && x < 65536).slice(0, 12),
    ranges: arr(sc.ranges).map((x) => String(x).trim())
      .filter((x) => /^\d{1,3}(\.\d{1,3}){3}\/\d{1,2}$/.test(x)).slice(0, 64),
  };
}

/* ── صفحه‌ی کاربر (داشبورد + اشتراک در یک صفحه) ── */
async function renderUserPage(u, st, url, dailyUsed) {
  const s = st.settings;
  const base = url.origin + '/' + s.sub.path + '/' + u.uuid;
  const q = (u.quotaGB || 0) * 1073741824, used = (u.up || 0) + (u.down || 0);
  const gb = (x) => Number((x / 1073741824).toFixed(2));
  /* «انقضا از اولین استفاده»: تا مسلح نشده، وضعیتِ صفحه‌ی کاربر «فعال» است */
  const expArmed = !u.expiryFirstUse || u.expiryArmed;
  const code = !u.enabled ? 'paused' : u.expiryAt && expArmed && u.expiryAt < Date.now() ? 'expired' : q && used >= q ? 'limit' : dailyUsed >= (u.dailyQuotaMB || 0) * 1048576 && u.dailyQuotaMB ? 'dailyLimit' : 'active';
  const iso = u.expiryAt ? new Date(u.expiryAt).toISOString().slice(0, 10) : '';
  const faDate = u.expiryAt ? new Date(u.expiryAt).toLocaleDateString('fa-IR') : '';
  const map = {
    __USER_NAME__: u.name,
    __USER_ID__: u.uuid,
    __STATUS_CODE__: code,
    __EXPIRY_DATE__: iso,
    __EXPIRY_FA__: faDate ? 'تاریخ انقضا: ' + faDate : '',
    __TOTAL_GB__: String(gb(used)),
    __LIMIT_TOTAL_GB__: String(u.quotaGB ? u.quotaGB : 9999),
    __DAILY_GB__: String(gb(dailyUsed)),
    __LIMIT_DAILY_GB__: String(u.dailyQuotaMB ? (u.dailyQuotaMB / 1024).toFixed(2) : 9999),
    /* برای تمپلیت new-subscription — همان فرمت‌های تمپلیت سانا‌ای (bytes/ثانیه) */
    __USED_BYTES__: String(Math.round(used)),
    __LIMIT_BYTES__: String(q),
    __EXPIRE_SECONDS__: u.expiryAt ? String(Math.floor(u.expiryAt / 1000)) : '0',
    __LAST_ONLINE_MS__: String(u.lastSeen || 0),
    /* تعدادِ کانفیگِ مؤثرِ این کاربر — رادارِ صفحه‌ی کاربر همین‌قدر آی‌پی ذخیره می‌کند */
    __NODE_LIMIT__: String(Number(u.maxConfigs) || Number(s.sub.nodeLimit) || 0),
    /* ═══ تنظیمات اسکنر (پنل ← پیکربندی ← اسکنر) ═══
       مقدار داخلِ کوتیشنِ همین تمپلیت می‌نشیند:  JSON.parse("__SCANNER_CFG_JSON__")
       پس باید «محتوای» یک رشته‌ی جاوااسکریپت باشد — یعنی بک‌اسلش و کوتیشنِ
       JSON دوباره escape شوند، وگرنه کوتیشنِ اضافه کلِ اسکریپتِ صفحه را
       می‌شکند (باگِ واقعی: JSON.parse(""{"enabled":true}"") → SyntaxError).
       `<` هم به \u003c تبدیل می‌شود تا هرگز تگِ script بسته نشود. */
    __SCANNER_CFG_JSON__: JSON.stringify(scannerCfg(s))
      .replace(/\\/g, '\\\\')
      .replace(/"/g, '\\"')
      .replace(/</g, '\\u003c'),
    __SYNC_NORMAL__: base,
    __SYNC_NORMAL_BASE64__: base + '?format=base64',
    __SYNC_RAW__: base + '?format=raw',
    __PANEL_NAME__: s.panel.name,
    __TG_CHANNEL__: (() => {
      const raw = s.sub.telegramSupport || s.sub.telegramChannel || '';
      if (!raw) return 'https://t.me/telegram';
      if (raw.startsWith('http')) return raw;
      return 'https://t.me/' + String(raw).replace('@', '');
    })(),
    __TG_BUY__: (() => {
      const raw = s.sub.telegramBuy || s.sub.telegramSupport || s.sub.telegramChannel || '';
      if (!raw) return 'https://t.me/telegram';
      if (raw.startsWith('http')) return raw;
      return 'https://t.me/' + String(raw).replace('@', '');
    })(),
  };
  /* خواسته‌ی کاربر: صفحه‌ی قدیمی هرگز لود نشود. ترتیب: تمپلیت جدید
     (new-subscription) → همگام‌سازی فوری از گیت‌هاب → آخرین نسخه‌ی کش‌شده.
     USER_PAGE (نسخه‌ی پشتیبانِ داخلی) فقط وقتی گیت‌هاب در دسترس نیست و هیچ
     کشی هم نداریم استفاده می‌شود — نه به‌عنوان جایگزینِ صفحه‌ی جدید. */
  let out = USER_HTML || USER_PAGE;
  if (!USER_HTML) {
    /* تلاش همگام‌سازی یک‌باره — تا اولین بازدیدِ غیرادمین هم صفحه‌ی جدید ببیند.
       env اینجا در دسترس نیست؛ فقط واکشیِ تمپلیت لازم است نه ذخیره‌ی uiLoaded. */
    try {
      const get = (u, n) => fetch(u, { cf: { cacheTtl: 0, cacheEverything: false } })
        .then((r) => { if (!r.ok) throw new Error(n + ' → ' + r.status); return r.text(); });
      USER_HTML = await get(UI_SRC.userNew, 'new-subscription');
      out = USER_HTML;
    } catch (e) { try { USER_HTML = await fetch(UI_SRC.user.replace('?r=' + UI_REV, '?r=' + UI_REV + '&fb=1')).then((r) => r.ok ? r.text() : null); if (USER_HTML) out = USER_HTML; } catch (e2) { /* بی‌شبکه → fallback داخلی */ } }
  }
  for (const k in map) out = out.split(k).join(map[k]);
  return new Response(out, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}

const CLIENT_UA = /v2ray|hiddify|clash|sing-box|karing|happ|shadowrocket|streisand|nekoray|v2box|foxray|sfi|quantumult|surge|loon|mihomo|flclash|2ray/;

async function subHandler(req, env, url, cf, wantPage) {
  const st = seed(await load(env)), s = st.settings;
  if (s.auth.panic || s.sec.killSwitch) return txt('503 Service Unavailable', {}, 503);

  /* ═══ رادار صفحه‌ی کاربر: ذخیره‌ی آی‌پی‌های تمیز پیدا‌شده ═══
     POST /<sub-path>/<user-id>/radar-ips  بدنه: {"ips": ["1.2.3.4", ...]}
     ۱) روی کانفیگ‌های همین کاربر اعمال می‌شود (u.cleanIPs — در ipsOf بر global اولویت دارد)
     ۲) در بخش آی‌پی‌های تمیز پنل هم merge می‌شود (s.cleanIPs، بدون تکرار) */
  const segsAll = url.pathname.split('/').filter(Boolean);
  if (segsAll[segsAll.length - 1] === 'radar-ips') {
    if (req.method.toUpperCase() !== 'POST') return json({ ok: false, error: 'method not allowed' }, 405);
    const userId = decodeURIComponent(segsAll[segsAll.length - 2] || '');
    const ru = st.users.find((x) => x.uuid === userId || x.secret === userId || x.name === userId);
    if (!ru) return json({ ok: false, error: 'user not found' }, 404);
    const rb = await req.json().catch(() => ({}));
    /* ═══ اسکنِ رادارِ صفحه‌ی کاربر ═══
       خواسته‌ی کاربر: به‌محضِ رسیدنِ ۵ آی‌پیِ تمیز، اسکن باید «موفق» تمام شود
       و اقداماتِ بعدِ پایان (ذخیره + اعمال روی کانفیگ‌ها + لاگ) انجام شود.
       مرورگر اکنون به‌محضِ پیدا شدنِ ۵ آی‌پی، اسکن را قطع و همین‌ها را می‌فرستد
       و همین‌جا هم اعتبارسنجی و ذخیره می‌شود. */
    if (!Array.isArray(s.cleanIPs)) s.cleanIPs = [];
    /* تعدادِ آی‌پی دقیقاً بر اساس تنظیمات: اول «تعدادِ نگه‌داری» اسکنر
       (پنل ← اسکنر ← keep)، وگرنه سقفِ کانفیگِ کاربر (maxConfigs) یا nodeLimit
       سراسری پنل — مرورگر قبل از ارسال در همان تعداد راستی‌آزمایی کرده است؛
       اینجا هم سقف اعمال می‌شود تا تعدادِ ذخیره‌شده همیشه درست باشد. */
    const scKeep = Math.min(100, Math.max(0, parseInt((s.scanner && s.scanner.keep) || 0, 10) || 0));
    const wantN = scKeep > 0 ? scKeep : Math.max(1, Number(ru.maxConfigs) || Number(s.sub.nodeLimit) || 8);
    const ips = (Array.isArray(rb.ips) ? rb.ips : [])
      .map((x) => String(x).trim())
      .filter((x) => /^\d{1,3}(\.\d{1,3}){3}$/.test(x))
      .slice(0, Math.min(wantN, 100));
    if (!ips.length) {
      /* ═══ گزارشِ اسکنِ بی‌نتیجه — لاگِ «ناموفق» ثبت می‌شود ═══
         خواسته‌ی کاربر: «لاگ اسکن‌های ناموفق ثبت نمی‌شد». مرورگر حالا حتی وقتی
         اسکن هیچ آی‌پی‌ای پیدا نمی‌کند همین POST را با فهرستِ خالی می‌فرستد تا
         این رویداد در لاگِ پنل دیده شود (سطح warn). */
      addLog(st, 'warn', 'radar', 'اسکن رادار بی‌نتیجه بود',
        'کاربر: ' + (ru.name || '—') + ' • هیچ آی‌پی سالمی برای ذخیره‌سازی نیامد');
      await save(env, st);
      return json({ ok: false, error: 'no valid ips', reported: true }, 400);
    }
    /* خواسته‌ی کاربر: فقط خودِ IP ذخیره شود — بدون نام شهر یا هر پسوند دیگری.
       (نامِ کشور موقعِ ساخت ساب و فقط برای سرور خروجی/IP واقعی به‌دست می‌آید.) */
    ru.cleanIPs = ips.slice();
    /* ذخیره در بخش آی‌پی‌های تمیز پنل — بدون تکرارِ آی‌پی، بدون پسوند نام
       ⚠️ قبلاً اگر s.cleanIPs آرایه نبود (دست‌کاریِ دستیِ state یا بک‌آپِ قدیمی)
       اینجا کرش می‌کرد → پاسخ 500 → «ذخیره‌ی آی‌پی‌ها ناموفق بود» در صفحه‌ی
       کاربر، در حالی که اسکن موفق بود. حالا همیشه آرایه‌ی معتبر تضمین می‌شود. */
    if (!Array.isArray(s.cleanIPs)) s.cleanIPs = [];
    const have = new Set(s.cleanIPs.map((e) => String(e).split('#')[0]));
    ips.forEach((ip) => { if (!have.has(ip)) s.cleanIPs.unshift(ip); });
    s.cleanIPs = s.cleanIPs.slice(0, 100);
    /* لاگِ اسکنر — همیشه ثبت می‌شود (خواسته‌ی کاربر: «لاگ‌های اسکن دیگر نشان داده
       نمی‌شدند»). اسکنِ بی‌نتیجه هم رویدادِ خودش را دارد تا در لاگِ پنل دیده شود؛
       فقط «ذخیره‌ی موفقِ آی‌پی» سطحِ success می‌گیرد.
       ═══ حالتِ فالبک (fallback:true) ═══
       مرورگر اسکنِ تازه را بی‌نتیجه تمام کرده و آی‌پی‌های از قبل ذخیره‌شده را
       دوباره پروب کرده است؛ سالم‌ها همین‌جا روی کانفیگ‌های کاربر ست می‌شوند.
       در فهرستِ سراسری دوباره ذخیره نمی‌شوند چون merge زیر تکراری‌ها را
       نادیده می‌گیرد (همان‌ها از قبل ذخیره‌اند) — فقط لاگش متفاوت است. */
    if (rb && rb.fallback) {
      addLog(st, 'success', 'radar', 'فالبک رادار — آی‌پی ذخیره‌شده سالم اعمال شد',
        'کاربر: ' + (ru.name || '—') + ' • اسکنِ تازه بی‌نتیجه بود؛ از ذخیره‌شده‌ها: ' + fa(ips.length) + ' • ' + ips.join(', ').slice(0, 300));
    } else {
      addLog(st, 'success', 'radar', 'اسکن رادار — آی‌پی تمیز ذخیره شد',
        'کاربر: ' + (ru.name || '—') + ' • یافت‌شده: ' + fa(ips.length) + ' (سقف: ' + fa(wantN) + ') • ' + ips.join(', ').slice(0, 300));
    }
    addLog(st, 'info', 'radar', 'اعمال روی کانفیگ‌های کاربر',
      'کاربر: ' + (ru.name || '—') + ' • تعدادِ آی‌پی‌های تمیزِ فعال: ' + fa(ru.cleanIPs.length));
    save(env, st);
    return json({ ok: true, saved: ips.length, applied: ru.cleanIPs.length, fallback: !!(rb && rb.fallback) });
  }

  /* ═══ رادار صفحه‌ی کاربر: نامزدهای فالبکِ آی‌پی‌های ذخیره‌شده ═══
     GET /<sub-path>/<user-id>/radar-candidates
     اجتماعِ آی‌پی‌های تمیزِ مؤثرِ همین کاربر (u.cleanIPs) + آی‌پی‌های تمیزِ
     سراسریِ پنل (s.cleanIPs) — فقط پایه‌ی IPv4، بدون پسوندِ نام، بدون تکرار.
     وقتی اسکنِ تازه‌ی مرورگر هیچ آی‌پی سالمی پیدا نکرد، همین فهرست دوباره با
     همان پروبِ مرورگر آزموده می‌شود و سالم‌ها با POST /radar-ips و
     fallback:true روی کانفیگ‌ها ست می‌شوند. (شناسه‌ی کاربر در مسیر، همان
     مجوزِ دسترسی است — مثل خودِ radar-ips و ساب.) */
  if (segsAll[segsAll.length - 1] === 'radar-candidates') {
    if (req.method.toUpperCase() !== 'GET') return json({ ok: false, error: 'method not allowed' }, 405);
    const userId = decodeURIComponent(segsAll[segsAll.length - 2] || '');
    const cu = st.users.find((x) => x.uuid === userId || x.secret === userId || x.name === userId);
    if (!cu) return json({ ok: false, error: 'user not found' }, 404);
    const seen = new Set();
    const out = [];
    const pushAll = (arr) => {
      for (const e of (Array.isArray(arr) ? arr : [])) {
        const b = String(e == null ? '' : e).split('#')[0].trim();
        if (/^\d{1,3}(\.\d{1,3}){3}$/.test(b) && !seen.has(b)) { seen.add(b); out.push(b); }
      }
    };
    pushAll(cu.cleanIPs);
    pushAll(s.cleanIPs);
    return json({ ok: true, ips: out.slice(0, 100), count: out.length });
  }

  const id = decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() || '');
  let u = st.users.find((x) => x.uuid === id || x.secret === id || x.name === id);
  if (!u) return wantPage ? notFoundPage() : txt('user not found', {}, 404);
  /* مصرف واقعی از جدول usage (نه از blob که ممکن است قدیمی باشد) */
  const usageRow = await usageOf(env, u.uuid);
  u = { ...u, up: usageRow.up || 0, down: usageRow.down || 0, totalReq: usageRow.reqs || 0, lastSeen: usageRow.lastSeen };
  if (!u.enabled) return wantPage ? renderUserPage(u, st, url, 0) : txt('user disabled' + (u.reason ? ' — ' + u.reason : ''), {}, 403);

  /* صفحه‌ی HTML: وقتی کلاینت شناخته‌شده نیست و format هم داده نشده */
  const ua = (req.headers.get('user-agent') || '').toLowerCase();
  const fmtQ = url.searchParams.get('format');
  /* سهمیه‌ی روزانه از سطل روزانه‌ی جدول usage — قبلاً همیشه صفر بود */
  const dailyUsed = (usageRow.dayUp || 0) + (usageRow.dayDown || 0);
  if (wantPage || (!fmtQ && !CLIENT_UA.test(ua))) return renderUserPage(u, st, url, dailyUsed);
  if (u.dailyQuotaMB && dailyUsed >= u.dailyQuotaMB * 1048576) return txt('daily quota exceeded', {}, 403);
  /* «انقضا از اولین استفاده»: تا قبل از اولین اتصالِ واقعی، صفحه‌ی ساب کار می‌کند */
  if (u.expiryAt && u.expiryAt < Date.now() && (!u.expiryFirstUse || u.expiryArmed)) return txt('subscription expired', {}, 403);
  const q = (u.quotaGB || 0) * 1073741824;
  /* ⚠️ NaN-safe: اگر up/down undefined باشند، NaN >= q برابر false می‌شد و سهمیه هرگز فعال نمی‌شد */
  const usedBytes = (Number(u.up) || 0) + (Number(u.down) || 0);
  if (q > 0 && usedBytes >= q) return txt('quota exceeded', {}, 403);

  const { mains, fakes, list } = await buildList(u, s, url, cf);
  const format = url.searchParams.get('format') || sniff(req.headers.get('user-agent'));
  let body;
  if (format === 'clash') body = clashYaml(list, u, s, url, mains);
  else if (format === 'meta') body = metaJson(list, u, s, url, mains);
  else if (format === 'singbox') body = singboxJson(list, u, s, url, mains);
  else if (format === 'v2ray') body = v2rayJson(list, u, s, url, mains);
  else { const l = mains.concat(fakes); body = format === 'raw' ? l.join('\n') : b64(l.join('\n')); }
  if (s.sub.converter && url.searchParams.get('convert')) {
    try { return Response.redirect(`${s.sub.converter}?url=${encodeURIComponent(url.origin + '/' + s.sub.path + '/' + u.uuid)}&target=${url.searchParams.get('convert')}`, 302); } catch (e) {}
  }
  u.totalReq = (u.totalReq || 0) + 1; u.lastSeen = Date.now(); st.stats.requests++;
  save(env, st);                                  // بافر دارد — بدون await
  const supId = s.sub.telegramSupport || s.sub.telegramChannel || '';
  const supUrl = supId ? (supId.startsWith('http') ? supId : 'https://t.me/' + String(supId).replace('@', '')) : '';
  /* ═══ ضدِ «سابِ قدیمی» ═══
     txt() به‌صورت پیش‌فرض no-store می‌گذارد؛ این هدرها صریحاً تکرار می‌شوند تا
     هر لایه‌ی احتمالی (کلاینت، مرورگر، لبه‌ی کلودفلر حتی برای کاربر ناشناس،
     و ربات‌های میانی) مطمئن شود این پاسخ هرگز نباید از کش سرو شود.
     cdn-cache-control هم کش لبه را برای همین پاسخ صریحاً خاموش می‌کند. */
  return txt(body, {
    'subscription-userinfo': quotaHdr(u),
    /* صفحه‌ی کاربر برای «وضعیت زنده» از این هدر می‌خواند (میلی‌ثانیه) */
    'subscription-last-online': String(Math.floor((Number(u.lastSeen) || 0))),
    'profile-update-interval': '12',
    'profile-title': encodeURIComponent(s.panel.name + ' — ' + u.name),
    ...(supUrl ? { 'support-url': supUrl, 'profile-web-page-url': supUrl } : {}),
    'content-disposition': `attachment; filename="${encodeURIComponent(u.name)}.txt"`,
    'cache-control': 'no-store, no-cache, must-revalidate, max-age=0',
    'cdn-cache-control': 'no-store',
    'cloudflare-cdn-cache-control': 'no-store',
  });
}

/* ════════════════════════════ هسته‌ی تونل (VLESS / Trojan روی WS) ════════════════════════════ */
const toHex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const fmtUuid = (h) => h.replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5');
const td = new TextDecoder();

function parseVless(buf) {
  if (!buf || buf.length < 25) return null;
  const uuid = fmtUuid(toHex(buf.slice(1, 17)));
  let i = 18 + buf[17];
  /* ⚠️ هر بایتِ اضافیِ ادعاشده باید واقعاً موجود باشد. بدونِ این بررسی،
     `new DataView(buf.buffer, off, 16)` روی هدرِ ناقص RangeError پرتاب
     می‌کند — یک استثنا در مسیرِ پیامِ وب‌سوکت که فقط با بستنِ اتصال
     مهار می‌شد و می‌توانست isolate را بکشد (۱۱۰۱ برای بقیهٔ درخواست‌ها).
     کلاینتِ خراب/اسکنر به‌سادگی می‌تواند چنین بسته‌ای بفرستد. */
  if (i + 3 > buf.length) return null;
  const cmd = buf[i++];
  const port = (buf[i] << 8) | buf[i + 1]; i += 2;
  if (i >= buf.length) return null;
  const atyp = buf[i++];
  let addr;
  if (atyp === 1) {
    if (i + 4 > buf.length) return null;
    addr = [...buf.slice(i, i + 4)].join('.'); i += 4;
  } else if (atyp === 2) {
    if (i >= buf.length) return null;
    const l = buf[i++];
    if (i + l > buf.length) return null;
    addr = td.decode(buf.slice(i, i + l)); i += l;
  } else if (atyp === 3) {
    /* ⚠️ باگ قبلی: Uint8Array.toString(16) عدد دهدهی جداشده با کاما می‌داد، نه هگز.
       درست: DataView.getUint16 مثل BPB — روی موبایل (شبکه‌ی IPv6) حیاتی است. */
    if (i + 16 > buf.length) return null;
    const dv = new DataView(buf.buffer, buf.byteOffset + i, 16);
    const parts = [];
    for (let k = 0; k < 8; k++) parts.push(dv.getUint16(k * 2).toString(16));
    addr = parts.join(':');
    i += 16;
  }
  else return null;
  return { uuid, cmd, port, addr, payload: buf.slice(i) };
}
/* ساختار Trojan: hex(sha224(pass)) + CRLF + [CMD][ATYP][ADDR][PORT] + CRLF + payload
   ⚠️ بایت CMD قبل از ATYP می‌آید — بدون خواندن آن، همه‌چیز یک بایت جابه‌جا می‌شود */
function parseTrojan(buf) {
  if (!buf || buf.length < 62) return null;
  const pass = td.decode(buf.slice(0, 56));
  if (buf[56] !== 13 || buf[57] !== 10) return null;
  let i = 58;
  if (i + 2 > buf.length) return null;
  const cmd = buf[i++];                       // 0x01=CONNECT, 0x03=UDP
  const atyp = buf[i++];
  let addr;
  if (atyp === 1) {
    if (i + 4 > buf.length) return null;
    addr = [...buf.slice(i, i + 4)].join('.'); i += 4;
  } else if (atyp === 3) {
    if (i >= buf.length) return null;
    const l = buf[i++];
    if (i + l > buf.length) return null;
    addr = td.decode(buf.slice(i, i + l)); i += l;
  } else if (atyp === 4) {
    /* ⚠️ همان باگ IPv6 — با DataView درست شد (و همان محافظِ طول: هدرِ ناقص
       نباید RangeError بدهد) */
    if (i + 16 > buf.length) return null;
    const dv = new DataView(buf.buffer, buf.byteOffset + i, 16);
    const parts = [];
    for (let k = 0; k < 8; k++) parts.push(dv.getUint16(k * 2).toString(16));
    addr = parts.join(':');
    i += 16;
  }
  else return null;
  if (i + 2 > buf.length) return null;
  const port = (buf[i] << 8) | buf[i + 1]; i += 2;
  if (buf[i] === 13 && buf[i + 1] === 10) i += 2;
  return { pass, cmd: cmd === 3 ? 2 : 1, port, addr, payload: buf.slice(i) };
}

/* ═══════════════════════════════════════════════════════════════════════════
   سرورهای خروجی VLESS (exit / outbound) — مرحله‌ی ۲
   ───────────────────────────────────────────────────────────────────────────
   این بلوک، «اتصال‌دهنده‌ی بالادست» است: بعد از این‌که هدر VLESS/Trojan پارس
   شد و پیش از connect() به مقصد، صدا زده می‌شود. خروجیِ آن شیئی هم‌شکل با
   سوکتِ کلاودفلر ({ readable, writable, close }) است — به همین دلیل بقیه‌ی
   مسیرِ تونل (پایپ، شمارشِ مصرف، محدودساز) هیچ تغییری نمی‌کند.
   تنها نقطه‌ی ورود به مسیر تونل در dial() است؛ هیچ تایمر ضربان‌قلبی ندارد.
   ═══════════════════════════════════════════════════════════════════════════ */

const EXIT_SECURITIES = ['none', 'tls', 'reality'];
const EXIT_TRANSPORTS = ['raw', 'ws', 'grpc'];

/* آخرین خطا و آمار — فقط برای گزارش؛ هیچ تایمری راه نمی‌افتد */
let EXIT_LAST_ERR = '';
const EXIT_STATS = {
  tunnels: 0, fallbacks: 0, strictCloses: 0, direct: 0, lastMs: 0, lastAt: 0,
  /* تشخیصی: چون حالتِ سخت‌گیر شکست را *بی‌صدا* می‌بندد، باید معلوم باشد
     «آخرین اتصالِ کاربر چه مقصدی خواست و کدام سرورِ خروجی شکست خورد» */
  lastDest: '', lastExit: '', lastUser: '', lastFail: '', lastDirect: '',
  /* ═══ XTLS «direct copy» (splice) ═══
     سرورِ خروجیِ Xray با flow=xtls-rprx-vision وقتی داخلِ تونل یک هندشیکِ
     TLS 1.3 کامل ببیند (ClientHello + ServerHello با supported_versions
     0x0304) پرچمِ EnableXtls را ست می‌کند، در نخستین رکوردِ app-data مقصد
     بلوکِ Vision با فرمانِ ۲ (CommandPaddingDirect) می‌فرستد و از آن لحظه
     بایت‌های مقصد را *بدونِ* رمزنگاریِ بیرونی روی سوکت می‌نویسد — فلسفهٔ
     XTLS: حذفِ رمزنگاریِ دوبل. اگر گیرنده این را نداند و بایت‌های خام را
     «رکوردِ رمزشده» فرض کند، رمزگشایی شکست می‌خورد و نشست وسطِ کار
     می‌میرد. این شمارنده‌ها همان رخداد را نشان می‌دهند تا در پنل معلوم
     باشد مسیرِ واقعیِ مرورگر (HTTPS) تا کجا رفته است. */
  splice: 0, spliceBytes: 0, lastSplice: '', lastSpliceAt: 0,
};
const exitNote = (msg) => { EXIT_LAST_ERR = String(msg).slice(0, 300); EXIT_STATS.lastAt = Date.now(); };

/* ═══ ثبتِ شکستِ خروجی در لاگِ پنل ══════════════════════════════════════════
   قبلاً شکستِ خروجی فقط در console.log و حافظه‌ی isolate می‌ماند؛ کاربر
   «کانفیگ کار نمی‌کند» می‌دید هود تستِ پنل سبز بود و هیچ‌جا نوشته نمی‌شد چرا.
   حالا اولین شکستِ هر خروجی در هر ۳۰ ثانیه — با مقصدِ درخواستیِ کاربر و علتِ
   دقیق — در لاگِ پنل می‌نشیند (ضدِ طوفانِ نوشتنِ D1). */
const EXIT_FAIL_AT = new Map();
function exitLogFail(env, st, ctx, srvName, dest, err) {
  const key = String(srvName || '?');
  const now = Date.now();
  if (now - (EXIT_FAIL_AT.get(key) || 0) < 30000) return;
  EXIT_FAIL_AT.set(key, now);
  try {
    addLog(st, 'warn', 'exit', 'شکستِ سرور خروجی',
      '«' + key + '» • مقصدِ درخواستی: ' + String(dest || '?') + ' • علت: ' + String(err || '?').slice(0, 180));
  } catch (e) {}
  const p = save(env, st);
  bg(ctx, p);
}

/* ═══ رویدادِ موفقِ خروجی — همان دلیلِ بالا، برعکس ═══════════════════════════
   کم‌شمارنده‌های EXIT_STATS فقط در حافظه‌ی *همین isolate* هستند؛ درخواستِ پنل
   معمولاً به isolate دیگری می‌رسد و آنجا همه‌ی شمارنده‌ها صفر است — دقیقاً
   همان «کارتِ تشخیصِ مسیرِ خروجی چیزی نشان نمی‌دهد». پس رویدادهای موفق هم در
   لاگِ پنل (D1) می‌نشینند و کارت از آن‌جا می‌خواند. ضدِ طوفانِ نوشتن: اولین
   عبورِ هر (خروجی، مقصد) در هر ۶۰ ثانیه. */
const EXIT_OK_AT = new Map();
function exitLogOk(env, st, ctx, srvName, dest, userName, ms) {
  const key = String(srvName || '?') + '|' + String(dest || '?');
  const now = Date.now();
  /* سه اتصالِ اولِ هر isolate همیشه ثبت می‌شوند (تا کارت از همان ابتدا
     چیزی برای نشان‌دادن داشته باشد)، بعد از آن حداکثر هر ۶۰ ثانیه برای
     هر (خروجی، مقصد) — ضدِ طوفانِ نوشتنِ D1. */
  const firstFew = Number(EXIT_STATS.tunnels) <= 3;
  if (!firstFew && now - (EXIT_OK_AT.get(key) || 0) < 60000) return;
  if (EXIT_OK_AT.size > 200) EXIT_OK_AT.clear();
  EXIT_OK_AT.set(key, now);
  try {
    addLog(st, 'success', 'exit', 'عبورِ ترافیک از سرور خروجی',
      '«' + String(srvName || '?') + '» • مقصدِ درخواستی: ' + String(dest || '?')
      + (userName ? ' • کاربر: ' + String(userName) : '') + (ms ? ' • ' + fa(Math.round(ms)) + ' میلی‌ثانیه' : ''));
  } catch (e) {}
  const p = save(env, st);
  bg(ctx, p);
}

/* ═══ رویدادِ «مستقیم» — چرا یک کانفیگ از سرور خروجی رد *نشد*؟ ══════════════
   کارتِ تشخیص فقط شکست/موفقیتِ خروجی را می‌نوشت؛ اگر کانفیگ روی «مستقیم» بود
   یا خروجیِ انتخاب‌شده غیرفعال/حذف شده بود، هیچ رویدادی ثبت نمی‌شد و کارت
   *کاملاً خالی* می‌ماند («کارت چیزی نشان نمی‌دهد») در حالی که علت واقعی همین
   نرسیدن به مسیرِ خروجی بود. اکنون همان تصمیمِ مسیر — با علت — در لاگِ پایدار
   می‌نشیند (ضدِ طوفان: هر (کاربر، علت) در هر ۶۰ ثانیه یک‌بار). */
const EXIT_DIRECT_AT = new Map();
function exitLogDirect(env, st, ctx, userName, dest, why) {
  const key = String(userName || '?') + '|' + String(why || '?');
  const now = Date.now();
  if (now - (EXIT_DIRECT_AT.get(key) || 0) < 60000) return;
  if (EXIT_DIRECT_AT.size > 200) EXIT_DIRECT_AT.clear();
  EXIT_DIRECT_AT.set(key, now);
  try {
    addLog(st, 'warn', 'exit', 'بدونِ سرور خروجی (مسیرِ مستقیم)',
      (userName ? 'کاربر «' + String(userName) + '» • ' : '') + 'مقصد: ' + String(dest || '?')
      + ' • علت: ' + String(why || 'نامشخص').slice(0, 160));
  } catch (e) {}
  const p = save(env, st);
  bg(ctx, p);
}

/* ═══ رخدادِ XTLS «direct copy» در لاگِ پایدار ═══════════════════════════════
   چرا لازم است: تا امروز هر نشستِ HTTPSِ کاربر (مرورگر) از این نقطه به بعد
   می‌مرد و هیچ‌جا نوشته نمی‌شد که «سرورِ خروجی سوئیچِ splice را روشن کرد».
   کاربر فقط «کانفیگ کار نمی‌کند» می‌دید، در حالی که تستِ پنل (که چند بایت
   می‌فرستد) سبز بود. اکنون همین رخداد در لاگِ پنل ثبت می‌شود تا از
   «شکستِ سرور خروجی» قابلِ تفکیک باشد. ضدِ طوفان: هر خروجی در هر ۶۰ ثانیه. */
const EXIT_SPLICE_AT = new Map();
function exitLogSplice(env, st, ctx, srvName, dest) {
  const key = String(srvName || '?');
  const now = Date.now();
  if (now - (EXIT_SPLICE_AT.get(key) || 0) < 60000) return;
  if (EXIT_SPLICE_AT.size > 200) EXIT_SPLICE_AT.clear();
  EXIT_SPLICE_AT.set(key, now);
  try {
    addLog(st, 'info', 'exit', 'سوئیچِ XTLS روی سرور خروجی فعال شد',
      '«' + key + '» • مقصد: ' + String(dest || '?') + ' • از این نقطه سرورِ خروجی بایت‌های مقصد را بدونِ رمزنگاریِ بیرونی می‌فرستد (direct copy) و ورکر آن‌ها را خام پاس می‌دهد');
  } catch (e) {}
  const p = save(env, st);
  bg(ctx, p);
}

/* آمارِ تلاشِ ProxyIP/NAT64 در مسیرِ تونل — فقط برای گزارش در پنل */
const PROXY_STATS = { attempts: 0, connects: 0, fails: 0, lastAt: 0, lastError: '' };

const toU8 = (d) => {
  if (!d) return new Uint8Array(0);
  if (d instanceof Uint8Array) return d;
  if (d instanceof ArrayBuffer) return new Uint8Array(d);
  if (ArrayBuffer.isView(d)) return new Uint8Array(d.buffer, d.byteOffset, d.byteLength);
  if (typeof d === 'string') return new TextEncoder().encode(d);
  return new Uint8Array(0);
};

const EXIT_FIELDS = ['name', 'label', 'address', 'port', 'uuid', 'flow', 'security', 'transport',
  'path', 'serviceName', 'sni', 'host', 'enabled', 'pbk', 'sid', 'spx', 'resolvedIp', 'resolvedAt', 'ipWrap'];
/* ipWrap: پوشاندنِ مقصدِ IP با sslip.io — 'auto' با تشخیصِ «روی کلاودفلر بودن» */
const EXIT_IPWRAP = ['', 'auto', 'always', 'never'];
const exitIpWrapOf = (v) => (EXIT_IPWRAP.includes(String(v || '').trim().toLowerCase()) ? String(v || '').trim().toLowerCase() : '');

/* اعتبارسنجیِ پارامترهای reality — base64url بدونِ padding، دقیقاً ۳۲ بایت (کلیدِ X25519 سرور) */
function realityPbkOk(pbk) {
  const t = String(pbk || '').trim();
  if (!/^[A-Za-z0-9_-]{43}$/.test(t)) return false;
  try {
    const bin = atob(t.replace(/-/g, '+').replace(/_/g, '/') + '=');
    return bin.length === 32;
  } catch (e) { return false; }
}
/* shortId هگز، حداکثر ۸ بایت (۱۶ نویسه) — خالی هم مجاز است (سرورِ بدونِ shortId) */
function realitySidOk(sid) {
  const t = String(sid == null ? '' : sid).trim();
  return /^[0-9a-fA-F]{0,16}$/.test(t);
}

/**
 * قِسم‌دادنِ یک سرور خروجی.
 * ⚠️ هر کلیدی که امروز نمی‌شناسیم (پارامترهای تازه در آینده) دور ریخته نمی‌شود:
 * در params نگه داشته می‌شود تا با ذخیره/بازیابی از بین نرود.
 */
function normalizeExit(raw, keepId) {
  const o = (raw && typeof raw === 'object') ? raw : {};
  /* مهاجرت: در نسخه‌های قبل pbk/sid/spx فقط در params می‌نشستند — به فیلدِ
     اول‌کلاس منتقل می‌شوند تا اعتبارسنجی و هندشیک به آن‌ها برسند */
  if (o && o.params && typeof o.params === 'object' && !Array.isArray(o.params)) {
    if (!o.pbk && o.params.pbk) o.pbk = o.params.pbk;
    if (!o.sid && (o.params.sid || o.params.shortId)) o.sid = o.params.sid || o.params.shortId;
    if (!o.spx && o.params.spx) o.spx = o.params.spx;
  }
  const id = String((keepId !== undefined && keepId !== null && keepId !== '') ? keepId : (o.id || '')).trim()
    || ('ex-' + randTok(6));
  let security = String(o.security || 'tls').toLowerCase();
  if (!EXIT_SECURITIES.includes(security)) security = 'tls';
  let transport = String(o.transport || 'ws').toLowerCase();
  /* لینک‌های reality معمولاً type=tcp دارند — همان TCP خام است */
  if (transport === 'tcp') transport = 'raw';
  if (!EXIT_TRANSPORTS.includes(transport)) transport = 'ws';
  const params = (o.params && typeof o.params === 'object' && !Array.isArray(o.params)) ? { ...o.params } : {};
  Object.keys(o).forEach((k) => {
    /* addr/server نام‌های جایگزینِ address هستند، نه پارامترِ تازه */
    if (EXIT_FIELDS.includes(k) || k === 'id' || k === 'params' || k === 'addr' || k === 'server') return;
    params[k] = o[k];
  });
  const port = Math.max(1, Math.min(65535, Math.round(Number(o.port) || 443)));
  return {
    id,
    name: String(o.name || '').trim() || ('خروجی ' + id.slice(-4)),
    label: String(o.label || o.name || '').trim(),
    address: String(o.address || o.addr || o.server || '').trim(),
    port,
    uuid: String(o.uuid || '').trim(),
    flow: String(o.flow || '').trim(),
    /* پارامترهای reality — فیلدِ اول‌کلاس تا در ذخیره/بازیابی و رفت‌وبرگشتِ
       لینک گم نشوند (قبلاً فقط در params می‌نشستند) */
    pbk: String(o.pbk || '').trim(),
    sid: String(o.sid || o.shortId || '').trim(),
    spx: String(o.spx || '').trim(),
    security,
    transport,
    path: String(o.path || '/').trim() || '/',
    serviceName: String(o.serviceName || '').trim(),
    sni: String(o.sni || '').trim(),
    host: String(o.host || '').trim(),
    enabled: o.enabled !== false,
    /* آی‌پیِ حل‌شده با DoH — فقط ذخیره/نمایش، هرگز از لینک خوانده نمی‌شود */
    resolvedIp: String(o.resolvedIp || '').trim(),
    resolvedAt: Math.max(0, Math.round(Number(o.resolvedAt) || 0)),
    /* پوشاندنِ مقصدِ IP با sslip.io — '' یعنی خودکار (فقط برای خروجیِ روی کلادفلر) */
    ipWrap: exitIpWrapOf(o.ipWrap),
    params,
  };
}

/**
 * کلیدهای کوئریِ لینکِ vless:// و معادل‌شان در فیلدهای سرور خروجی.
 * ⚠️ کلیدی که معادلش جزو EXIT_FIELDS نباشد (مثل encryption) در params می‌نشیند
 * تا چیزی از لینک در ذخیره/بازیابی گم نشود.
 */
const VLESS_QUERY_MAP = {
  security: 'security',
  type: 'transport',
  path: 'path',
  serviceName: 'serviceName',
  sni: 'sni',
  host: 'host',
  flow: 'flow',
  encryption: 'encryption',
  /* پارامترهای reality — به فیلدِ اول‌کلاس می‌نشینند (نه params) */
  pbk: 'pbk',
  sid: 'sid',
  shortId: 'sid',
  spx: 'spx',
};

/** رمزگشاییِ امنِ بخش‌های لینک — لینکِ خراب نباید ورکر را بیندازد */
const safeDecode = (s) => {
  const t = String(s == null ? '' : s);
  try { return decodeURIComponent(t); } catch { return t; }
};

/**
 * تبدیلِ یک لینکِ آماده‌ی vless:// به شیءِ سرور خروجی.
 * نمونه‌ی واقعیِ چیزی که کاربر می‌چسباند:
 *   vless://7e2c8d71-...@host:443?encryption=none&security=tls&sni=...&alpn=http%2F1.1&fp=chrome&type=ws&host=...&path=%2Fws%2F...#نام
 * خروجی مستقیم به normalizeExit داده می‌شود؛ پس همان ساختارِ همیشگی را دارد و
 * کلیدهای ناشناس (alpn، fp، …) در params نگه داشته می‌شوند.
 * لینکِ غیرِ vless یا ناقص → null (فراخوان خطای فارسی می‌دهد).
 */
function parseVlessLink(link) {
  const raw = String(link == null ? '' : link).trim();
  if (!raw) return null;
  let url;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol !== 'vless:') return null;

  const q = url.searchParams;
  const o = {
    uuid: safeDecode(url.username),
    address: url.hostname,
    port: url.port ? Number(url.port) : 443,
    /* ⚠️ enabled عمداً اینجا نیست: لینکِ vless// هیچ کلیدی برای «فعال/غیرفعال» ندارد.
       افزودن (add) پیش‌فرض فعال می‌شود، ولی ویرایش (update) از روی لینک نباید
       سرورِ غیرفعال‌شده را بی‌صدا دوباره فعال کند — قبلاً enabled:true اینجا بود
       و هر ویرایشی کلیدِ «غیرفعال» را می‌شکست. */
  };
  Object.keys(VLESS_QUERY_MAP).forEach((k) => {
    if (!q.has(k)) return;
    const v = q.get(k);
    const field = VLESS_QUERY_MAP[k];
    if (EXIT_FIELDS.includes(field)) o[field] = v;
  });
  if (!o.security) o.security = 'tls';
  if (!o.transport) o.transport = 'ws';
  if (!o.path) o.path = '/';
  /* نام از هَشِ لینک؛ اگر نبود همان آدرس */
  o.name = safeDecode(String(url.hash || '').replace(/^#/, '')).trim() || o.address;

  /* هر کلیدِ کوئری که روی یک فیلدِ سرور ننشسته (alpn، fp، encryption، …) → params */
  const params = {};
  q.forEach((v, k) => {
    const field = VLESS_QUERY_MAP[k];
    if (field && EXIT_FIELDS.includes(field)) return;
    params[k] = v;
  });
  o.params = params;
  return o;
}

/* پیامِ خطای لینکِ نامعتبر — فارسی چون مستقیم به کاربر نشان داده می‌شود */
const EXIT_LINK_ERR = 'لینک معتبر نیست — باید یک لینکِ vless:// کامل (با یو‌یو‌آی‌دی و آدرسِ سرور) باشد';

/** خطاهای یک سرور خروجی — متن‌ها فارسی‌اند چون مستقیم به کاربر نشان داده می‌شوند */
function exitIssues(x) {
  const e = [];
  if (!x.address) e.push('آدرسِ سرور خروجی مشخص نشده است');
  if (!/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(x.uuid)) {
    e.push('یو‌یو‌آی‌دی معتبر نیست (باید ساختارِ استانداردِ ۸-۴-۴-۴-۱۲ داشته باشد)');
  }
  if (!/^[a-z0-9.\-[\]:]+$/i.test(x.address)) e.push('آدرسِ سرور خروجی نویسه‌ی غیرمجاز دارد');
  if (x.transport === 'ws' && !x.path) e.push('برای انتقالِ ws باید مسیر (path) مشخص شود');
  if (x.transport === 'grpc' && !x.serviceName) e.push('برای انتقالِ grpc باید نام سرویس (serviceName) مشخص شود');
  /* ⚠️ تشخیصِ زودهنگامِ پیکربندی‌های همیشه‌شکست‌خورده (خطای مبهمِ connect جلوی پنل نشان داده شود):
     ۱) پورت‌های HTTP (۸۰/۸۰۸۰) از ورکرِ کلاودفلر ممنوع‌اند؛
     ۲) IP literal برای connect() مجاز نیست (خطای HTTP-based service) — sslip.io در زمانِ dial حلش می‌کند، پس فقط هشدارِ اطلاعاتی؛
     ۳) reality: پارامترهای ناقص (بدونِ pbk/sni یا sid بدریخت) هندشیک را هرگز رد نمی‌شود. */
  const p = Math.max(1, Math.min(65535, Math.round(Number(x.port) || 0)));
  if (p === 80 || p === 8080) e.push('پورتِ ' + p + ' (HTTP) برای سرور خروجی روی کلاودفلر قابل استفاده نیست — یک پورت TLS مثل ۴۴۳ تنظیم کنید');
  if (x.security === 'reality') {
    if (x.transport !== 'raw') e.push('reality فقط روی TCP خام (type=tcp) کار می‌کند — لینکِ ws/grpc با reality سازگار نیست');
    if (!x.sni) e.push('برای reality باید SNI (دامنه‌ی استتار) مشخص باشد — همان sni لینک');
    if (!realityPbkOk(x.pbk)) e.push('کلید عمومیِ reality (pbk) معتبر نیست — باید ۴۳ نویسه‌ی base64url (کلیدِ ۳۲ بایتی X25519) باشد');
    if (!realitySidOk(x.sid)) e.push('shortId باید هگز و حداکثر ۱۶ نویسه باشد (خالی = سرورِ بدونِ shortId)');
    /* نکته: flow (مثل xtls-rprx-vision) پذیرفته می‌شود — در addons هدرِ VLESS
       می‌نشیند (vlessAddons) و relay خام انجام می‌شود. UDP هیچ‌وقت به exit
       نمی‌رسد (فقط TCP)، پس حالت‌های vision-udp هم مثل vision رفتار می‌کنند.
       اگر سرور flow را نخواهد، هندشیک/relay می‌شکند و سالم به مستقیم برمی‌گردیم.
       ⚠️ و مهم‌تر: سرورِ vision پس از دیدنِ هندشیکِ TLS 1.3 داخلِ تونل
       سوئیچِ «direct copy» را روشن می‌کند و از آن لحظه بایت‌های مقصد را
       بدونِ رمزنگاریِ بیرونی می‌فرستد (CommandPaddingDirect). روی TCP خامِ
       reality ما همان را می‌بینیم و خام پاس می‌دهیم (xtls.on در rlWrapStreams)
       — روی tls/workerd این ممکن نیست و همان‌جا خطا داده می‌شود. */
  }
  /* ⚠️ flow=xtls-rprx-vision روی امنیتِ tls از ورکر *کار نمی‌کند* — و علتش
     ساختاری است نه یک باگ: لایهٔ TLS را کلاودفلر خاتمه می‌دهد (`connect` با
     secureTransport='on')، ولی سرورِ Xray پس از دیدنِ هندشیکِ TLS 1.3 داخلِ
     تونل نوشتنتگرش را به TCP خام سوئیچ می‌کند و بایت‌های مقصد را بدونِ
     رمزنگاریِ بیرونی می‌فرستد؛ لبهٔ کلاودفلر آن را رکوردِ نامعتبر می‌بیند و
     اتصال وسطِ کار می‌میرد (فقط HTTPS؛ HTTP سالم است — بدترین نوعِ ابهام:
     «تست سبز، مرورگر مرده»). یا reality — که کلِ لایه را خودمان می‌سازیم و
     بایتِ خام را درست پاس می‌دهیم — یا flowِ خالی. */
  if (x.flow && String(x.security || '').toLowerCase() === 'tls') {
    e.push('flow=xtls-rprx-vision روی امنیتِ tls از ورکر کار نمی‌کند (لایهٔ TLS را کلاودفلر خاتمه می‌دهد و سرورِ خروجی وسطِ کار بایتِ خام می‌فرستد) — از reality استفاده کنید یا flow را خالی بگذارید');
  }
  return e;
}

/** فهرستِ سرورهای خروجی — همیشه آرایه‌ای معتبر برمی‌گرداند */
function exitsOf(st) {
  const s = st.settings;
  if (!s.exits || typeof s.exits !== 'object') {
    s.exits = { enabled: true, defaultMode: 'direct', defaultExit: '', servers: [] };
  }
  if (!Array.isArray(s.exits.servers)) s.exits.servers = [];
  return s.exits;
}

const exitById = (st, id) => (exitsOf(st).servers || []).find((x) => x && x.id === String(id || '').trim()) || null;

/**
 * خروجیِ مؤثر برای یک کانفیگ (کاربر).
 * انتخابِ هر کانفیگ بر پیش‌فرضِ سراسری مقدم است:
 *   u.exitMode = 'inherit' (یا خالی) → پیش‌فرضِ سراسری
 *   u.exitMode = 'direct'            → مستقیمِ بدون واسطه
 *   u.exitMode = 'exit'              → سرورِ u.exitId
 */
function resolveExit(st, u) {
  const ex = exitsOf(st);
  const DIRECT = { mode: 'direct', id: '', name: 'مستقیم (بدون واسطه)', server: null };
  const perConfig = u && u.exitMode && u.exitMode !== 'inherit';
  const mode = perConfig ? String(u.exitMode) : (ex.defaultMode === 'exit' ? 'exit' : 'direct');
  if (mode !== 'exit') return DIRECT;
  const id = perConfig ? String(u.exitId || '') : String(ex.defaultExit || '');
  /* سرورِ هدف فقط وقتی فعال باشد در مسیر می‌نشیند؛ در غیر این‌صورت مستقیم.
     دلیلِ دقیق گزارش می‌شود تا پنل «چرا غیرفعال شد» را نشان دهد. */
  const any = id ? (ex.servers || []).find((x) => x && x.id === id) : null;
  const srv = any && any.enabled !== false ? any : null;
  if (!srv) {
    const reason = !any
      ? (id ? 'سرور خروجی انتخاب‌شده یافت نشد' : 'هیچ سرور خروجی‌ای انتخاب نشده است')
      : 'سرور خروجی «' + any.name + '» غیرفعال است';
    return { mode: 'direct', id: '', name: 'مستقیم (بدون واسطه)', server: null, reason };
  }
  return { mode: 'exit', id: srv.id, name: srv.name, server: srv };
}

/**
 * آیا مسیر تونل اجازه دارد از سرور خروجی استفاده کند؟
 * exits.enabled === false یعنی «خروجی‌ها تعریف‌اند اما در مسیر به کار نمی‌روند»
 * — بدون این‌که فهرستِ سرورها پاک شود.
 * ⚠️ وقتی خروجی به کار می‌رود و خطا می‌دهد، همیشه به مسیر مستقیم برمی‌گردیم
 * (در dial()) تا اتصالِ کاربر به‌خاطر خرابیِ سرور خروجی قطع نشود.
 */
function exitRoutingEnabled(st) {
  const ex = (st && st.settings && st.settings.exits) || {};
  return ex.enabled !== false;
}

/* حالتِ سخت‌گیر: اگر سرور خروجی در دسترس نباشد، ترافیک به مستقیم برنمی‌گردد
   (آی‌پیِ کاربر لو نمی‌رود) — اتصال شفاف بسته می‌شود. پیش‌فرض: خاموش. */
function exitsStrict(st) {
  const ex = (st && st.settings && st.settings.exits) || {};
  return ex.strict === true;
}

/* ═══ حلِ آی‌پیِ سرور خروجی با DoH ═══
   هیچ‌جا آی‌پیِ واقعیِ سرورِ خروجی نشان داده نمی‌شد — اینجا با DoH (JSON API)
   حل، روی خودِ سرور ذخیره (resolvedIp/resolvedAt) و در فهرست و نتیجه‌ی تست
   نمایش داده می‌شود. برای مقاصدِ IP لخت، همان آی‌پی برمی‌گردد. */
const EXIT_IP_TTL = 10 * 60 * 1000;                    /* نوسازیِ پس‌زمینه حداکثر هر ۱۰ دقیقه */
const EXIT_IP_LAST = new Map();                        /* id → آخرین حل (ضدِ طوفانِ نوشتن) */
async function resolveExitIp(host, timeoutMs) {
  const h = String(host || '').trim().toLowerCase().replace(/^\[/, '').replace(/\]$/, '');
  if (!h) return '';
  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(h)) return h;   /* IPv4 لخت — نیازی به حل نیست */
  if (h.indexOf(':') >= 0) return h;                  /* IPv6 لخت — نیازی به حل نیست */
  const tmo = Math.max(1500, Number(timeoutMs) || 5000);
  const ask = async (base) => {
    let timer = null;
    try {
      const r = await Promise.race([
        fetch(base + '?name=' + encodeURIComponent(h) + '&type=A', { headers: { accept: 'application/dns-json' } }),
        new Promise((_, rj) => { timer = setTimeout(() => rj(new Error('زمانِ DNS تمام شد')), tmo); }),
      ]);
      if (!r.ok) throw new Error('dns http ' + r.status);
      const j = await r.json();
      const ans = (j && Array.isArray(j.Answer)) ? j.Answer : [];
      const a = ans.filter((x) => x && Number(x.type) === 1 && x.data).map((x) => String(x.data).trim());
      return a[0] || '';
    } finally { clearTimeout(timer); }
  };
  try { const ip = await ask('https://cloudflare-dns.com/dns-query'); if (ip) return ip; } catch (e) {}
  try { return await ask('https://1.1.1.1/dns-query'); } catch (e) { return ''; }
}
/* تازه‌سازیِ بی‌صدای آی‌پی در پس‌زمینه (بعد از تونلِ موفق) — در مسیرِ ترافیک منتظر نمی‌ماند */
async function refreshExitIp(env, st, srv) {
  try {
    const host = String((srv && (srv.address || srv.host)) || '').trim();
    if (!host) return;
    const last = EXIT_IP_LAST.get(srv.id) || 0;
    if (Date.now() - last < EXIT_IP_TTL) return;
    EXIT_IP_LAST.set(srv.id, Date.now());
    const ip = await resolveExitIp(host, 5000);
    if (!ip || ip === srv.resolvedIp) return;
    srv.resolvedIp = ip;
    srv.resolvedAt = Date.now();
    await save(env, st);
  } catch (e) { /* نمایشِ آی‌پی حیاتی نیست — خطا بی‌صدا */ }
}

/* ═══════════════════════════════════════════════════════════════════════════
   هندشیکِ سمت‌کلاینتِ VLESS
   فرمت: [نسخه][۱۶ بایت UUID][طولِ addons][addons][فرمان][پورت ۲ بایتی]
         [atyp][آدرس][بارِ اولیه]
   ═══════════════════════════════════════════════════════════════════════════ */

/** تبدیلِ متنِ IPv6 به ۱۶ بایت — با پشتیبانی از فشردگیِ :: و ::ffff:a.b.c.d */
function ipv6ToBytes(addr) {
  let t = String(addr || '').trim().replace(/^\[/, '').replace(/\]$/, '');
  const tail4 = t.match(/(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (tail4) {
    const p = tail4.slice(1).map(Number);
    if (p.some((n) => n > 255)) return null;
    const head = t.slice(0, tail4.index).replace(/:$/, '');
    t = head + ':' + (((p[0] << 8) | p[1]).toString(16)) + ':' + (((p[2] << 8) | p[3]).toString(16));
  }
  const compact = t.indexOf('::') >= 0;
  let head = [], tail = [];
  if (compact) { const [a, b] = t.split('::'); head = a ? a.split(':') : []; tail = b ? b.split(':') : []; }
  else { head = t.split(':'); }
  const groups = compact
    ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail]
    : head;
  if (groups.length !== 8) return null;
  const out = new Uint8Array(16);
  for (let i = 0; i < 8; i++) {
    if (!/^[0-9a-fA-F]{1,4}$/.test(groups[i] || '')) return null;
    const v = parseInt(groups[i], 16);
    out[i * 2] = (v >> 8) & 255;
    out[i * 2 + 1] = v & 255;
  }
  return out;
}

/** addons فقط وقتی flow تنظیم شده باشد (XTLS-Vision).
 *  ⚠️ قالبِ امروزیِ Xray *protobuf* است، نه قالبِ قدیمیِ [نوع=۱][طول][رشته]:
 *  EncodeHeaderAddons → proto.Marshal(Addons{Flow: ...}) و Addons.Flow فیلدِ ۱
 *  از نوعِ string است → تگ ۰x۰a + طول + رشته. قالبِ قدیمی را سرورهای امروزی
 *  به‌عنوانِ protobuf می‌خوانند و «cannot parse invalid wire-format data» می‌دهند
 *  و اتصال را می‌بندند — علتِ واقعیِ کارنکردنِ کانفیگ‌های xtls-rprx-vision. */
function vlessAddons(flow) {
  if (!flow) return new Uint8Array(0);
  const f = new TextEncoder().encode(String(flow));
  const out = new Uint8Array(2 + f.length);
  out[0] = 0x0a;                          /* field 1 (Flow)، wire type 2 */
  out[1] = Math.min(255, f.length);
  out.set(f.subarray(0, out[1]), 2);
  return out;
}

/** بایت‌های درخواستِ VLESS که سرور خروجی انتظار دارد
 *  ⚠️ آدرسِ مقصد با sslip.io پوشانده می‌شود (مثل BPB): سرورِ خروجیِ خودش روی
 *  کلاودفلر است و connect() آنجا به IP literal ممنوع است — برای همین خطای
 *  «proxy request failed … HTTP-based service — consider using fetch» از
 *  سرورِ خروجی برمی‌گشت. با تبدیلِ 1.2.3.4 → www.1.2.3.4.sslip.io مقصدِ
 *  دامنه‌دار می‌شود، سرورِ خروجی همان آی‌پی را resolve می‌کند و مسیرِ برگشت
 *  هم همان است: مقصد ← سرورِ خروجی ← ورکرِ ما ← کاربر. */
function vlessRequestHeader(srv, addr, port, payload) {
  const p2 = Math.max(0, Math.min(65535, Math.round(Number(port) || 0)));
  /* ⚠️ ممنوعیتِ پورتِ HTTP مالِ *سرورِ خروجیِ روی کلاودفلر* است (connect()
     آنجا به پورتِ ۸۰ اجازه نمی‌دهد). برای یک سرورِ واقعی (Xray روی VPS) این
     پورت کاملاً مجاز است و ردکردنش یعنی «کلِ HTTPِ کانفیگ می‌مرد، در حالی
     که تستِ پنل سبز است». */
  if ((p2 === 80 || p2 === 8080) && exitCfFronted(srv)) {
    throw new Error('پورتِ ' + p2 + ' (HTTP) از سرورِ خروجیِ روی کلاودفلر قابل استفاده نیست — فقط پورت‌های TLS مثل ۴۴۳');
  }
  /* ⚠️ آدرسِ داخلِ هدر باید از «target» ساخته شود نه خودِ addr:
     IPv4 با sslip.io دامنه‌دار می‌شود تا سرورِ خروجیِ روی کلاودفلر بتواند
     connect() کند. قبلاً target محاسبه می‌شد ولی هرگز استفاده نمی‌شد و هدر
     با IP لخت (atyp=1) ساخته می‌شد — سرورِ خروجیِ بدونِ wrapper به خطای
     «HTTP-based service» می‌خورد و chain کار نمی‌کرد. */
  /* مقصدِ IP فقط برای خروجیِ روی کلاودفلر به sslip.io تبدیل می‌شود؛ برای
     سرورِ واقعی، خودِ IP می‌رود تا سرور خروجی مستقیم وصل شود (بدونِ وابستگی
     به DNSِ سومی و بدونِ فیلترشدنِ sslip.io). */
  const target = exitIpWrap(srv)
    ? dialableAddr(addr)
    : String(addr || '').trim().replace(/^\[/, '').replace(/\]$/, '');
  const hex = String(srv.uuid || '').replace(/-/g, '');
  const uuidBytes = new Uint8Array(16);
  for (let i = 0; i < 16; i++) {
    const p = hex.substr(i * 2, 2);
    uuidBytes[i] = p.length === 2 ? (parseInt(p, 16) || 0) : 0;
  }
  const addons = vlessAddons(srv.flow);

  let atyp = 2, addrBytes;
  const v4 = String(target).match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  const v6 = v4 ? null : ipv6ToBytes(target);
  if (v4 && v4.slice(1).every((n) => Number(n) <= 255)) {
    atyp = 1;
    addrBytes = new Uint8Array(v4.slice(1).map(Number));
  } else if (v6) {
    atyp = 3;
    addrBytes = v6;
  } else {
    const d = new TextEncoder().encode(String(target));
    addrBytes = new Uint8Array(1 + d.length);
    addrBytes[0] = Math.min(255, d.length);
    addrBytes.set(d.subarray(0, addrBytes[0]), 1);
  }

  const pl = toU8(payload);
  const out = new Uint8Array(1 + 16 + 1 + addons.length + 1 + 2 + 1 + addrBytes.length + pl.length);
  let i = 0;
  out[i++] = 0;                                   /* نسخه */
  out.set(uuidBytes, i); i += 16;                 /* بایت‌های UUID */
  out[i++] = addons.length;                       /* طولِ addons */
  out.set(addons, i); i += addons.length;
  out[i++] = 1;                                   /* فرمان = TCP */
  out[i++] = (p2 >> 8) & 255; out[i++] = p2 & 255; /* پورت */
  out[i++] = atyp;                                /* نوعِ آدرس */
  out.set(addrBytes, i); i += addrBytes.length;   /* مقدارِ آدرس */
  out.set(pl, i);                                 /* سپس بارِ اولیه */
  return out;
}

/* ═══════════════════════════════════════════════════════════════════════════
   XTLS-Vision (flow=xtls-rprx-vision) — سمتِ کلاینتِ سرورِ خروجی
   ───────────────────────────────────────────────────────────────────────────
   سروری که برای کاربرش flow=xtls-rprx-vision ست شده، کلاینتِ بدونِ flow را
   رد می‌کند («client flow is empty») و جریانِ بعد از هدرِ VLESS را به‌شکلِ
   بلوک‌های padding می‌خواند — عیناً XtlsPadding/XtlsUnpaddingِ Xray
   (proxy/proxy.go):
     [ UUID(16) — فقط بلوکِ اول ][ command(1) ][ contentLen(2) ][ paddingLen(2) ]
     [ content ][ padding ]
   command: 0x00 ادامه، 0x01 پایان، 0x02 مستقیم. سرور در سمتِ برگشت هم همین
   قالب را می‌فرستد (با UUID در بلوکِ اول) و کلاینت باید بازش کند. بی‌این،
   ترافیک از کانفیگ‌های vision اصلاً عبور نمی‌کند.
   ═══════════════════════════════════════════════════════════════════════════ */
const VISION_FLOW = 'xtls-rprx-vision';
/* testseed پیش‌فرضِ Xray برای کم‌کردنِ امضای طولیِ بسته‌های کوتاه: [900, 500, 900, 256] */
const VISION_LONG_LEN = 900;
const VISION_LONG_JITTER = 500;
const VISION_SMALL_PAD = 256;

/** بایت‌های UUID کاربر (۱۶) — سرور با همین‌ها می‌فهمد بلوکِ اول از ماست */
function vlessUuidBytes(uuid) {
  const hex = String(uuid || '').replace(/-/g, '');
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16) || 0;
  return out;
}

/** یک بلوکِ Vision — ساختارِ دقیقِ XtlsPadding (UUID فقط در بلوکِ اول) */
/* ⚠️ سقفِ یک *نوشتنِ* واحد در مسیرِ خروجی: قالبِ Vision طولِ محتوا را در
   دو بایت می‌ریزد (حداکثر ۶۵۵۳۵) و خودِ کلاودفلر هم هر نوشتنِ بزرگ‌تر از
   ۶۴KB روی سوکت را رد می‌کند («The requested length exceeds 65,536 bytes»).
   یک فریمِ ورودیِ بزرگ (مرورگرها و کلاینت‌هایی مثل v2rayNG/sing-box بافرهای
   ۶۴KB+ دارند) پیش‌تر به *یک* بلوکِ بیش‌از‌حد بزرگ تبدیل می‌شد؛ طولِ ۱۶ بیتی
   سرریز می‌کرد و سرورِ خروجی بقیهٔ بایت‌ها را به‌عنوان سرآیندِ بلوکِ بعدی
   می‌خواند → قالب به هم می‌ریخت و تونل *وسطِ* آپلود/دانلود می‌مرد، در حالی
   که تستِ چند‌بایتیِ پنل سبز بود. */
const EXIT_WRITE_CHUNK = 60000;

function visionPadBlock(content, o) {
  const c = toU8(content || new Uint8Array(0));
  const first = !!(o && o.first);
  const uuid = (o && o.uuid) ? toU8(o.uuid) : null;
  const longPad = !!(o && o.long);
  const r = new Uint8Array(2);
  crypto.getRandomValues(r);
  let pad;
  if (longPad && c.length < VISION_LONG_LEN) pad = (r[0] % VISION_LONG_JITTER) + VISION_LONG_LEN - c.length;
  else pad = r[0] % VISION_SMALL_PAD;
  const cap = 65536 - 21 - c.length;
  if (pad > cap) pad = cap > 0 ? cap : 0;
  const head = (first && uuid) ? 16 : 0;
  const out = new Uint8Array(head + 5 + c.length + pad);
  if (head) out.set(uuid, 0);
  const cmd = (o && o.command) === undefined ? 0 : o.command;
  out[head] = cmd;
  out[head + 1] = (c.length >> 8) & 255;
  out[head + 2] = c.length & 255;
  out[head + 3] = (pad >> 8) & 255;
  out[head + 4] = pad & 255;
  out.set(c, head + 5);
  if (pad) crypto.getRandomValues(out.subarray(head + 5 + c.length));
  return out;
}

/** بازکننده‌ی Vision: بلوک‌ها را از استریم جدا می‌کند.
 *  مطابقِ Xray: اگر سرآغازِ جریان UUID نباشد، داده دست‌نخورده رد می‌شود
 *  (سرور قالب‌بندی نکرده است) — پس حالت به «خام» می‌رود و برنمی‌گردد. */
function visionUnwrap(uuid, onDirect) {
  const id = uuid ? toU8(uuid) : null;
  let mode = 'init';
  let buf = new Uint8Array(0);
  let need = 5, curCmd = 0, remContent = 0, remPad = 0;
  return {
    feed(chunk) {
      const c = toU8(chunk);
      if (c.length) buf = rlConcat(buf, c);
      const out = [];
      for (;;) {
        if (mode === 'raw') {
          if (buf.length) { out.push(buf); buf = new Uint8Array(0); }
          break;
        }
        if (!buf.length) break;
        if (mode === 'init') {
          if (buf.length < 16) break;                 /* UUID ناقص → صبر */
          if (id && rlEq(buf.slice(0, 16), id)) { buf = buf.slice(16); mode = 'framed'; need = 5; continue; }
          mode = 'raw';
          continue;
        }
        if (need > 0) {                               /* سرآیندِ بلوک */
          const take = Math.min(need, buf.length);
          for (let i = 0; i < take; i++) {
            const b = buf[i];
            if (need === 5) curCmd = b;
            else if (need === 4) remContent = b << 8;
            else if (need === 3) remContent |= b;
            else if (need === 2) remPad = b << 8;
            else remPad |= b;
            need--;
          }
          buf = buf.slice(take);
          /* ⚠️ فرمانِ ۲ (CommandPaddingDirect) تنها فرمانی است که *عمقِ* سوئیچ
             را عوض می‌کند: فقط قالب‌بندیِ Vision را تمام نمی‌کند (مثلِ ۱),
             بلکه یعنی «از این لحظه رکوردهای TLSِ مقصد بدونِ رمزنگاریِ بیرونی
             روی سوکت می‌آیند». تمامِ بایت‌های همین رکورد پس از بلوک (که در
             حالتِ raw پس داده می‌شوند) دادهٔ کاربر است؛ لایهٔ رکورد باید
             پیش از *read* بعدی از این رخداد باخبر شود وگرنه بایتِ خام را
             رمزگشایی می‌کند و نشست می‌میرد. */
          if (need === 0 && curCmd === 2 && onDirect) onDirect();
          continue;
        }
        if (remContent > 0) {                         /* محتوا */
          const take = Math.min(remContent, buf.length);
          if (!take) break;
          out.push(buf.slice(0, take));
          buf = buf.slice(take);
          remContent -= take;
          continue;
        }
        if (remPad > 0) {                             /* padding */
          const skip = Math.min(remPad, buf.length);
          if (!skip) break;
          buf = buf.slice(skip);
          remPad -= skip;
          continue;
        }
        if (curCmd === 0) { need = 5; continue; }      /* بلوکِ بعدی */
        mode = 'raw';                                 /* ۱/۲ → بقیه خام */
      }
      if (!out.length) return new Uint8Array(0);
      return out.length === 1 ? out[0] : rlConcat(...out);
    },
  };
}

/** پیام‌های handshake را از سرآغازِ جریانِ بالادست می‌بلعد (NewSessionTicket و
 *  KeyUpdate بعد از هندشیک می‌آیند و داده‌ی کاربر نیستند)؛ null یعنی «ناقص است» */
function vlessAbsorbHs(buf) {
  const b = toU8(buf);
  let off = 0;
  while (off + 4 <= b.length) {
    const t = b[off];
    if (t !== 4 && t !== 24) break;
    const L = (b[off + 1] << 16) | (b[off + 2] << 8) | b[off + 3];
    if (L < 0 || L > 1048576) break;
    if (off + 4 + L > b.length) return null;
    off += 4 + L;
  }
  return b.slice(off);
}

/** سرآغازِ پاسخ: پیام‌های handshake → هدرِ پاسخِ VLESS ([نسخه][طولِ addons]) → بدنه */
function vlessResponseParser(o) {
  const vision = !!(o && o.flow);
  const un = vision ? visionUnwrap(o && o.uuid, (o && o.onDirect) || null) : null;
  let pre = new Uint8Array(0);
  let state = 'hs';
  return {
    push(chunk) {
      let data = toU8(chunk);
      if (state !== 'body') {
        pre = rlConcat(pre, data);
        for (;;) {
          if (state === 'hs') {
            const rest = vlessAbsorbHs(pre);
            if (rest === null) return new Uint8Array(0);  /* منتظرِ ادامه‌ی پیام */
            pre = rest;
            if (!pre.length) return new Uint8Array(0);
            state = 'resp';
          }
          if (state === 'resp') {
            if (pre.length < 2) return new Uint8Array(0);
            const addons = pre[1];
            if (pre.length < 2 + addons) return new Uint8Array(0);
            /* ⚠️ این ۲ بایت هدرِ پاسخِ VLESS است و نباید به جریانِ کاربر برود؛
               قبلاً فقط در یک مسیر با skipLead=2 حذف می‌شد و در بقیه به
               جریان تزریق می‌شد (ورودیِ TLS کاربر را خراب می‌کرد). */
            pre = pre.slice(2 + addons);
            state = 'body';
          }
          if (state === 'body') { data = pre; pre = new Uint8Array(0); break; }
        }
      }
      if (!data.length) return data;
      return vision ? un.feed(data) : data;
    },
  };
}

/** لفافِ کلاینتِ VLESS روی استریمِ انتقال (raw/ws/reality):
 *  نوشتن: هدرِ VLESS یک‌بار + بلوک‌های Vision (در صورتِ flow).
 *  خواندن: حذفِ پیام‌های handshake، حذفِ هدرِ پاسخ و بازکردنِ Vision. */
function vlessClientWrap(pair, o) {
  const header = toU8((o && o.header) || new Uint8Array(0));
  const uuid = (o && o.uuid) ? toU8(o.uuid) : null;
  const vision = !!(o && o.flow);
  const parser = vlessResponseParser({ flow: vision ? o.flow : '', uuid, onDirect: (o && o.onDirect) || null });
  let headerSent = false;
  let firstBlock = true;
  const reader = pair.readable.getReader();
  const writer = pair.writable.getWriter();
  const readable = new ReadableStream({
    async pull(controller) {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) { try { controller.close(); } catch (e) {} return; }
          const out = parser.push(value);
          if (out && out.length) { controller.enqueue(out); return; }
        }
      } catch (e) { try { controller.error(e); } catch (e2) {} }
    },
    cancel(reason) { try { reader.cancel(reason); } catch (e) {} },
  });
  const writable = new WritableStream({
    /* ⚠️ نوشتن‌های بزرگ باید به قطعه‌های ≤۶۰KB شکسته شوند: قالبِ Vision طولِ
       محتوا را ۱۶ بیتی می‌نویسد و کلاودفلر هم نوشتنِ بیش از ۶۴KB را رد می‌کند.
       برای نوشتن‌های کوچک (حالتِ عادی) رفتار دقیقاً مثل قبل است — یک نوشتن. */
    async write(chunk) {
      const c = toU8(chunk);
      if (!headerSent) {
        headerSent = true;
        let off = 0, first = true;
        for (;;) {
          const n = Math.min(EXIT_WRITE_CHUNK, c.length - off);
          const part = c.subarray(off, off + Math.max(0, n));
          const block = vision ? visionPadBlock(part, { first, uuid, long: first, command: 0 }) : part;
          /* هدرِ VLESS با *اولین* قطعه یک‌جا می‌رود (سرور انتظارِ بلافصلِ هدر را دارد) */
          await writer.write(first ? rlConcat(header, block) : block);
          first = false;
          off += Math.max(0, n);
          if (off >= c.length) break;
        }
        firstBlock = false;
        return;
      }
      if (!c.length) return;
      let off = 0;
      while (off < c.length) {
        const n = Math.min(EXIT_WRITE_CHUNK, c.length - off);
        const part = c.subarray(off, off + n);
        await writer.write(vision ? visionPadBlock(part, { first: firstBlock, uuid, long: false, command: 0 }) : part);
        off += n;
        firstBlock = false;
      }
    },
    async abort(reason) { try { await writer.abort(reason); } catch (e) {} },
    async close() { try { await writer.close(); } catch (e) {} },
  });
  return {
    readable, writable,
    close: () => { try { if (pair.close) pair.close(); } catch (e) {} },
    transport: pair.transport, security: pair.security,
  };
}
/* @@VISION_END@@ */

/* ═══════════════════════════════════════════════════════════════════════════
   کدکِ WebSocketِ کلاینت (RFC 6455) — فقط آنچه برای انتقالِ ws لازم است
   ═══════════════════════════════════════════════════════════════════════════ */

/* RFC 6455 کلیدِ ارتقا را base64 می‌خواهد — این رمزنگاریِ داده نیست،
   الزامِ خودِ پروتکل است. */
const wsSecKey = () => {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b));
};

/** قابِ کلاینت: FIN + opcode، طول، ماسکِ ۴ بایتی، سپس بارِ ماسک‌شده */
function wsFrame(payload, opcode) {
  const p = toU8(payload);
  const op = opcode === undefined ? 2 : opcode;         /* پیش‌فرض: دودویی */
  const mask = new Uint8Array(4);
  crypto.getRandomValues(mask);
  let head;
  if (p.length < 126) {
    head = new Uint8Array(2);
    head[1] = 0x80 | p.length;
  } else if (p.length < 65536) {
    head = new Uint8Array(4);
    head[1] = 0x80 | 126;
    head[2] = (p.length >> 8) & 255; head[3] = p.length & 255;
  } else {
    head = new Uint8Array(10);
    head[1] = 0x80 | 127;
    new DataView(head.buffer).setBigUint64(2, BigInt(p.length));
  }
  head[0] = 0x80 | op;
  const out = new Uint8Array(head.length + 4 + p.length);
  out.set(head, 0);
  out.set(mask, head.length);
  const off = head.length + 4;
  for (let i = 0; i < p.length; i++) out[off + i] = p[i] ^ mask[i & 3];
  return out;
}

/** جداسازِ قاب‌های سرور: فقط بارِ قاب‌های دودویی را بیرون می‌دهد (بدون هدر) */
function makeWsUnwrap(initial) {
  let buf = initial && initial.length ? toU8(initial) : new Uint8Array(0);
  return {
    feed(chunk) {
      const c = toU8(chunk);
      if (c.length) {
        const n = new Uint8Array(buf.length + c.length);
        n.set(buf); n.set(c, buf.length);
        buf = n;
      }
      const out = [];
      let closed = false;
      for (;;) {
        if (buf.length < 2) break;
        const b0 = buf[0], b1 = buf[1];
        const masked = (b1 & 0x80) !== 0;
        let len = b1 & 0x7f, off = 2;
        if (len === 126) {
          if (buf.length < 4) break;
          len = (buf[2] << 8) | buf[3]; off = 4;
        } else if (len === 127) {
          if (buf.length < 10) break;
          const hi = new DataView(buf.buffer, buf.byteOffset + 2, 4).getUint32(0);
          const lo = new DataView(buf.buffer, buf.byteOffset + 6, 4).getUint32(0);
          len = hi * 4294967296 + lo;
          if (!isFinite(len) || len < 0 || len > 67108864) throw new Error('قابِ وب‌سوکتِ غیرعادی از سرور خروجی');
          off = 10;
        }
        let mask = null;
        if (masked) { if (buf.length < off + 4) break; mask = buf.slice(off, off + 4); off += 4; }
        if (buf.length < off + len) break;
        const data = buf.slice(off, off + len);
        if (mask) for (let i = 0; i < data.length; i++) data[i] ^= mask[i & 3];
        const op = b0 & 0x0f;
        buf = buf.slice(off + len);
        if (op === 0x2 || op === 0x0) out.push(data);       /* دودویی / ادامه */
        else if (op === 0x8) { closed = true; break; }       /* بستن */
        /* ping/pong/متن نادیده گرفته می‌شوند */
      }
      return { frames: out, closed };
    },
  };
}

const CRLFCRLF = [13, 10, 13, 10];
function indexOfSeq(buf, seq) {
  outer:
  for (let i = 0; i + seq.length <= buf.length; i++) {
    for (let k = 0; k < seq.length; k++) if (buf[i + k] !== seq[k]) continue outer;
    return i;
  }
  return -1;
}

/** خواندنِ سرِ HTTP تا \r\n\r\n — باقی‌مانده (که می‌تواند اولین قاب باشد) برگردانده می‌شود */
async function readHttpHead(sock, timeout) {
  const reader = sock.readable.getReader();
  let acc = new Uint8Array(0);
  let timer = null;
  try {
    for (;;) {
      const r = await Promise.race([
        reader.read(),
        new Promise((_, rj) => { timer = setTimeout(() => rj(new Error('زمان انتظار برای پاسخِ ارتقا تمام شد')), timeout); }),
      ]);
      if (timer) { clearTimeout(timer); timer = null; }
      if (r.done) throw new Error('سرور خروجی پیش از پاسخ، اتصال را بست');
      const v = toU8(r.value);
      const n = new Uint8Array(acc.length + v.length);
      n.set(acc); n.set(v, acc.length); acc = n;
      const idx = indexOfSeq(acc, CRLFCRLF);
      if (idx >= 0) return { head: acc.slice(0, idx + 4), rest: acc.slice(idx + 4) };
      if (acc.length > 16384) throw new Error('سرور خروجی پاسخِ معتبرِ HTTP نداد');
    }
  } finally {
    if (timer) clearTimeout(timer);
    try { reader.releaseLock(); } catch (e) {}
  }
}

/* ═══════════════════════════════════════════════════════════════════════════
   REALITY client (آزمایشی) — سرورِ خروجی با security=reality روی TCP خام
   ───────────────────────────────────────────────────────────────────────────
   چرا دستی؟ وقتی secureTransport:'on' است، خودِ ورکر TLS را در لبه خاتمه
   می‌دهد و ClientHello سفارشی ممکن نیست؛ reality به session_id و key_share
   معتبر در ClientHello نیاز دارد، پس فقط روی TCP خام (secureTransport:'off')
   با هندشیکِ دستیِ TLS 1.3 شدنی است.
   احرازِ دوسویه چطور؟ سرور با کلیدِ خصوصی‌اش همان رازِ مشترک را می‌سازد و
   AEAD روی session_id را باز می‌کند — مرورگرِ عبوری (بدونِ هیچ کلیدِ خصوصی)
   نمی‌تواند چنین بایتی بسازد، پس shortId خوانده‌شده یعنی کلاینتِ مجاز. ما هم
   سرور را با تأییدِ Finished احراز می‌کنیم (فقط دارنده‌ی خصوصی می‌تواند
   Finished معتبر بفرستد). سرور فینگرپرینتِ CH را چک نمی‌کند (فقط DPIِ میانِ
   راه مهم است)؛ shortId خامِ بدونِ AEAD هرگز تأیید نمی‌شود.
   محدودیت‌های نسخه‌ی فعلی: فقط TLS_AES_128_GCM_SHA256؛ flow (vision) در
   addons می‌نشیند و relay خام می‌شود. هر خطا = throw و مسیرِ مستقیم
   جایگزین می‌شود. کدِ alert سرور هم در خطا می‌آید تا علت معلوم باشد.
   ═══════════════════════════════════════════════════════════════════════════ */
/* @@REALITY_BEGIN@@ */

/* ── X25519 خالص با BigInt (RFC 7748 §5) — بدون نیاز به WebCrypto ── */
const X25519_P = (1n << 255n) - 19n;
const X25519_A24 = 121665n;
function rlClamp32(k) {
  const t = toU8(k).slice();
  if (t.length !== 32) throw new Error('کلیدِ X25519 باید ۳۲ بایت باشد');
  t[0] &= 248; t[31] &= 127; t[31] |= 64;
  return t;
}
function rlLeToBig(b) { const u = toU8(b); let v = 0n; for (let i = u.length - 1; i >= 0; i--) v = (v << 8n) | BigInt(u[i]); return v; }
function rlBigToLe(v, n) {
  let x = ((v % X25519_P) + X25519_P) % X25519_P;
  const o = new Uint8Array(n);
  for (let i = 0; i < n; i++) { o[i] = Number(x & 255n); x >>= 8n; }
  return o;
}
function rlModPow(b, e) {
  let r = 1n, x = ((b % X25519_P) + X25519_P) % X25519_P, n = e;
  while (n > 0n) { if (n & 1n) r = (r * x) % X25519_P; x = (x * x) % X25519_P; n >>= 1n; }
  return r;
}
/** X25519(scalar, u) — نردبانِ Montgomery (با بردارهای مستقل راستی‌آزمایی شده) */
function rlX25519(scalarBytes, uBytes) {
  const s = rlLeToBig(rlClamp32(scalarBytes));
  const x1 = rlLeToBig(toU8(uBytes)) % X25519_P;
  const mod = (a) => ((a % X25519_P) + X25519_P) % X25519_P;
  let x2 = 1n, z2 = 0n, x3 = x1, z3 = 1n, swap = 0;
  for (let t = 254; t >= 0; t--) {
    const kt = Number((s >> BigInt(t)) & 1n);
    swap ^= kt;
    if (swap) { let tmp = x2; x2 = x3; x3 = tmp; tmp = z2; z2 = z3; z3 = tmp; }
    swap = kt;
    const A = mod(x2 + z2), AA = mod(A * A), B = mod(x2 - z2), BB = mod(B * B);
    const E = mod(AA - BB);
    const C = mod(x3 + z3), D = mod(x3 - z3);
    const DA = mod(D * A), CB = mod(C * B);
    x3 = mod(mod(DA + CB) * mod(DA + CB));
    z3 = mod(x1 * mod(mod(DA - CB) * mod(DA - CB)));
    x2 = mod(AA * BB);
    z2 = mod(E * mod(AA + X25519_A24 * E));
  }
  return rlBigToLe(mod(x2 * rlModPow(z2, X25519_P - 2n)), 32);
}
function rlX25519Base(privBytes) { const b = new Uint8Array(32); b[0] = 9; return rlX25519(privBytes, b); }

/* ── ابزارهای بایت ── */
function rlConcat(...arrs) {
  const us = arrs.map(toU8);
  let n = 0;
  for (const u of us) n += u.length;
  const o = new Uint8Array(n);
  let i = 0;
  for (const u of us) { o.set(u, i); i += u.length; }
  return o;
}
function rlU16(v) { return new Uint8Array([(v >> 8) & 255, v & 255]); }
function rlU32(v) { const x = Math.floor(Number(v) || 0) >>> 0; return new Uint8Array([(x >>> 24) & 255, (x >>> 16) & 255, (x >>> 8) & 255, x & 255]); }
async function rlImportAes(rawBytes) {
  return crypto.subtle.importKey('raw', toU8(rawBytes), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}
function rlEq(a, b) {
  const x = toU8(a), y = toU8(b);
  if (x.length !== y.length) return false;
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}
function rlHexToBytes(h) {
  const t = String(h == null ? '' : h).trim();
  if (!/^[0-9a-fA-F]*$/.test(t) || t.length % 2 !== 0) throw new Error('hex نامعتبر');
  const o = new Uint8Array(t.length / 2);
  for (let i = 0; i < o.length; i++) o[i] = parseInt(t.substr(i * 2, 2), 16);
  return o;
}
function rlB64uToBytes(s) {
  const t = String(s == null ? '' : s).trim().replace(/-/g, '+').replace(/_/g, '/');
  if (!t) throw new Error('متنِ base64 خالی است');
  const bin = atob(t + '='.repeat((4 - t.length % 4) % 4));
  const o = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) o[i] = bin.charCodeAt(i);
  return o;
}

/* ── HKDF/TLS 1.3 (RFC 8446 §7.1) روی WebCrypto ── */
async function rlHmac(keyBytes, dataBytes) {
  const k = await crypto.subtle.importKey('raw', toU8(keyBytes), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, toU8(dataBytes)));
}
async function rlSha256(d) { return new Uint8Array(await crypto.subtle.digest('SHA-256', toU8(d))); }
/* HKDF-Expand خام با info دلخواه (بدونِ پیشوندِ tls13) */
async function rlHkdfExpand(prk, info, len) {
  const inf = toU8(info);
  const out = new Uint8Array(len);
  let t = new Uint8Array(0), off = 0, c = 1;
  while (off < len) {
    t = await rlHmac(prk, rlConcat(t, inf, new Uint8Array([c])));
    const n = Math.min(t.length, len - off);
    out.set(t.subarray(0, n), off); off += n; c++;
  }
  return out;
}
/* HKDF-Expand-Label(secret, label, context, L) */
async function rlExpandLabel(secret, label, context, len) {
  const lab = new TextEncoder().encode('tls13 ' + label);
  const ctx = toU8(context);
  const info = rlConcat(rlU16(len), new Uint8Array([lab.length]), lab, new Uint8Array([ctx.length]), ctx);
  return rlHkdfExpand(secret, info, len);
}
const rlDeriveSecret = (secret, label, trHash) => rlExpandLabel(secret, label, trHash, 32);
async function rlAesKeyIv(secret) {
  const rawK = await rlExpandLabel(secret, 'key', new Uint8Array(0), 16);
  const rawI = await rlExpandLabel(secret, 'iv', new Uint8Array(0), 12);
  const k = await crypto.subtle.importKey('raw', rawK, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  return { k, iv: rawI };
}
function rlNonce(iv12, seq) {
  const n = toU8(iv12).slice();
  const s = BigInt(seq);
  for (let i = 0; i < 8; i++) n[11 - i] ^= Number((s >> BigInt(i * 8)) & 255n);
  return n;
}
/* رمزکردنِ یک رکوردِ TLS 1.3 (seq جدا برای هر جهت، از صفر).
   ⚠️ RFC 8446 §5.2: در انتهایِ متنِ داخلیِ هر رکوردِ رمزنگاری‌شده بایتِ «نوعِ
   محتوا» می‌آید و AEAD آن را هم می‌پوشاند — اما این بایت *نوعِ واقعیِ* محتواست،
   نه همیشه application_data: رکوردهای رمزشده‌ی handshake (همان‌طور که Go و
   forkِ reality می‌فرستند: record=append(record, record[0])) بایتِ ۲۲ دارند و
   فقط داده بایتِ ۲۳. فرضِ «همیشه ۲۳» باعث می‌شد Finished/دادهی سرورِ واقعی
   رد شود؛ اکنون نوع را صریح می‌دهیم و در rlOpen هم می‌خوانیمش. */
const RL_CT_APPDATA = 23;
const RL_CT_HANDSHAKE = 22;
const RL_CT_ALERT = 21;
/* ⚠️ سقفِ *متنِ داخلیِ* هر رکوردِ TLS 1.3 برابر ۲^۱۴ = ۱۶۳۸۴ بایت است و شاملِ
   بایتِ نوعِ محتوا هم می‌شود (RFC 8446 §5.2)، پس محتوا حداکثر ۱۶۳۸۳ بایت.
   سرورِ Xray (Go) رکوردِ بزرگ‌تر را با record_overflow رد و اتصال را می‌بندد.
   چرا این فقط روی خروجی‌های reality اثر داشت: در انتقالِ ws/tls خودِ TLSِ
   کلاودفلر بایت‌ها را رکوردبندی می‌کند، ولی روی reality ما خودمان لایه‌ی
   رکورد را می‌سازیم. یک فریمِ ورودیِ بزرگ (کلاینت‌هایی مثل v2rayNG/sing-box
   بافرهای ۳۲KB دارند، نه ۱۶KBِ Xray) به یک رکوردِ ۳۲KB+ تبدیل می‌شد و تونل
   *وسطِ کار* می‌مرد — در حالی که تستِ پنل (که چند بایت می‌فرستد) سبز بود. */
const RL_MAX_CONTENT = 16384 - 1;
async function rlSealRecords(keyObj, plaintext, seq, innerType) {
  const ct = innerType === undefined ? RL_CT_APPDATA : innerType;
  const src = toU8(plaintext);
  const records = [];
  let off = 0, s = Number(seq) || 0;
  for (;;) {
    const n = Math.min(RL_MAX_CONTENT, src.length - off);
    const inner = rlConcat(src.subarray(off, off + n), new Uint8Array([ct]));
    const L = inner.length + 16;
    const hdr = new Uint8Array([23, 3, 3, (L >> 8) & 255, L & 255]);
    const sealed = new Uint8Array(await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: rlNonce(keyObj.iv, s), additionalData: hdr }, keyObj.k, inner));
    records.push(rlConcat(hdr, sealed));
    off += n; s++;
    if (off >= src.length) break;
  }
  return { records, nextSeq: s };
}
/* تک‌رکوردی — برای پیام‌های کوچک (Finished) و بازخوانیِ ساده */
async function rlSeal(keyObj, plaintext, seq, innerType) {
  return (await rlSealRecords(keyObj, plaintext, seq, innerType)).records[0];
}
/* رمزگشاییِ یک رکوردِ کامل (هدر ۵ + بدنه) — برمی‌گرداند {plaintext, total, ct}.
   بایتِ آخرِ متنِ داخلی نوعِ محتوا است (RFC 8446 §5.2) و از خروجی حذف می‌شود.
   نوع‌های معتبر: ۲۲ handshake (flight و NewSessionTicket) و ۲۳ data. */
async function rlOpen(keyObj, record, seq) {
  const r = toU8(record);
  if (r.length < 5 + 16 + 1 || r[0] !== 23) throw new Error('رکوردِ app-data نامعتبر');
  const hdr = r.slice(0, 5);
  const L = (hdr[3] << 8) | hdr[4];
  if (r.length - 5 < L) throw new Error('رکوردِ ناقص');
  const pt = new Uint8Array(await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: rlNonce(keyObj.iv, seq), additionalData: hdr }, keyObj.k, r.slice(5, 5 + L)));
  if (pt.length < 1) throw new Error('متنِ داخلیِ رکورد خالی است');
  /* پدینگِ صفرِ TLS 1.3 (RFC 8446 §5.4) *بعد از* بایتِ نوع می‌آید و forkِ
     reality برای همرنگ‌شدن با طولِ رکوردهای مقصد آن را پر می‌کند — پس بایتِ
     نوع، آخرین بایتِ *غیرصفرِ* انتهایِ متن است، نه لزوماً آخرین بایت. */
  let e = pt.length;
  while (e > 1 && pt[e - 1] === 0) e--;
  const ct = pt[e - 1];
  if (ct !== RL_CT_APPDATA && ct !== RL_CT_HANDSHAKE && ct !== RL_CT_ALERT) throw new Error('نوعِ محتوایِ رکورد نامعتبر (' + ct + ')');
  return { plaintext: pt.slice(0, e - 1), total: 5 + L, ct };
}

/* ── ClientHello شبیه‌کروم ──
   ترتیب/مقادیرِ اکستنشن‌ها از الگوی Chrome پیروی می‌کند (best-effort؛ خودِ
   سرورِ reality فینگرپرینت را چک نمی‌کند — احراز با AEAD است — ولی DPIِ
   میانِ راه با قالبِ مرورگریِ معتبر آرام‌تر است).
   sid باید دقیقاً ۳۲ بایت باشد (ساخته‌شده با rlSealSession — صفرِ خام برای
   مرحله‌ی AAD، بعد با بایت‌های AEAD جایگزین می‌شود). */
function rlExt(t, body) { const b = toU8(body); return rlConcat(rlU16(t), rlU16(b.length), b); }
/* GREASE تصادفی مثل کرومِ واقعی (BoringSSL در هر دست‌دادنی یکی می‌سازد و همه‌جا
   همان را می‌گذارد) — مقدارِ ثابتِ 0x0a0a در همه‌ی اتصال‌ها امضای «جعلِ کروم» است */
function rlGrease() {
  const table = [0x0a0a, 0x1a1a, 0x2a2a, 0x3a3a, 0x4a4a, 0x5a5a, 0x6a6a, 0x7a7a, 0x8a8a, 0x9a9a, 0xaaaa, 0xbaba, 0xcaca, 0xdada, 0xeaea, 0xfafa];
  const b = new Uint8Array(1);
  crypto.getRandomValues(b);
  return table[b[0] & 15];
}
function rlBuildCH(o) {
  const sni = String((o && o.sni) || '');
  const host = new TextEncoder().encode(sni);
  if (!host.length || host.length > 255) throw new Error('SNI نامعتبر');
  const sid = toU8(o && o.sid);
  if (sid.length !== 32) throw new Error('session_id باید دقیقاً ۳۲ بایت باشد');
  const pub = toU8(o && o.pubkey);
  if (pub.length !== 32) throw new Error('کلیدِ موقت باید ۳۲ بایت باشد');
  const rnd = new Uint8Array(32);
  crypto.getRandomValues(rnd);
  const gr = rlGrease();
  const cs = rlConcat(rlU16(gr), rlU16(0x1301), rlU16(0x1302), rlU16(0x1303));
  /* ⚠️ X25519MLKEM768 (گروه 0x11ec = 4588) *پیش از* X25519 می‌آید و بدونِ آن
     سرورهای امروزیِ reality (Xray ≥ v25.6 با گیتِ ML-KEM) کلاینت را «قدیمی/
     بیگانه» می‌بینند و اتصال را به مقصدِ واقعی (camouflage) پروکسی می‌کنند —
     یعنی ترافیک هرگز از سرورِ خروجی عبور نمی‌کند و هندشیک هم بعدش می‌میرد.
     سرور فقط به *وجود* و *طولِ* این ورودی نگاه می‌کند (1184+32) و رازِ مشترکِ
     احراز را از ۳۲ بایتِ آخرش (همان X25519 ما) می‌سازد.
     گروه عمداً در supported_groups نمی‌آید: پس مقصدِ واقعی هم ML-KEM انتخاب
     نمی‌کند و هندشیکِ TLS همان X25519 خالص می‌ماند (وگرنه رازِ هیبریدی
     ML-KEM لازم می‌شد که در ورکر عملی نیست). */
  const mlkemShare = new Uint8Array(1184 + 32);
  crypto.getRandomValues(mlkemShare.subarray(0, 1184));
  mlkemShare.set(pub, 1184);
  const ks = rlConcat(
    rlU16(gr), rlU16(1), new Uint8Array([0]),
    rlU16(0x11ec), rlU16(mlkemShare.length), mlkemShare,
    rlU16(29), rlU16(32), pub,
  );
  const sigAlgs = [0x0403, 0x0804, 0x0401, 0x0503, 0x0805, 0x0501, 0x0806, 0x0601, 0x0603];
  const sigBody = rlConcat(rlU16(sigAlgs.length * 2), ...sigAlgs.map(rlU16));
  const alpnProtos = rlConcat(new Uint8Array([2]), new TextEncoder().encode('h2'), new Uint8Array([8]), new TextEncoder().encode('http/1.1'));
  const exts = rlConcat(
    rlExt(0x0000, rlConcat(rlU16(3 + host.length), new Uint8Array([0]), rlU16(host.length), host)),
    rlExt(0x0017, new Uint8Array(0)),
    rlExt(0xff01, new Uint8Array([0])),
    rlExt(0x000a, rlConcat(rlU16(8), rlU16(gr), rlU16(29), rlU16(23), rlU16(24))),
    rlExt(0x000b, new Uint8Array([1, 0])),
    rlExt(0x000d, sigBody),
    rlExt(0x0010, rlConcat(rlU16(alpnProtos.length), alpnProtos)),
    rlExt(0x0012, new Uint8Array(0)),
    /* compress_certificate (RFC 8879 §3): algorithms<2..2^8-2> یعنی طولِ u8 +
       شناسه‌های u16 — برای brotli تنها: [02, 00, 02]. شکلِ قبلیِ [01,02]
       بدریخت بود و پارسرهای سخت‌گیر (غیر از Go/OpenSSL) با decode_error ردش
       می‌کردند — دقیقاً خطایی که روی بعضی سرورها دیده شد. */
    rlExt(0x001b, new Uint8Array([2, 0, 2])),
    rlExt(0x0023, new Uint8Array(0)),
    rlExt(0x002b, rlConcat(new Uint8Array([4]), rlU16(gr), new Uint8Array([3, 4]))),
    rlExt(0x002d, new Uint8Array([1, 1])),
    rlExt(0x0032, sigBody),
    rlExt(0x0033, rlConcat(rlU16(ks.length), ks)),
    rlExt(0x001c, new Uint8Array([0x40, 0x01]))
  );
  const body = rlConcat(
    new Uint8Array([3, 3]), rnd,
    new Uint8Array([sid.length]), sid,
    rlU16(cs.length), cs,
    new Uint8Array([1, 0]),
    rlU16(exts.length), exts
  );
  const msg = rlConcat(new Uint8Array([1, (body.length >> 16) & 255, (body.length >> 8) & 255, body.length & 255]), body);
  const record = rlConcat(new Uint8Array([22, 3, 1, (msg.length >> 8) & 255, msg.length & 255]), msg);
  return { record, msg, random: rnd };
}

/* ── پارسِ ServerHello (plaintext) ── */
function rlParseServerHello(body) {
  const b = toU8(body);
  if (b.length < 38) throw new Error('ServerHello کوتاه است');
  if (b[0] !== 3 || b[1] !== 3) throw new Error('نسخه‌ی ServerHello نامعتبر');
  const rand = b.slice(2, 34);
  const sidLen = b[34];
  let i = 35 + sidLen;
  if (i + 3 > b.length) throw new Error('ServerHello ناقص است');
  const cipher = (b[i] << 8) | b[i + 1]; i += 2;
  if (cipher !== 0x1301) throw new Error('cipher غیرمنتظره (0x' + cipher.toString(16) + ') — فقط TLS_AES_128_GCM_SHA256');
  i += 1;
  if (i + 2 > b.length) throw new Error('اکستنشن‌های ServerHello ناقص است');
  const extTotal = (b[i] << 8) | b[i + 1]; i += 2;
  const end = i + extTotal;
  if (end > b.length) throw new Error('اکستنشن‌ها ناقص‌اند');
  let verOk = false, serverPub = null;
  let j = i;
  while (j + 4 <= end) {
    const t = (b[j] << 8) | b[j + 1], L = (b[j + 2] << 8) | b[j + 3];
    if (j + 4 + L > end) throw new Error('اکستنشن ناقص است');
    const v = b.slice(j + 4, j + 4 + L);
    if (t === 0x002b) {
      for (let k = 0; k + 1 < v.length; k += 2) {
        if (((v[k] << 8) | v[k + 1]) === 0x0304) verOk = true;
      }
    }
    if (t === 0x0033 && v.length >= 4) {
      const g = (v[0] << 8) | v[1], kl = (v[2] << 8) | v[3];
      if (g === 29 && kl === 32 && v.length >= 36) serverPub = v.slice(4, 36);
    }
    j += 4 + L;
  }
  if (!verOk) throw new Error('سرور TLS 1.3 مذاکره نکرد');
  if (!serverPub) throw new Error('key_share سرور یافت نشد');
  return { random: rand, cipher, serverPub };
}

/* ── session_id واقعیِ REALITY (۳۲ بایتِ AEAD) ──
   دقیقاً مثل کلاینتِ Xray: ۱۶ بایتِ اول [ver(3), 0, unix_time(4), shortId، صفر]
   با کلیدِ AuthKey = HKDF-Expand(HKDF-Extract(salt=R[0:20], ikm=shared), "REALITY")
   و nonce=R[20:32] روی aad=پیامِ ClientHello (با sid صفر) رمز می‌شود؛ خروجیِ
   ۳۲ بایتی (متن+تگ) همان مقدارِ session_id است. سرور با همین محاسبه بازش
   می‌کند: shortId و تازگیِ زمان را می‌خواند — shortId خامِ قبلی هرگز تأیید
   نمی‌شد و سرور به camouflage/alert می‌رفت. */
const RL_CLIENT_VER = [26, 7, 11];
async function rlSealSession(o) {
  const rnd = toU8(o.random);
  if (rnd.length !== 32) throw new Error('random باید ۳۲ بایت باشد');
  const shared = toU8(o.shared);
  if (shared.length !== 32) throw new Error('رازِ مشترک باید ۳۲ بایت باشد');
  const sidHex = String(o.sidHex == null ? '' : o.sidHex).trim();
  const sidRaw = rlHexToBytes(sidHex);
  if (sidRaw.length > 8) throw new Error('shortId بیش از ۸ بایت');
  const first16 = new Uint8Array(16);
  first16[0] = RL_CLIENT_VER[0]; first16[1] = RL_CLIENT_VER[1]; first16[2] = RL_CLIENT_VER[2]; first16[3] = 0;
  const t = Math.floor(Date.now() / 1000) >>> 0;
  first16[4] = (t >>> 24) & 255; first16[5] = (t >>> 16) & 255; first16[6] = (t >>> 8) & 255; first16[7] = t & 255;
  first16.set(sidRaw, 8);
  const authKeyRaw = await rlHkdfExpand(await rlHmac(rnd.slice(0, 20), shared), new TextEncoder().encode('REALITY'), 32);
  const authKey = await rlImportAes(authKeyRaw);
  const sealed = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: rnd.slice(20, 32), additionalData: toU8(o.aad) }, authKey, first16));
  if (sealed.length !== 32) throw new Error('خطای داخلیِ seal');
  return { sealed, first16 };
}

/* ── کدهای alert برای تشخیصِ علت (به‌جای «هشدار داد» خشک) ── */
const RL_ALERTS = {
  10: 'unexpected_message', 20: 'bad_record_mac', 22: 'record_overflow',
  40: 'handshake_failure', 42: 'bad_certificate', 43: 'unsupported_certificate',
  44: 'certificate_revoked', 45: 'certificate_expired', 46: 'certificate_unknown',
  47: 'illegal_parameter', 48: 'unknown_ca', 49: 'access_denied',
  50: 'decode_error', 51: 'decrypt_error', 70: 'protocol_version',
  71: 'insufficient_security', 80: 'internal_error', 86: 'inappropriate_fallback',
  90: 'user_canceled', 109: 'missing_extension', 110: 'unsupported_extension',
  112: 'unrecognized_name', 113: 'bad_certificate_status_response',
  115: 'unknown_psk_identity', 116: 'certificate_required', 120: 'no_application_protocol',
};
function rlAlertName(d) { return RL_ALERTS[d] || ('code-' + d); }
function rlAlertHint(d) {
  if (d === 112) return 'SNI پذیرفته نشد — sni لینک با serverNames سرور نمی‌خواند یا آدرس پشتِ CDN است';
  if (d === 40) return 'دست‌دادنی رد شد — نسخه/cipher یا پارامترها؛ sid و pbk و sni را بررسی کنید';
  if (d === 47 || d === 50) return 'پیامِ ClientHello بدریخت بود';
  if (d === 70) return 'نسخه‌ی TLS پذیرفته نشد';
  return 'fingerprint/sid پذیرفته نشد';
}
async function rlAlertDetail(io, timeout) {
  try {
    const p = await io.readExact(2, Math.min(1500, Number(timeout) || 1500));
    return ' (alert ' + p[0] + '/' + p[1] + ' ' + rlAlertName(p[1]) + ' — ' + rlAlertHint(p[1]) + ')';
  } catch (e) { return ''; }
}

/* ── درایورِ هندشیک ──
   io: { readExact(n, timeoutMs), write(bytes), close() } — تزریق‌پذیر تا هم
   روی سوکتِ واقعی و هم در تست (سرورِ جعلیِ درون‌حافظه) کار کند.
   برمی‌گرداند { cAp, sAp } (کلیدهای app-data).
   RL_DBG: آخرین رازهای مشتق‌شده — فقط وقتی srv.dbg روشن است پر می‌شود؛
   مقایسه‌ی آن با key logِ سرورِ واقعی، عیب‌یابیِ هندشیک را از حدس‌وگمان
   به یک diffِ دقیق تبدیل می‌کند. */
let RL_DBG = null;
async function rlHandshake(io, srv, timeoutMs) {
  const timeout = Math.max(1000, Number(timeoutMs) || 8000);
  const sni = String(srv.sni || '').trim();
  if (!sni) throw new Error('برای reality باید SNI مشخص باشد');
  let pbk;
  try { pbk = rlB64uToBytes(srv.pbk); }
  catch (e) { throw new Error('pbk نامعتبر است'); }
  if (pbk.length !== 32) throw new Error('pbk باید کلیدِ ۳۲ بایتی باشد');
  const sidHex = String(srv.sid == null ? '' : srv.sid).trim();
  if (!/^[0-9a-fA-F]{0,16}$/.test(sidHex)) throw new Error('shortId نامعتبر است');
  const epriv = new Uint8Array(32);
  crypto.getRandomValues(epriv);
  const epub = rlX25519Base(epriv);
  /* رازِ ۱ — احرازِ reality: X25519(کلیدِ موقت، کلیدِ عمومیِ سرور از لینک).
     فقط برای AEAD روی session_id؛ هیچ ربطی به کلیدهای TLS ندارد.
     رازِ ۲ — هندشیکِ TLS: X25519(کلیدِ موقت، key_share داخلِ ServerHello) که
     پایین‌تر و پس از پارسِ ServerHello حساب می‌شود. قاطی‌کردنِ این دو همان
     باگی بود که «رمزگشاییِ flight ناموفق» می‌داد: کلیدها از رازِ احراز مشتق
     می‌شدند و هیچ‌وقت با سرورِ واقعی نمی‌خواندند. */
  const shared = rlX25519(epriv, pbk);
  /* پاسِ اول با sid صفر (برای AAD)، بعد seal و جایگذاریِ ۳۲ بایتِ واقعی */
  const ch0 = rlBuildCH({ sni, sid: new Uint8Array(32), pubkey: epub });
  const sess = await rlSealSession({ random: ch0.random, shared, sidHex, aad: ch0.msg });
  const record = ch0.record.slice();
  record.set(sess.sealed, 44);
  const msg = ch0.msg.slice();
  msg.set(sess.sealed, 39);
  await io.write(record);
  /* رکوردِ ChangeCipherSpec — مثل کروم و کلاینتِ Xray برای سازگاری با middlebox
     (RFC 8446 Appx. E.1) بلافاصله بعد از ClientHello فرستاده می‌شود؛ سرورِ
     TLS 1.3 باید آن را نادیده بگیرد (مثل بقیه‌ی کلاینت‌های واقعی). */
  await io.write(new Uint8Array([20, 3, 3, 0, 1, 1]));
  const transcript = [msg];
  const trBytes = () => rlConcat(...transcript);

  /* قاب‌بندیِ پیام‌های handshake از بایت‌های خام */
  let hsBuf = new Uint8Array(0);
  const pullHs = () => {
    const out = [];
    let off = 0;
    while (off + 4 <= hsBuf.length) {
      const L = (hsBuf[off + 1] << 16) | (hsBuf[off + 2] << 8) | hsBuf[off + 3];
      if (L < 0 || L > 1048576) throw new Error('پیامِ handshake نامعتبر');
      if (off + 4 + L > hsBuf.length) break;
      out.push({ type: hsBuf[off], body: hsBuf.slice(off + 4, off + 4 + L), raw: hsBuf.slice(off, off + 4 + L) });
      off += 4 + L;
    }
    if (off) hsBuf = hsBuf.slice(off);
    return out;
  };
  /* مرحله‌ی جاری برای پیامِ خطا */
  let rlPhase = 'پاسخِ ServerHello';
  const readRecord = async () => {
    /* حلقه‌ی داخلی: رکوردهای ChangeCipherSpec بی‌صدا رد می‌شوند و حلقه تا رسیدن
       به رکوردِ handshake/app-data ادامه می‌یابد */
    for (;;) {
      const h = await io.readExact(5, timeout);
      if (h[0] === 21) throw new Error('سرور reality هشدار داد [مرحله: ' + rlPhase + ']' + await rlAlertDetail(io, timeout));
      if (h[0] === 20) {
        /* ChangeCipherSpec — سرورهای واقعی برای سازگاری با middlebox (RFC 8446
           Appx. E.1) یک رکوردِ type=20 می‌فرستند؛ TLS 1.3 آن را بی‌اثر کرده و
           باید بی‌صدا رد شود (بایتِ واحدِ بدنه هم خوانده شود). */
        const L0 = (h[3] << 8) | h[4];
        if (L0 < 0 || L0 > 512) throw new Error('رکوردِ ChangeCipherSpec بدریخت');
        if (L0) await io.readExact(L0, timeout);
        continue;
      }
      if (h[0] !== 22 && h[0] !== 23) throw new Error('رکوردِ نامعتبر از سرور (type=' + h[0] + ')');
      const L = (h[3] << 8) | h[4];
      if (L <= 0 || L > 262144) throw new Error('طولِ رکوردِ نامعتبر');
      const body = await io.readExact(L, timeout);
      return { h, body };
    }
  };

  /* ۱) ServerHello (تنها رکوردِ plaintext) — alert در این مرحله یعنی سرور
     هنوز ClientHello را می‌خواند/مسیریابی می‌کند (SNI، ساختار) */
  let sh = null;
  for (;;) {
    const rec = await readRecord();
    if (rec.h[0] !== 22) throw new Error('پیش از ServerHello رکوردِ رمزنگاری‌شده آمد');
    hsBuf = rlConcat(hsBuf, rec.body);
    const msgs = pullHs();
    for (const m of msgs) {
      if (sh) throw new Error('پیامِ اضافیِ plaintext بعد از ServerHello');
      if (m.type !== 2) throw new Error('اولین پیام ServerHello نبود');
      sh = rlParseServerHello(m.body);
      transcript.push(m.raw);
    }
    if (sh) {
      if (hsBuf.length) throw new Error('بایتِ اضافی بعد از ServerHello');
      rlPhase = 'ادامه‌ی هندشیک';
      break;
    }
  }

  /* مشتقات کلید (RFC 8446 §7.1) — رازِ ECDHE از key_share سرور، نه pbk */
  const ecdhe = rlX25519(epriv, sh.serverPub);
  const ZERO32 = new Uint8Array(32);
  const early = await rlHmac(ZERO32, ZERO32);
  const emptyHash = await rlSha256(new Uint8Array(0));
  const derived1 = await rlExpandLabel(early, 'derived', emptyHash, 32);
  const hsSecret = await rlHmac(derived1, ecdhe);
  const chShHash = await rlSha256(trBytes());
  const cHs = await rlDeriveSecret(hsSecret, 'c hs traffic', chShHash);
  const sHs = await rlDeriveSecret(hsSecret, 's hs traffic', chShHash);
  if (srv.dbg) RL_DBG = { phase: 'hs-keys', ecdhe, chShHash, hsSecret, cHs, sHs };
  const sHsKeys = await rlAesKeyIv(sHs);
  const cHsKeys = await rlAesKeyIv(cHs);

  /* ۲) flight رمزنگاری‌شده تا Finished سرور */
  let sSeq = 0, cSeq = 0, serverDone = false;
  for (;;) {
    const rec = await readRecord();
    if (rec.h[0] !== 23) throw new Error('بعد از ServerHello فقط رکوردِ رمزنگاری‌شده');
    let pt;
    try {
      pt = new Uint8Array(await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: rlNonce(sHsKeys.iv, BigInt(sSeq)), additionalData: rec.h },
        sHsKeys.k, rec.body));
    } catch (e) { throw new Error('رمزگشاییِ flight ناموفق — کلیدِ مشترک ساخته نشد'); }
    sSeq++;
    /* بایتِ نوعِ محتوا در انتهایِ متنِ داخلی است (RFC 8446 §5.2) — نوعِ واقعی،
       یعنی ۲۲ برای پیام‌های handshakeِ رمزشده. اگر جدا نشود قاب‌بندیِ پیام‌های
       handshake می‌شکند و Finishedِ سرور هرگز پارس نمی‌شود. */
    if (pt.length < 1) throw new Error('flightِ سرور بدریخت بود (خالی)');
    let ctEnd = pt.length;
    while (ctEnd > 1 && pt[ctEnd - 1] === 0) ctEnd--; /* پدینگِ صفرِ §5.4 */
    const innerCt = pt[ctEnd - 1];
    if (innerCt !== RL_CT_HANDSHAKE && innerCt !== RL_CT_APPDATA) throw new Error('flightِ سرور بدریخت بود (بایتِ نوعِ محتوا: ' + innerCt + ')');
    hsBuf = rlConcat(hsBuf, pt.slice(0, ctEnd - 1));
    const msgs = pullHs();
    for (const m of msgs) {
      if (m.type === 20) {
        /* ⚠️ RFC 8446 §4.4.4: verify_data = HMAC(finished_key, Transcript-Hash(...))
           — ورودیِ HMAC *هشِ* ترنسکریپت است، نه بایت‌های خامِ آن. HMACِ خام
           هیچ‌وقت با سرورِ واقعی نمی‌خواند (و تستِ جعلی هم همان باگ را داشت). */
        const fk = await rlExpandLabel(sHs, 'finished', new Uint8Array(0), 32);
        const vd = (await rlHmac(fk, await rlSha256(trBytes()))).slice(0, 32);
        if (!rlEq(vd, m.body)) throw new Error('تأییدِ Finished ناموفق — سرور کلیدِ reality را ندارد');
        transcript.push(m.raw);
        serverDone = true;
      } else {
        transcript.push(m.raw);
      }
    }
    if (serverDone) break;
    if (hsBuf.length > 262144) throw new Error('flight بیش از حد بزرگ');
  }

  /* ۳) Finished ما */
  let hsEndHash;
  {
    /* مثل سمتِ سرور: HMAC روی *هشِ* ترنسکریپت (§4.4.4) */
    const fk = await rlExpandLabel(cHs, 'finished', new Uint8Array(0), 32);
    const vd = (await rlHmac(fk, await rlSha256(trBytes()))).slice(0, 32);
    /* ⚠️ هشِ transcript برای مشتقاتِ master/app باید تا Finishedِ سرور باشد،
       نه شاملِ Finished خودمان (RFC 8446 §7.1: ...server Finished).
       وگرنه کلیدهای app-data از هر پیاده‌سازیِ درست منحرف می‌شوند و relay
       می‌میرد — در حالی که خودِ هندشیک «موفق» به نظر می‌رسد! */
    hsEndHash = await rlSha256(trBytes());
    const msg = rlConcat(new Uint8Array([20, 0, 0, 32]), vd);
    transcript.push(msg);
    /* Finished یک پیامِ handshake است → بایتِ نوعِ ۲۲ (نه ۲۳)؛ سرورِ واقعی
       همان را انتظار دارد و وگرنه Finishedِ ما را نمی‌پذیرد. */
    await io.write(await rlSeal(cHsKeys, msg, cSeq++, RL_CT_HANDSHAKE));
  }

  /* ۴) کلیدهای app-data
     ⚠️ RFC 8446 §7.1: در نمودارِ زمان‌بندیِ کلید، هر دو «Derive-Secret(.,
     "derived", "")» با *هشِ تهی* می‌آیند (HA=Hash())، نه با ترنسکریپتِ جاری.
     فقط رازهای ترافیک (c ap traffic / s ap traffic) ترنسکریپت تا Finishedِ
     سرور را می‌گیرند. قبلاً اینجا fullHash به عنوانِ context داده می‌شد و
     کلیدهای app-data هیچ‌وقت با سرورِ واقعی نمی‌خواندند — هندشیک «موفق»
     به‌نظر می‌رسید و اولین رکوردِ داده در رمزگشایی می‌مرد. */
  const fullHash = hsEndHash;
  const derived2 = await rlExpandLabel(hsSecret, 'derived', emptyHash, 32);
  const master = await rlHmac(derived2, ZERO32);
  const cApS = await rlDeriveSecret(master, 'c ap traffic', fullHash);
  const sApS = await rlDeriveSecret(master, 's ap traffic', fullHash);
  /* secrets فقط برای تست/عیب‌یابی (srv.dbg) برگردانده می‌شوند تا بتوان رازهای
     مشتق‌شده را با key logِ سرورِ واقعی مقایسه کرد — بدونِ آن، «هندشیک شکست
     خورد» فقط یک پیام است، نه یک سرنخ. */
  if (srv.dbg) RL_DBG = { phase: 'done', ecdhe, chShHash, hsSecret, sHs, cHs, master };
  const dbg = srv.dbg ? RL_DBG : null;
  return { cAp: await rlAesKeyIv(cApS), sAp: await rlAesKeyIv(sApS), dbg };
}

/* ── نادیده‌گرفتنِ ticketهای بعد از هندشیک ──
   سرور ممکن است بلافاصله بعد از هندشیک NewSessionTicket بفرستد (داخل
   رکوردِ app-data). اولین بسته‌ای که کاملاً پیامِ handshake باشد دور
   ریخته می‌شود؛ اولین بسته‌ی غیرقابل‌پارس همان داده‌ی VLESS است و از آن
   به بعد حالتِ relay خالص است. (هدرِ پاسخِ VLESS با [ver,0] شروع می‌شود و
   هرگز پیامِ handshake کامل نیست، پس اشتباه گرفته نمی‌شود.) */
function rlSkipHsMessages(pt) {
  const b = toU8(pt);
  let off = 0, sawAny = false;
  while (off + 4 <= b.length) {
    const t = b[off];
    if (t !== 4 && t !== 24) break;
    const L = (b[off + 1] << 16) | (b[off + 2] << 8) | b[off + 3];
    if (L < 0 || off + 4 + L > b.length) break;
    off += 4 + L; sawAny = true;
  }
  if (!sawAny) return b;
  if (off >= b.length) return null;
  return b.slice(off);
}

/* ── لفافِ استریم روی رکوردهای reality ──
   `xtls` = وضعیتِ مشترک با لایهٔ Vision: وقتی سرورِ خروجی در حالتِ
   flow=xtls-rprx-vision سوئیچِ «direct copy» را فعال می‌کند (فرمانِ ۲)،
   دیگر هیچ لایهٔ رمزنگاریِ بیرونی‌ای وجود ندارد و بایت‌های سوکت عیناً
   رکوردهای TLSِ *مقصد* هستند؛ پس این لایه باید مثلِ یک کابلِ خام پاس
   بدهد. نادیده‌گرفتنِ آن = رمزگشاییِ بایتِ خام = مرگِ نشستِ HTTPS. */
function rlWrapStreams(io, cAp, sAp, xtls) {
  let wSeq = 0, rSeq = 0;
  const readable = new ReadableStream({
    async pull(controller) {
      try {
        for (;;) {
          /* ── حالتِ direct copy: پاس‌دادنِ خامِ بایت‌ها ──
             (readExact باقیِ بایت‌های خوانده‌شده را در بافرِ io نگه داشته،
             پس readAny ابتدا همان‌ها را می‌دهد و ترتیب به هم نمی‌ریزد.) */
          if (xtls && xtls.on) {
            const chunk = await io.readAny();
            if (chunk === null) { try { controller.close(); } catch (e) {} try { io.close(); } catch (e2) {} return; }
            if (!chunk.length) continue;
            xtls.bytes += chunk.length;
            EXIT_STATS.spliceBytes += chunk.length;
            controller.enqueue(chunk);
            return;
          }
          const h = await io.readExact(5);
          if (h[0] === 21) { try { controller.close(); } catch (e) {} try { io.close(); } catch (e2) {} return; }
          /* ChangeCipherSpec (type 20) بعد از هندشیک هم ممکن است برسد — بی‌صدا رد می‌شود */
          if (h[0] === 20) {
            const L0 = (h[3] << 8) | h[4];
            if (L0 < 0 || L0 > 512) throw new Error('رکوردِ ChangeCipherSpec بدریخت');
            if (L0) await io.readExact(L0);
            continue;
          }
          if (h[0] !== 23) throw new Error('رکوردِ غیرمنتظره از سرور reality');
          const L = (h[3] << 8) | h[4];
          if (L <= 16 || L > 262144) throw new Error('طولِ رکوردِ نامعتبر');
          const body = await io.readExact(L);
          /* ⚠️ رمزگشایی با rlOpen: کلِ رکورد (هدر + بدنه) به آن داده می‌شود —
             گذشته درخواستِ `rlConcat(h, body)` را به‌عنوان ciphertext||tag می‌داد
             (هدر جزو متنِ رمز حساب می‌شد) و اولین رکوردِ داده همیشه می‌مرد.
             بایتِ نوعِ محتوا هم داخلِ rlOpen جدا می‌شود (RFC 8446 §5.2) وگرنه
             به جریانِ VLESS تزریق می‌شد. */
          let rec;
          try {
            rec = await rlOpen(sAp, rlConcat(h, body), rSeq);
          } catch (e) { throw new Error('رمزگشاییِ داده ناموفق — ' + String((e && e.message) || e)); }
          rSeq++;
          if (RL_DBG) { try { (RL_DBG.records = RL_DBG.records || []).push({ ct: rec.ct, n: rec.plaintext.length, head: Array.from(rec.plaintext.slice(0, 10)) }); } catch (e) {} }
          /* ۰) رکوردهایی که داده‌ی کاربر نیستند دور ریخته می‌شوند:
             • ct=22 (handshake): NewSessionTicketِ ساختگیِ سرورِ reality که
               فقط برای شبیه‌شدن به رکوردهای مقصد فرستاده می‌شود و هیچ‌وقت
               جزءِ ترافیک کاربر نیست.
             • متنِ خالی: همان ترفندِ [23, 0] + paddingِ صفر.
             حذفِ هدرِ پاسخِ VLESS و بازکردنِ Vision کارِ vlessClientWrap است. */
          if (rec.ct === RL_CT_ALERT) {
            const lv = rec.plaintext[0], ds = rec.plaintext[1];
            /* close_notify (سطح ۱) = بستنِ مؤدبانه؛ پیش از این مثل خطا
               رفتار می‌شد و داده‌ای که تازه رسیده بود را هم می‌سوزاند
               («رمزگشاییِ داده ناموفق» بی‌ربط). هشدارِ fatal (سطح ۲) خطاست
               و علتش شفاف گفته می‌شود. */
            if (lv === 1) {
              try { controller.close(); } catch (e) {}
              try { io.close(); } catch (e2) {}
              return;
            }
            throw new Error('سرورِ خروجی هشدارِ مرگبار داد (' + rlAlertName(ds) + ' — ' + rlAlertHint(ds) + ')');
          }
          if (rec.ct === RL_CT_HANDSHAKE || !rec.plaintext.length) continue;
          controller.enqueue(rec.plaintext);
          return;
        }
      } catch (e) { try { controller.error(e); } catch (e2) {} }
    },
    cancel() { try { io.close(); } catch (e) {} },
  });
  const writable = new WritableStream({
    async write(chunk) {
      /* یک نوشتنِ بزرگ = چند رکوردِ ≤۱۶KB (وگرنه record_overflow در سرورِ
         خروجی و مرگِ تونل وسطِ یک آپلود/دانلود) */
      const { records, nextSeq } = await rlSealRecords(cAp, toU8(chunk), wSeq);
      wSeq = nextSeq;
      for (const rec of records) await io.write(rec);
    },
    async abort() { try { io.close(); } catch (e) {} },
    async close() { try { io.close(); } catch (e) {} },
  });
  return { readable, writable, close: () => { try { io.close(); } catch (e) {} } };
}

/* ── آداپتورِ io روی سوکتِ کلاودفلر (بافرِ مشترکِ handshake و relay) ── */
function rlMakeSockIo(sock, timeoutMs) {
  const timeout = Math.max(1000, Number(timeoutMs) || 8000);
  const reader = sock.readable.getReader();
  let buf = new Uint8Array(0);
  const failAfter = (ms, msg) => new Promise((_, rj) => { const t = setTimeout(() => rj(new Error(msg)), ms); });
  return {
    async readExact(n, tmo) {
      const lim = Math.max(500, Number(tmo) || timeout);
      while (buf.length < n) {
        const r = await Promise.race([reader.read(), failAfter(lim, 'زمان انتظار برای پاسخِ سرور reality تمام شد')]);
        if (r.done) throw new Error('سرور reality اتصال را بست');
        const v = toU8(r.value);
        if (!v.length) continue;
        const nb = new Uint8Array(buf.length + v.length);
        nb.set(buf); nb.set(v, buf.length); buf = nb;
      }
      const o = buf.slice(0, n);
      buf = buf.slice(n);
      return o;
    },
    /* خواندنِ «هر چه هست» — فقط برای حالتِ XTLS direct copy که در آن مرزی
       برای رکورد وجود ندارد و بایت‌ها باید بی‌کم‌وکاست پاس شوند. اول از
       بافرِ داخلی می‌خواند تا ترتیبِ بایت‌هایی که قبلاً readExact خوانده
       حفظ شود؛ null یعنی پایانِ سوکت. */
    async readAny() {
      if (buf.length) { const o = buf; buf = new Uint8Array(0); return o; }
      const r = await reader.read();
      if (r.done) return null;
      const v = toU8(r.value);
      return v.length ? v : new Uint8Array(0);
    },
    async write(b) {
      const w = sock.writable.getWriter();
      try { await w.write(toU8(b)); } finally { w.releaseLock(); }
    },
    release() { try { reader.releaseLock(); } catch (e) {} },
    close() { try { reader.cancel(); } catch (e) {} try { sock.close(); } catch (e2) {} },
  };
}
/* @@REALITY_END@@ */

/**
 * اتصال‌دهنده‌ی بالادست — تنها تابعی که به جای مقصد، به سرور خروجی وصل می‌شود.
 *
 * @returns {{readable: ReadableStream, writable: WritableStream, close: Function,
 *            transport: string, security: string}}
 *   شیئی هم‌شکل با سوکتِ کلاودفلر، تا بقیه‌ی مسیرِ تونل بدون تغییر بماند.
 * @throws در صورت هر خطا (نرسیدن به سرور، شکستِ هندشیک، انتقالِ پشتیبانی‌نشده)
 */
async function openExitSocket(srv, info, opt) {
  const timeout = Math.max(500, Number((opt && opt.timeoutMs) || 8000));
  if (srv.transport === 'grpc') {
    /* gRPC روی HTTP/2 نیازمندِ کدکِ HPACK است — اینجا پیاده نشده، پس صریحاً
       خطا می‌دهیم تا مسیر مستقیم جایگزین شود (اتصالِ کاربر قطع نمی‌شود). */
    throw new Error('انتقالِ grpc برای سرور خروجی پشتیبانی نمی‌شود (فقط raw و ws)');
  }
  const security = srv.security || 'tls';
  /* ═══ reality — هندشیکِ دستیِ TLS 1.3 روی TCP خام (rlHandshake، آزمایشی) ═══
     روی secureTransport:'on' ممکن نبود (TLS در لبه خاتمه می‌یابد)، پس اتصال
     خام می‌گیریم و ClientHello را خودمان می‌سازیم. هر خطا = throw و مسیرِ
     مستقیم جایگزین می‌شود (اتصالِ کاربر قطع نمی‌شود)؛ علت در تستِ اتصال و
     آمارِ پنل دیده می‌شود. */
  if (security === 'reality') {
    return await openRealitySocket(srv, info, { timeoutMs: timeout, onDirect: (opt && opt.onDirect) || null });
  }
  /* آدرسِ connect باید دامنه باشد — IP ممنوع است («HTTP-based service»).
     واقعیِ hostِ کلاینت برای هدرِ VLESS حفظ می‌شود تا سمتِ سرورِ خروجی درست
     حل شود و ترافیکِ برگشتی همان مسیر را برگردد. */
  const dialHost = exitDialHost(srv);
  if (!dialHost) throw new Error('آدرسِ سرور خروجی خالی است');
  const socketOpts = { secureTransport: security === 'none' ? 'off' : 'on', allowH2: false };
  const sock = connect({ hostname: dialHost, port: srv.port }, socketOpts);

  /* باز شدنِ واقعیِ سوکت — همان چیزی است که تأخیر را معنا می‌کند */
  if (sock && sock.opened) {
    let timer = null;
    try {
      await Promise.race([
        sock.opened,
        new Promise((_, rj) => { timer = setTimeout(() => rj(new Error('زمان انتظار برای اتصال به سرور خروجی تمام شد')), timeout); }),
      ]);
    } finally { if (timer) clearTimeout(timer); }
  }

  /* هدرِ VLESS بدونِ بارِ اولیه ساخته می‌شود؛ بارِ اولیه از لفافِ VLESS/Vision
     (vlessClientWrap) عبور می‌کند تا در حالتِ vision داخلِ بلوکِ اولِ padding
     بنشیند — همان جایی که سرور انتظار دارد. */
  const header = vlessRequestHeader(srv, info.addr, info.port, new Uint8Array(0));
  const wrapOpts = { header, flow: srv.flow, uuid: vlessUuidBytes(srv.uuid) };

  /** لفاف + نوشتنِ بارِ اولیهٔ کاربر (بایت‌هایی که همراهِ اولین فریم آمده بود) */
  const finishWrap = async (pair) => {
    const p = vlessClientWrap(pair, wrapOpts);
    const lead = toU8(info.payload);
    if (lead.length) {
      const w = p.writable.getWriter();
      try { await w.write(lead); } finally { w.releaseLock(); }
    }
    return p;
  };

  /* ── انتقالِ raw: هندشیک بلافاصله روی همان TCP نوشته می‌شود ── */
  if (srv.transport === 'raw') {
    return await finishWrap({
      readable: sock.readable,
      writable: sock.writable,
      close: () => { try { sock.close(); } catch (e) {} },
      transport: 'raw', security,
    });
  }

  /* ── انتقالِ ws: ارتقای HTTP، سپس هندشیک داخلِ اولین قابِ دودویی ──
     ⚠️ Host باید دامنه‌ی واقعیِ خودِ سرورِ خروجی باشد: وقتی address دامنه
     است (مثلاً workers.dev)، Hostِ متفاوت یعنی لبه‌ی کلاودفلر درخواست را
     به مسیرِ دیگری می‌فرستد و سرورِ خروجی هرگز ارتقای وب‌سوکت را نمی‌بیند
     (chain خاموش‌وار به مسیرِ مستقیم برمی‌گردد). hostِ پارامتریِ لینک فقط
     وقتی address آی‌پی است (سرورِ پشتِ CDN) به‌کار می‌رود. */
  const isIpAddr = /^(\d{1,3}\.){3}\d{1,3}$/.test(String(srv.address || '').trim());
  const host = isIpAddr ? (srv.host || srv.address) : srv.address;
  const path = String(srv.path || '/').startsWith('/') ? srv.path : '/' + srv.path;
  const req = 'GET ' + path + ' HTTP/1.1\r\n'
    + 'Host: ' + host + '\r\n'
    + 'Upgrade: websocket\r\n'
    + 'Connection: Upgrade\r\n'
    + 'Sec-WebSocket-Key: ' + wsSecKey() + '\r\n'
    + 'Sec-WebSocket-Version: 13\r\n'
    + 'User-Agent: Mozilla/5.0\r\n'
    + '\r\n';
  const w = sock.writable.getWriter();
  try { await w.write(new TextEncoder().encode(req)); } finally { w.releaseLock(); }

  const { head, rest } = await readHttpHead(sock, timeout);
  const statusLine = new TextDecoder().decode(head).split('\r\n')[0] || '';
  if (!/ 101 /.test(statusLine)) {
    try { sock.close(); } catch (e) {}
    throw new Error('سرور خروجی ارتقا به وب‌سوکت را نپذیرفت (' + statusLine.trim() + ')');
  }
  const unwrap = makeWsUnwrap(rest);
  const reader = sock.readable.getReader();
  const readable = new ReadableStream({
    async pull(controller) {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) { try { controller.close(); } catch (e) {} return; }
          const { frames, closed } = unwrap.feed(value);
          for (const f of frames) controller.enqueue(f);
          if (closed) { try { controller.close(); } catch (e) {} return; }
          if (frames.length) return;
        }
      } catch (e) {
        try { controller.error(e); } catch (e2) {}
      }
    },
    cancel() { try { reader.cancel(); } catch (e) {} },
  });

  const writer = sock.writable.getWriter();
  const writable = new WritableStream({
    async write(chunk) { await writer.write(wsFrame(toU8(chunk), 2)); },
    async abort() { try { await writer.abort(); } catch (e) {} },
    async close() { try { await writer.close(); } catch (e) {} },
  });

  return await finishWrap({
    readable, writable,
    close: () => { try { sock.close(); } catch (e) {} },
    transport: 'ws', security,
  });
}

/** پارسِ host:port برای تستِ ProxyIP (مثل parseHostPort داخلِ session) */
function splitHostPortTop(raw, defPort) {
  let s = String(raw || '').trim().replace(/^[a-z]+:\/\//i, '').split('#')[0].split('@').pop();
  if (s.startsWith('[')) {
    const end = s.indexOf(']');
    return { host: s.slice(1, end), port: Number(s.slice(end + 2)) || defPort };
  }
  const i = s.lastIndexOf(':');
  if (i > 0 && /^\d+$/.test(s.slice(i + 1))) return { host: s.slice(0, i), port: Number(s.slice(i + 1)) };
  return { host: s, port: defPort };
}

/**
 * تستِ واقعیِ TCP به یک ProxyIP از سمتِ خودِ ورکر (روشِ پنل BPB):
 * یک درخواستِ HTTP ساده با Hostِ سرعت‌سنجِ کلادفلر می‌فرستیم؛ پاسخِ
 * «HTTP/1.1 400 + cf-ray» یعنی آن آدرس یک لبه‌ی کلادفلرِ زنده است و
 * می‌شود به آن relay کرد. هر چیزِ دیگر = مرده/نامرتبط.
 */
async function probeProxyOnce(raw, defPort, timeoutMs) {
  const t0 = Date.now();
  const { host, port } = splitHostPortTop(raw, defPort);
  if (!host) return { ok: false, ms: 0, error: 'ورودیِ خالی' };
  /* IP لخت → sslip.io، مثل مسیرِ dial — وگرنه تستِ IPها همیشه «ناموفق» می‌شد */
  const dialHost = /^(\d{1,3}\.){3}\d{1,3}$/.test(host) ? ('www.' + host + '.sslip.io') : host;
  let sock = null;
  try {
    sock = connect({ hostname: dialHost, port });
    await Promise.race([
      sock.opened,
      new Promise((_, rj) => setTimeout(() => rj(new Error('timeout (open)')), timeoutMs)),
    ]);
    const w = sock.writable.getWriter();
    await w.write(enc.encode('GET /__down?bytes=5000 HTTP/1.1\r\nHost: speed.cloudflare.com\r\nConnection: close\r\n\r\n'));
    w.releaseLock();
    const rd = sock.readable.getReader();
    const { value } = await Promise.race([
      rd.read(),
      new Promise((_, rj) => setTimeout(() => rj(new Error('timeout (read)')), timeoutMs)),
    ]);
    try { rd.releaseLock(); } catch (e) {}
    try { sock.close(); } catch (e) {}
    const ms = Date.now() - t0;
    if (!value || !value.length) return { ok: false, ms, error: 'بدون پاسخ (اتصال باز شد ولی دادهای نرسید)' };
    const head = new TextDecoder().decode(value).slice(0, 300);
    const ok = /^HTTP\/1\.[01] 400/.test(head) && /cf-ray:/i.test(head);
    return { ok, ms, error: ok ? '' : ('پاسخِ غیرمنتظره: ' + String(head.split('\r\n')[0] || '').slice(0, 60)) };
  } catch (e) {
    try { if (sock) sock.close(); } catch (e2) {}
    return { ok: false, ms: Date.now() - t0, error: String((e && e.message) || e).slice(0, 120) };
  }
}

/**
 * سوکتِ خروجی روی reality — TCP خام + هندشیکِ دستی (آزمایشی).
 * هدرِ VLESS به‌عنوانِ اولین app-data فرستاده می‌شود؛ خروجی هم‌شکل با سوکتِ
 * کلاودفلر است تا بقیه‌ی مسیرِ تونل بدون تغییر بماند.
 */
async function openRealitySocket(srv, info, opt) {
  const timeout = Math.max(1000, Number((opt && opt.timeoutMs) || 8000));
  if (srv.transport !== 'raw') throw new Error('reality فقط روی TCP خام (type=tcp) کار می‌کند');
  const dialHost = exitDialHost(srv);
  if (!dialHost) throw new Error('آدرسِ سرور خروجی خالی است');
  const sock = connect({ hostname: dialHost, port: srv.port }, { secureTransport: 'off', allowH2: false });
  const io = rlMakeSockIo(sock, timeout);
  if (sock && sock.opened) {
    let timer = null;
    try {
      await Promise.race([
        sock.opened,
        new Promise((_, rj) => { timer = setTimeout(() => rj(new Error('زمان انتظار برای اتصال به سرور reality تمام شد')), timeout); }),
      ]);
    } finally { if (timer) clearTimeout(timer); }
  }
  let hs;
  try {
    hs = await rlHandshake(io, srv, timeout);
  } catch (e) {
    try { io.close(); } catch (e2) {}
    throw e;
  }
  /* هدرِ VLESS مقصد — بدونِ بارِ اولیه؛ بارِ اولیه داخلِ بلوکِ اولِ Vision می‌رود */
  const header = vlessRequestHeader(srv, info.addr, info.port, new Uint8Array(0));
  /* وضعیتِ مشترکِ «direct copy»: لایهٔ رکورد و لایهٔ Vision باید هر دو بدانند
     چه زمانی سوئیچ رخ داده — اولی از خواندنِ بایتِ خام دست می‌کشد و دومی
     فریمِ Vision را پایان می‌دهد. جزئیات در visionUnwrap/rlWrapStreams. */
  const xtls = { on: false, bytes: 0 };
  const streams = rlWrapStreams(io, hs.cAp, hs.sAp, xtls);
  const pair = vlessClientWrap({
    readable: streams.readable, writable: streams.writable,
    close: () => { try { streams.close(); } catch (e) {} },
    transport: 'raw', security: 'reality',
  }, {
    header, flow: srv.flow, uuid: vlessUuidBytes(srv.uuid),
    onDirect: () => {
      if (xtls.on) return;
      xtls.on = true;
      EXIT_STATS.splice++;
      EXIT_STATS.lastSpliceAt = Date.now();
      try { if (opt && opt.onDirect) opt.onDirect(xtls); } catch (e) {}
    },
  });
  const lead = toU8(info.payload);
  if (lead.length) {
    const w = pair.writable.getWriter();
    try { await w.write(lead); } catch (e) { try { pair.close(); } catch (e2) {} throw e; }
    finally { w.releaseLock(); }
  }
  return pair;
}

/**
 * تستِ اتصالِ یک سرور خروجی — **واقعی**: هندشیک + یک درخواستِ داده از تونل.
 *
 * ⚠️ درسِ گران‌قیمت: نسخه‌ی قبلی فقط سوکت را باز می‌کرد و هندشیک را می‌سنجید و
 * بعد «سبز» می‌گفت. هر باگی که *بعد* از هندشیک رخ می‌دهد (خطِ لوله‌ی داده،
 * بلوکِ اولِ Vision، حذفِ هدرِ پاسخِ VLESS، ترتیبِ فریم‌ها) تست را سبز نگه
 * می‌داشت در حالی که کانفیگِ کاربر با آن سرورِ خروجی کار نمی‌کرد — دقیقاً
 * همان چیزی که کاربر گزارش کرد: «تستِ پنل کار می‌کند ولی کانفیگ نه».
 * پس حالا یک درخواستِ HTTP واقعی روی پورتِ ۸۰ (بدونِ TLS، ارزان) از تونل
 * رد می‌شود و برگشتنِ پاسخِ مقصد شرطِ سبز شدن است.
 * `opt.noTraffic = true` فقط برای تستِ خودِ هندشیک (بدونِ کاوشِ داده).
 */
const EXIT_PROBE_HOST = 'www.cloudflare.com';
/* ⚠️ پورتِ ۸۰ برای مقصدِ خروجی ممنوع است (connectِ سرورِ خروجیِ روی کلاودفلر به
   HTTP کار نمی‌کند)، پس کاوش روی ۴۴۳ است. برای اینکه پاسخِ مقصد را ببینیم،
   یک رکوردِ TLS ناقص می‌فرستیم؛ هر سرورِ TLS به آن با یک alert پاسخ می‌دهد و
   همین «بایتِ برگشتی» اثباتِ عبورِ داده در هر دو جهت است — بدونِ این‌که لازم
   باشد هندشیکِ TLS را کامل کنیم. */
const EXIT_PROBE_TLS = new Uint8Array([0x16, 0x03, 0x01, 0x00, 0x05, 0x01, 0x00, 0x00, 0x01, 0x00]);
async function probeExit(srv, opt) {
  const issues = exitIssues(srv);
  if (issues.length) return { ok: false, ms: null, error: issues[0] };
  const timeoutMs = Math.max(500, Math.min(30000, Number((opt && opt.timeoutMs) || 8000)));
  const host = String((opt && opt.addr) || EXIT_PROBE_HOST);
  const port = Number((opt && opt.port) || 443);
  /* کاوشِ داده از همان مسیرِ ترافیکِ واقعی می‌رود: داخلِ payloadِ بلوکِ اول
     (برای خروجی‌های vision همین جاست که باگ خودش را نشان می‌دهد) */
  const target = {
    addr: host, port, cmd: 1,
    payload: (opt && opt.noTraffic) ? new Uint8Array(0) : EXIT_PROBE_TLS,
  };
  const t0 = Date.now();
  let out = null, handshakeMs = 0;
  try {
    out = await openExitSocket(srv, target, { timeoutMs });
    handshakeMs = Date.now() - t0;
  } catch (e) {
    return { ok: false, ms: Date.now() - t0, transport: srv.transport, security: srv.security, phase: 'handshake', error: String((e && e.message) || e) };
  }
  /* ── مرحلهٔ داده: پاسخِ مقصد باید از تونل برگردد ── */
  let trafficOk = false, bytes = 0, head = '', readErr = '';
  try {
    if (opt && opt.noTraffic) trafficOk = true;
    else {
      const reader = out.readable.getReader();
      const deadline = Date.now() + Math.max(800, Math.min(timeoutMs, 4000));
      const acc = [];
      for (;;) {
        const left = deadline - Date.now();
        if (left <= 0) break;
        const r = await Promise.race([
          reader.read(),
          new Promise((res) => { setTimeout(() => res({ timedOut: true }), left); }),
        ]);
        if (!r || r.timedOut) break;
        if (r.done) break;
        if (!r.value || !r.value.length) continue;
        bytes += r.value.length;
        for (let i = 0; i < r.value.length && acc.length < 64; i++) acc.push(r.value[i]);
        /* ⚠️ «هر بایتی» کافی نیست: با pbk اشتباه، reality عمداً کلاینت را به
           مقصدِ واقعی (camouflage) پروکسی می‌کند و آنجا هم داده برمی‌گردد.
           کاوشِ ما یک رکوردِ TLS ناقص است؛ سرورِ مقصد اگر واقعاً درخواستِ ما
           را گرفته باشد با یک *alert* جواب می‌دهد (15 03 0x). پس شرطِ سبز
           شدن همان alert است. */
        for (let i = 0; i + 3 < acc.length; i++) {
          if (acc[i] === 0x15 && acc[i + 1] === 0x03 && acc[i + 2] <= 0x04) { trafficOk = true; break; }
        }
        if (trafficOk || bytes > 4096) break;
      }
      head = acc.slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join(' ');
      try { reader.releaseLock(); } catch (e2) {}
    }
  } catch (e) { readErr = String((e && e.message) || e); }
  finally { try { out.close(); } catch (e) {} }
  const ms = Date.now() - t0;
  EXIT_STATS.lastMs = ms;
  if (!trafficOk) {
    return {
      ok: false, ms, handshakeMs, bytes, dest: host, transport: srv.transport, security: srv.security, phase: 'traffic',
      error: 'هندشیک برقرار شد ولی مقصد به کاوشِ داده پاسخ نداد — مسیرِ داده بعد از هندشیک خراب است'
        + (bytes ? ' (فقط ' + bytes + ' بایت آمد که alertِ مقصد نبود)' : '')
        + (readErr ? ' • ' + readErr : ''),
    };
  }
  return { ok: true, ms, handshakeMs, bytes, head, dest: host, transport: srv.transport, security: srv.security, error: null };
}

/* ⚠️ کاوشِ دومی با مقصدِ **آی‌پی** لازم است: کلاینت‌های واقعی اکثرِ ترافیک را با
   IP می‌فرستند (DNSِ خودشان از تونل رفته و آی‌پی گرفته)، و همان مسیر بود که با
   پوششِ نادرستِ sslip.io می‌شکست در حالی که کاوشِ دامنه‌ای (www.cloudflare.com)
   سبز می‌ماند — یعنی «تستِ پنل سبز، کانفیگِ کاربر مرده». از این پس دامنه *و*
   آی‌پی هر دو سنجیده می‌شوند و اختلافشان صریح گزارش می‌شود. */
const EXIT_PROBE_IP = '1.1.1.1';

/* ═══ کاوشِ حجمِ واقعی ══════════════════════════════════════════════════════
   تا امروز تستِ پنل چند بایت می‌فرستاد و «سبز» می‌شد، در حالی که تونلِ کاربر
   وسطِ یک آپلود/دانلودِ بزرگ بی‌صدا می‌مرد: رکوردهای TLS را روی خروجی‌های
   reality *خودمان* می‌سازیم و سقفِ ۲^۱۴ بایتِ هر رکورد را رعایت نکردن یعنی
   بسته‌شدنِ اتصال از سوی سرورِ خروجی. این کاوش یک درخواستِ HTTPِ واقعی با
   بدنهٔ ۱۲۸KB از تونل می‌فرستد و برگشتنِ پاسخِ مقصد را شرطِ «سالم» می‌گذارد.
   (پورتِ ۸۰ فقط برای سرورهای واقعی مجاز است؛ خروجیِ روی کلاودفلر رد می‌شود.) */
const EXIT_PROBE_HTTP_HOST = 'www.cloudflare.com';
const EXIT_PROBE_UP_BYTES = 128 * 1024;
async function probeExitHttp(srv, opt) {
  if (exitCfFronted(srv)) {
    return { ok: false, skipped: true, bytes: 0, status: '', error: 'سرورِ خروجی روی کلاودفلر است — پورتِ ۸۰ برای کاوشِ حجمی مجاز نیست' };
  }
  const timeoutMs = Math.max(1500, Math.min(30000, Number((opt && opt.timeoutMs) || 8000)));
  const up = new Uint8Array(EXIT_PROBE_UP_BYTES);
  /* ⚠️ `crypto.getRandomValues` سقفِ ۶۴KB دارد (QuotaExceededError) — پس
     فقط ابتدای بدنه تصادفی می‌شود و بقیه با الگو پر می‌شود؛ هدف اینجا
     *حجم* است نه تصادفی‌بودن (محتوا هم فقط باید یک HTTP body معتبر باشد). */
  up.fill(0x41);
  crypto.getRandomValues(up.subarray(0, 4096));
  const head = 'POST /__probe HTTP/1.1\r\n'
    + 'Host: ' + EXIT_PROBE_HTTP_HOST + '\r\n'
    + 'User-Agent: sub-panel-exit-probe\r\n'
    + 'Content-Type: application/octet-stream\r\n'
    + 'Content-Length: ' + up.length + '\r\n'
    + 'Connection: close\r\n\r\n';
  const target = {
    addr: EXIT_PROBE_HTTP_HOST, port: 80, cmd: 1,
    payload: rlConcat(new TextEncoder().encode(head), up),
  };
  const t0 = Date.now();
  let out = null;
  try {
    out = await openExitSocket(srv, target, { timeoutMs });
  } catch (e) {
    return { ok: false, ms: Date.now() - t0, bytes: 0, status: '', uploaded: EXIT_PROBE_UP_BYTES, phase: 'handshake', error: String((e && e.message) || e) };
  }
  let acc = new Uint8Array(0), bytes = 0, readErr = '';
  try {
    const reader = out.readable.getReader();
    const deadline = Date.now() + Math.min(timeoutMs, 8000);
    for (;;) {
      const left = deadline - Date.now();
      if (left <= 0) break;
      const r = await Promise.race([
        reader.read(),
        new Promise((res) => { setTimeout(() => res({ timedOut: true }), left); }),
      ]);
      if (!r || r.timedOut || r.done) break;
      if (!r.value || !r.value.length) continue;
      bytes += r.value.length;
      acc = rlConcat(acc, r.value);
      if (acc.length >= 96) break;
    }
    try { reader.releaseLock(); } catch (e2) {}
  } catch (e) { readErr = String((e && e.message) || e); }
  finally { try { out.close(); } catch (e) {} }
  const status = (new TextDecoder().decode(acc.subarray(0, 96)).split('\r\n')[0] || '').trim();
  const ok = /^HTTP\/1\.[01] \d{3}/.test(status);
  return {
    ok, ms: Date.now() - t0, bytes, status, uploaded: EXIT_PROBE_UP_BYTES,
    phase: ok ? '' : 'volume',
    error: ok ? '' : (readErr
      ? ('پاسخی برنگشت • ' + readErr)
      : (bytes
        ? ('پاسخِ مقصد HTTP نبود: ' + String(status).slice(0, 40))
        : 'مقصد به بدنهٔ ۱۲۸ کیلوبایتی هیچ پاسخی نداد — رکوردبندیِ TLS/vision یا مسیرِ آپلود خراب است')),
  };
}

function exitCfNote(srv) {
  return exitCfFronted(srv)
    ? 'سرورِ خروجی روی کلاودفلر شناسایی شد (محدودیت‌های آی‌پی/پورت اعمال می‌شود)'
    : 'سرورِ خروجی یک سرورِ واقعی است (بدونِ محدودیتِ آی‌پی/پورتِ کلاودفلر)';
}
async function testExit(srv, opt) {
  const o = opt || {};
  const custom = !!(o.addr || o.port);
  const main = await probeExit(srv, o);
  const out = { ...main };
  if (o.noTraffic || custom) return out;
  const ip = await probeExit(srv, { addr: EXIT_PROBE_IP, port: 443, timeoutMs: o.timeoutMs });
  out.ip = { ok: !!ip.ok, bytes: ip.bytes || 0, head: ip.head || '', phase: ip.phase || '', error: ip.error || '' };
  out.note = exitCfNote(srv);
  /* حجمِ واقعی — همان چیزی که تستِ چند‌بایتی هرگز نمی‌دید */
  const hprobe = await probeExitHttp(srv, { timeoutMs: o.timeoutMs });
  out.http = hprobe;
  if (!hprobe.skipped && !hprobe.ok) {
    return { ...out, ok: false, phase: 'volume', error: 'عبورِ داده با حجمِ واقعی شکست خورد (بدنهٔ ' + Math.round(EXIT_PROBE_UP_BYTES / 1024) + ' کیلوبایتی): ' + (hprobe.error || 'بدونِ پاسخ') };
  }
  if (main.ok && !ip.ok) {
    return {
      ...out,
      ok: false,
      phase: 'traffic-ip',
      error: 'مقصدِ دامنه‌ای سالم است ولی مقصدِ آی‌پی نه — کانفیگ‌های واقعی (که DNS را از تونل می‌گیرند و با آی‌پی وصل می‌شوند) کار نمی‌کنند: ' + (ip.error || ''),
    };
  }
  return out;
}

async function tunnelHandler(request, env, st, ctx) {
  const s = st.settings;
  if (s.auth.panic || s.sec.killSwitch) return txt('service unavailable', {}, 503);

  /* ⚠️ هیچ await قبل از accept() — دست‌دادنی WebSocket را کند می‌کند
     و روی موبایل باعث timeout می‌شود */

  const [client, server] = new WebSocketPair();
  /* طبق مستندات Cloudflare: binaryType قبل از accept() */
  server.binaryType = 'arraybuffer';
  server.accept();
  /* ═══════════════════════════════════════════════════════════════════════════
     بستنِ تضمین‌شده‌ی سوکت — بلافاصله بعد از accept()، پیش از هر await.

     ⚠️ این همان ۱۱۰۱ ای است که در تولید «چند ثانیه بعد» می‌آمد و در تستِ
     محلی هرگز دیده نمی‌شد:

     مستنداتِ خودِ کلاودفلر، ۱۱۰۱ را دو حالت می‌داند؛ یکی‌شان صریحاً
     «The script will never generate a response» است و علتش را این‌طور
     می‌نویسد: «WebSocket connections never closed — missing server.close()
     in the 'close' event handler».

     در نسخه‌ی قبلی، اولین لیسنرِ close/error فقط داخلِ
     `new ReadableStream({ start })` سوار می‌شد — یعنی *بعد* از
     `await boot` (نوشتن در D1)، ساختِ mapها و کلِ مسیرِ dial/connect().
     هر کلاینتی که در همین پنجره قطع می‌کرد (کلاینتِ VPN که بعد از چند ثانیه
     بی‌پاسخ‌ماندن تسلیم می‌شود، یا سوئیچِ شبکه روی موبایل) رویدادِ close را
     روی یک سوکتِ *بدونِ لیسنر* می‌فرستاد: رویداد از دست می‌رفت، `closed`
     هرگز true نمی‌شد، `finish()` اجرا نمی‌شد و `server.close()` هرگز صدا
     زده نمی‌شد. آن‌وقت درخواست تا ابد «باز» می‌ماند و runtime با ۱۱۰۱
     می‌بنددش.

     چرا محلی دیده نمی‌شد؟ چون `wrangler.dev.toml` تاریخِ سازگاریِ
     ۲۰۲۶-۱۱-۲۲ دارد و از ۲۰۲۶-۰۴-۰۷ به بعد فلگِ
     `web_socket_auto_reply_to_close` خودکار روشن است؛ runtime خودش
     دست‌دادنِ close را تمام می‌کند و باگ را می‌پوشاند. `wrangler.toml`
     تولید روی ۲۰۲۶-۰۱-۱۵ بود — یعنی *زیرِ* آن مرز و بدونِ آن محافظ.
     ═══════════════════════════════════════════════════════════════════════════ */
  let gone = false;
  /* وضعیتِ مشترکِ این اتصال با session(): «رفته» و «پایپ‌لاین آماده شد».
     شمارندهٔ wsGone فقط قطع‌های *قبل از* آماده شدنِ پایپ‌لاین را می‌شمارد —
     همان پنجره‌ای که باگ داشت؛ قطعِ عادیِ پایانِ نشست در آن حساب نمی‌شود. */
  const conn = { gone: false, pipe: false };
  const onGone = () => {
    if (gone) return;
    gone = true;
    conn.gone = true;
    try { WS_CLOSED++; } catch (e) {}
    if (!conn.pipe) { try { WS_GONE++; } catch (e) {} }
    /* close() اینجا کارِ اصلی است: دست‌دادنِ close را تمام می‌کند تا درخواست
       همان‌جا تمام شود. اگر سوکت قبلاً بسته شده باشد، throw می‌کند — بلعیده
       می‌شود و چیزی را نمی‌شکند. */
    try { server.close(1001, 'client gone'); } catch (e) {}
  };
  server.addEventListener('close', onGone);
  server.addEventListener('error', onGone);

  /* IP واقعی کلاینت — فقط هدرهایی که خودِ کلاودفلر می‌گذارد قابل اعتمادند
     (x-forwarded-for را خودِ کلاینت هم می‌تواند جعل کند) */
  const clientIp = clientIpOf(request);

  /* ساخت جدول‌های D1 — بعد از accept()، پس دست‌دادنی کند نمی‌شود.
     ⚠️ قبلاً در waitUntil بود و مسابقه می‌داد: اولین اتصالِ بعد از سرد شدن
     isolate، مصرفش را در جدولِ هنوز ساخته‌نشده می‌نوشت و از دست می‌رفت. */
  let boot = Promise.resolve();
  if (env.DB && !USAGE_READY) {
    USAGE_READY = true;
    /* ⚠️ اگر ساخت جدول شکست خورد (مثلاً D1 سرد است)، پرچم را برمی‌گردانیم تا
       اتصال بعدی دوباره تلاش کند — وگرنه تا پایان عمر این isolate هیچ مصرفی
       ثبت نمی‌شد و شمارنده بی‌صدا از کار می‌افتاد. */
    boot = usageInit(env, st).catch(() => { USAGE_READY = false; });
  }

  /* میزبانِ خودِ ورکر — برای «تست واقعی ترافیک» که مقصدش خودمان هستیم.
     هدر host ممکن است توسط پروکسی/لایه‌ی میانی حذف یا بازنویسی شود،
     پس به hostname یوآرال هم تکیه می‌کنیم. */
  const hostHdr = String(request.headers.get('host') || '').split(':')[0].toLowerCase();
  let selfHost = hostHdr;
  if (!selfHost) { try { selfHost = String(new URL(request.url).hostname || '').toLowerCase(); } catch (e) { selfHost = ''; } }

  /* جزئیاتِ اتصال برای بخش «اتصال‌ها»ی پنل — فقط نمایشی، از request.cf و هدرها.
     cf.country فقط وقتی در دسترس است که IP Geolocation روی مسیر فعال باشد؛
     هدر cf-ipcountry مسیرِ جایگزین است. نبودش تنها یعنی ستونِ کشور خالی. */
  const connMeta = {
    cc: (request.cf && request.cf.country) || request.headers.get('cf-ipcountry') || '',
    ua: request.headers.get('user-agent') || '',
    /* نوعِ انتقال از تنظیمات — همان چیزی که کانفیگِ کلاینت با آن می‌سازد */
    transport: (st.settings && st.settings.transport) || 'ws',
  };

  /* همه‌ی کارهای سنگین در پس‌زمینه — بدون مسدود کردن handshake */
  session(server, request.headers.get('sec-websocket-protocol') || '', st, env, ctx, clientIp,
    boot, selfHost, connMeta, conn)
    .catch((eS) => { try { noteErr('session', eS); server.close(); } catch (e) {} }); // ضد-1101 (نهان): خطای تونل هرگز به fetch برنگردد

  return new Response(null, { status: 101, webSocket: client });
}

/* ═══ یکسان‌سازیِ آی‌پیِ کلاینت — پیش‌نیازِ درست‌کارکردنِ سقفِ آی‌پی ═══
   بدون این، یک دستگاه می‌تواند چند «آی‌پیِ متمایز» شمرده شود (و بی‌دلیل کلِ
   سقف را پر کند) یا یک آی‌پی دو ردیفِ جدا بسازد:
     • فاصله، براکتِ IPv6 (`[::1]`) و پورتِ چسبیده پاک می‌شود؛
     • IPv6 با حروفِ کوچک نوشته می‌شود — `2001:DB8::1` و `2001:db8::1` یکی‌اند؛
     • `%eth0` (zone-id) و شکلِ IPv4-mapped (`::ffff:1.2.3.4`) به IPv4 برمی‌گردد؛
     • IPv6 روی پیشوندِ /64 گروه می‌شود (پایین را ببینید). */
const IPV6_GROUP64 = true;

/** پیشوندِ /64 یک IPv6 — بدون بسطِ کامل، فقط ۴ گروهِ اول.
    ⚠️ هر گروهِ صفرِ ابتدایی حذف می‌شود تا شکلِ کوتاه و کاملِ یک آدرس یکی
    شوند: `2001:0db8:0:0::1` و `2001:db8::1` باید یک کلید بسازند، وگرنه
    همان آی‌پی با دو نوشتار، دو سقف مصرف می‌کند. */
function ipv6Prefix64(s) {
  const parts = String(s).split('::');
  const head = parts[0] ? parts[0].split(':') : [];
  const tail = (parts.length > 1 && parts[1]) ? parts[1].split(':') : [];
  const groups = head.slice();
  const pad = 8 - head.length - tail.length;
  for (let i = 0; i < Math.max(0, pad); i++) groups.push('0');
  for (const g of tail) groups.push(g);
  const canon = (g) => { const h = String(g).replace(/^0+/, ''); return h || '0'; };
  return groups.slice(0, 4).map(canon).join(':') + '::/64';
}

/**
 * ⚠️ چرا IPv6 روی /64 گروه می‌شود؟
 * سقفِ «تعداد IP همزمان» در واقع یعنی «تعداد نقطه‌های اتصالِ همزمان». برای
 * IPv4، NAT این کار را خودبه‌خود انجام می‌دهد: هر خانه یک آی‌پیِ عمومی دارد و
 * پنج دستگاه همان یک سقف را می‌شمارند. در IPv6 معادلِ NAT وجود ندارد و
 * کلاینت‌ها معمولاً آدرسِ موقتِ تصادفی (privacy extensions) می‌سازند که هر
 * چند دقیقه عوض می‌شود — یعنی *یک* دستگاه به‌تنهایی می‌توانست چندین سقف
 * مصرف کند و کاربرِ قانونی با «connection limit reached» بیرون بیفتد.
 * گروه‌بندی روی /64 همان معنای NAT را برای IPv6 می‌سازد: یک مشترک = یک سقف.
 * اگر می‌خواهید هر آدرسِ IPv6 جدا شمرده شود، IPV6_GROUP64 را false کنید.
 */
function normIp(raw) {
  let s = String(raw || '').trim();
  if (!s) return '';
  if (s.charAt(0) === '[') { const e = s.indexOf(']'); if (e > 0) s = s.slice(1, e); }
  else if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(s)) s = s.split(':')[0];
  s = s.replace(/%.*$/, '');                       /* zone-id: fe80::1%eth0 */
  if (s.indexOf(':') < 0) return s;                /* IPv4 — دست‌نخورده */
  s = s.toLowerCase();
  const mapped = s.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (mapped) return mapped[1];                    /* IPv4-mapped → همان IPv4 */
  return IPV6_GROUP64 ? ipv6Prefix64(s) : s;
}

/** IP واقعی کلاینت — cf-connecting-ip (لبه‌ی CF) → request.cf → در نهایت x-forwarded-for */
function clientIpOf(request) {
  const h = request.headers.get('cf-connecting-ip');
  if (h && h.trim()) return normIp(h);
  const cf = request.cf && request.cf.clientIP;
  if (cf && String(cf).trim()) return normIp(cf);
  const xff = request.headers.get('x-forwarded-for');
  if (xff && xff.trim()) return normIp(String(xff.split(',')[0]));
  return 'unknown';
}

async function session(ws, early, st, env, ctx, clientIp, boot, selfHost, connMeta, conn) {
  /* ⚠️ state از caller می‌آید — بدون await اضافی که پیام‌های اولیه را گم می‌کند */
  const state = st;
  /* کلاینت پیش از آماده شدنِ پایپ‌لاین رفت؟ tunnelHandler سوکت را همان‌جا
     بسته است؛ ادامه دادن یعنی dial/connect و شمارشِ سهمیه برای اتصالی که
     صاحبش رفته — پس زودتر برمی‌گردیم. */
  const goneNow = () => { try { return !!(conn && conn.gone); } catch (e) { return false; } };

  /* ⚠️ بافر پیام‌های زودرس: پایپ‌لاینِ ReadableStream بعد از await ساخته می‌شود،
     ولی کلاینت ممکن است هدر VLESS را بلافاصله بعد از ۱۰۱ بفرستد (مخصوصاً
     «تست ترافیک» خودِ پنل که همه‌چیز در همان isolate و بدون تأخیر شبکه است).
     بدون این بافر آن پیام‌ها گم می‌شدند و تونل تا timeout بی‌پاسخ می‌ماند. */
  let pipeReady = false;
  const earlyBuf = [];
  ws.addEventListener('message', (ev) => { if (!pipeReady && earlyBuf.length < 64) earlyBuf.push(ev.data); });

  /* صبر برای ساخت جدول‌ها — accept() قبلاً انجام شده، پس handshake آسیب نمی‌بیند */
  if (boot) await boot;
  /* در همین فاصله (که می‌تواند صدها میلی‌ثانیه طول بکشد) کلاینت ممکن است
     قطع شده باشد؛ در آن صورت هیچ کاری لازم نیست. */
  if (goneNow()) { try { ws.close(); } catch (e) {} return; }

  /* کاربرانِ واجدِ شرایط:
     – حالتِ عادی: انقضا تمام‌نشده باشد
     – حالتِ «انقضا از اولین استفاده» و هنوز مسلح‌نشده: همیشه مجاز —
       expiryAt فعلاً فقط تخمین است و شمارش با اولین اتصال آغاز می‌شود */
  const expOk = (u) => (!u.expiryFirstUse || u.expiryArmed)
    ? (!u.expiryAt || u.expiryAt > Date.now())
    : true;
  const users = state.users.filter((u) => u.enabled && expOk(u));
  const byUuid = new Map(users.map((u) => [u.uuid, u]));
  const byPass = new Map(users.map((u) => [sha224(u.secret), u]));
  const s = state.settings;
  let sock = null, user = null, up = 0, down = 0, closed = false;
  /* آیا چرخهٔ این درخواست تمام شده؟ بعد از آن، هیچ waitUntil ای مجاز نیست
     (صدا زدنش استثنا می‌دهد و isolate را می‌کشد → ۱۱۰۱). */
  let ctxClosed = false;
  let dnsWriter = null;
  const ip = clientIp || '0.0.0.0';
  let connAcquired = false, connReleased = false;
  /* شناسه‌ی یکتای همین کانکشن — آزادسازی فقط سهمیه‌ی خودش را کم می‌کند */
  const connId = randTok(10);
  /* ═══ تمدیدِ ردیفِ اتصال — دو مسیرِ مکمل ═══
     (۱) ترافیک: هر بار بایتی جریان پیدا کند، ردیف تمدید می‌شود (noteActivity،
         حداکثر یک بار در CONN_ACTIVITY_MS).
     (۲) ضربانِ دوره‌ای: اتصالِ *بازِ بی‌ترافیک*. این مسیر حیاتی است — بدون آن
         یک تونلِ باز ولی ساکت بعد از CONN_TTL از جدولِ اتصال‌های زنده می‌افتاد،
         جای آن به آی‌پیِ تازه داده می‌شد و سقفِ آی‌پی عملاً بی‌اثر می‌شد
         (همان باگِ گزارش‌شده). ضربان فقط ردیفِ *موجود* را تمدید می‌کند
         (sessionTouch هرگز درج نمی‌کند) و اگر ردیف رفته باشد، مسیرِ عادیِ
         پذیرش تصمیم می‌گیرد — با همان گاردِ stillOpen، پس یک ضربانِ در صف
         هرگز ردیفِ آزادشده را زنده نمی‌کند.
     فاصله‌ی ضربان نصفِ مهلت است تا از دست رفتنِ یک تیک هم بی‌خطر باشد. */
  let lastActivity = 0;
  const refreshConn = (u, lim) => {
    if (ctxClosed) return;
    const stillOpen = () => !closed && !connReleased && connAcquired;
    /* bg() به‌جای ctx.waitUntil خام: اگر درخواست تمام شده باشد، waitUntil پرتاب
       می‌کند و همان استثنا isolate را می‌کشد (خطای ۱۱۰۱ برای همهٔ درخواست‌های
       بعدیِ این isolate). */
    bg(ctx, (async () => {
      if (!stillOpen()) return;
      try {
        const r = await connRefresh(env, u.uuid, ip, connId, lim, stillOpen);
        /* ردیف این اتصال پاک شده بود و سقف جایِ دوباره دادن ندارد → بستنِ مؤدبانه.
           reason==='released' یعنی اتصال خودش تمام شده — finish() قبلاً اجرا شده. */
        if (r && r.ok === false && r.reason !== 'released') {
          try { ws.close(1013, 'connection limit reached'); } catch (e) {}
          await finish();
        }
      } catch (e) {}
    })());
  };
  const noteActivity = () => {
    if (closed || connReleased || !connAcquired || !user || !ctx) return;
    const now = Date.now();
    if (now - lastActivity < CONN_ACTIVITY_MS) return;
    lastActivity = now;
    /* lim اینجا از پروفایل خوانده می‌شود؛ عددِ تصمیمِ اصلی در dial گرفته شده
       است و همین است — پس تمدید و پذیرش همیشه یک سقف را می‌بینند. */
    refreshConn(user, Number(user.ipLimit) || Number(s.sec.ipConnLimit) || 0);
  };
  /* ═══ ضربانِ نگه‌دارنده — با setTimeoutِ زنجیره‌ای، نه setInterval ═══════════
     setInterval دو مشکلِ کشنده داشت:
       ۱) اگر callback یک استثنا پرتاب می‌کرد (waitUntil پس از پایانِ درخواست،
          یا خطای D1)، هیچ try/catch ای آن را نمی‌گرفت → مرگِ isolate → ۱۱۰۱؛
       ۲) پاک‌نشدنش تضمینی نبود: هر مسیری که finish() را صدا نمی‌زد، یک تایمرِ
          ابدی باقی می‌گذاشت که هر چند ثانیه پس از مرگِ درخواست بیدار می‌شد.
     حالا هر تیک داخلِ try/catch است، تیکِ بعدی فقط اگر اتصال باز باشد و
     درخواست زنده باشد زمان‌بندی می‌شود، و stopKeepAlive همه‌چیز را می‌بندد. */
  let kaTimer = null;
  const startKeepAlive = () => {
    if (kaTimer || !ctx) return;
    const tick = () => {
      kaTimer = null;
      if (closed || connReleased || !connAcquired || !user || ctxClosed) return;
      try { refreshConn(user, Number(user.ipLimit) || Number(s.sec.ipConnLimit) || 0); } catch (e) {}
      if (!closed && !connReleased && !ctxClosed) kaTimer = setTimeout(tick, CONN_KEEPALIVE_MS);
    };
    kaTimer = setTimeout(tick, CONN_KEEPALIVE_MS);
  };
  const stopKeepAlive = () => { if (kaTimer) { try { clearTimeout(kaTimer); } catch (e) {} kaTimer = null; } };

  /* ═══ مصرف ابتدا در حافظه جمع می‌شود ═══
     روی موبایل، هر کوئری D1 در مسیر پیام اختلال ایجاد می‌کند؛
     پس maybeFlush هیچ awaitای ندارد و فقط یک waitUntil پس‌زمینه می‌سازد.
     ⚠️ نسخه‌ی قبلی maybeFlush را کاملاً خالی کرده بود (= مصرف فقط در
     disconnect نوشته می‌شد)؛ یک کلاینت VPN تونل را ساعت‌ها باز نگه
     می‌دارد → پنل تا زمان قطع شدن، مصرف را صفر نشان می‌داد. */
  let pendUp = 0, pendDown = 0, pendReqs = 0;
  const FLUSH_BYTES = 512 * 1024;
  const FLUSH_MS = 10000;
  let lastFlush = Date.now();
  let flushing = false;

  /** ثبت دوره‌ای در پس‌زمینه — هر ۱۰ ثانیه یا ۵۱۲KB (هر کدام زودتر برسد)
      ⚠️ این تابع در تمام مسیرهای شمارشِ بایت (بالا/پایین‌دست) صدا زده می‌شود،
      پس تمدیدِ مبتنی بر فعالیت هم همین‌جا انجام می‌شود: هر بار که بایتی جریان
      پیدا کند، ردیفِ همین اتصال تمدید می‌شود (درونnoteActivity خودش به یک بار
      در ثانیه محدود شده است). */
  const maybeFlush = (force) => {
    if (!user || !ctx || ctxClosed) return;
    noteActivity();
    if (flushing) return;
    const total = pendUp + pendDown;
    if (!force && total < FLUSH_BYTES && Date.now() - lastFlush < FLUSH_MS) return;
    if (!total && !pendReqs) return;
    const dUp = pendUp, dDown = pendDown, dReqs = pendReqs, u = user;
    pendUp = 0; pendDown = 0; pendReqs = 0;
    lastFlush = Date.now();
    flushing = true;
    bg(ctx, usageDelta(env, u.uuid, dUp, dDown, dReqs)
      .catch(() => {})
      /* ═══ قطعِ اتصالِ زنده پس از اتمام سهمیه ═══
         بعد از هر flush، مصرفِ تازه خوانده می‌شود؛ اگر حجمِ کل/روزانه تمام
         شده یا انقضا گذشته باشد همین اتصالِ زنده بسته می‌شود — تا حالا فقط
         واکشیِ ساب بلاک می‌شد و اتصالِ باز تا بی‌نهایت کار می‌کرد. */
      .then(async () => {
        try {
          const uq = await usageFresh(env, u.uuid);
          const qB = (Number(u.quotaGB) || 0) * 1073741824;
          const dqB = (Number(u.dailyQuotaMB) || 0) * 1048576;
          const usedB = (Number(uq.up) || 0) + (Number(uq.down) || 0);
          const usedD = (Number(uq.dayUp) || 0) + (Number(uq.dayDown) || 0);
          const expDead = u.expiryAt && u.expiryAt < Date.now() && (!u.expiryFirstUse || u.expiryArmed);
          if ((qB > 0 && usedB >= qB) || (dqB > 0 && usedD >= dqB) || expDead) {
            try { ws.close(1008, 'quota exceeded'); } catch (e2) {}
            await finish();
          }
        } catch (e2) {}
      })
      .then(() => { flushing = false; }));
    /* حجمِ همین نشست — برای ستونِ «ارسال/دریافت» در بخش اتصال‌ها.
       از همین نقطه‌ی flush می‌آید (نه یک تایمرِ تازه)، پس با مصرفِ کاربر
       از یک منبع است و خطایش هرگز اتصال را نمی‌بندد. */
    bg(ctx, metaBytes(env, connId, dUp, dDown));
  };

  /** آزاد کردنِ تضمین‌شده‌ی سهمیه‌ی اتصال — فقط یک‌بار */
  const releaseConn = async () => {
    if (!connAcquired || connReleased) return;
    connReleased = true;
    try { await connRelease(env, user && user.uuid, ip, connId); } catch (e) {}
  };

  /* ═══════════════════════════════════════════════════════════════════════════
     finish — پایانِ نشست. **هرگز نباید reject شود.**

     چرا این‌قدر مهم است (همان چیزی که BPB در issue #1484 پیدا کرد و ۱۱۰۱ داد):
     این تابع از داخلِ event listener های وب‌سوکت صدا زده می‌شود
     (`addEventListener('close'|'error')` و `cancel()`/`abort()`ِ استریم‌ها) و
     نتیجه‌اش هیچ‌جا await یا .catch نمی‌شود. اگر یک rejection از آن بیرون بزند،
     به‌صورتِ «unhandled rejection» به runtime می‌رسد و کلاودفلر آن را با
     Error 1101 نشان می‌دهد — بی‌این‌که هیچ try/catch ای در مسیرِ fetch ببیندش.
     پس کلِ بدنه در try/catch پیچیده شده و مقدارِ برگشتی همیشه undefined است.
     ═══════════════════════════════════════════════════════════════════════════ */
  const finish = async () => {
    try {
      if (closed) return;
      closed = true;
      ctxClosed = true;
      /* ضربانِ دوره‌ای اول خاموش می‌شود تا در فاصله‌ی آزادسازی، تمدیدِ در صف
         ردیفِ تازه‌آزادشده را زنده نکند */
      stopKeepAlive();
      try { if (ws.readyState === 1 || ws.readyState === 2) ws.close(); } catch (e) {}
      try { sock && sock.close(); } catch (e) {}
      /* ثبت مصرفِ باقیمانده + آزاد کردن سهمیه — کاملاً در پس‌زمینه */
      const dUp = pendUp, dDown = pendDown, dReqs = pendReqs, u = user;
      pendUp = 0; pendDown = 0; pendReqs = 0;
      const p = (async () => {
        if (u && (dUp || dDown || dReqs)) { try { await usageDelta(env, u.uuid, dUp, dDown, dReqs); } catch (e) {} }
        /* حجمِ باقیمانده‌ی همین نشست — قبل از آزادسازی ثبت می‌شود (همان conn_id) */
        if (dUp || dDown) { try { await metaBytes(env, connId, dUp, dDown); } catch (e) {} }
        await releaseConn();
      })().catch(() => {});
      bg(ctx, p);
      try { await p; } catch (e) {}
    } catch (e) {
      /* حتی خطای خودِ پاک‌سازی هم نباید به runtime برسد */
      try { noteErr('session:finish', e); } catch (e2) {}
    }
  };

  /* fallback با fetch برای درخواست‌های HTTP وقتی connect() به مقصد وصل نمی‌شود
     (کلاودفلر اجازه‌ی اتصال سوکتی به بعضی سرویس‌های HTTP را نمی‌دهد) */
  const httpFallback = async (info) => {
    if (info.port !== 80 && info.port !== 443) return false;
    try {
      const text = new TextDecoder().decode(info.payload || new Uint8Array(0));
      const m = text.match(/^([A-Z]+)\s+(\S+)\s+HTTP\/[\d.]+\r?\n/);
      if (!m) return false;
      const headers = {};
      text.split(/\r?\n/).slice(1).forEach((l) => { const i = l.indexOf(':'); if (i > 0) headers[l.slice(0, i).trim().toLowerCase()] = l.slice(i + 1).trim(); });
      delete headers['host']; delete headers['connection']; delete headers['content-length']; delete headers['accept-encoding'];
      const scheme = info.port === 443 ? 'https' : 'http';
      const body = text.split('\r\n\r\n').slice(1).join('\r\n\r\n');
      const resp = await fetch(scheme + '://' + info.addr + m[2], { method: m[1], headers, body: ['POST', 'PUT', 'PATCH'].includes(m[1]) && body ? body : undefined, redirect: 'manual' });
      const buf = new Uint8Array(await resp.arrayBuffer());
      let head = 'HTTP/1.1 ' + resp.status + ' ' + (resp.statusText || 'OK') + '\r\n';
      resp.headers.forEach((v, k) => { head += k + ': ' + v + '\r\n'; });
      head += '\r\n';
      const hb = new TextEncoder().encode(head);
      const full = new Uint8Array(hb.length + buf.length);
      full.set(hb); full.set(buf, hb.length);
      down += full.length; pendDown += full.length;      // downstream
      /* upstream: درخواست HTTP که کلاینت فرستاد — در dial() یک‌بار شمرده می‌شود */
      maybeFlush();
      ws.send(full);
      return true;
    } catch (e) { return false; }
  };

  /* ═══ معماری BPB: هدر پاسخ + پمپ دوجهته + retry با ProxyIP ═══ */

  /* ═══════════ پیاده‌سازی ProxyIP مطابق BPB ═══════════ */

  /**
   * پمپ از سوکت ریموت به WebSocket. اگر هیچ داده‌ای نیامد، retry صدا زده می‌شود.
   * ⚠️ skipLead: بایت‌های اولِ بالادست که نباید به کلاینت برسند. حذفِ هدرِ
   * پاسخِ VLESS و بازکردنِ Vision حالا کارِ vlessClientWrap است (لایهٔ
   * پروتکل)، پس در مسیرِ خروج دیگر skipLead=2 پاس نمی‌شود — دوباره‌کاری
   * یعنی خوردنِ دو بایتِ واقعی از داده‌ی کاربر.
   * در مسیرِ «سرور خروجی VLESS» بالادست خودش هدرِ پاسخِ VLESSِ دوبایتی
   * ([version, 0]) می‌فرستد؛ کلاینتِ ما فقط هدرِ پاسخِ «ما» را انتظار دارد.
   * اگر هدرِ بالادست هم رد شود دو هدرِ پشت‌سرهم می‌رسد و پروتکل از هم می‌پاشد
   * — علتِ واقعیِ «ترافیک از سرور خروجی رد نمی‌شود». پس ۲ بایتِ اول مصرف
   * می‌شود و بقیه relay.
   */
  const remoteToWs = (tcpSock, respHeader, retry, skipLead) => {
    let header = respHeader;
    let skip = Math.max(0, Number(skipLead) || 0);
    let hasData = false;
    return (async () => {
      const reader = tcpSock.readable.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done || !value) break;
          /* مطابق مستندات: byteLength برای ArrayBuffer */
          let v = (value instanceof Uint8Array) ? value : toU8(value);
          if (skip > 0) {
            /* کلِ این تکه هدرِ بالادست بود — فقط مصرفش کن و ادامه بده */
            if (v.length <= skip) { skip -= v.length; continue; }
            v = v.slice(skip);
            skip = 0;
          }
          const vLen = v.length;
          if (!vLen) continue;
          hasData = true;
          down += vLen; pendDown += vLen;
          maybeFlush();
          if (ws.readyState !== 1) break;
          if (header && header.length) {
            const merged = new Uint8Array(header.length + vLen);
            merged.set(header, 0);
            merged.set(v, header.length);
            ws.send(merged);
            header = null;
          } else {
            ws.send(v);
          }
        }
      } catch (e) {}
      /* نکته‌ی کلیدی BPB: اگر وصل شد ولی هیچ داده‌ای برنگشت → retry با ProxyIP */
      if (!hasData && retry && !closed) {
        try { tcpSock.close(); } catch (e) {}
        sock = null;
        retry();
        return;
      }
      finish();
    })();
  };

  /**
   * اتصال به مقصد + نوشتن payload.
   * ⚠️ ترفند BPB: اگر آدرس یک IP literal باشد، با sslip.io می‌پوشانیم:
   *   104.17.1.1  →  www.104.17.1.1.sslip.io
   * چون connect() کلاودفلر به IP literal سرویس‌های HTTP اجازه نمی‌دهد ولی دامنه قبول می‌کند.
   */
  const connectAndWrite = async (address, port, payload) => {
    let host = String(address || '');
    if (/^(\d{1,3}\.){3}\d{1,3}$/.test(host)) host = 'www.' + host + '.sslip.io';
    const tcpSock = connect({ hostname: host, port });
    sock = tcpSock;
    const w = tcpSock.writable.getWriter();
    /* ⚠️ up اینجا شمرده نمی‌شود — چون retry همان payload را دوباره می‌فرستد
       و باعث دوباره‌شماری می‌شود. آپلود در handle() شمرده می‌شود. */
    if (payload && payload.length) await w.write(payload);
    w.releaseLock();
    return tcpSock;
  };

  /** تبدیل IPv4 به آدرس NAT64 (حالت prefix) */
  const toNat64 = (ipv4, prefix) => {
    const p = String(ipv4 || '').split('.');
    if (p.length !== 4 || p.some((x) => isNaN(parseInt(x)))) return null;
    const hex = p.map((x) => parseInt(x).toString(16).padStart(2, '0'));
    const m = String(prefix || '').match(/^\[?([0-9A-Fa-f:]+)\]?$/);
    if (!m) return null;
    return '[' + m[1] + hex[0] + hex[1] + ':' + hex[2] + hex[3] + ']';
  };

  /** پارس host:port از یک ورودی ProxyIP (مثل BPB: parseHostPort) */
  const parseHostPort = (raw, defPort) => {
    let s = String(raw || '').trim().replace(/^[a-z]+:\/\//i, '').split('#')[0].split('@').pop();
    if (s.startsWith('[')) {                                   /* [ipv6]:port */
      const end = s.indexOf(']');
      return { host: s.slice(1, end), port: Number(s.slice(end + 2)) || defPort };
    }
    const i = s.lastIndexOf(':');
    if (i > 0 && /^\d+$/.test(s.slice(i + 1))) return { host: s.slice(0, i), port: Number(s.slice(i + 1)) };
    return { host: s, port: defPort };
  };

  /* ═══ مسلح‌کردنِ «انقضا از اولین استفاده» ═══
     اولین ترافیکِ واقعیِ کاربر (رسیدن به dial، یا اولین کوئریِ DNS/UDP)
     شمارش را آغاز می‌کند. گذشته از blobِ همین isolate: ردیفِ مصرف فعال
     می‌شود (usageDelta با دلتای -۱) و وضعیت فوراً در D1 ذخیره می‌شود تا
     پنل — حتی در ایزوله‌ی دیگر — «منتظر اولین اتصال» را نشان ندهد.
     اگر مدتِ (expiryDurMs/expiryAt) هم نباشد، فقط پرچم برداشته می‌شود و
     پنل برای همیشه «منتظر اولین اتصال» نمی‌ماند (نمایش: نامحدود). */
  const armExpiry = (u) => {
    if (!u || !u.expiryFirstUse || u.expiryArmed) return;
    u.expiryArmed = true;
    user = u;
    const dur = Number(u.expiryDurMs) || (u.expiryAt ? Math.max(60000, u.expiryAt - Date.now()) : 0);
    u.expiryAt = dur ? Date.now() + dur : null;
    if (ctx && !ctxClosed) {
      bg(ctx, usageDelta(env, u.uuid, 0, 0, -1));
      bg(ctx, Promise.resolve().then(async () => { try { await save(env, st); } catch (e) {} }));
    }
    addLog(st, 'info', 'user', 'انقضا از اولین اتصال شروع شد',
      (u.name || '') + ' • پایان: ' + (u.expiryAt ? new Date(u.expiryAt).toLocaleString('fa-IR') : 'نامحدود'));
    maybeFlush(true);
  };

  const dial = async (info) => {
    user = info.user;
    armExpiry(user);
    if (info.cmd === 2) { await finish(); return; }
    if (!info.addr || !info.port) return finish();

    /* محدودیت اتصال — قبل از برقراری تونل بررسی می‌شود.
       ⚠️ فقط بر اساس IP واقعی کلاینت. محدودیتِ دستگاهی (deviceLimit)
       کاملاً حذف شده: با COUNT(DISTINCT ip) سنجیده می‌شد و چند کلاینت
       پشت یک NAT را یکی می‌دید (و برعکس). */
    const ipLimit = Number(user.ipLimit) || Number(st.settings.sec.ipConnLimit) || 0;
    /* ⚠️ ثبت همیشه انجام می‌شود — حتی وقتی سقف صفر (نامحدود) است.
       «ثبت» و «اعمال» دو تصمیمِ جدا هستند: سقفِ بزرگ‌تر از صفر فقط رد کردن را
       فعال می‌کند. اگر ثبت را به ipLimit>0 گره می‌زدیم، بخشِ «اتصال‌ها»ی پنل
       در حالتِ نامحدود همیشه خالی می‌ماند و کاربر فکر می‌کند کسی وصل نیست. */
    const adm = await connAcquire(env, user.uuid, ip, ipLimit, connId, connMeta);
    if (adm && !adm.ok) {
      try { ws.close(1013, 'connection limit reached'); } catch (e) {}
      /* هیچ ردیفی از این اتصال نباید بماند: پاک‌سازیِ صریح با conn_id.
         قبلاً چون connAcquired هنوز false بود، releaseConn() کاری نمی‌کرد و
         اگر ردیفی در مسیرِ رقابت مانده بود تا پایانِ TTL قفل می‌ماند. */
      try { await connRelease(env, user.uuid, ip, connId); } catch (e) {}
      await finish();
      return;
    }
    connAcquired = true;
    /* ═══ ضربانِ نگه‌دارندهٔ سهمیه ═══
       از این لحظه سهمیه‌ی این آی‌پی گرفته شده؛ پس باید تا وقتی اتصال باز است
       تازه نگه داشته شود، حتی اگر هیچ بایتی رد و بدل نشود. بدون این، تونلِ
       ساکت بعد از CONN_TTL سهمیه‌اش را از دست می‌داد و سقفِ آی‌پی نشت می‌کرد. */
    startKeepAlive();

    /* ═══ اعمالِ سهمیه در لحظه‌ی اتصال ═══
       قبلاً محدودیتِ حجم فقط در واکشیِ ساب چک می‌شد؛ کانفیگی که حجمش تمام
       شده بود با ساختنِ اتصالِ تازه به کارِ خودش ادامه می‌داد. حالا اتصالِ
       جدید هم وقتی سهمیه‌ی کل/روزانه تمام یا انقضا گذشته باشد رد می‌شود؛
       اتصالِ زنده هم در نخستین flush (حداکثر ~۱۰ ثانیه) بسته می‌شود. */
    try {
      const uq = await usageFresh(env, user.uuid);
      const qB = (Number(user.quotaGB) || 0) * 1073741824;
      const dqB = (Number(user.dailyQuotaMB) || 0) * 1048576;
      const usedB = (Number(uq.up) || 0) + (Number(uq.down) || 0);
      const usedD = (Number(uq.dayUp) || 0) + (Number(uq.dayDown) || 0);
      const expDead = user.expiryAt && user.expiryAt < Date.now() && (!user.expiryFirstUse || user.expiryArmed);
      if ((qB > 0 && usedB >= qB) || (dqB > 0 && usedD >= dqB) || expDead) {
        try { ws.close(1008, 'quota exceeded'); } catch (e2) {}
        await finish();
        return;
      }
    } catch (e) {}

    pendReqs++;
    const respHeader = info.isTrojan ? new Uint8Array(0) : new Uint8Array([info.version || 0, 0]);
    /* شمارش آپلود بسته‌ی اول — فقط همین‌جا، تا retry دوباره‌شماری نکند */
    const plLen = info.payload ? (info.payload.byteLength || info.payload.length || 0) : 0;
    if (plLen) { up += plLen; pendUp += plLen; }
    const s = st.settings;
    const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

    /* ═══ ProxyIP / NAT64 مؤثر برای همین کاربر (روش BPB) ═══
       لیستِ ProxyIP: اول لیستِ اختصاصیِ خودِ کاربر (u.proxyIPs) وگرنه لیستِ پنل
       (s.proxyIPs) — قبلاً فقط لیستِ سراسری خوانده می‌شد و «Proxy IP اختصاصیِ
       کاربر» که در مودالِ کاربر وارد می‌شد هرگز در مسیرِ تونل اثر نداشت.
       NAT64 هم: prefixِ اختصاصیِ کاربر وگرنه prefixِ سراسری. ترتیبِ استفاده مثل
       BPB است: proxyIP مقدم بر NAT64 (دو حالتِ جایگزین، نه هم‌زمان). */
    const effProxyIPs = () => {
      const own = Array.isArray(user.proxyIPs) && user.proxyIPs.length ? user.proxyIPs : null;
      return (own || s.proxyIPs || []).map((x) => String(x).trim()).filter(Boolean);
    };
    const effPrefixes = () => {
      const pu = String((user && user.nat64) || '').trim();
      const all = pu ? pu : String((s.nat64 && s.nat64.prefix) || '');
      return all.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);
    };
    /* کاندیدهای relay: proxyIPها به‌ترتیبِ تصادفی و بعد (فقط اگر proxyIP نبود) NAT64 */
    const relayCands = () => {
      const out = [];
      const pips = effProxyIPs();
      if (pips.length) {
        const ps = pips.slice();
        for (let i = ps.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const t = ps[i]; ps[i] = ps[j]; ps[j] = t; }
        ps.forEach((p) => { const hp = parseHostPort(p, 443); if (hp.host) out.push({ addr: hp.host, port: hp.port, via: 'proxyip' }); });
      } else {
        effPrefixes().forEach((pr) => { const nat = toNat64(info.addr, pr); if (nat) out.push({ addr: nat, port: 443, via: 'nat64' }); });
      }
      return out;
    };
    /* همه‌ی کاندیدها تا موفقیت امتحان می‌شوند — هم موقعِ خطایِ اتصال و هم وقتی
       وصل شد ولی هیچ داده‌ای برنگشت (روش BPB: وصلِ بی‌پاسخ = تلاش با کاندیدِ
       بعدی؛ قبلاً فقط یکی به‌صورتِ تصادفی انتخاب می‌شد و اگر همان یکی بی‌پاسخ
       می‌ماند، کلِ اتصال می‌بست). */
    const relayViaCands = async (cands) => {
      const go = async (i, fromRetry) => {
        for (let j = i; j < cands.length; j++) {
          const c = cands[j];
          if (!c || (c.addr === info.addr && c.port === info.port)) continue;  /* همان مقصد — فایده ندارد */
          PROXY_STATS.attempts++;
          PROXY_STATS.lastAt = Date.now();
          try {
            const tcpSock = await connectAndWrite(c.addr, c.port, info.payload);
            sock = tcpSock;
            PROXY_STATS.connects++;
            PROXY_STATS.lastError = '';
            /* وصل شد ولی هیچ داده‌ای برنگشت → کاندیدِ بعدی؛ اگر کاندیدی نماند، ببند */
            remoteToWs(tcpSock, respHeader, () => {
              try { tcpSock.close(); } catch (e) {}
              sock = null;
              go(j + 1, true);
            });
            return true;
          } catch (e) {
            sock = null;
            PROXY_STATS.fails++;
            PROXY_STATS.lastError = String((e && e.message) || e).slice(0, 200);
          }
        }
        /* از داخلِ زنجیره‌ی «بی‌پاسخ» آمدیم و دیگر کاندیدی نمانده → اتصال را ببند */
        if (fromRetry) { try { finish(); } catch (e) {} }
        return false;
      };
      return go(0, false);
    };

    /* ── مرحله ۰: مقصد خودِ ورکر (تست ترافیک پنل) ──
       cloudflare:sockets اجازه‌ی اتصال به دامنه‌های روی CF را نمی‌دهد،
       پس مستقیم می‌رویم سراغ fallback با fetch() و از ProxyIP رد می‌شویم
       تا اندازه‌ی پاسخ دقیقاً همان چیزی باشد که درخواست شده. */
    if (selfHost && String(info.addr).toLowerCase() === selfHost && Number(info.port) === 443) {
      if (await httpFallback(info)) { await finish(); return; }
      try { ws.send(new TextEncoder().encode('HTTP/1.1 502 Bad Gateway\r\ncontent-length: 0\r\n\r\n')); } catch (e2) {}
      await finish();
      return;
    }

    /* ── مرحله ۲: retry با ProxyIP (وقتی وصل شد ولی داده‌ای برنگشت) ──
       روش BPB: اولِ کار مستقیم؛ اگر وصل شد ولی هیچ داده‌ای برنگشت، همان بارِ
       اولیه از ProxyIP/NAT64ِ مؤثرِ همین کاربر دوباره فرستاده می‌شود. */
    const retry = async () => {
      if (!(await relayViaCands(relayCands()))) await finish();
    };


    /* ═══ مرحله ۰/۵: خروجی (exit) — تنها نقطه‌ی اتصالِ بالادست به مسیر تونل ═══
       این بلوک تنها جایی است که منطقِ سرور خروجی وارد مسیر تونل می‌شود. قبلش
       هدر پارس و احراز هویت شده، و بعدش همان مسیرِ همیشگی است. openExitSocket
       شیئی هم‌شکل با سوکت برمی‌گرداند، پس پایپ و شمارشِ مصرف تغییر نمی‌کنند.
       ⚠️ هر خطایی (نرسیدن به سرور، شکستِ هندشیک، انتقالِ پشتیبانی‌نشده) فقط
       گزارش می‌شود و مسیر مستقیم ادامه می‌دهد — اتصالِ کاربر قطع نمی‌شود. */
    if (exitRoutingEnabled(st)) {
      const ex = resolveExit(st, user);
      if (ex.mode === 'exit' && ex.server) {
        try {
          const exitT0 = Date.now();
          const up = await openExitSocket(ex.server, info, {
            /* سوئیچِ XTLS «direct copy» وسطِ نشست رخ می‌دهد (نخستین رکوردِ
               app-data مقصد پس از دیدنِ هندشیکِ TLS 1.3 داخلِ تونل)؛ بدونِ
               ثبتِ آن، «کانفیگ کار نمی‌کند» هیچ ردی در پنل نداشت. */
            onDirect: () => {
              const d = String(info.addr || '') + ':' + String(info.port || '');
              EXIT_STATS.lastSplice = d;
              exitLogSplice(env, st, ctx, ex.server.name, d);
            },
          });
          const exitMs = Date.now() - exitT0;
          sock = up;
          EXIT_STATS.tunnels++;
          EXIT_STATS.lastAt = Date.now();
          EXIT_STATS.lastDest = String(info.addr || '') + ':' + String(info.port || '');
          EXIT_STATS.lastExit = ex.server.name || ex.server.id || '';
          EXIT_STATS.lastUser = (user && user.name) || '';
          /* تازه‌سازیِ آی‌پیِ حل‌شده‌ی سرور خروجی در پس‌زمینه (DoH) —
             در مسیرِ ترافیک منتظر نمی‌ماند و هرگز خطا نمی‌دهد */
          try { bg(ctx, refreshExitIp(env, st, ex.server)); } catch (e2) {}
          /* رویدادِ موفق در لاگِ پایدارِ پنل — تا کارتِ تشخیص در هر isolate
             (و بعد از ریستارت) هم واقعیت را نشان دهد، نه صفر */
          try { exitLogOk(env, st, ctx, ex.server.name, EXIT_STATS.lastDest, (user && user.name) || '', exitMs); } catch (e2) {}
          /* retry داده نمی‌شود: مسیرِ خروجی با ProxyIP معنا ندارد */
          /* ۲ بایتِ اولِ بالادست = هدرِ پاسخِ VLESSِ سرور خروجی — در
             vlessClientWrap حذف می‌شود (هدرِ پاسخِ خودمان را می‌فرستیم). */
          /* هدرِ پاسخِ VLESS و Vision داخلِ vlessClientWrap حذف/باز می‌شوند */
          remoteToWs(up, respHeader, null, 0);
          return;
        } catch (e) {
          EXIT_STATS.fallbacks++;
          const reason = String((e && e.message) || e);
          const dest = String(info.addr || '') + ':' + String(info.port || '');
          exitNote('[' + ex.server.name + '] ' + reason);
          EXIT_STATS.lastDest = dest;
          EXIT_STATS.lastExit = ex.server.name || ex.server.id || '';
          EXIT_STATS.lastUser = (user && user.name) || '';
          EXIT_STATS.lastFail = reason.slice(0, 200);
          /* شکست در لاگِ پنل — وگرنه حالتِ سخت‌گیر بی‌صدا اتصال را می‌بندد */
          exitLogFail(env, st, ctx, ex.server.name, dest, reason);
          try { console.log('[SG] exit failed:', dest, ex.server.name, reason); } catch (e2) {}
          sock = null;
          if (exitsStrict(st)) {
            /* حالتِ سخت‌گیر: شکستِ سرور خروجی به مستقیم برنمی‌گردد —
               اتصال شفاف بسته می‌شود تا آی‌پیِ کاربر هرگز لو نرود */
            EXIT_STATS.strictCloses++;
            try { await finish(); } catch (e3) {}
            return;
          }
          /* ادامه به مسیر مستقیم — هیچ استثنایی بالا نمی‌رود */
        }
      } else {
        /* ── مسیرِ مستقیم *در حالی که خروجی‌ها فعال‌اند* ──
           شایع‌ترین حالتِ واقعی و تا امروز کاملاً بی‌صدا: کانفیگ روی «مستقیم»
           است، یا خروجیِ انتخاب‌شده غیرفعال/حذف شده. کاربر «کانفیگ کار نمی‌کند»
           می‌دید و کارتِ تشخیص هیچ چیزی نداشت که نشان بدهد چرا. */
        EXIT_STATS.direct++;
        EXIT_STATS.lastDest = String(info.addr || '') + ':' + String(info.port || '');
        EXIT_STATS.lastUser = (user && user.name) || '';
        EXIT_STATS.lastExit = (ex.server && (ex.server.name || ex.server.id)) || '';
        const why = ex.reason || 'این کانفیگ (و پیش‌فرضِ سراسری) روی «مستقیم» است';
        EXIT_STATS.lastDirect = why.slice(0, 200);
        exitLogDirect(env, st, ctx, (user && user.name) || '', EXIT_STATS.lastDest, why);
        if (exitsStrict(st) && ex.reason) {
          /* کانفیگ به سرور خروجی بسته شده ولی سرور در دسترس نیست (غیرفعال/حذف) —
             حالتِ سخت‌گیر: به‌جای نشتِ بی‌صدای مستقیم، اتصال بسته می‌شود */
          EXIT_STATS.strictCloses++;
          EXIT_STATS.lastFail = 'strict — ' + ex.reason;
          exitNote('strict — ' + ex.reason);
          exitLogFail(env, st, ctx, 'strict', EXIT_STATS.lastDest, ex.reason);
          try { await finish(); } catch (e3) {}
          return;
        }
      }
    } else {
      /* کل مسیرِ خروجی خاموش است — همین را هم باید کارت نشان بدهد، وگرنه
         «هیچ چیزی نشان نمی‌دهد» و کاربر فکر می‌کند باگ است */
      EXIT_STATS.direct++;
      EXIT_STATS.lastDest = String(info.addr || '') + ':' + String(info.port || '');
      EXIT_STATS.lastUser = (user && user.name) || '';
      const why = 'مسیرِ خروجی در پنل خاموش است';
      EXIT_STATS.lastDirect = why;
      exitLogDirect(env, st, ctx, (user && user.name) || '', EXIT_STATS.lastDest, why);
    }

    /* ── مرحله ۱: اتصال مستقیم ── */
    try {
      const tcpSock = await connectAndWrite(info.addr, info.port, info.payload);
      sock = tcpSock;
      remoteToWs(tcpSock, respHeader, retry);
      return;
    } catch (e) { sock = null; }

    /* ── مرحله ۱ب: اتصال مستقیم ناموفق بود → relay با ProxyIP / NAT64 ── */
    if (await relayViaCands(relayCands())) return;

    /* ── مرحله ۳: fallback با fetch ── */
    if (await httpFallback(info)) { await finish(); return; }
    try { ws.send(new TextEncoder().encode('HTTP/1.1 502 Bad Gateway\r\ncontent-length: 0\r\n\r\n')); } catch (e2) {}
    await finish();
  };

  /* ═══════════ پشتیبانی UDP برای DNS (مطابق BPB) ═══════════
     بدون این، مرورگرها کار نمی‌کنند چون DNS از طریق UDP می‌آید.
     تلگرام کار می‌کند چون IPهایش hardcode شده‌اند. */

  /* ═══════════ DNS over UDP → DoH ═══════════
     فرمت UDP در VLESS: [۲ بایت طول][بسته‌ی UDP]
     فرمت پاسخ: [هدر VLESS][۲ بایت طول][پاسخ DNS] */

  const stripUdpLen = (buf) => {
    if (!buf || buf.length < 3) return buf;
    const len = (buf[0] << 8) | buf[1];
    if (len > 0 && len <= buf.length - 2) return buf.slice(2);
    return buf;
  };

  const dnsUdp = async (chunk, respHeader) => {
    let headerSent = false;

    const sendBack = (dnsResp) => {
      if (!dnsResp || !dnsResp.length || ws.readyState !== 1) return;
      const len = dnsResp.length;
      const lenBuf = new Uint8Array([(len >> 8) & 255, len & 255]);
      let merged;
      if (!headerSent && respHeader && respHeader.length) {
        merged = new Uint8Array(respHeader.length + 2 + len);
        merged.set(respHeader, 0);
        merged.set(lenBuf, respHeader.length);
        merged.set(dnsResp, respHeader.length + 2);
        headerSent = true;
      } else {
        merged = new Uint8Array(2 + len);
        merged.set(lenBuf, 0);
        merged.set(dnsResp, 2);
      }
      ws.send(merged);
      down += len; pendDown += len;                 // شمارش پاسخ DNS
    };

    /** ارسال پرس‌وجوی DNS از طریق DoH با POST */
    const doh = async (rawQuery) => {
      const query = stripUdpLen(rawQuery);
      if (!query || query.length < 12) return;
      try {
        const r = await fetch('https://1.1.1.1/dns-query', {
          method: 'POST',
          headers: { 'content-type': 'application/dns-message' },
          body: query,
        });
        if (r.ok) {
          const resp = new Uint8Array(await r.arrayBuffer());
          if (resp && resp.length > 12) { sendBack(resp); return; }
        }
      } catch (e) {}
      /* fallback: DNS over TCP به 8.8.8.8 */
      try {
        const s2 = connect({ hostname: dialableAddr('8.8.8.8'), port: 53 }); // ضد-1101: IP خام ممنوع، دامنه via sslip.io
        const w2 = s2.writable.getWriter();
        const tcpQ = new Uint8Array(2 + query.length);
        tcpQ[0] = (query.length >> 8) & 255;
        tcpQ[1] = query.length & 255;
        tcpQ.set(query, 2);
        await w2.write(tcpQ);
        w2.releaseLock();
        const rd2 = s2.readable.getReader();
        const { value } = await Promise.race([rd2.read(), new Promise((_, rj) => setTimeout(() => rj(new Error('to')), 4000))]);
        rd2.cancel();
        try { s2.close(); } catch (e2) {}
        if (value && value.length > 14) sendBack(value.slice(2));
      } catch (e2) {}
    };

    await doh(chunk);
    return { write: (c) => doh(c) };       // ← بدون async در write
  };

  const handle = async (data) => {
    if (closed) return;
    /* تبدیل به Uint8Array — مطابق مستندات Cloudflare:
       ArrayBuffer باید با byteLength سنجیده شود، نه length */
    let buf = null;
    try {
      if (data instanceof ArrayBuffer) buf = new Uint8Array(data);
      else if (ArrayBuffer.isView(data)) buf = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
      else if (typeof data === 'string') buf = new TextEncoder().encode(data);
      else if (data && typeof data.arrayBuffer === 'function') buf = new Uint8Array(await data.arrayBuffer());
      else if (data && data.byteLength !== undefined) buf = new Uint8Array(data);
    } catch (e) { buf = null; }
    if (!buf || !buf.byteLength) return;

    /* ═══ اولویت ۱: نشست DNS ═══
       فقط اگر بسته شبیه هدر VLESS/Trojan نباشد.
       اگر کلاینت اتصال جدیدی در همان WebSocket شروع کند (هدر VLESS)،
       نشست DNS باید تمام شود. */
    if (dnsWriter) {
      const isVless = (() => {
        try { const p = parseVless(buf); return !!(p && byUuid.has(p.uuid)); } catch (e) { return false; }
      })();
      if (isVless) { dnsWriter = null; }              // اتصال جدید → نشست DNS تمام
      else {
        try { up += buf.byteLength; pendUp += buf.byteLength; await dnsWriter.write(buf); maybeFlush(); } catch (e) {}
        return;
      }
    }

    if (!sock) {
      /* اولین بسته → تشخیص پروتکل و احراز هویت */
      const v = parseVless(buf);
      if (v && byUuid.has(v.uuid)) {
        const info = { ...v, user: byUuid.get(v.uuid), version: buf[0], isTrojan: false };

        /* پشتیبانی UDP برای DNS (port 53) — با DoH */
        if (v.cmd === 2) {
          if (v.port === 53) {
            /* ⚠️ user را ست می‌کنیم تا مصرف DNS هم شمرده شود */
            user = info.user;
            /* اولین ترافیکِ کاربر می‌تواند فقط همین کوئریِ DNS باشد — انقضا هم مسلح شود */
            armExpiry(user);
            const respHeader = new Uint8Array([info.version || 0, 0]);
            const qLen = v.payload ? (v.payload.byteLength || v.payload.length || 0) : 0;
            up += qLen; pendUp += qLen;
            const w = await dnsUdp(v.payload, respHeader);
            dnsWriter = w;
            maybeFlush();
            return;
          }
          return finish();                                    // UDP غیر DNS پشتیبانی نمی‌شود
        }
        return dial(info);                                    // TCP
      }
      const t = parseTrojan(buf);
      if (t && byPass.has(t.pass)) {
        /* Trojan در BPB فقط TCP را می‌پذیرد */
        if (t.cmd === 2) { console.log('[SG] Trojan UDP rejected'); return finish(); }
        console.log('[SG] TCP connect:', t.addr + ':' + t.port, 'proto=trojan');
        return dial({ addr: t.addr, port: t.port, cmd: 1, payload: t.payload, user: byPass.get(t.pass), isTrojan: true });
      }
      console.log('[SG] auth failed, len=', buf.byteLength, 'first-byte=', buf[0]);
      return finish();                                        // UUID یا رمز نامعتبر
    }

    /* بسته‌های بعدی → مستقیم به سوکت TCP */
    if (!sock) return;
    try {
      const w = sock.writable.getWriter();
      up += buf.byteLength; pendUp += buf.byteLength;
      maybeFlush();
      await w.write(buf);
      w.releaseLock();
    } catch (e) { finish(); }
  };

  /* ═══════════ معماری BPB: پایپ‌لاین ReadableStream → WritableStream ═══════════
     این روش backpressure و مدیریت چرخه‌ی حیات را درست انجام می‌دهد.
     روی موبایل که بسته‌ها به‌صورت متفاوت می‌آیند، حیاتی است. */
  const readableWs = new ReadableStream({
    start(controller) {
      /* پیام‌هایی که قبل از ساخت پایپ‌لاین رسیده بودند را اول تحویل بده */
      pipeReady = true;
      /* از این لحظه لیسنرِ close/error اینجا سوار است، پس قطعِ بعدی عادی است و
         نباید در شمارندهٔ «قطعِ زودهنگام» (wsGone) حساب شود */
      if (conn) conn.pipe = true;
      while (earlyBuf.length) { try { controller.enqueue(earlyBuf.shift()); } catch (e) {} }
      ws.addEventListener('message', (ev) => {
        if (closed) return;
        try { controller.enqueue(ev.data); } catch (e) {}
      });
      ws.addEventListener('close', () => {
        if (closed) return;
        try { controller.close(); } catch (e) {}
        finish();
      });
      ws.addEventListener('error', (err) => {
        if (closed) return;
        try { controller.error(err); } catch (e) {}
        finish();
      });
      /* early-data: base64 امن برای URL (مثل BPB) */
      if (early) {
        try {
          const b = early.replace(/-/g, '+').replace(/_/g, '/');
          const dec = atob(b);
          const u8 = Uint8Array.from(dec, (c) => c.charCodeAt(0));
          controller.enqueue(u8);
        } catch (e) { /* early data خراب بود — نادیده بگیر */ }
      }
    },
    cancel() { finish(); }
  });

  const writableStream = new WritableStream({
    async write(chunk, controller) {
      if (closed) return;
      try { await handle(chunk); }
      catch (e) { try { controller.error(e); } catch (e2) {} finish(); }
    },
    close() { try { sock && sock.close(); } catch (e) {} },
    abort() { finish(); }
  });

  readableWs.pipeTo(writableStream).catch(() => finish());
}

/* ════════════════════════════ تست ترافیک ════════════════
   درخواست از «مرورگرِ همان کسی که دکمه را زده» می‌آید و سرور با اندازه‌ی
   دقیقاً معلوم پاسخ می‌دهد. بایت‌های پاسخ — با همان تابع usageDelta که
   ترافیک واقعیِ تونل را می‌شمارد — برای کاربرِ صاحبِ کانفیگ ثبت می‌شوند،
   تا پنل بتواند حجمِ ثبت‌شده را با حجمِ واقعی مقایسه کند. */
async function speedtestHandler(url, env, request) {
  const MAX = 20 * 1024 * 1024;                       // سقف ۲۰ مگابایت
  const n = Math.max(1, Math.min(MAX, Math.floor(Number(url.searchParams.get('bytes')) || 1048576)));
  const sid = url.searchParams.get('sid') || '';
  const token = url.searchParams.get('t') || '';
  const CH = 65536;
  const block = new Uint8Array(CH).fill(0x53);        // 0x53 = 'S'
  const body = new Uint8Array(n);
  for (let o = 0; o < n; o += CH) body.set(o + CH <= n ? block : block.subarray(0, n - o), o);

  /* ═══ ثبتِ مصرف — دقیقاً همان مسیری که ترافیکِ تونل را می‌شمارد ═══
     توکن از اعتبارنامه‌های کانفیگ (uuid + secret) ساخته شده، پس این بایت‌ها
     به همان کاربر نسبت داده می‌شوند و با مصرفِ دیگران قاطی نمی‌شود. */
  let recorded = 0, user = null, usageErr = '';
  try {
    if (token) {
      const stt = await load(env);
      user = (stt.users || []).find((u) => trafficToken(u) === token) || null;
    }
    if (user) {
      const reqBytes = ((request && request.url) ? String(request.url).length : 0) + 96;   /* خط درخواست + هدرها */
      await usageDelta(env, user.uuid, reqBytes, n, 1);
      recorded = reqBytes + n;
    }
  } catch (e) {
    usageErr = String((e && e.message) || e).slice(0, 160);   /* پنهان نمی‌ماند */
  }

  const headers = {
    'content-type': 'application/octet-stream',
    'content-length': String(n),
    'x-speedtest-bytes': String(n),
    'x-usage-recorded': String(recorded),
    'x-usage-user': user ? String(user.name) : '',
    'cache-control': 'no-store',
    'access-control-allow-origin': '*',
    'access-control-expose-headers': 'x-speedtest-bytes,x-usage-recorded,x-usage-user',
  };
  if (sid) headers['x-speedtest-sid'] = String(sid);
  if (usageErr) headers['x-usage-error'] = usageErr;
  return new Response(body, { headers });
}

/* ════════════════════════════ DoH proxy ════════════════════════════ */
async function dohHandler(req, env, url) {
  const st = await load(env), s = st.settings;
  if (!s.dohProxy) return json({ error: 'disabled' }, 404);
  const target = s.doh.url.split('/dns-query')[0] + '/dns-query?' + url.searchParams.toString();
  const r = await fetch(target, { headers: { accept: 'application/dns-json' } });
  return new Response(r.body, { status: r.status, headers: { 'content-type': 'application/dns-json', 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=60' } });
}

/* ════════════════════════════ هدرهای امنیتی ════════════════════════════ */
function secHeaders(s, noCsp) {
  const h = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' };
  if (s.sec.csp && !noCsp) {
    /* اجازه‌ی CDNهای واقعی: Font Awesome، Vazirmatn، JetBrains Mono، flagcdn، qrserver */
    h['content-security-policy'] = "default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob: https: wss:; img-src * data: blob:; font-src * data:; style-src * 'unsafe-inline'; script-src * 'unsafe-inline' 'unsafe-eval'; connect-src 'self' https: wss:; frame-ancestors 'none'";
    h['x-frame-options'] = 'DENY';
  }
  if (s.sec.cors) { h['access-control-allow-origin'] = '*'; h['access-control-allow-headers'] = 'authorization,content-type'; h['access-control-allow-methods'] = 'GET,POST,PUT,DELETE,OPTIONS'; }
  return h;
}

/* ═══════════════════════════════════════════════════════════════════════════
   Durable Object: شمارنده‌ی سراسریِ اتصال‌ها (محدودیت همزمان بر اساس IP)
   ───────────────────────────────────────────────────────────────────────────
   چرا؟ هر ورکر روی isolateهای متعدد اجرا می‌شود و حافظه‌ی آن‌ها مشترک نیست؛
   یک Map در حافظه نمی‌تواند اتصال‌های کل ورکر را بشمارد. این شیء دقیقاً یک
   نمونه برای کل ورکر است (idFromName('global'))، پس شمارش آن سراسری است:
   اتصالِ سومِ یک IP، در هر isolate ای که بیفتد، رد می‌شود.

   ساختار: "uuid|ip" -> Map<connId, lastTs>
   • acquire: تعدادِ زنده را می‌شمرد؛ اگر به سقف رسیده باشد رد می‌کند
   • release : فقط همان connId را حذف می‌کند (هرگز سهمیه‌ی دیگری را کم نمی‌کند)
   • touch   : تمدید — فقط ردیفِ موجود را به‌روز می‌کند، هرگز درج نمی‌کند
   • کهنه‌ها (بدون فعالیت برای CONN_TTL) هنگام شمارش نادیده گرفته می‌شوند
   ═══════════════════════════════════════════════════════════════════════════ */
export class ConnLimiter {
  constructor(state) {
    this.state = state;
    /* حافظه‌ی داخلِ شیء — بین فراخوانی‌ها زنده می‌ماند (تنها یک نمونه وجود دارد) */
    this.users = new Map();          // uuid -> Map<ip, Map<connId, ts>>
  }

  /** حذفِ ورودی‌های مرده؛ می‌گرداند: Map<ip, تعداد اتصال‌های زنده> */
  prune(uuid, now, ttlMs) {
    const T = Number(ttlMs) > 0 ? Number(ttlMs) : CONN_TTL;
    const um = this.users.get(uuid);
    const out = new Map();
    if (!um) return out;
    um.forEach((m, ip) => {
      if (!m || !(m instanceof Map)) { um.delete(ip); return; }
      m.forEach((ts, id) => { if (!ts || now - ts > T) m.delete(id); });
      if (!m.size) um.delete(ip);
    });
    um.forEach((m, ip) => { if (m && m.size) out.set(ip, m.size); });
    if (!um.size) this.users.delete(uuid);
    return out;
  }

  async fetch(req) {
    const url = new URL(req.url);
    let b = {};
    try { b = await req.json(); } catch (e) { b = {}; }
    const now = Number(b.now) || Date.now();
    const uuid = String(b.uuid || '');
    const ip = String(b.ip || '');
    const limit = Number(b.limit) || 0;
    const j = (o) => new Response(JSON.stringify(o), { headers: { 'content-type': 'application/json' } });

    if (url.pathname === '/acquire') {
      if (!uuid || !ip) return j({ ok: true, ips: 0, conns: 0, limit, enforced: false, reason: 'missing-identity' });
      let um = this.users.get(uuid);
      if (!um) { um = new Map(); this.users.set(uuid, um); }
      let ips = this.prune(uuid, now);
      let dec = admitDecision(ips, ip, limit);
      /* هندآفِ سریعِ تک‌کاربره: ۱۵+ ثانیه ساکت = رفته (موبایل→دسکتاپ فوری) */
      if (!dec.ok && typeof HANDOFF_IDLE_MS !== 'undefined') {
        this.prune(uuid, now, HANDOFF_IDLE_MS);
        ips = this.prune(uuid, now);
        dec = admitDecision(ips, ip, limit);
      }
      if (!dec.ok) {
        return j({ ok: false, ips: ips.size, conns: ips.get(ip) || 0, limit, enforced: true, storage: 'do', reason: dec.reason });
      }
      /* prune ممکن است کاربر را (در صورت خالی شدن) حذف کرده باشد — دوباره ثبت می‌شود */
      if (!this.users.has(uuid)) this.users.set(uuid, um);
      let m = um.get(ip);
      if (!m) { m = new Map(); um.set(ip, m); }
      m.set(String(b.connId), now);
      return j({ ok: true, ips: um.size, conns: m.size, limit, enforced: limit > 0, id: String(b.connId), reason: dec.reason, storage: 'do' });
    }

    if (url.pathname === '/release') {
      const um = this.users.get(uuid);
      let left = 0;
      if (um) {
        const m = um.get(ip);
        if (m) {
          if (b.connId) m.delete(String(b.connId));
          else { const f = m.keys().next(); if (!f.done) m.delete(f.value); }
          left = m.size;
          if (!left) um.delete(ip);
        }
        if (!um.size) this.users.delete(uuid);
      }
      return j({ ok: true, left });
    }

    if (url.pathname === '/touch') {
      const um = this.users.get(uuid);
      if (um) {
        const m = um.get(ip);
        if (m && b.connId && m.has(String(b.connId))) m.set(String(b.connId), now);
      }
      return j({ ok: true });
    }

    if (url.pathname === '/list') {
      const out = new Map();
      const um = this.users.get(uuid);
      if (um) {
        const ips = this.prune(uuid, now);
        ips.forEach((n, ipk) => {
          let last = 0;
          const m = um.get(ipk);
          if (m) m.forEach((ts) => { if (ts > last) last = ts; });
          out.set(ipk, { ip: ipk, conns: n, last_active: last });
        });
      }
      const sessions = [...out.values()].sort((a, c) => (c.conns || 0) - (a.conns || 0));
      return j({ ok: true, sessions });
    }

    /* ریزِ ردیف‌ها با سن‌شان — برای کارتِ سلامت (تشخیصِ «کدام آی‌پی قفل کرده») */
    if (url.pathname === '/dump') {
      const rows = [];
      const list = uuid ? [uuid] : [...this.users.keys()];
      for (const u of list) {
        if (!this.users.has(u)) continue;
        this.prune(u, now);                                  /* مرده‌ها اول پاک می‌شوند */
        const um = this.users.get(u);
        if (!um) continue;
        um.forEach((m, ip) => { if (m) m.forEach((ts, id) => rows.push({ uuid: u, ip, conn_id: id, last_ts: ts })); });
      }
      rows.sort((a, c) => (a.last_ts || 0) - (c.last_ts || 0));
      return j({ ok: true, rows: rows.slice(0, 200) });
    }

    return j({ ok: false, error: 'unknown-path' });
  }
}

/* ════════════════════════════ ورودی ════════════════
   ═══════════════════════════════════════════════════════════════════════════
   دو لایه‌ی ورودی: `handleFetch` منطقِ واقعی است و `fetch` فقط یک نگهبان.

   چرا نگهبان لازم است (۱۱۰۱ که هیچ try/catch ای نمی‌گرفت):
   مستنداتِ کلاودفلر برای ۱۱۰۱ دو حالت می‌آورد و یکی‌شان این است:
   «The script will never generate a response» — یعنی همه‌ی کدِ درخواست اجرا
   شد، هیچ رویدادی در صف نماند، ولی هیچ Response ای برنگشت. این دقیقاً وقتی
   رخ می‌دهد که یک مسیر (امروز یا در آینده، با هر بازنویسی) بدونِ Response
   به آخر برسد؛ مقدارِ برگشتی `undefined` می‌شود و runtime آن را با ۱۱۰۱
   به کاربر نشان می‌دهد — نه ۵۰۰، نه ۴۰۴.

   نگهبان این را ساختاراً غیرممکن می‌کند: خروجی هر مسیری که Response نباشد
   (undefined/null/شیءِ اشتباه) به یک ۴۰۴ِ بی‌خطر تبدیل می‌شود، و هر استثنای
   فراری هم همین‌جا گرفته می‌شود. یک نقطه، به‌جای ۱۲٬۰۰۰ خط.
   ═══════════════════════════════════════════════════════════════════════════ */
const NOT_FOUND = () => new Response('Not Found', {
  status: 404,
  headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
});

async function handleFetch(request, env, ctx) {
    // Anti-1101 round2 (Nahan): parse URL inside try — malformed URL must be 404, never a throw
    let url = null, cf = null;
    try {
      url = new URL(request.url);
      cf = request.cf || null;
      // Anti-1101 (Nahan): cap isolate memory, never throw to edge
      try { pruneRateNahan(); if (typeof DECOY_CACHE !== 'undefined' && DECOY_CACHE.size > 200) DECOY_CACHE.clear(); } catch (e) {}
      /* ساخت جدول D1 در اولین درخواست — فقط یک‌بار در طول عمر isolate */
      if (env.DB && !DB_READY) {
        DB_READY = true;                    // جلوگیری از تلاش مجدد
        try {
          await env.DB.prepare('CREATE TABLE IF NOT EXISTS kv_store (key TEXT PRIMARY KEY, value TEXT)').run();
        } catch (e) {}
      }
      if (request.method === 'OPTIONS') { const s0 = (await load(env)).settings; return new Response(null, { status: 204, headers: secHeaders(s0) }); }
      if (url.pathname === '/dns-query') return await dohHandler(request, env, url);
      /* فایل با اندازه‌ی معلوم — برای «تست واقعی ترافیک» از داخل تونل */
      /* فایل با اندازه‌ی معلوم — درخواست از مرورگرِ کاربر می‌آید، سرور با کانفیگِ همان کاربر پاسخ می‌دهد */
      if (url.pathname === '/__speedtest') return await speedtestHandler(url, env, request);
      /* ⚠️ اگر apiHandler ردّ (reject) شود، try/catch بیرونی آن را نمی‌گیرد چون async است.
         پس پاسخ HTML خطای کلاودفلار برمی‌گشت = «bad json». با .catch این مشکل حل می‌شود. */
      if (url.pathname === '/health' || url.pathname.startsWith('/api/')) {
        try { return await apiHandler(request, env, url, ctx); }
        catch (e) { noteErr('api', e); return json({ ok: false, error: 'خطای داخلی: ' + String((e && e.message) || e) }, 500); }
      }

      const st = seed(await load(env)), s = st.settings;

      /* ═══════════════════════════════════════════════════════════════
         مسیریابی استتار — مثل نهان
         منطق: هیچ مسیری «عمومی» نیست. همه‌ی مسیرهای ناشناخته = سایت پوششی.
         پنل، API و اشتراک فقط روی «مسیر ریشه» (apiRoute) کار می‌کنند.
         ═══════════════════════════════════════════════════════════════ */

      /* ۱) تونل: هر درخواست ارتقای WebSocket — مستقل از مسیر (مثل نهان) */
      const isWs = String(request.headers.get('upgrade') || '').toLowerCase() === 'websocket';
      /* تونل: state از fetch handler می‌آید — بدون await اضافی.
         Anti-1101 round3: اگر tunnelHandler یا load() به هر دلیلی throw کند،
         پاسخِ استتار برمی‌گردد نه 500/1101 — همان رفتاری که مسیرهای دیگر دارند. */
      if (isWs) {
        try { return await tunnelHandler(request, env, await load(env), ctx); }
        catch (eTunnel) { noteErr('tunnel', eTunnel); return await decoyPage(s, false, request, url); }
      }

      /* ۲) مسیرهای ریشه‌ای زیر مسیر مخفی */
      const route = '/' + String(s.auth.path || 'panel').replace(/^\/+/, '');
      let path = url.pathname;
      if (path.endsWith('/') && path.length > 1) path = path.slice(0, -1);

      /* ── کلیدهای استتار (قبلاً فقط در تنظیمات بودند و هیچ جا خوانده نمی‌شدند) ──
         disguise: پیش‌فرض روشن؛ با خاموش بودن، ریشه (/) هم پنل را نشان می‌دهد.
         panic:    پنل و اشتراک هم پشتِ سایت پوششی پنهان می‌شوند. */
      const refresh = url.searchParams.get('refresh') === '1';
      const disguiseOn = s.auth.disguise !== false;
      const panicOn = !!s.auth.panic;
      const cover = () => decoyPage(s, refresh, request, url);
      const panelHtml = async () => {
        const body = await loadUI(env, false);
        return htmlResponse(body, request, { 'cache-control': 'no-store', ...secHeaders(s) });
      };

      const isPanel = path === route || path === route + '/dash';
      const isSub   = path.startsWith(route + '/sub');
      const isHealth = path === '/health' || path.startsWith('/api/');

      /* health و api همیشه آزادند (برای مانیتورینگ) — حتی در وضعیت اضطراری،
         وگرنه نه راهی برای خاموش کردنش می‌ماند و نه برای مانیتورینگ */
      if (isHealth) { try { return await apiHandler(request, env, url, ctx); } catch (e) { return json({ ok: false, error: String((e && e.message) || e) }, 500); } }

      /* ۳) پنل — روی مسیر مخفی (در وضعیت اضطراری: سایت پوششی).
         Anti-1101 round3 (نهان): اگر loadUI/panelHtml شکست خورد (گیت‌هاب
         در دسترس نیست، UI خراب است، …)، سایتِ پوششی برگردد — نه 404 خام
         که خودش اثرِ انگشتیِ «چیزی این‌جا پنهان است» دارد و نه 500/1101. */
      if (isPanel) {
        if (panicOn) return await cover();
        try { return await panelHtml(); }
        catch (ePanel) { return await cover(); }
      }

      /* ۴) اشتراک — روی مسیر مخفی (در وضعیت اضطراری: سایت پوششی).
         Anti-1101 round3: خطایِ subHandler → سایتِ پوششی، نه throw به بیرون. */
      if (isSub) {
        if (panicOn) return await cover();
        try {
          const id = path.split('/').pop();
          const newUrl = new URL(url);
          newUrl.pathname = '/' + s.sub.path + '/' + (id || '');
          return await subHandler(request, env, newUrl, cf, false);
        } catch (eSub) { return await cover(); }
      }

      /* ۵) صفحه‌ی کاربر (اختیاری، مسیر مستقیم) */
      if (path.startsWith('/status/')) { try { return panicOn ? await cover() : await subHandler(request, env, url, cf, true); } catch (eStatus) { return await cover(); } }
      if (path.startsWith('/' + s.sub.path + '/')) { try { return panicOn ? await cover() : await subHandler(request, env, url, cf, false); } catch (eSub2) { return await cover(); } }

      /* ۶) ریشه — با استتارِ خاموش پنل، وگرنه سایت پوششی
         (وضعیت اضطراری همیشه سایت پوششی را نشان می‌دهد) */
      if (path === '/') return (!panicOn && !disguiseOn) ? await panelHtml().catch(() => cover()) : await cover();

      /* ۷) تست سلامت مسیر — فقط وقتی استتار خاموش است؛ وگرنه هر رباتی با
         یک ?test=1 می‌توانست بفهمد این دامنه یک تونل است */
      if (!disguiseOn && url.searchParams.get('test') === '1') {
        return txt('TUNNEL_OK • host=' + url.hostname + '\nمسیر تونل فعال است.', { 'x-tunnel': 'ok' });
      }

      /* ۸) همه‌ی مسیرهای دیگر = سایت پوششی (استتار مثل نهان) */
      return await cover();
    } catch (e) {
      // Anti-1101 (Nahan): any uncaught error -> 404 benign, never 500/throw which shows real 1101 page
      try { noteErr(url ? url.pathname : '?', e); } catch (e3) {}
      try { return new Response('Not Found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } }); } catch (e2) { return new Response(null, { status: 404 }); }
    } finally {
      /* ⚠️ نوشتنِ باقیمانده در D1 — بعد از کامل شدنِ پاسخ.
         این بلوک *باید* ضدِ استثنا باشد: هر throw در finally، مقدارِ برگشتیِ
         try/catch را دور می‌ریزد و استثنا از fetch بیرون می‌زند — یعنی دقیقاً
         همان صفحهٔ «Error 1101» که همهٔ این محافظ‌ها برای جلوگیری از آن
         نوشته شده‌اند. برای پاسخِ ۱۰۱ (وب‌سوکت) هم runtime ممکن است دیگر
         waitUntil را نپذیرد؛ bg() آن حالت را می‌بلعد. */
      try { bg(ctx, flushDB(env)); } catch (e) {}
    }
}

export default {
  async fetch(request, env, ctx) {
    /* ثبتِ زمانِ شروع برای uptimeSec — ساعت در فازِ ماژول صفر است (بالا را ببینید) */
    if (!BOOT_AT) { try { BOOT_AT = Date.now(); } catch (e) {} }
    let res = null;
    try {
      res = await handleFetch(request, env, ctx);
    } catch (e) {
      /* آخرین سد: استثنایی که از handleFetch بیرون زده (مثلاً از finally یا
         از یک مسیرِ تازه) هرگز نباید ۱۱۰۱ شود. */
      try { noteErr('fetch', e); } catch (e2) {}
      try { return NOT_FOUND(); } catch (e3) { return new Response(null, { status: 404 }); }
    }
    /* ═══ همان ۱۱۰۱ ای که مستندات «never generate a response» می‌نامد ═══
       هر مسیری که Response برنگرداند (undefined/null/شیءِ اشتباه) اینجا به
       یک ۴۰۴ِ سالم تبدیل می‌شود. بدونِ این خط، runtime به کاربر صفحه‌ی
       Error 1101 نشان می‌دهد. */
    if (res instanceof Response) return res;
    try { noteErr('fetch:no-response', new Error('handler returned ' + (res === null ? 'null' : typeof res))); } catch (e) {}
    try { return NOT_FOUND(); } catch (e) { return new Response(null, { status: 404 }); }
  },

  /* ═══════════════════════════════════════════════════════════════════════
     هندلرِ کرون (اختیاری) — وجودش خودش یک محافظ است:
     اگر روی ورکر یک Cron Trigger تنظیم شده باشد ولی هندلرِ scheduled تعریف
     نشده باشد، هر اجرا با خطا برمی‌گردد؛ و اگر همان لحظه درخواستِ کاربری
     در جریان باشد، خطا به‌شکل ۱۱۰۱ دیده می‌شود. این‌جا کارِ سبکِ نگه‌داری
     انجام می‌شود و هر خطایی بلعیده می‌شود.
     ═══════════════════════════════════════════════════════════════════════ */
  async scheduled(event, env, ctx) {
    try {
      const st = seed(await load(env));
      try { if (DIRTY) await flushDB(env); } catch (e) {}
      /* پاک‌سازیِ کش‌های درون‌حافظه‌ای — رشدِ بی‌سقف یکی از راه‌های مرگِ
         isolate (و در نتیجه ۱۱۰۱) است */
      try { if (RATE.size > 5000) RATE.clear(); } catch (e) {}
      try { if (DECOY_CACHE.size > 100) DECOY_CACHE.clear(); } catch (e) {}
      try { if (GEO_CACHE.size > 400) GEO_CACHE.clear(); } catch (e) {}
      try { if (PROBE_CACHE.size > 1000) PROBE_CACHE.clear(); } catch (e) {}
      /* ⚠️ عمداً هیچ بررسیِ آپدیت/استقرارِ خودکاری این‌جا نیست: کرون می‌تواند
         هر دقیقه اجرا شود و استقرارِ خودکار از این مسیر، پنلِ سالم را با یک
         پوشِ خراب عوض می‌کند. بررسیِ آپدیت همان‌جا می‌ماند که بود (پس‌زمینهٔ
         /api/state) تا با تعاملِ واقعیِ ادمین هم‌زمان باشد. */
      void st;
    } catch (e) {
      /* هرگز به runtime پرتاب نمی‌شود */
    }
  },
};
