// Turns the raw footage from reel-capture.ts into a 30 s vertical (1080x1920, 15 fps) Instagram reel: docs/instagram-reel.mp4 (H.264).
//   npm run reel:compose [-- --raw artifacts/reel-raw2] [-- --out docs/instagram-reel.mp4]
// Offline: it never touches a live site, so it can be re-run freely. Every pixel of the two site screens is real footage;
// this script only crops/zooms it, speeds it up, masks the dummy mobile number and adds captions and transitions.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = join(here, '..', '..');
const { values: a } = parseArgs({ options: { raw: { type: 'string' }, out: { type: 'string' }, work: { type: 'string' } } });
const RAW = resolve(a.raw ?? join(root, 'artifacts', 'reel-raw2'));
const OUT = resolve(a.out ?? join(root, 'docs', 'instagram-reel.mp4'));
const WORK = resolve(a.work ?? join(root, 'artifacts', 'reel-work'));
const FPS = 15, SECONDS = 30, W = 1080, H = 1920, TRANS = 5; // transition length in frames (0.33 s)

// ------------------------------------------------------------------------------------------------ raw footage
interface Raw { t: number; file: string }
const load = (dir: string): Raw[] => readdirSync(dir).filter(f => f.endsWith('.jpg')).sort().map(f => ({ t: Number(f.slice(0, -4)), file: join(dir, f) }));
const gsrtc = load(join(RAW, 'gsrtc')), tanna = load(join(RAW, 'tanna'));
const meta = JSON.parse(readFileSync(join(RAW, 'gsrtc-meta.json'), 'utf8')) as { date: string; time: string; seat: string; fare: number; message: string };
const total = /total Rs\.([\d.,]+)/.exec(meta.message)?.[1] ?? '';
const at = (list: Raw[], t: number) => { let best = list[0]!; for (const r of list) { if (r.t <= t) best = r; else break; } return best; };
const mk = JSON.parse(readFileSync(join(RAW, 'gsrtc', 'markers.json'), 'utf8')) as { name: string; t: number }[];
const T = (name: string) => mk.find(m => m.name === name)?.t ?? 0;
const fillAt = T('gsrtc_fill_passenger_details:end'), payStart = T('gsrtc_proceed_to_payment:start');
const prettyDate = new Date(meta.date + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

// ------------------------------------------------------------------------------------------------ timeline
type Crop = { x: number; y: number; w: number }; // card is 1000x600, so the visible raw area is w x (w*0.6)
interface Scene {
  kind: 'title' | 'screen' | 'outro';
  u: number;                       // local progress 0..1
  secs: number;                    // local seconds elapsed (for entrance animations)
  headline?: string; sub?: string; chip?: string; pills?: 'gsrtc' | 'tanna';
  img?: string; crop?: Crop; mask?: boolean;
  step?: number; detail?: string[]; // 1..4
}
interface Seg {
  from: number; to: number; trans: 'push' | 'flash' | 'swipe' | 'none';
  scene: (u: number, secs: number) => Scene;
}
const lerp = (p: number, q: number, k: number) => p + (q - p) * k;
const ease = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
const clamp = (k: number) => Math.max(0, Math.min(1, k));
const crop = (k: Crop[], u: number, stops: number[]): Crop => {
  let i = 0; while (i < stops.length - 2 && u > stops[i + 1]!) i++;
  const k0 = clamp((u - stops[i]!) / (stops[i + 1]! - stops[i]!)), e = ease(k0);
  return { x: lerp(k[i]!.x, k[i + 1]!.x, e), y: lerp(k[i]!.y, k[i + 1]!.y, e), w: lerp(k[i]!.w, k[i + 1]!.w, e) };
};
const STEP_LABELS = ['Search', 'Pick bus & seat', 'Fill passenger details', 'Payment page: you pay'];
const raw = (list: Raw[], t0: number, t1: number, u: number) => at(list, lerp(t0, t1, u));
const S = (s: Partial<Scene> & { kind: Scene['kind'] }, u: number, secs: number): Scene => ({ u, secs, ...s });

const segs: Seg[] = [
  { from: 0, to: 2.2, trans: 'none', scene: (u, s) => S({ kind: 'title' }, u, s) },
  { from: 2.2, to: 4.5, trans: 'push', scene: (u, s) => S({
      kind: 'screen', headline: 'Two bus sites, one assistant', sub: 'Real pages. Live results.', chip: 'GSRTC', pills: 'gsrtc',
      img: at(gsrtc, 1000).file, crop: crop([{ x: 40, y: 0, w: 1200 }, { x: 60, y: 300, w: 700 }], u, [0, 1]) }, u, s) },
  { from: 4.5, to: 6.8, trans: 'flash', scene: (u, s) => S({
      kind: 'screen', headline: 'Two bus sites, one assistant', sub: 'Real pages. Live results.', chip: 'Tanna Travels', pills: 'tanna',
      img: raw(tanna, 3600, 5400, u).file, crop: crop([{ x: 0, y: 168, w: 900 }, { x: 0, y: 190, w: 820 }], u, [0, 1]) }, u, s) },
  { from: 6.8, to: 11.8, trans: 'swipe', scene: (u, s) => S({
      kind: 'screen', headline: 'Tell it where you are going', sub: 'The AI types the stations and date for you', chip: 'GSRTC · live', step: 1,
      detail: ['Ahmedabad Gita Mandir  →  Rajkot Busport', `${prettyDate}  ·  1 passenger`],
      img: raw(gsrtc, 1000, 6000, u).file,
      crop: crop([{ x: 60, y: 300, w: 700 }, { x: 60, y: 300, w: 700 }, { x: 40, y: 70, w: 1000 }], u, [0, 0.8, 1]) }, u, s) },
  { from: 11.8, to: 15.8, trans: 'push', scene: (u, s) => S({
      kind: 'screen', headline: 'It finds your bus and seat', sub: 'Live seat map, picked automatically', chip: 'GSRTC · live', step: 2,
      detail: [`${meta.time}  ·  Seat ${meta.seat}`, `Fare Rs.${meta.fare}  ·  boarding and drop chosen`],
      img: raw(gsrtc, 6000, 9300, u).file,
      crop: crop([{ x: 40, y: 70, w: 1000 }, { x: 40, y: 70, w: 1000 }, { x: 300, y: 264, w: 760 }], u, [0, 0.55, 1]) }, u, s) },
  { from: 15.8, to: 21.0, trans: 'flash', scene: (u, s) => S({
      kind: 'screen', headline: 'It fills in the details', sub: 'Name, age, email and mobile: no typing for you', chip: 'GSRTC · live', step: 3,
      detail: ['✓ Name   ✓ Age   ✓ Gender', '✓ Email   ✓ Mobile (hidden here)'],
      img: raw(gsrtc, 9300, payStart - 100, u).file, mask: raw(gsrtc, 9300, payStart - 100, u).t >= fillAt,
      crop: crop([{ x: 300, y: 264, w: 760 }, { x: 300, y: 264, w: 760 }], u, [0, 1]) }, u, s) },
  { from: 21.0, to: 26.0, trans: 'swipe', scene: (u, s) => S({
      kind: 'screen', headline: 'Then it stops. You pay.', sub: 'GSRTC\'s own payment page', chip: 'GSRTC · live', step: 4,
      detail: [`Total Rs.${total}`, 'Seat held for 15 minutes'],
      img: raw(gsrtc, payStart - 100, 15200, u).file, mask: raw(gsrtc, payStart - 100, 15200, u).t < T('gsrtc_proceed_to_payment:end') - 300,
      crop: crop([{ x: 300, y: 264, w: 760 }, { x: 300, y: 264, w: 760 }, { x: 60, y: 24, w: 1160 }], u, [0, 0.3, 0.55]) }, u, s) },
  { from: 26.0, to: 30.0, trans: 'push', scene: (u, s) => S({ kind: 'outro' }, u, s) },
];

const mkScene = (frame: number): { a: Scene; b?: Scene; trans?: { type: Seg['trans']; p: number } } => {
  const t = frame / FPS;
  let i = segs.findIndex(g => t >= g.from && t < g.to); if (i < 0) i = segs.length - 1;
  const g = segs[i]!, u = clamp((t - g.from) / (g.to - g.from)), a = g.scene(u, t - g.from);
  const k = frame - Math.round(g.from * FPS);
  if (i > 0 && g.trans !== 'none' && k < TRANS) {
    const prev = segs[i - 1]!;
    return { a: prev.scene(1, prev.to - prev.from), b: a, trans: { type: g.trans, p: (k + 1) / (TRANS + 1) } };
  }
  return { a };
};

// ------------------------------------------------------------------------------------------------ the page that draws one frame
const PAGE = `<!doctype html><meta charset=utf-8><style>
*{box-sizing:border-box;margin:0}html,body{width:${W}px;height:${H}px;overflow:hidden;background:#0b1220;font-family:system-ui,-apple-system,"SF Pro Display","Segoe UI",sans-serif;color:#fff}
.layer{position:absolute;inset:0;overflow:hidden;background:radial-gradient(1400px 1100px at 15% 0%,#1d4f91 0%,#0f2747 45%,#0a1222 100%)}
.pill{position:absolute;left:60px;top:150px;font-weight:800;font-size:26px;letter-spacing:2px;background:#38bdf8;color:#0b1220;padding:8px 22px;border-radius:99px}
.hd{position:absolute;left:60px;top:215px;width:960px}h1{font-size:74px;line-height:1.05;font-weight:850;letter-spacing:-1.5px}
.sub{font-size:38px;color:#93c5fd;font-weight:500;margin-top:16px}.hd .sub{position:static}
.card{position:absolute;left:40px;top:560px;width:1000px;height:600px;border-radius:40px;overflow:hidden;background:#fff;box-shadow:0 30px 80px rgba(0,0,0,.55);border:3px solid rgba(255,255,255,.18)}
.wrap{position:absolute;left:0;top:0;transform-origin:0 0;width:1280px;height:720px}.wrap img{position:absolute;left:0;top:0;width:1280px;height:720px}
.mask{position:absolute;background:#fff;color:#444;font:15px/22px system-ui;padding-left:6px;letter-spacing:1px;border:1px solid #bbb;border-radius:2px}
.chip{position:absolute;right:70px;top:1085px;background:rgba(11,18,32,.92);color:#fff;font-weight:700;font-size:28px;padding:10px 24px;border-radius:99px;display:flex;gap:12px;align-items:center}
.chip i{width:14px;height:14px;border-radius:50%;background:#22c55e;display:inline-block}
.pills{position:absolute;left:60px;top:1240px;display:flex;gap:20px}.pills b{font-size:44px;padding:22px 44px;border-radius:99px;background:rgba(255,255,255,.08);color:#94a3b8;font-weight:700}.pills b.on{background:#fff;color:#0b1220}
.steps{position:absolute;left:60px;top:1200px;width:960px}
.row{display:flex;align-items:flex-start;gap:26px;min-height:92px;font-size:42px;font-weight:700;color:#64748b}.row .tx{padding-top:8px}
.row .n{width:64px;height:64px;border-radius:50%;border:4px solid #334155;display:flex;align-items:center;justify-content:center;font-size:32px;flex:none}
.row.done{color:#86efac}.row.done .n{background:#22c55e;border-color:#22c55e;color:#0b1220}
.row.on{color:#fff}.row.on .n{background:#38bdf8;border-color:#38bdf8;color:#0b1220}
.det{font-size:33px;color:#bae6fd;line-height:1.35;font-weight:500;margin:4px 0 14px}
.foot{position:absolute;left:60px;right:60px;top:1730px;font-size:25px;color:#64748b;line-height:1.35}
.t1{position:absolute;left:60px;right:60px;top:560px;font-size:104px;line-height:1.02;font-weight:900;letter-spacing:-3px}
.t1 span{display:block}.grad{background:linear-gradient(90deg,#38bdf8,#a78bfa);-webkit-background-clip:text;color:transparent}
.o1{position:absolute;left:60px;right:60px;top:520px;font-size:110px;line-height:1;font-weight:900;letter-spacing:-3px}
.o2{position:absolute;left:60px;right:60px;top:760px;font-size:44px;line-height:1.45;color:#bae6fd}.o2 div{margin:10px 0}
.o3{position:absolute;left:60px;top:1130px;font-size:34px;color:#e2e8f0;font-weight:700;background:rgba(255,255,255,.1);padding:18px 30px;border-radius:20px}
.flash{position:absolute;inset:0;background:#fff;opacity:0;pointer-events:none;z-index:9}
</style><div id=A class=layer></div><div id=B class=layer></div><div id=F class=flash></div>
<script>
const clamp=k=>Math.max(0,Math.min(1,k)),eo=k=>1-Math.pow(1-k,3);
const STEPS=${JSON.stringify(STEP_LABELS)};
const reveal=(s,d)=>{const p=eo(clamp((s-d)/0.45));return 'opacity:'+p+';transform:translateY('+((1-p)*46)+'px)'};
function html(s){
  if(s.kind==='title') return '<div class=pill>AI BUS BOOKING</div><div class=t1><span style="'+reveal(s.secs,0.05)+'">Book your bus on</span><span class=grad style="'+reveal(s.secs,0.45)+'">GSRTC or Tanna</span><span style="'+reveal(s.secs,0.85)+'">using AI</span></div><div class=sub style="top:1000px;'+reveal(s.secs,1.3)+'">Search, seats and passenger details are filled in for you.</div>';
  if(s.kind==='outro') return '<div class=pill>OPEN SOURCE</div><div class=o1><div style="'+reveal(s.secs,0.05)+'">You pay.</div><div class=grad style="'+reveal(s.secs,0.35)+'">Always.</div></div><div class=o2><div style="'+reveal(s.secs,0.8)+'">✓ Never types card or UPI details</div><div style="'+reveal(s.secs,1.1)+'">✓ Stops at the payment page</div><div style="'+reveal(s.secs,1.4)+'">✓ Works with GSRTC and Tanna</div></div><div class=o3 style="'+reveal(s.secs,1.9)+'">github.com/yunuspatel/bus-booking-ai-plugin</div><div class=foot>Independent open-source project, not affiliated with GSRTC or Tanna Travels. You are responsible for following each site\\'s terms.</div>';
  const c=s.crop,k=1000/c.w;
  let h='<div class=pill>AI BUS BOOKING</div><div class=hd><h1>'+s.headline+'</h1><div class=sub>'+s.sub+'</div></div>';
  h+='<div class=card><div class=wrap style="transform:scale('+k+') translate('+(-c.x)+'px,'+(-c.y)+'px)"><img src="file://'+s.img+'">'+(s.mask?'<div class=mask style="left:810px;top:482px;width:242px;height:20px;line-height:20px">••••••••••</div>':'')+'</div></div>';
  h+='<div class=chip><i></i>'+s.chip+'</div>';
  if(s.pills) h+='<div class=pills><b class="'+(s.pills==='gsrtc'?'on':'')+'">GSRTC</b><b class="'+(s.pills==='tanna'?'on':'')+'">Tanna Travels</b></div>';
  if(s.step){ h+='<div class=steps>'; STEPS.forEach((t,i)=>{const n=i+1,cl=n<s.step?'done':n===s.step?'on':'';h+='<div class="row '+cl+'"><div class=n>'+(n<s.step?'✓':n)+'</div><div class=tx>'+t+(n===s.step?'<div class=det style="'+reveal(s.secs,0.25)+'">'+s.detail.map(x=>'<div>'+x+'</div>').join('')+'</div>':'')+'</div></div>'});h+='</div>'; }
  h+='<div class=foot>Independent project, not affiliated with GSRTC or Tanna. Real footage, sped up. Payment is always done by you.</div>';
  return h;
}
async function build(el,s){el.innerHTML=html(s);await Promise.all([...el.querySelectorAll('img')].map(i=>i.decode().catch(()=>{})));}
window.draw=async(spec)=>{
  const A=document.getElementById('A'),B=document.getElementById('B'),F=document.getElementById('F');
  A.style.cssText='';B.style.cssText='display:none';F.style.opacity=0;
  await build(A,spec.a);
  if(!spec.b)return;
  await build(B,spec.b);B.style.display='block';
  const p=eo(spec.trans.p),ty=spec.trans.type;
  if(ty==='push'){A.style.transform='translateX('+(-p*${W})+'px)';B.style.transform='translateX('+((1-p)*${W})+'px)'}
  else if(ty==='swipe'){A.style.transform='translateY('+(-p*${H})+'px)';B.style.transform='translateY('+((1-p)*${H})+'px)'}
  else {const q=spec.trans.p;if(q<0.5){A.style.transform='scale('+(1+q*0.5)+')';B.style.display='none';F.style.opacity=q*2}else{B.style.transform='scale('+(1.25-(q-0.5)*0.5)+')';A.style.display='none';F.style.opacity=(1-q)*2}}
};
</script>`;

// ------------------------------------------------------------------------------------------------ render
mkdirSync(WORK, { recursive: true });
const framesDir = join(WORK, `frames-${Date.now()}`); mkdirSync(framesDir);
writeFileSync(join(WORK, 'composer.html'), PAGE);
const browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
await page.goto('file://' + join(WORK, 'composer.html'));
const N = FPS * SECONDS;
console.log(`rendering ${N} frames to ${framesDir}`);
const t0 = Date.now();
for (let f = 0; f < N; f++) {
  await page.evaluate(spec => (window as unknown as { draw: (s: unknown) => Promise<void> }).draw(spec), mkScene(f));
  await page.screenshot({ path: join(framesDir, `${String(f).padStart(4, '0')}.jpg`), type: 'jpeg', quality: 90 });
  if (f % 60 === 0) console.log(`  ${f}/${N}`);
}
await browser.close();
console.log(`frames done in ${((Date.now() - t0) / 1000).toFixed(0)} s; encoding H.264`);
const enc = spawnSync('swift', [join(here, 'jpegs-to-mp4.swift'), framesDir, OUT, String(FPS)], { stdio: 'inherit' });
if (enc.status !== 0) { console.error('encoding failed (needs macOS with the Swift toolchain)'); process.exit(1); }
console.log(`reel: ${OUT}`);
process.exit(0);
