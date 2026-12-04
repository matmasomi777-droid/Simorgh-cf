/*
 * ═══════════════════════════════════════════════════════════════════════════
 *  Build: worker.js → _worker.plain.js   (همان شکلِ BPB: بدونِ obfuscation)
 *  ───────────────────────────────────────────────────────────────────────────
 *  چرا این فایل لازم شد
 *  ─────────────────────────
 *  `_worker.obf.js` عمداً کلماتِ پروتکلی (vless/trojan/…) را پنهان می‌کند تا
 *  اسکنرِ استاتیکِ کلاودفلر آن‌ها را نبیند. اما همان پنهان‌سازی یک ریسکِ
 *  مستقل است: باندلِ obfuscate‌شده خودش برای سیستم‌های ضدِ سوءاستفاده
 *  «مشکوک» است، خواندنش برای دیباگ سخت است، و ۶۸۰KB تک‌خطی برای ادیتورِ
 *  داشبورد هم بی‌خطر نیست.
 *
 *  BPB (که روی همان اکانت‌ها سالم کار می‌کند) هیچ obfuscation ای ندارد:
 *  فقط esbuild + minify. این اسکریپت همان کار را می‌کند تا اگر باندلِ
 *  obfuscate‌شده مشکل داشت، یک نسخهٔ «مثل BPB» هم در دست باشد.
 *
 *  تفاوت‌ها با بیلدِ اصلی:
 *    • هیچ ماسکِ کلمه‌ای، هیچ تغییرِ نامِ شناسه، هیچ obfuscation
 *    • فقط minify (terser) — مثل BPB
 *    • خروجی چندخطی است (max_line_len) تا پیست‌کردنش در داشبورد قابلِ بررسی باشد
 *
 *  استفاده:
 *    npm run build:plain
 *  خروجی: _worker.plain.js
 * ═══════════════════════════════════════════════════════════════════════════
 */
import { readFileSync, writeFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const SRC = fileURLToPath(new URL('../worker.js', import.meta.url));
const OUT = fileURLToPath(new URL('../_worker.plain.js', import.meta.url));

const src = readFileSync(SRC, 'utf8');
const { minify } = require('terser');

const result = await minify({ 'worker.js': src }, {
  module: true,
  ecma: 2022,
  compress: {
    /* مثل BPB: هیچ چیزِ «هوشمندانه» ای که رفتار را عوض کند */
    dead_code: false,
    unused: false,
    passes: 1,
  },
  /* ⚠️ ConnLimiter باید دست‌نخورده بماند: نامش با بایندینگِ Durable Object در
     داشبورد یکی است. mangle در ماژول‌ها نام‌های سطحِ بالا را هم عوض می‌کند،
     پس صریحاً رزرو می‌شود — وگرنه deploy با «class not found» شکست می‌خورد. */
  mangle: { reserved: ['ConnLimiter'] },
  keep_classnames: /^ConnLimiter$/,
  format: {
    comments: false,
    /* چندخطی می‌ماند تا ادیتورِ داشبورد و دیباگِ دستی قابلِ استفاده باشد */
    max_line_len: 240,
    ascii_only: false,
  },
});

/* terser ماژول را به شکلِ `export default{…}` و `export class ConnLimiter`
   می‌نویسد (نه `export { … }`)، پس هر دو شکل پذیرفته می‌شوند. */
const hasExport = /export\s*(default|\{)/.test(result.code || '');
const hasClass = /export\s*class\s+ConnLimiter/.test(result.code || '');
if (!result.code || !hasExport || !hasClass) {
  console.error('FATAL: خروجیِ terser معتبر نیست (export=' + hasExport + ' • ConnLimiter=' + hasClass + ')');
  process.exit(1);
}

writeFileSync(OUT, result.code + '\n', 'utf8');

const kb = (p) => (statSync(p).size / 1024).toFixed(0);
const lines = result.code.split('\n').length;
console.log(`OK  worker.js (${kb(SRC)} KB)  →  _worker.plain.js (${kb(OUT)} KB, ${lines} خط)`);
console.log('    بدونِ obfuscation — همان شکلِ باندلِ BPB. برای پیست در داشبورد.');
