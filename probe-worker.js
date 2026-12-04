/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  probe-worker.js — آزمونِ پله‌ای برای جدا کردنِ تقصیرها (نسخهٔ ۲)
 *  ───────────────────────────────────────────────────────────────────────────
 *  وقتی پنل ۱۱۰۱ می‌دهد و حتی /health هم جواب نمی‌دهد، باید بفهمیم *کجا*
 *  می‌شکند. این فایل را در یک ورکرِ **تازه** پیست کنید (نه روی ورکرِ پنل) و
 *  چهار آدرس را به‌ترتیب باز کنید:
 *
 *    /a  → هیچ قابلیتِ خاصی را لمس نمی‌کند        (پایه)
 *    /b  → WebSocketPair                          (وب‌سوکت)
 *    /c  → import('cloudflare:sockets') + connect (سوکتِ TCP)
 *    /d  → CompressionStream + crypto + بایندینگ‌ها + وضعیتِ runtime
 *
 *  تفسیر:
 *    • /a هم ۱۱۰۱ داد        → حساب/دامنه/ورکر مشکل دارد، نه کد.
 *                              (نامِ بی‌ربط، دامنهٔ اختصاصی، اکانتِ تازه)
 *    • /a سالم، /b یا /c ۱۱۰۱ → خودِ runtime قابلیت را نمی‌دهد
 *                              (تاریخِ سازگاری/فلگ‌ها را در /d ببینید)
 *    • هر چهار سالم           → حساب و runtime سالم‌اند؛ مشکل در استقرارِ
 *                              باندلِ پنل است (فایلِ پیست‌شده/بایندینگ‌ها).
 *
 *  ⚠️ هیچ import ای در بالای ماژول نیست — عمداً. اگر importِ
 *  `cloudflare:sockets` در فازِ ارزیابیِ ماژول شکست بخورد، *همهٔ* مسیرها
 *  ۱۱۰۱ می‌دهند و هیچ‌وقت نمی‌فهمیم علتش همین بود. این‌جا با import پویا و
 *  داخلِ try/catch تست می‌شود تا فقط همان پله بیفتد.
 * ═══════════════════════════════════════════════════════════════════════════
 */

const j = (o) => new Response(JSON.stringify(o, null, 2), {
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const step = (url.pathname.match(/^\/([a-d])/) || [, 'a'])[1];
    const base = {
      probe: 'PROBE OK',
      step: '/' + step,
      time: new Date().toISOString(),
      colo: (request.cf && request.cf.colo) || '?',
      country: (request.cf && request.cf.country) || '?',
    };

    /* ── /a : پایه. اگر این هم ۱۱۰۱ داد، هیچ چیزِ این پروژه مقصر نیست ── */
    if (step === 'a') {
      return j({ ...base, result: 'پایه سالم است — runtime کد را اجرا می‌کند', next: 'حالا /b را باز کنید' });
    }

    /* ── /b : وب‌سوکت (قلبِ تونل) ── */
    if (step === 'b') {
      let pair = 'ok';
      try {
        if (typeof WebSocketPair !== 'function') throw new Error('WebSocketPair تعریف نشده');
        const p = new WebSocketPair();
        pair = Array.isArray(p) || (p[0] && p[1]) ? 'ok' : 'نتیجهٔ نامعتبر';
      } catch (e) {
        pair = 'خطا: ' + String((e && e.message) || e);
      }
      return j({ ...base, webSocketPair: pair, next: 'حالا /c را باز کنید' });
    }

    /* ── /c : سوکتِ TCP به مقصد (connect) — با importِ پویا ── */
    if (step === 'c') {
      let mod = 'ok', dial = 'تست نشد';
      try {
        const m = await import('cloudflare:sockets');
        mod = typeof m.connect === 'function' ? 'ok' : 'connect پیدا نشد';
        if (typeof m.connect === 'function') {
          try {
            /* مقصدِ امن و همیشه‌در‌دسترس: خودِ کلاودفلر روی 443 */
            const sock = m.connect({ hostname: 'one.one.one.one', port: 443 });
            const to = new Promise((_, rj) => setTimeout(() => rj(new Error('timeout')), 4000));
            await Promise.race([sock.opened, to]);
            dial = 'ok — اتصالِ خروجی برقرار شد';
            try { sock.close(); } catch (e) {}
          } catch (e) {
            dial = 'خطا در اتصال: ' + String((e && e.message) || e);
          }
        }
      } catch (e) {
        mod = 'خطا: ' + String((e && e.message) || e);
      }
      return j({ ...base, socketsModule: mod, dial, next: 'حالا /d را باز کنید' });
    }

    /* ── /d : فشرده‌سازی، رمزنگاری، بایندینگ‌ها و وضعیتِ runtime ── */
    let gz = 'ok';
    try {
      const stream = new Blob(['probe']).stream().pipeThrough(new CompressionStream('gzip'));
      const buf = new Uint8Array(await new Response(stream).arrayBuffer());
      gz = buf.length ? 'ok (' + buf.length + ' بایت)' : 'خروجی خالی';
    } catch (e) {
      gz = 'خطا: ' + String((e && e.message) || e);
    }
    let sha = 'ok';
    try {
      await crypto.subtle.digest('SHA-256', new Uint8Array([1, 2, 3]));
    } catch (e) {
      sha = 'خطا: ' + String((e && e.message) || e);
    }
    return j({
      ...base,
      gzip: gz,
      cryptoSubtle: sha,
      /* ⚠️ nodejs_compat: برای تاریخ‌های ≥ 2026-08-04 خودکار روشن است.
         اگر این‌جا true است و در داشبورد هم فلگِ nodejs_compat را دستی روشن
         کرده‌اید، همان فلگِ تکراری می‌تواند خطای راه‌اندازی بدهد. */
      runtime: {
        nodejsCompat: typeof process !== 'undefined' && !!(process && process.versions),
        nodeVersion: (typeof process !== 'undefined' && process.versions && process.versions.node) || null,
        buffer: typeof Buffer !== 'undefined',
        compression: typeof CompressionStream === 'function',
        webSocketPair: typeof WebSocketPair === 'function',
      },
      bindings: Object.keys(env || {}),
      hint: 'اگر nodejsCompat=true است و فلگ را دستی هم روشن کرده‌اید، فلگ را بردارید یا تاریخ را روی 2026-04-07 بگذارید',
    });
  },
};
