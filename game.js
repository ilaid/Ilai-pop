/* ======================================================================
   ברח לסאונה! – 3D runner mini game for the sauna sign-up page.
   Needs vendor/three.min.js (THREE) and globals from sauna.html:
   rpc, esc, lsGet, lsSet, ADMIN_PIN, toast, errText, ITEMS, figureHTML,
   SESSION, ME, openAuth
   ====================================================================== */
(function(){
"use strict";

/* ---------- Settings (easy to change) ---------- */
const CHASER_NAME = "הרודפת";      // ← שם הדמות שרודפת (בינתיים)
const DURATION    = 120;           // seconds until the sauna door shows up (2 minutes)
const LIVES       = 2;             // two lives (+1 per extra life bought, for one run)
const SWIMS       = [38, 82];      // run-seconds when the starting blocks reach you
const POOL_LEN    = 20;            // metres to swim
const SWIM_TIME   = 7;             // seconds to reach the end (success = bonus life)
const BLOCK_TIMES = [22, 57, 91];  // when she runs into the corridor shouting "עומרייייי"
const BOSS_TIME   = 20;            // last seconds: Ilan shows up throwing flip-flops
const MISSIONS = {
  m_fire40:{t:"לאסוף 40 🔥 בריצה אחת", ok:s=>s.fire>=40},
  m_swim:{t:"לעבור אתגר בריכה", ok:s=>s.swimOK>=1},
  m_soap3:{t:"להתחמק מ-3 סבונים", ok:s=>s.soapDodged>=3},
  m_nohit30:{t:"לרוץ 30 שניות בלי להיפגע", ok:s=>s.bestClean>=30},
  m_flip4:{t:"להתחמק מ-4 כפכפים של אילן", ok:s=>s.flipDodged>=4},
  m_pow2:{t:"לאסוף 2 בונוסים על המסלול", ok:s=>s.pu>=2},
  m_win:{t:"להגיע לסאונה", ok:s=>s.won},
  m_combo:{t:"להגיע לקומבו 10", ok:s=>s.maxCombo>=10},
  m_run90:{t:"לשרוד 90 שניות", ok:s=>s.runTime>=90}
};
const LANE        = 1.5;           // lane spacing (world units)
const HALF        = 2.4;           // corridor half width
const WALL        = 3.5, RIDGE = 4.5;
const SPAWN_Z     = -85;

/* ---------- Styles ---------- */
const css = `
#game{position:fixed;inset:0;z-index:90;background:#cfd3d8;display:none;touch-action:none;user-select:none;-webkit-user-select:none;overscroll-behavior:none}
#game.on{display:block}
#game canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
#game .g-close{position:absolute;top:10px;left:10px;z-index:4;width:42px;height:42px;border-radius:50%;border:3px solid #fff;background:#0008;color:#fff;font-size:20px;font-weight:900;cursor:pointer}
#game .g-screen{position:absolute;inset:0;z-index:5;display:none;align-items:center;justify-content:center;padding:16px;background:#0008;overflow-y:auto}
#game .g-screen.on{display:flex}
#game .g-box{width:100%;max-width:440px;background:var(--cream,#fff7e6);border:4px solid var(--yellow,#ffd21f);border-radius:24px;padding:18px 16px;text-align:center;color:#1b1b1b;box-shadow:0 10px 40px #000a;margin:auto}
#game .g-title{font-weight:900;font-size:clamp(30px,8vw,42px);color:#ffd21f;-webkit-text-stroke:2px #3a2200;paint-order:stroke fill;text-shadow:0 4px 0 #5a3300;line-height:1.1}
#game .g-story{font-weight:600;font-size:16px;margin:10px 0;line-height:1.45}
#game .g-ctrl{display:grid;gap:6px;margin:10px 0;text-align:right;font-weight:700;font-size:15px}
#game .g-ctrl div{background:#fff;border:2px dashed #e2cfa9;border-radius:12px;padding:7px 10px}
#game .g-btn{display:block;width:100%;margin-top:10px;border:none;border-radius:14px;padding:14px;font-family:inherit;font-weight:900;font-size:20px;cursor:pointer;color:#3a2200;background:#ffd21f;box-shadow:0 4px 0 #b07600}
#game .g-btn.alt{background:#fff;border:3px solid #0b1f4d;color:#0b1f4d;box-shadow:none;font-size:16px;padding:10px}
#game .g-score{font-weight:900;font-size:48px;color:#c8161d;line-height:1}
#game .g-sub{font-weight:600;color:#6b5a45}
#game .g-lb{margin-top:14px;text-align:right}
#game .g-lb h4{font-weight:900;font-size:18px;color:#0d2f78;margin-bottom:6px;text-align:center}
#game .g-lb ol{list-style:none;display:grid;gap:4px}
#game .g-lb li{display:flex;align-items:center;gap:8px;background:#fff;border-radius:10px;padding:6px 10px;font-weight:700}
#game .g-lb li.me{background:#effcf3;outline:2px solid #17a34a}
#game .g-lb .r{width:26px;text-align:center}
#game .g-lb .n{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#game .g-lb .s{font-weight:900;color:#c8161d}
#game .g-lb .x{border:none;background:#ffe1e1;color:#c8161d;border-radius:8px;width:26px;height:26px;font-weight:900;cursor:pointer}
#game .g-count{position:absolute;inset:0;z-index:4;display:none;align-items:center;justify-content:center;pointer-events:none;
  font-family:inherit;font-weight:900;font-size:120px;color:#ffd21f;-webkit-text-stroke:4px #3a2200;paint-order:stroke fill}
#game .g-count.on{display:flex}
#game .g-wallet{display:flex;align-items:center;justify-content:center;gap:8px;margin:8px 0;font-weight:900;font-size:18px;color:#8f0e13}
#game .g-shop{max-width:480px}
#game .g-shop h4{font-weight:900;font-size:17px;color:#0d2f78;margin:14px 0 6px;text-align:right}
#game .g-items{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:8px}
#game .g-item{background:#fff;border:2px solid #e2cfa9;border-radius:14px;padding:8px 6px;display:flex;flex-direction:column;align-items:center;gap:4px;font-weight:700;font-size:14px}
#game .g-item.on{border-color:#17a34a;background:#effcf3}
#game .g-item .ie{font-size:28px;line-height:1.1;min-height:32px;display:grid;place-items:center}
#game .g-item .id{font-size:11px;font-weight:500;color:#6b5a45;line-height:1.3}
#game .g-item button{width:100%;border:none;border-radius:10px;padding:7px 4px;font-family:inherit;font-weight:900;font-size:13px;cursor:pointer;background:#ffd21f;color:#3a2200}
#game .g-item button.wear{background:#1546a8;color:#fff}
#game .g-item button.off{background:#eee;color:#555}
#game .g-item button:disabled{opacity:.45;cursor:not-allowed}
#game .g-inv{font-size:12px;font-weight:800;color:#17a34a}
#game .g-preview{display:flex;justify-content:center;padding-top:6px;min-height:150px}
#game .g-av{background:#fff;border:2px solid #e2cfa9;border-radius:14px;padding:8px;text-align:right}
#game .g-av-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:6px 0}
#game .g-av-row > span{font-weight:800;font-size:14px;min-width:70px;color:#0b1f4d}
#game .g-av-row button{border:2px solid #d9c59f;background:#fff;border-radius:999px;font-family:inherit;font-weight:700;font-size:13px;padding:5px 10px;cursor:pointer}
#game .g-av-row button.sw{width:30px;height:30px;padding:0}
#game .g-av-row button.on{border-color:#17a34a;box-shadow:0 0 0 3px #17a34a55}
#game .g-powers{position:absolute;bottom:18px;right:14px;z-index:4;display:none}
#game .g-powers.on{display:block}
#game .g-powers button{width:70px;height:70px;border-radius:50%;border:4px solid #fff;background:#ff6fb1;font-size:30px;cursor:pointer;box-shadow:0 4px 0 #a3366c;position:relative}
#game .g-powers b{position:absolute;top:-6px;left:-6px;background:#0b1f4d;color:#fff;border-radius:50%;width:26px;height:26px;font-size:14px;display:grid;place-items:center;font-family:Rubik,sans-serif}
#game .g-earn{margin-top:8px;font-weight:900;color:#17a34a}
#game .g-act{display:flex;gap:8px}
#game .g-act .g-btn{flex:1}
#game .g-mini{border:none;border-radius:999px;background:#0b1f4d;color:#fff;font-family:inherit;font-weight:800;font-size:14px;padding:6px 12px;cursor:pointer}
#game .g-hud{position:absolute;inset:0;z-index:3;pointer-events:none;display:none;font-family:Rubik,sans-serif}
#game .g-hud.on{display:block}
#game .g-prog{position:absolute;top:12px;left:112px;right:12px;height:36px;border-radius:18px;background:rgba(11,31,77,.85);display:flex;align-items:center;gap:8px;padding:0 10px;color:#fff;font-weight:800;font-size:13px;direction:ltr}
#game .g-bar{position:relative;flex:1;height:10px;border-radius:5px;background:#ffffff33}
#game .g-bar i{position:absolute;top:0;bottom:0;left:0;width:0;border-radius:5px;background:#ffd21f}
#game .g-bar b{position:absolute;top:50%;transform:translate(-50%,-50%);font-size:18px;left:0}
#game .g-row{position:absolute;top:56px;left:12px;right:12px;display:flex;justify-content:space-between;align-items:center;direction:ltr}
#game .g-fire{font-weight:900;font-size:22px;color:#fff;-webkit-text-stroke:3px #0b1f4d;paint-order:stroke fill}
#game .g-hearts{font-size:22px}
#game .g-msg{position:absolute;top:22%;left:0;right:0;text-align:center;font-weight:900;font-size:clamp(22px,7vw,42px);color:#ffd21f;-webkit-text-stroke:5px #3a2200;paint-order:stroke fill;padding:0 12px;opacity:0;transition:opacity .2s}
#game .g-msg.on{opacity:1}
#game .g-swim{position:absolute;left:0;right:0;bottom:4%;z-index:3;display:none;text-align:center;pointer-events:none}
#game .g-swim.on{display:block}
#game .g-swim-t{font-weight:900;font-size:clamp(20px,6.2vw,38px);padding:0 10px;color:#fff;-webkit-text-stroke:5px #0a4d8c;paint-order:stroke fill;animation:gpulse .35s infinite alternate}
@keyframes gpulse{to{transform:scale(1.08)}}
#game .g-air{margin:10px auto 0;width:min(80%,360px);height:22px;border-radius:12px;background:#0b1f4daa;border:3px solid #fff;overflow:hidden;direction:ltr}
#game .g-air i{display:block;height:100%;width:0;background:linear-gradient(90deg,#1aa3ff,#7fe0ff);transition:width .1s}
#game .g-swim-n{margin-top:6px;font-weight:900;font-size:18px;color:#fff;-webkit-text-stroke:3px #0a4d8c;paint-order:stroke fill}
#game .g-nogl{color:#c8161d;font-weight:800;margin-top:8px}
#game .g-mute{position:absolute;top:10px;left:60px;z-index:4;width:42px;height:42px;border-radius:50%;border:3px solid #fff;background:#0008;color:#fff;font-size:18px;cursor:pointer}
#game .g-buffs{position:absolute;top:92px;left:12px;display:flex;gap:6px;direction:ltr}
#game .g-buffs span{background:#0b1f4dcc;color:#fff;border-radius:999px;padding:3px 9px;font-weight:900;font-size:15px}
#game .g-combo{position:absolute;top:92px;right:12px;font-weight:900;font-size:20px;color:#ffd21f;-webkit-text-stroke:3px #3a2200;paint-order:stroke fill}
#game .g-mis{margin:8px 0;text-align:right;background:#fff;border:2px solid #e2cfa9;border-radius:14px;padding:8px 10px}
#game .g-mis h4{font-weight:900;font-size:16px;color:#0d2f78;margin-bottom:4px}
#game .g-mis div{font-weight:700;font-size:14px;padding:3px 0}
#game .g-mis .ok{color:#17a34a}
`;
const st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);

/* ---------- DOM ---------- */
const root = document.createElement("div");
root.id = "game";
root.innerHTML = `
  <canvas></canvas>
  <div class="g-hud">
    <div class="g-prog"><span class="g-time">120″</span><div class="g-bar"><i></i><b>🏃</b></div><span>🧖</span></div>
    <div class="g-row"><span class="g-fire">🔥 0</span><span class="g-hearts"></span></div>
    <div class="g-buffs"></div><div class="g-combo"></div>
    <div class="g-msg"></div>
  </div>
  <div class="g-swim"><div class="g-swim-t">👆 תלחץ מהר – תגיע לקצה!</div><div class="g-air"><i></i></div><div class="g-swim-n"></div></div>
  <button class="g-close" aria-label="סגור">✕</button>
  <button class="g-mute" data-a="mute" aria-label="צליל">🔊</button>
  <div class="g-count"></div>
  <div class="g-powers"><button data-a="shampoo" aria-label="לשפוך שמפו">🧴<b>0</b></button></div>
  <div class="g-screen" data-s="start"><div class="g-box">
    <div class="g-title">ברח לסאונה!</div>
    <p class="g-story">נגמר האימון. הסאונה מחכה בסוף המסדרון…<br>
      אבל <b>${esc(CHASER_NAME)}</b> רודפת אחריך עם <b>שמפו ביד אחת ומרכך ביד השנייה</b> 🧴🧴 ורוצה לעשות לך חפיפה!<br>
      יש לך <b>2 חיים</b> ו<b>2 דקות</b>. אחרי שנתקעים – היא מתחילה <b>לירות סבונים</b> 🧼. ובסוף… <b>אילן</b> מחכה בדלת 👑</p>
    <div class="g-ctrl">
      <div>👆 החלקת אצבע למעלה = <b>קפיצה</b> (שלוליות, נחשולים, שלט "רטוב", סבון)</div>
      <div>👇 למטה = <b>החלקה על הרצפה</b> (מתחת לברזנט שנפל)</div>
      <div>👈 👉 ימינה / שמאלה = <b>לזוז מסלול</b></div>
      <div>🏊 <b>אדני זינוק!</b> קופצים לבריכה – <b>לוחצים על המסך הכי מהר שאפשר</b> ושוחים 20 מטר ב-7 שניות. מצליחים? <b>בונוס ❤️ חיים!</b></div>
      <div>🫧🧲💰 <b>בונוסים על המסלול:</b> מגן לפגיעה אחת, מגנט ל-8 שניות, דאבל אש ל-10 שניות</div>
      <div>⚡ <b>קומבו:</b> כל התחמקות מעלה את הקומבו – x2 ו-x3 על האש. נפגעת? מתאפס</div>
      <div>🧼 <b>סבון מהרודפת:</b> רואים עיגול אדום במסלול שלך? לזוז או לקפוץ!</div>
      <div>🙋‍♀️ <b>"עומרייייי!"</b> מישהי רצה באמצע המסדרון ונכנסת למסלול שלך כדי לחסום – לעקוף אותה מהצד ברגע האחרון!</div>
      <div>🩴 <b>זריקת כפכף של אילן!</b> לזוז מסלול או להתכופף 👇</div>
      <div>🔥 תאסוף אש בדרך = נקודות + כסף לחנות 🛒</div>
    </div>
    <div class="g-mis"></div>
    <div class="g-wallet">🔥 בארנק: <span class="wal">…</span></div>
    <div class="g-act">
      <button class="g-btn" data-a="play">יאללה רצים! ▶</button>
      <button class="g-btn alt" data-a="shop" style="margin-top:10px;flex:.7">🧑 דמות וחנות</button>
    </div>
    <div class="g-inv inv-line"></div>
    <div class="g-nogl" style="display:none">הטלפון הזה לא תומך בגרפיקה תלת־ממדית 😢</div>
    <div class="g-lb"><h4>🏆 טבלת השיאים</h4><ol class="lb">טוען…</ol></div>
  </div></div>
  <div class="g-screen" data-s="end"><div class="g-box">
    <div class="g-title end-t"></div>
    <p class="g-story end-p"></p>
    <div class="g-score end-s"></div>
    <div class="g-sub end-d"></div>
    <div class="g-earn end-e"></div>
    <div class="g-earn end-m"></div>
    <button class="g-btn alt g-save-login" data-a="savelogin" style="display:none">🔐 התחבר כדי לשמור את השיא ולקבל את ה-🔥</button>
    <div class="g-lb"><h4>🏆 טבלת השיאים</h4><ol class="lb"></ol></div>
    <div class="g-act">
      <button class="g-btn" data-a="play">עוד סיבוב 🔄</button>
      <button class="g-btn alt" data-a="shop" style="margin-top:10px;flex:.7">🧑 דמות וחנות</button>
    </div>
    <button class="g-btn alt" data-a="close">חזרה להרשמה</button>
  </div></div>
  <div class="g-screen" data-s="shop"><div class="g-box g-shop">
    <div class="g-title">🧑 הדמות שלי</div>
    <div class="g-wallet">🔥 בארנק: <span class="wal">…</span></div>
    <div class="g-preview"></div>
    <p class="g-sub" style="font-size:13px">הדמות שלך רצה במשחק <b>ויושבת על הספסל בהרשמה לסאונה</b></p>
    <h4>🎨 לעצב (חינם)</h4>
    <div class="g-av"></div>
    <h4>⚡ שדרוגים לריצה הבאה</h4>
    <div class="g-items" data-sec="power"></div>
    <h4>🎩 כובעים</h4><div class="g-items" data-sec="hat"></div>
    <h4>🕶️ משקפיים</h4><div class="g-items" data-sec="face"></div>
    <h4>🦆 ביד</h4><div class="g-items" data-sec="hand"></div>
    <h4>🧺 מגבות</h4><div class="g-items" data-sec="towel"></div>
    <button class="g-btn" data-a="play">לרוץ! ▶</button>
    <button class="g-btn alt" data-a="back">חזרה</button>
  </div></div>
  <div class="g-screen" data-s="pause"><div class="g-box">
    <div class="g-title">הפסקה ⏸️</div>
    <p class="g-story">${esc(CHASER_NAME)} מחכה… עם השמפו.</p>
    <button class="g-btn" data-a="resume">ממשיכים ▶</button>
    <button class="g-btn alt" data-a="close">יציאה</button>
  </div></div>`;
document.body.appendChild(root);
const cv = root.querySelector("canvas");
const $ = s => root.querySelector(s);
function screen(name){
  root.querySelectorAll(".g-screen").forEach(e=>e.classList.toggle("on", e.dataset.s===name));
  $(".g-hud").classList.toggle("on", !name);
}
const rnd = (a,b)=> a + Math.random()*(b-a);
const pick = a => a[Math.floor(Math.random()*a.length)];

/* ======================================================================
   3D ENGINE
   ====================================================================== */
let renderer = null, scene, camera, W = 0, H = 0, glOK = true;
const G = {}, M = {};   // shared geometries / materials
let floorTex, wallTex, frames = [], player, chaser, saunaWall, pool, ilan, bubble, dust, blocker;

function canvasTex(w, h, draw, repeatX, repeatY){
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  draw(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c);
  t.anisotropy = 4;
  if(repeatX || repeatY){ t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeatX||1, repeatY||1); }
  return t;
}
const spriteCache = {};
function emojiSprite(e, size){
  if(!spriteCache["e"+e]) spriteCache["e"+e] = canvasTex(128, 128, (g)=>{ g.font = "100px serif"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(e, 64, 70); });
  const s = new THREE.Sprite(new THREE.SpriteMaterial({map:spriteCache["e"+e], transparent:true, depthWrite:false}));
  s.scale.set(size, size, 1); s.userData.shared = true; return s;
}
function textSprite(text, color, stroke, size){
  const key = "t"+text+color+stroke;
  if(!spriteCache[key]) spriteCache[key] = canvasTex(512, 128, (g)=>{
    g.font = "900 64px Rubik, Arial, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle"; g.direction = "rtl";
    g.lineWidth = 12; g.lineJoin = "round"; g.strokeStyle = stroke; g.strokeText(text, 256, 66); g.fillStyle = color; g.fillText(text, 256, 66);
  });
  const s = new THREE.Sprite(new THREE.SpriteMaterial({map:spriteCache[key], transparent:true, depthWrite:false}));
  s.scale.set(size*4, size, 1); s.userData.shared = true; return s;
}
const lam = c => new THREE.MeshLambertMaterial({color:c});
function part(geo, mat, sx, sy, sz, x, y, z){ const m = new THREE.Mesh(geo, mat); m.scale.set(sx, sy, sz); m.position.set(x, y, z); return m; }

function init3D(){
  if(renderer) return true;
  if(typeof THREE === "undefined"){ glOK = false; return false; }
  try{ renderer = new THREE.WebGLRenderer({canvas:cv, antialias:true, powerPreference:"high-performance"}); }
  catch(e){ glOK = false; return false; }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0xeef0f2);
  scene.fog = new THREE.Fog(0xeef0f2, 24, 82);
  camera = new THREE.PerspectiveCamera(62, 1, 0.1, 140);
  scene.add(new THREE.HemisphereLight(0xffffff, 0xb59a70, 0.92));
  const sun = new THREE.DirectionalLight(0xffffff, 0.5); sun.position.set(3, 8, 6); scene.add(sun);

  G.box = new THREE.BoxGeometry(1,1,1);
  G.sph = new THREE.SphereGeometry(1, 18, 14);
  G.cyl = new THREE.CylinderGeometry(1, 1, 1, 14);
  G.cone = new THREE.ConeGeometry(1, 1, 14);
  G.circle = new THREE.CircleGeometry(1, 28);
  G.signPlane = new THREE.PlaneGeometry(0.62, 0.9);
  G.tarpLane = new THREE.PlaneGeometry(1.45, 1.9);
  G.tarpAll = new THREE.PlaneGeometry(HALF*2, 1.9);
  G.strap = new THREE.TorusGeometry(0.12, 0.025, 6, 12, Math.PI);
  M.metal = lam(0xa9adb3); M.light = new THREE.MeshBasicMaterial({color:0xfffbe6});
  M.shadow = new THREE.MeshBasicMaterial({color:0x000000, transparent:true, opacity:0.22, depthWrite:false});
  M.puddle = new THREE.MeshPhongMaterial({color:0x2a8fe0, transparent:true, opacity:0.85, shininess:120, specular:0xffffff});
  M.puddleHi = new THREE.MeshBasicMaterial({color:0xd8f1ff, transparent:true, opacity:0.8});
  M.warn = new THREE.MeshBasicMaterial({color:0xe2262d, transparent:true, opacity:0.5, depthWrite:false});
  M.soap = lam(0xffa6d2); M.foam = lam(0xffffff);
  M.flip = lam(0x1546a8); M.flipStrap = lam(0xffd21f);
  M.wave = new THREE.MeshPhongMaterial({color:0x2a9df4, transparent:true, opacity:0.9, side:THREE.DoubleSide, shininess:90});
  M.block = lam(0xf2f2f2); M.blockTop = lam(0x1546a8); M.poolEdge = lam(0x1d8fe0);
  M.sign = new THREE.MeshLambertMaterial({side:THREE.DoubleSide, map:canvasTex(128, 192, (g,w,h)=>{
    g.fillStyle="#ffd21f"; g.fillRect(0,0,w,h); g.strokeStyle="#111"; g.lineWidth=8;
    g.beginPath(); g.moveTo(64,30); g.lineTo(110,110); g.lineTo(18,110); g.closePath(); g.stroke();
    g.fillStyle="#111"; g.font="900 60px Arial"; g.textAlign="center"; g.fillText("!",64,100);
    g.font="900 22px Rubik, Arial"; g.direction="rtl"; g.fillText("זהירות רטוב",64,160); })});
  M.tarp = new THREE.MeshLambertMaterial({side:THREE.DoubleSide, map:canvasTex(256, 128, (g,cw,ch)=>{
    g.fillStyle="#f5f5f2"; g.fillRect(0,0,cw,ch); g.strokeStyle="#d7d9dc"; g.lineWidth=3;
    for(let i=1;i<8;i++){ g.beginPath(); g.moveTo(i*cw/8,0); g.lineTo(i*cw/8+6,ch); g.stroke(); }
    g.fillStyle="#c8161d"; g.font="900 34px Rubik, Arial"; g.textAlign="center"; g.direction="rtl"; g.fillText("⬇ להחליק", cw/2, ch*0.7); })});

  buildCorridor();
  player = makeHuman(false); player.root.scale.setScalar(0.8); scene.add(player.root);
  chaser = makeHuman(true);  chaser.root.scale.setScalar(0.8); scene.add(chaser.root);
  ilan = makeHuman(false); ilan.root.scale.setScalar(1.05);
  applyLook(ilan, {hat:"hat_crown", avatar:{skin:"s2", hair:"short", hairc:"black", suit:"red"}});
  const it = textSprite("👑 אילן", "#ffd21f", "#000000", 0.4); it.position.set(0, 2.5, 0); ilan.root.add(it);
  ilan.root.visible = false; scene.add(ilan.root);
  blocker = makeBlocker(); blocker.root.visible = false; scene.add(blocker.root);
  // bubble shield around the player
  bubble = new THREE.Mesh(G.sph, new THREE.MeshPhongMaterial({color:0x9fe3ff, transparent:true, opacity:0.28, shininess:120, depthWrite:false}));
  bubble.scale.set(0.75, 1.0, 0.75); bubble.position.y = 0.8; bubble.visible = false; player.root.add(bubble);
  dust = emojiSprite("💨", 0.7); dust.visible = false; scene.add(dust);
  buildSaunaWall();
  buildPool();
  return true;
}
function resize3D(){
  if(!renderer) return;
  W = root.clientWidth; H = root.clientHeight;
  renderer.setSize(W, H, false);
  camera.aspect = W / H;
  camera.fov = W / H < 0.75 ? 68 : 56;
  camera.updateProjectionMatrix();
}

/* ---------- Corridor ---------- */
const TILE = ["#dcbc84","#cfa96f","#a98470","#e7d1a2","#8f6c5c","#d6b47c","#c49a6a"];
const TILE_ROWS = 16, TILE_SIZE = 0.96;
function buildCorridor(){
  const len = 150, zc = -len/2 + 15;
  floorTex = canvasTex(320, 1024, (g, w, h)=>{
    const cw = w/5, ch = h/TILE_ROWS;
    for(let r=0;r<TILE_ROWS;r++) for(let c=0;c<5;c++){
      g.fillStyle = TILE[(r*7 + c*3 + ((r*c)%5)) % TILE.length]; g.fillRect(c*cw, r*ch, cw, ch);
      g.fillStyle = "rgba(255,255,255,.08)"; g.fillRect(c*cw+4, r*ch+4, cw-8, 6);
    }
    g.strokeStyle = "rgba(70,50,30,.45)"; g.lineWidth = 3;
    for(let c=0;c<=5;c++){ g.beginPath(); g.moveTo(c*cw,0); g.lineTo(c*cw,h); g.stroke(); }
    for(let r=0;r<=TILE_ROWS;r++){ g.beginPath(); g.moveTo(0,r*ch); g.lineTo(w,r*ch); g.stroke(); }
  }, 1, len/(TILE_ROWS*TILE_SIZE));
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(HALF*2, len), new THREE.MeshLambertMaterial({map:floorTex}));
  floor.rotation.x = -Math.PI/2; floor.position.set(0, 0, zc); scene.add(floor);

  wallTex = canvasTex(512, 256, (g, w, h)=>{
    const gr = g.createLinearGradient(0,0,0,h); gr.addColorStop(0,"#ffffff"); gr.addColorStop(1,"#e2e3e5"); g.fillStyle = gr; g.fillRect(0,0,w,h);
    for(let i=0;i<10;i++){ const x = i*w/10 + Math.random()*20; const fg = g.createLinearGradient(x,0,x+40,0);
      fg.addColorStop(0,"rgba(0,0,0,0)"); fg.addColorStop(.5,"rgba(0,0,0,.08)"); fg.addColorStop(1,"rgba(0,0,0,0)"); g.fillStyle = fg; g.fillRect(x,0,40,h); }
    g.fillStyle = "rgba(0,0,0,.08)"; g.fillRect(0, h*0.08, w, 3);
  }, len/6, 1);
  const wallMat = new THREE.MeshLambertMaterial({map:wallTex});
  const slope = Math.hypot(HALF, RIDGE-WALL), ang = Math.atan2(RIDGE-WALL, HALF);
  for(const sx of [-1, 1]){
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(len, WALL), wallMat);
    wall.rotation.y = sx < 0 ? Math.PI/2 : -Math.PI/2;
    wall.position.set(sx*HALF, WALL/2, zc); scene.add(wall);
    const rg = new THREE.Group(); rg.position.set(sx*HALF/2, (WALL+RIDGE)/2, zc); rg.rotation.z = -sx*ang;
    const roof = new THREE.Mesh(new THREE.PlaneGeometry(slope, len), new THREE.MeshLambertMaterial({color:sx<0?0xe6e8eb:0xd9dce0, side:THREE.DoubleSide}));
    roof.rotation.x = -Math.PI/2; rg.add(roof); scene.add(rg);
  }
  const cable = part(G.box, lam(0xb8343a), 0.04, 0.04, len, HALF-0.06, WALL-0.08, zc); scene.add(cable);
  const raftLen = slope;
  for(let i=0;i<34;i++){
    const f = new THREE.Group();
    for(const sx of [-1,1]){
      f.add(part(G.box, M.metal, 0.09, WALL, 0.09, sx*(HALF-0.05), WALL/2, 0));
      const raft = part(G.box, M.metal, raftLen, 0.09, 0.09, sx*HALF/2, (WALL+RIDGE)/2, 0); raft.rotation.z = -sx*ang; f.add(raft);
      if(i % 2 === 0){
        const bl = Math.hypot(WALL, 3);
        const br = part(G.box, M.metal, 0.06, bl, 0.06, sx*(HALF-0.08), WALL/2, -1.5); br.rotation.x = Math.atan2(3, WALL); f.add(br);
      }
    }
    if(i % 2 === 1) f.add(part(G.box, M.light, 0.16, 0.05, 1.0, 0, RIDGE-0.08, -1.5));
    f.position.z = 8 - i*3;
    frames.push(f); scene.add(f);
  }
}
function buildSaunaWall(){
  saunaWall = new THREE.Group();
  const wood = canvasTex(256, 256, (g,w,h)=>{ g.fillStyle="#8a5a2b"; g.fillRect(0,0,w,h); g.strokeStyle="#6e4419"; g.lineWidth=4;
    for(let y=0;y<h;y+=24){ g.beginPath(); g.moveTo(0,y); g.lineTo(w,y); g.stroke(); } }, 3, 2);
  saunaWall.add(part(G.box, new THREE.MeshLambertMaterial({map:wood}), HALF*2, RIDGE, 0.3, 0, RIDGE/2, 0));
  saunaWall.add(part(G.box, lam(0x5e3a17), 1.1, 2.1, 0.1, 0, 1.05, 0.18));
  saunaWall.add(part(G.box, new THREE.MeshBasicMaterial({color:0xffcf7a}), 0.6, 0.45, 0.05, 0, 1.55, 0.25));
  const sign = textSprite("🔥 סאונה 🔥", "#ffd21f", "#0b1f4d", 0.55); sign.position.set(0, 2.6, 0.4); saunaWall.add(sign);
  saunaWall.visible = false; scene.add(saunaWall);
}
function buildPool(){
  pool = new THREE.Group();
  const L = POOL_LEN + 12;
  // pool seen from above: light-blue tiles, dark lane stripes, caustics
  const tex = canvasTex(512, 512, (g,w,h)=>{
    g.fillStyle = "#4fb8e6"; g.fillRect(0,0,w,h);
    g.strokeStyle = "rgba(255,255,255,.35)"; g.lineWidth = 2;
    for(let i=0;i<=16;i++){ g.beginPath(); g.moveTo(i*w/16,0); g.lineTo(i*w/16,h); g.stroke(); g.beginPath(); g.moveTo(0,i*h/16); g.lineTo(w,i*h/16); g.stroke(); }
    g.fillStyle = "#123a6b";
    for(const u of [0.1875, 0.5, 0.8125]) g.fillRect(u*w - 14, 0, 28, h);
    for(let i=0;i<70;i++){ g.strokeStyle = `rgba(255,255,255,${0.12+Math.random()*0.22})`; g.lineWidth = 2+Math.random()*3;
      const x = Math.random()*w, y = Math.random()*h; g.beginPath(); g.moveTo(x,y); g.bezierCurveTo(x+20,y-10,x+40,y+10,x+60,y); g.stroke(); }
  }, 1, L/8);
  const water = new THREE.Mesh(new THREE.PlaneGeometry(HALF*2, L), new THREE.MeshPhongMaterial({map:tex, shininess:140, specular:0xffffff}));
  water.rotation.x = -Math.PI/2; water.position.set(0, 0.03, -L/2); pool.add(water);
  const spark = canvasTex(256, 256, (g,w,h)=>{ for(let i=0;i<90;i++){ g.fillStyle = `rgba(255,255,255,${0.3+Math.random()*0.6})`; g.beginPath(); g.arc(Math.random()*w, Math.random()*h, 1+Math.random()*2.5, 0, 7); g.fill(); } }, 2, L/6);
  const sp = new THREE.Mesh(new THREE.PlaneGeometry(HALF*2, L), new THREE.MeshBasicMaterial({map:spark, transparent:true, opacity:0.55, blending:THREE.AdditiveBlending, depthWrite:false}));
  sp.rotation.x = -Math.PI/2; sp.position.set(0, 0.05, -L/2); pool.add(sp);
  pool.userData.spark = spark;
  // white tiled deck + blue edge line where you dive in
  pool.add(part(G.box, lam(0xf4f4f0), HALF*2, 0.06, 1.4, 0, 0.0, 0.7));
  pool.add(part(G.box, lam(0x7fb8e0), HALF*2, 0.07, 0.18, 0, 0.01, 0.05));
  // lane ropes (red & white floats) – one instanced mesh
  const per = Math.floor(L/0.42), ropes = [-LANE/2, LANE/2];
  const beads = new THREE.InstancedMesh(G.sph, new THREE.MeshLambertMaterial({color:0xffffff}), per*ropes.length);
  const mtx = new THREE.Matrix4(), col = new THREE.Color();
  let n = 0;
  for(const x of ropes) for(let i=0;i<per;i++){
    mtx.makeScale(0.09, 0.07, 0.17); mtx.setPosition(x, 0.08, -i*0.42);
    beads.setMatrixAt(n, mtx); beads.setColorAt(n, col.setHex(i % 10 < 7 ? 0xe2264a : 0xffffff)); n++;
  }
  pool.add(beads);
  // pennant flags across the hall
  const flagM = new THREE.MeshBasicMaterial({color:0x111111, side:THREE.DoubleSide}), flagG = new THREE.CircleGeometry(0.2, 3);
  for(let z=-5; z>-L; z-=12){
    pool.add(part(G.box, lam(0xdddddd), HALF*2, 0.015, 0.015, 0, 2.75, z));
    for(let i=0;i<9;i++){ const f = new THREE.Mesh(flagG, flagM); f.rotation.z = -Math.PI/2; f.position.set(-HALF + 0.3 + i*0.52, 2.6, z); pool.add(f); }
  }
  // finish wall
  const fin = new THREE.Group(); fin.position.z = -POOL_LEN - 0.4;
  fin.add(part(G.box, lam(0xf4f4f0), HALF*2, 1.0, 0.3, 0, 0.1, 0));
  fin.add(part(G.box, lam(0xffd21f), HALF*2 - 0.4, 0.4, 0.05, 0, 0.25, 0.17));
  const ft = textSprite("🏁 סיום 🏁", "#ffffff", "#0a4d8c", 0.55); ft.position.set(0, 1.4, 0); fin.add(ft);
  pool.add(fin);
  // splashes
  pool.userData.splash = [];
  for(let i=0;i<6;i++){ const s = emojiSprite("💦", 0.5); s.visible = false; scene.add(s); pool.userData.splash.push({s, t:0}); }
  pool.visible = false; scene.add(pool);
}

/* ---------- The "עומרייייי" girl: long wet blond hair, big black jacket, white turtleneck, grey jeans, barefoot ---------- */
function makeBlocker(){
  const H = makeHuman(false);
  H.mats.skin.color.setHex(0xf6d2b4);
  H.mats.suit.color.setHex(0x151515);
  const jacket = lam(0x141414), jeans = lam(0x4a4f57);
  for(const leg of H.legs){ leg.children[0].material = jeans; leg.children[0].scale.set(0.1, 0.8, 0.1); leg.children[1].material = H.mats.skin; leg.children[1].scale.set(0.11, 0.05, 0.24); }
  for(const arm of H.arms){ arm.children[0].material = jacket; arm.children[0].scale.set(0.09, 0.6, 0.09); }
  const torso = H.body.children.find(c=>c.isMesh && Math.abs(c.position.y - 1.25) < 0.01);
  if(torso){ torso.material = jacket; torso.scale.set(0.3, 0.62, 0.23); }
  H.body.add(part(G.cyl, jacket, 0.31, 0.32, 0.25, 0, 0.92, 0));          // oversized jacket hem
  H.body.add(part(G.cyl, lam(0xf2f2f0), 0.1, 0.16, 0.1, 0, 1.6, 0));     // white turtleneck
  H.body.add(part(G.box, lam(0xffffff), 0.06, 0.06, 0.01, 0.13, 1.42, -0.235)); // little logo
  H.mats.hair = new THREE.MeshPhongMaterial({color:0xd4b25e, shininess:70, specular:0x886633}); // wet hair shine
  setHair(H, "long", 0xd4b25e);
  const m = H.mats.hair;
  H.hairG.add(part(G.box, m, 0.42, 0.85, 0.1, 0, -0.38, 0.13));
  for(const sx of [-1,1]) H.hairG.add(part(G.box, m, 0.08, 0.6, 0.14, sx*0.19, -0.28, -0.03));
  // face (front = -z)
  for(const sx of [-1,1]) H.head.add(part(G.sph, lam(0x2b2b2b), 0.025, 0.03, 0.02, sx*0.07, 0.03, -0.19));
  H.mouth = part(G.sph, lam(0x8b2b2b), 0.05, 0.03, 0.02, 0, -0.08, -0.19); H.head.add(H.mouth);
  H.shout = textSprite("עומרייייי!", "#ffffff", "#c8161d", 0.7); H.shout.position.set(0, 2.85, 0); H.root.add(H.shout);
  H.root.scale.setScalar(0.8);
  return H;
}

/* ---------- Characters ---------- */
const SKIN  = {s1:0xf6d2b4, s2:0xe9b38a, s3:0xc98e62, s4:0x8d5a3a, s5:0x5a3825};
const HAIRC = {black:0x1e1a17, brown:0x5a3519, blond:0xe6c25c, red:0xc4501f, pink:0xff6fb1, blue:0x2a6be0};
const SUIT  = {blue:0x1546a8, red:0xe2262d, green:0x17a34a, black:0x222222, yellow:0xffd21f, purple:0x7c3aed};
const TOWEL = {towel_red:0xe2262d, towel_pink:0xff6fb1, towel_black:0x222222, towel_gold:0xf5c518};

function makeHuman(isChaser){
  const H = {root:new THREE.Group(), body:new THREE.Group()};
  H.root.add(H.body);
  const skin = lam(isChaser ? SKIN.s3 : SKIN.s2), suit = lam(SUIT.blue), hairM = lam(HAIRC.brown);
  H.mats = {skin, suit, hair:hairM};
  H.legs = [-1,1].map(sx=>{
    const p = new THREE.Group(); p.position.set(sx*0.13, 0.86, 0);
    p.add(part(G.cyl, skin, 0.085, 0.8, 0.085, 0, -0.4, 0));
    p.add(part(G.box, lam(isChaser ? 0xff6fb1 : 0x1546a8), 0.14, 0.05, 0.3, 0, -0.82, -0.04));
    H.body.add(p); return p;
  });
  if(isChaser){
    H.body.add(part(G.cone, lam(0xc026d3), 0.4, 0.75, 0.4, 0, 0.95, 0));
  } else {
    H.body.add(part(G.cyl, suit, 0.22, 0.26, 0.2, 0, 0.88, 0));
  }
  H.towel = part(G.cyl, lam(0xffffff), 0.245, 0.2, 0.225, 0, 0.84, 0); H.towel.visible = false; H.body.add(H.towel);
  H.body.add(part(G.cyl, isChaser ? lam(0xc026d3) : skin, 0.22, 0.56, 0.17, 0, 1.25, 0));
  H.arms = [-1,1].map(sx=>{
    const p = new THREE.Group(); p.position.set(sx*0.28, 1.48, 0);
    p.add(part(G.cyl, skin, 0.06, 0.58, 0.06, 0, -0.29, 0));
    p.add(part(G.sph, skin, 0.075, 0.075, 0.075, 0, -0.6, 0));
    H.body.add(p); return p;
  });
  H.head = new THREE.Group(); H.head.position.y = 1.78; H.body.add(H.head);
  H.head.add(part(G.sph, skin, 0.2, 0.21, 0.2, 0, 0, 0));
  H.hairG = new THREE.Group(); H.head.add(H.hairG);
  H.hatG = new THREE.Group(); H.head.add(H.hatG);
  H.faceG = new THREE.Group(); H.head.add(H.faceG);
  H.handG = new THREE.Group(); H.handG.position.set(0, -0.72, 0); H.arms[1].add(H.handG);
  H.shadow = new THREE.Mesh(G.circle, M.shadow); H.shadow.rotation.x = -Math.PI/2; H.shadow.position.y = 0.02; H.shadow.scale.set(0.42, 0.42, 1);
  H.root.add(H.shadow);
  if(isChaser){
    setHair(H, "long", 0x6b3a1f);
    H.hatG.add(part(G.sph, lam(0xffe14d), 0.228, 0.16, 0.228, 0, 0.07, 0));
    for(let i=0;i<8;i++){ const a = i/8*Math.PI*2; H.hatG.add(part(G.sph, M.foam, 0.035, 0.035, 0.035, Math.cos(a)*0.215, 0.03, Math.sin(a)*0.215)); }
    H.arms[1].add(part(G.cyl, lam(0x1aa3ff), 0.075, 0.28, 0.075, 0, -0.78, 0));   // shampoo
    H.arms[0].add(part(G.cyl, lam(0xff6fb1), 0.075, 0.28, 0.075, 0, -0.78, 0));   // conditioner
    const tag = textSprite(CHASER_NAME, "#ffffff", "#000000", 0.32); tag.position.set(0, 2.4, 0); H.root.add(tag);
  }
  return H;
}
function setHair(H, style, color){
  while(H.hairG.children.length){ const c = H.hairG.children.pop(); if(c.geometry && !Object.values(G).includes(c.geometry)) c.geometry.dispose(); }
  if(style === "bald") return;
  const m = H.mats.hair; m.color.setHex(color);
  H.hairG.add(new THREE.Mesh(new THREE.SphereGeometry(0.215, 16, 10, 0, Math.PI*2, 0, Math.PI*0.55), m));
  if(style === "long"){ H.hairG.add(part(G.box, m, 0.38, 0.5, 0.1, 0, -0.2, 0.14)); }
  if(style === "pony"){ H.hairG.add(part(G.sph, m, 0.09, 0.09, 0.09, 0, 0.05, 0.22)); H.hairG.add(part(G.cyl, m, 0.05, 0.3, 0.05, 0, -0.12, 0.26)); }
  if(style === "curly"){ for(let i=0;i<12;i++){ const a = i/12*Math.PI*2; H.hairG.add(part(G.sph, m, 0.08, 0.08, 0.08, Math.cos(a)*0.19, 0.08 + (i%2)*0.05, Math.sin(a)*0.19)); } }
  if(style === "spiky"){ for(let i=0;i<7;i++){ const a = i/7*Math.PI*2; const c = part(G.cone, m, 0.06, 0.18, 0.06, Math.cos(a)*0.12, 0.2, Math.sin(a)*0.12); c.rotation.z = -Math.cos(a)*0.5; c.rotation.x = Math.sin(a)*0.5; H.hairG.add(c); } }
}
function clearGroup(g){ while(g.children.length) g.remove(g.children[0]); }
function applyLook(H, lk){
  lk = lk || {};
  const av = Object.assign({skin:"s2", hair:"short", hairc:"brown", suit:"blue"}, lk.avatar || {});
  H.mats.skin.color.setHex(SKIN[av.skin] || SKIN.s2);
  H.mats.suit.color.setHex(SUIT[av.suit] || SUIT.blue);
  setHair(H, av.hair, HAIRC[av.hairc] || HAIRC.brown);
  H.towel.visible = !!TOWEL[lk.towel];
  if(TOWEL[lk.towel]) H.towel.material.color.setHex(TOWEL[lk.towel]);
  clearGroup(H.hatG);
  const hat = lk.hat;
  if(hat === "hat_sauna"){ H.hatG.add(part(G.cone, lam(0xe8d7b0), 0.25, 0.3, 0.25, 0, 0.3, 0)); H.hatG.add(part(G.cyl, lam(0xb99a62), 0.3, 0.04, 0.3, 0, 0.15, 0)); }
  if(hat === "hat_cap"){ H.hatG.add(part(G.sph, lam(0xe2262d), 0.225, 0.13, 0.225, 0, 0.1, 0)); H.hatG.add(part(G.box, lam(0xe2262d), 0.3, 0.03, 0.22, 0, 0.09, -0.24)); }
  if(hat === "hat_viking"){ H.hatG.add(part(G.sph, lam(0x9aa0a6), 0.235, 0.16, 0.235, 0, 0.08, 0));
    for(const sx of [-1,1]){ const h = part(G.cone, lam(0xf6efe0), 0.05, 0.22, 0.05, sx*0.24, 0.18, 0); h.rotation.z = -sx*0.7; H.hatG.add(h); } }
  if(hat === "hat_top"){ H.hatG.add(part(G.cyl, lam(0x1b1b1b), 0.16, 0.32, 0.16, 0, 0.32, 0)); H.hatG.add(part(G.cyl, lam(0x1b1b1b), 0.28, 0.03, 0.28, 0, 0.17, 0)); }
  if(hat === "hat_crown"){ const gold = new THREE.MeshPhongMaterial({color:0xf5c518, shininess:100, specular:0xffffff});
    H.hatG.add(part(G.cyl, gold, 0.2, 0.1, 0.2, 0, 0.2, 0));
    for(let i=0;i<6;i++){ const a = i/6*Math.PI*2; H.hatG.add(part(G.cone, gold, 0.04, 0.1, 0.04, Math.cos(a)*0.18, 0.3, Math.sin(a)*0.18)); } }
  clearGroup(H.faceG);
  if(lk.face === "face_sun") H.faceG.add(part(G.box, lam(0x111111), 0.34, 0.08, 0.05, 0, 0.03, -0.19));
  if(lk.face === "face_goggles"){
    for(const sx of [-1,1]){ const g = part(G.cyl, lam(0x1aa3ff), 0.07, 0.04, 0.07, sx*0.08, 0.03, -0.19); g.rotation.x = Math.PI/2; H.faceG.add(g); }
    H.faceG.add(part(G.box, lam(0x1b1b1b), 0.42, 0.03, 0.4, 0, 0.03, 0));
  }
  clearGroup(H.handG);
  const it = ITEMS[lk.hand];
  if(it && it.e) H.handG.add(emojiSprite(it.e, 0.38));
}
function animHuman(H, t, speed, opts){
  opts = opts || {};
  if(opts.swim){
    H.body.rotation.x = Math.PI/2*0.92; H.body.position.y = 0.3;
    H.arms[0].rotation.x = t*9; H.arms[1].rotation.x = t*9 + Math.PI;
    H.legs[0].rotation.x = Math.sin(t*16)*0.35; H.legs[1].rotation.x = -Math.sin(t*16)*0.35;
    return;
  }
  const a = Math.sin(t*speed);
  if(opts.slide){
    // baseball-style slide: lean back, legs out in front, one arm up
    H.body.rotation.x = 1.25; H.body.position.y = 0.12;
    H.legs[0].rotation.x = -1.15; H.legs[1].rotation.x = -0.75;
    H.arms[0].rotation.x = -2.6; H.arms[1].rotation.x = 0.6;
    return;
  }
  H.body.rotation.x = speed > 5 ? -0.14 : 0;
  H.body.position.y = Math.abs(a)*0.06;
  const amp = opts.air ? 0.25 : (speed > 5 ? 0.8 : 0.15);
  H.legs[0].rotation.x = a*amp; H.legs[1].rotation.x = -a*amp;
  H.arms[0].rotation.x = -a*amp*0.9; H.arms[1].rotation.x = a*amp*0.9;
  if(opts.armsUp){ H.arms[0].rotation.x = -2.5 + a*0.25; H.arms[1].rotation.x = -2.5 - a*0.25; }
}

/* ======================================================================
   GAME STATE
   ====================================================================== */
let S = null, running = false, raf = 0, last = 0;
function newState(){
  return { t:0, v:15, lane:0, xv:0, jy:0, vy:0, slideUntil:0, hits:0, inv:0, slipUntil:0,
    fire:0, objs:[], spawn:1.1, msgUntil:0, shake:0, over:false, won:false, paused:false,
    lives:LIVES, shield:0, magnet:false, double:false, shampoo:0,
    chaserDist:2.4, chaserX:0.6, chaserSlip:0, soapUntil:0, nextSoap:0, pendingSoap:[],
    swim:null, blocksSpawned:SWIMS.map(()=>false), doorZ:null, rt:0,
    shieldUntil:0, magnetUntil:0, doubleUntil:0, nextPU:rnd(10,14), combo:0, lastHitT:0, boss:null,
    stats:{fire:0, swimOK:0, soapDodged:0, bestClean:0, flipDodged:0, pu:0, won:false, maxCombo:0, runTime:0}, missionsHit:{}, blocker:null, nextBlock:0 };
}
function flash(m, d){
  const el = $(".g-msg"); el.textContent = m; el.classList.add("on");
  if(S) S.msgUntil = S.rt + (d || 1);
}

/* ---------- Objects ---------- */
function addObj(k, lane, z, extra){
  const o = Object.assign({k, lane, z, mesh:new THREE.Group()}, extra || {});
  o.mesh.position.set(lane === 9 ? 0 : lane*LANE, 0, z);
  const m = o.mesh;
  if(k === "puddle"){
    const p = new THREE.Mesh(G.circle, M.puddle); p.rotation.x = -Math.PI/2; p.scale.set(0.62, 0.95, 1); p.position.y = 0.015; m.add(p);
    const h = new THREE.Mesh(G.circle, M.puddleHi); h.rotation.x = -Math.PI/2; h.scale.set(0.16, 0.24, 1); h.position.set(-0.2, 0.02, -0.15); m.add(h);
  } else if(k === "wave"){
    const geo = new THREE.PlaneGeometry(HALF*2, 0.75, 24, 1);
    const w = new THREE.Mesh(geo, M.wave); w.position.y = 0.37; m.add(w); o.geo = geo;
    for(let i=0;i<9;i++) m.add(part(G.sph, M.foam, 0.1, 0.07, 0.1, -HALF + 0.3 + i*0.55, 0.74, 0));
  } else if(k === "sign"){
    for(const s of [-1,1]){ const pl = new THREE.Mesh(G.signPlane, M.sign); pl.position.set(0, 0.43, s*0.12); pl.rotation.x = s*0.28; m.add(pl); }
  } else if(k === "tarp"){
    const all = lane === 9;
    const pl = new THREE.Mesh(all ? G.tarpAll : G.tarpLane, M.tarp); pl.position.y = 1.95; m.add(pl);
    m.add(part(G.box, M.metal, all ? HALF*2 : 1.45, 0.08, 0.08, 0, 1.0, 0));
  } else if(k === "flip"){
    const f = new THREE.Group();
    f.add(part(G.cyl, M.flip, 0.17, 0.05, 0.36, 0, 0, 0));
    const strap = new THREE.Mesh(G.strap, M.flipStrap); strap.rotation.x = -Math.PI/2; strap.position.z = -0.05; f.add(strap);
    f.position.y = 1.15; m.add(f); o.spinner = f;
    const sh = new THREE.Mesh(G.circle, M.warn); sh.rotation.x = -Math.PI/2; sh.scale.set(0.45, 0.45, 1); sh.position.y = 0.02; m.add(sh);
    const tag = textSprite("👑 מאילן", "#ffd21f", "#000000", 0.3); tag.position.y = 1.75; m.add(tag);
  } else if(k === "fire"){
    const s = emojiSprite("🔥", 0.62); s.position.y = 0.65; m.add(s); o.spr = s;
  } else if(k === "soap"){
    const b = new THREE.Group();
    b.add(part(G.box, M.soap, 0.4, 0.17, 0.26, 0, 0, 0));
    for(let i=0;i<4;i++) b.add(part(G.sph, M.foam, 0.06, 0.06, 0.06, rnd(-0.15,0.15), 0.09, rnd(-0.08,0.08)));
    b.position.y = 0.25; m.add(b); o.spinner = b;
  } else if(k === "warn"){
    const c = new THREE.Mesh(G.circle, M.warn); c.rotation.x = -Math.PI/2; c.scale.set(0.6, 1.4, 1); c.position.y = 0.03; m.add(c);
    const s = emojiSprite("🧼", 0.5); s.position.set(0, 0.45, 0); m.add(s);
  } else if(k === "pu"){
    const e = {shield:"🫧", magnet:"🧲", double:"💰"}[o.type];
    const s = emojiSprite(e, 0.85); s.position.y = 0.9; m.add(s); o.spr = s; o.sprY = 0.9;
    const ring = new THREE.Mesh(G.circle, new THREE.MeshBasicMaterial({color:0xffd21f, transparent:true, opacity:0.5, depthWrite:false}));
    ring.rotation.x = -Math.PI/2; ring.scale.set(0.5, 0.5, 1); ring.position.y = 0.03; m.add(ring);
  } else if(k === "blocks"){
    const steel = new THREE.MeshPhongMaterial({color:0xb9bec4, shininess:80});
    for(const l of [-1,0,1]){
      const g = new THREE.Group(); g.position.x = l*LANE;
      g.add(part(G.box, steel, 0.5, 0.08, 0.32, 0, 0.04, 0.25));           // base plate
      g.add(part(G.box, steel, 0.14, 0.85, 0.12, 0, 0.42, 0));             // post
      g.add(part(G.box, steel, 0.5, 0.03, 0.03, 0, 0.62, 0.02));           // handle bar
      const top = part(G.box, M.blockTop, 0.62, 0.06, 0.55, 0, 0.88, -0.05); top.rotation.x = 0.18; g.add(top);
      const n = textSprite(String(l+5), "#1546a8", "#ffffff", 0.28); n.position.set(0, 0.5, 0.12); g.add(n);
      m.add(g);
    }
    const t = textSprite("🏊 קפיצה לבריכה!", "#ffffff", "#0a4d8c", 0.5); t.position.set(0, 1.8, 0); m.add(t);
  }
  scene.add(m);
  S.objs.push(o);
  return o;
}
function removeObj(o){
  scene.remove(o.mesh);
  if(o.geo) o.geo.dispose();
  o.mesh.traverse(n=>{ if(n.isSprite) n.material.dispose(); });
}
function clearObjs(){ if(!S) return; for(const o of S.objs) removeObj(o); S.objs = []; }

/* ---------- Spawning ---------- */
function inSwimWindow(){
  for(let i=0;i<SWIMS.length;i++){
    const arrive = SWIMS[i];
    if(S.t > arrive + SPAWN_Z/S.v - 2.2 && S.t < arrive + 1.5) return true;
  }
  return false;
}
function spawnPattern(){
  const z = SPAWN_Z, r = Math.random(), lanes = [-1,0,1];
  let blocked = [];
  if(r < 0.36){
    const n = Math.random() < 0.6 ? 2 : 1;
    blocked = lanes.slice().sort(()=>Math.random()-0.5).slice(0,n);
    blocked.forEach(l=>addObj("puddle", l, z));
  } else if(r < 0.52){
    const l = pick(lanes); blocked = [l]; addObj("sign", l, z);
  } else if(r < 0.68){
    addObj("wave", 9, z); flash("🌊 נחשול!", 0.9);
  } else if(r < 0.86){
    if(Math.random() < 0.5) addObj("tarp", 9, z);
    else { const l = pick(lanes); blocked = [l]; addObj("tarp", l, z); }
  }
  if(!S.boss && (r >= 0.86 || (S.t > 10 && Math.random() < 0.12))){
    const free = lanes.filter(x=>!blocked.includes(x));
    const l = pick(free.length ? free : lanes); blocked.push(l);
    addObj("flip", l, z, {spin:Math.random()*6}); flash("🩴 אילן זורק כפכף!", 1);
  }
  if(S.t > 15 && Math.random() < 0.35){
    const free = lanes.filter(x=>!blocked.includes(x));
    if(free.length) addObj("puddle", pick(free), z - 6);
  }
  const free = lanes.filter(l=>!blocked.includes(l));
  if(free.length && Math.random() < 0.8){
    const l = pick(free), n = 3 + Math.floor(Math.random()*3);
    for(let i=0;i<n;i++) addObj("fire", l, z - 3 - i*1.6);
  }
}

/* ---------- Input ---------- */
function act(dir){
  if(!S || S.over || S.paused || !running) return;
  if(S.swim){ if(dir === "TAP") swimTap(); return; }
  if(dir==="L") S.lane = Math.max(-1, S.lane-1);
  if(dir==="R") S.lane = Math.min(1, S.lane+1);
  if(dir==="L" || dir==="R") sfx("swish");
  if(dir==="U" && S.jy <= 0.001){ S.vy = 7.4; S.slideUntil = 0; sfx("jump"); }
  if(dir==="D"){ if(S.jy > 0.05) S.vy = -11; S.slideUntil = S.t + 0.7; sfx("slide"); }
}
let tx=0, ty=0, tUsed=true;
cv.addEventListener("touchstart", e=>{
  const t = e.changedTouches[0]; tx = t.clientX; ty = t.clientY; tUsed = false;
  if(S && S.swim){ e.preventDefault(); for(let i=0;i<e.changedTouches.length;i++) act("TAP"); }
}, {passive:false});
cv.addEventListener("touchmove", e=>{
  e.preventDefault();
  if(tUsed || (S && S.swim)) return;
  const t = e.changedTouches[0], dx = t.clientX-tx, dy = t.clientY-ty;
  if(Math.max(Math.abs(dx),Math.abs(dy)) < 26) return;
  tUsed = true;
  if(Math.abs(dx) > Math.abs(dy)) act(dx<0?"L":"R"); else act(dy<0?"U":"D");
}, {passive:false});
let mDown = false;
cv.addEventListener("mousedown", e=>{ mDown = true; tx = e.clientX; ty = e.clientY; tUsed = false; if(S && S.swim) act("TAP"); });
window.addEventListener("mouseup", ()=>mDown = false);
cv.addEventListener("mousemove", e=>{
  if(!mDown || tUsed || (S && S.swim)) return;
  const dx = e.clientX-tx, dy = e.clientY-ty;
  if(Math.max(Math.abs(dx),Math.abs(dy)) < 26) return;
  tUsed = true; if(Math.abs(dx)>Math.abs(dy)) act(dx<0?"L":"R"); else act(dy<0?"U":"D");
});
window.addEventListener("keydown", e=>{
  if(!root.classList.contains("on")) return;
  const map = {ArrowLeft:"L",a:"L",ArrowRight:"R",d:"R",ArrowUp:"U",w:"U",ArrowDown:"D",s:"D"};
  if(e.key === " "){ e.preventDefault(); act(S && S.swim ? "TAP" : "U"); return; }
  if(map[e.key]){ e.preventDefault(); act(map[e.key]); }
  if(e.key === "Escape") close();
  if(e.key === "e" || e.key === "Enter") throwShampoo();
});

/* ---------- Hits / lives ---------- */
function comboMult(){ return S.combo >= 15 ? 3 : S.combo >= 6 ? 2 : 1; }
function dodge(){
  const before = comboMult();
  S.combo++; S.stats.maxCombo = Math.max(S.stats.maxCombo, S.combo);
  const after = comboMult();
  if(after > before){ flash(`⚡ קומבו x${after}!`, 1); sfx("combo"); }
}
function hit(kind){
  if(S.t < S.inv) return;
  if(S.t < S.shieldUntil && kind !== "drown"){
    S.shieldUntil = 0; S.inv = S.t + 0.9; flash("🫧 המגן ספג את זה!", 1); sfx("pop"); return;
  }
  if(S.shield > 0 && (kind==="puddle" || kind==="wave" || kind==="soap")){
    S.shield--; S.inv = S.t + 0.8; flash("הכפכפים הצילו אותך! 🩴", 1); return;
  }
  S.hits++; S.inv = S.t + 1.5; S.shake = 0.35; S.slipUntil = S.t + 0.6;
  S.combo = 0; S.lastHitT = S.t; sfx("hit");
  if(navigator.vibrate) try{ navigator.vibrate(140); }catch(e){}
  const msg = {blocker:"היא חסמה אותך! עומרייייי 😵", tarp:"נתקעת בברזנט! צריך להחליק 👇", sign:"נכנסת בשלט! 🚧", flip:"חטפת כפכף מאילן! 🩴", soap:"החלקת על הסבון! 🧼", drown:"המציל הוציא אותך מהמים! 🛟"}[kind] || "החלקת! 💦";
  flash(msg, 1.1);
  if(S.hits >= S.lives){ end(false); return; }
  // she catches up and starts firing soap bars
  S.soapUntil = S.t + 5.5; S.nextSoap = S.t + 1.6;
  S.pendingSoap.push({at:S.t + 1.15, msg:true});
}
function progress(){ return Math.min(1, S.t/DURATION); }
function score(){
  return Math.min(20000, S.fire*10 + Math.floor(progress()*600) + (S.won ? 800 + Math.max(0, S.lives - S.hits)*200 : 0));
}

/* ---------- Swimming: reach the end in time = bonus life ---------- */
function startSwim(){
  clearObjs();
  S.swim = { phase:"dive", t:0, dist:0, v:0, taps:0, ph:0 };
  S.lane = 0; S.xv = 0; S.jy = 0; S.vy = 0; S.slideUntil = 0; S.soapUntil = 0; S.pendingSoap = [];
  S.inv = 0; S.slipUntil = 0;
  pool.visible = true; pool.position.z = -0.6;
  $(".g-swim").classList.add("on");
  $(".g-air i").style.width = "0%";
  flash(`🏊 ${POOL_LEN} מטר ב-${SWIM_TIME} שניות = בונוס ❤️!`, 1.8); sfx("jump");
}
function swimTap(){
  const sw = S.swim; if(!sw) return;
  sw.taps++;
  if(sw.phase !== "swim") return;
  sw.v = Math.min(5, sw.v + 1.0); sfx("stroke");
  const sp = pool.userData.splash.find(x=>x.t <= 0) || pool.userData.splash[0];
  sp.t = 0.35; sp.s.visible = true; sp.s.position.set(rnd(-0.4,0.4), 0.35, rnd(-1.2,-0.4));
}
function endSwim(ok){
  S.swim = null; pool.visible = false;
  $(".g-swim").classList.remove("on");
  pool.userData.splash.forEach(x=>{ x.t = 0; x.s.visible = false; });
  S.spawn = 1.4; S.chaserDist = 7; S.inv = S.t + 1;
  if(ok){ S.lives++; S.stats.swimOK++; flash("🏁 הצלחת! בונוס: ❤️ +1 חיים!", 1.8); sfx("win"); }
  else flash("⏱️ לא הספקת… בלי בונוס. ממשיכים!", 1.6);
}
function updateSwim(dt){
  const sw = S.swim;
  sw.t += dt;
  if(sw.phase === "dive"){
    if(sw.t >= 0.7){ sw.phase = "swim"; sw.t = 0; sw.v = 1.5; sfx("splash"); }
    S.v = 6;
  } else {
    sw.v *= Math.exp(-2.0*dt);
    sw.dist += sw.v*dt;
    sw.ph += dt*(0.5 + sw.v*0.45);
    S.v = sw.v;
    const left = SWIM_TIME - sw.t;
    $(".g-air i").style.width = Math.min(100, sw.dist/POOL_LEN*100) + "%";
    $(".g-swim-n").textContent = `${Math.floor(sw.dist)}/${POOL_LEN} מ׳ · ⏱️ ${Math.max(0, Math.ceil(left))}`;
    if(sw.dist >= POOL_LEN) endSwim(true);
    else if(left <= 0) endSwim(false);
  }
  if(S.swim) pool.position.z = -0.6 + sw.dist;
  for(const x of pool.userData.splash){ if(x.t > 0){ x.t -= dt; x.s.position.y += dt*1.5; if(x.t <= 0) x.s.visible = false; } }
}

/* ---------- Update ---------- */
function update(dt){
  S.rt += dt;
  if(S.rt > S.msgUntil) $(".g-msg").classList.remove("on");
  if(S.swim){ updateSwim(dt); return; }
  S.t += dt; S.stats.runTime = S.t;
  S.stats.bestClean = Math.max(S.stats.bestClean, S.t - S.lastHitT);
  S.v = 21 + 13*(1 - Math.exp(-S.t/45));
  const d = S.v*dt;
  S.xv += (S.lane*LANE - S.xv) * Math.min(1, dt*14);
  if(S.jy > 0 || S.vy > 0){ S.vy -= 19*dt; S.jy = Math.max(0, S.jy + S.vy*dt); if(S.jy === 0) S.vy = 0; }
  for(let i=0;i<SWIMS.length;i++){
    if(!S.blocksSpawned[i] && S.t >= SWIMS[i] + SPAWN_Z/S.v && S.t < SWIMS[i]){ S.blocksSpawned[i] = true; addObj("blocks", 9, SPAWN_Z, {swimIdx:i}); flash("🏊 אדני זינוק בדרך!", 1.2); }
  }
  if(S.t < DURATION - 4 && !inSwimWindow()){
    S.spawn -= dt;
    if(S.spawn <= 0 && S.blocker){ const l = pick([-1,0,1]); for(let i=0;i<4;i++) addObj("fire", l, SPAWN_Z - i*1.6); S.spawn = 1.2; }
    if(S.spawn <= 0){ spawnPattern(); S.spawn = Math.max(0.42, 0.95 - S.t*0.0045) + Math.random()*0.25; }
    // power-ups on the track (rare, so they stay special)
    if(S.t >= S.nextPU){
      S.nextPU = S.t + rnd(13, 18);
      addObj("pu", pick([-1,0,1]), SPAWN_Z - 4, {type: pick(["shield","magnet","double"])});
    }
  }
  // "עומרייייי" – she runs in the middle of the corridor and moves into your lane
  if(!S.blocker && S.nextBlock < BLOCK_TIMES.length && S.t >= BLOCK_TIMES[S.nextBlock] && !inSwimWindow() && !S.boss){
    S.nextBlock++;
    const l = pick([-1,0,1]);
    S.blocker = {z:-58, x:l*LANE, lane:l, decide:S.t + 0.6, shoutT:0, said:false};
    flash("🙋‍♀️ עומרייייי!", 1.4); shout(true);
  }
  if(S.blocker){
    const b = S.blocker, pz = b.z;
    b.z += 12*dt;                                   // she runs too, just slower than you
    if(b.z < -7 && S.t >= b.decide){
      b.lane = Math.random() < 0.75 ? S.lane : Math.max(-1, Math.min(1, S.lane + pick([-1,1])));
      b.decide = S.t + rnd(0.45, 0.7);
    }
    b.x += (b.lane*LANE - b.x) * Math.min(1, dt*6);
    b.shoutT -= dt; if(b.shoutT <= 0){ b.shoutT = 1.5; shout(false); }
    if(pz < 0 && b.z >= 0){
      if(Math.round(b.x/LANE) === Math.round(S.xv/LANE) && S.jy < 1.2) hit("blocker");
      else { dodge(); flash("😎 עקפת אותה!", 0.9); }
    }
    if(b.z > 7) S.blocker = null;
  }
  // Ilan mini-boss in the last seconds
  if(S.t >= DURATION - BOSS_TIME && !S.boss && S.doorZ === null){
    S.boss = {x:0, lane:0, next:S.t + 1.2, throwAnim:0};
    ilan.root.visible = true; flash("👑 אילן בא! זהירות מהכפכפים!", 1.6); sfx("boss");
  }
  if(S.boss && S.doorZ === null){
    const b = S.boss;
    b.x += (b.lane*LANE - b.x) * Math.min(1, dt*5);
    if(S.t >= b.next){
      if(Math.abs(b.x - b.lane*LANE) < 0.2){
        addObj("flip", b.lane, -24, {spin:Math.random()*6, boss:true});
        b.throwAnim = 0.35; sfx("throw");
        b.lane = Math.random() < 0.55 ? S.lane : pick([-1,0,1]);
        b.next = S.t + Math.max(0.9, 1.5 - (S.t - (DURATION - BOSS_TIME))*0.03);
      }
    }
    if(b.throwAnim > 0) b.throwAnim -= dt;
  }
  // soap attacks: warn in your lane, then the bar flies from behind
  if(S.t < S.soapUntil && S.t >= S.nextSoap && S.t > S.chaserSlip){
    const l = S.lane;
    addObj("warn", l, -0.6, {until:S.t + 0.65}); sfx("warn");
    S.pendingSoap.push({at:S.t + 0.65, lane:l});
    S.nextSoap = S.t + 1.2;
  }
  S.pendingSoap = S.pendingSoap.filter(p=>{
    if(S.t < p.at) return true;
    if(p.msg) flash(`🧼 ${CHASER_NAME} יורה סבונים!`, 1.2);
    else { addObj("soap", p.lane, S.chaserDist, {fly:true}); sfx("throw"); }
    return false;
  });
  if(S.t >= DURATION - 70/S.v && S.doorZ === null){ S.doorZ = -70; saunaWall.visible = true; if(S.boss) flash("👑 אילן: יאללה! עוד קצת! 🧖", 1.5); }
  if(S.doorZ !== null){ S.doorZ += d; saunaWall.position.z = S.doorZ; if(S.doorZ >= -1.2 && !S.over){ end(true); return; } }
  const myLane = Math.round(S.xv / LANE);
  const sliding = S.t < S.slideUntil;
  for(const o of S.objs){
    const pz = o.z;
    if(o.k === "soap") o.z -= 26*dt;
    else if(o.k === "flip") o.z += o.boss ? 22*dt : d + 11*dt;
    else if(o.k !== "warn") o.z += d;
    o.mesh.position.z = o.z;
    if(o.spinner){ o.spinner.rotation.x += dt*(o.k==="soap"?14:12); o.spinner.rotation.y += dt*6; }
    if(o.spr) o.spr.position.y = (o.sprY || 0.65) + Math.sin(S.t*6 + o.z)*0.08;
    if(o.geo){ const p = o.geo.attributes.position; for(let i=0;i<=24;i++) p.setY(i, 0.375 + Math.sin(i*1.1 + S.t*8)*0.06); p.needsUpdate = true; }
    if(o.done) continue;
    const same = o.lane === 9 || o.lane === myLane;
    if(o.k === "fire"){
      const mag = S.t < S.magnetUntil;
      if((same || mag) && Math.abs(o.z) < 0.7 && S.jy < 1.5){
        o.done = true; o.mesh.visible = false;
        const mult = Math.min(3, comboMult() * (S.t < S.doubleUntil ? 2 : 1));
        S.fire += mult; S.stats.fire = S.fire; sfx("coin");
      }
      continue;
    }
    if(o.k === "pu"){
      if(same && Math.abs(o.z) < 0.8){
        o.done = true; o.mesh.visible = false; S.stats.pu++; sfx("power");
        if(o.type === "shield"){ S.shieldUntil = S.t + 10; flash("🫧 מגן! פגיעה אחת חינם", 1.2); }
        if(o.type === "magnet"){ S.magnetUntil = Math.max(S.magnetUntil, S.t) + 8; flash("🧲 מגנט ל-8 שניות!", 1.2); }
        if(o.type === "double"){ S.doubleUntil = S.t + 10; flash("💰 דאבל אש ל-10 שניות!", 1.2); }
      }
      continue;
    }
    if(o.k === "warn"){ if(S.t > o.until) o.done = true; o.mesh.visible = Math.floor(S.t*10)%2===0; continue; }
    if(o.k === "blocks"){ pool.visible = true; pool.position.z = o.z - 0.6; if(pz < -0.5 && o.z >= -0.5){ o.done = true; startSwim(); return; } continue; }
    if(o.k === "soap"){
      if(pz > 0 && o.z <= 0){
        o.done = true;
        if(same && S.jy < 0.4) hit("soap");
        else { S.stats.soapDodged++; dodge(); }
      }
      continue;
    }
    if(pz < 0 && o.z >= 0){
      o.done = true;
      let h = false;
      if(same){
        if(o.k === "puddle" && S.jy < 0.3) h = "puddle";
        else if(o.k === "wave" && S.jy < 0.45) h = "wave";
        else if(o.k === "sign" && S.jy < 0.65) h = "sign";
        else if(o.k === "tarp" && !sliding) h = "tarp";
        else if(o.k === "flip" && !sliding) h = "flip";
      }
      if(h) hit(h);
      else {
        if(o.k === "flip") S.stats.flipDodged++;
        if(same || Math.abs(o.lane - myLane) === 1 || o.lane === 9) dodge();
      }
    }
  }
  if(S.over) return;
  const keep = [];
  for(const o of S.objs){
    const gone = o.z > 9 || o.z < SPAWN_Z - 10 || (o.k === "warn" && o.done) || (o.k === "fire" && o.done);
    if(gone) removeObj(o); else keep.push(o);
  }
  S.objs = keep;
  let target = 2.4;
  if(S.t < S.chaserSlip) target = 8;
  else if(S.t < S.soapUntil) target = 1.5;
  S.chaserDist += (target - S.chaserDist) * Math.min(1, dt*2.2);
  S.chaserX += (S.xv + 0.6 - S.chaserX) * Math.min(1, dt*3);
  if(S.shake > 0) S.shake -= dt;
}

/* ---------- Render ---------- */
function render3D(dt){
  if(!renderer) return;
  const t = S ? S.t : performance.now()/1000;
  const moving = !!(S && running && !S.paused && !S.over);
  if(moving){
    const d = S.v*dt;
    floorTex.offset.y += d / (TILE_ROWS*TILE_SIZE);
    wallTex.offset.x -= d / 6;
    for(const f of frames){ f.position.z += d; if(f.position.z > 9) f.position.z -= frames.length*3; }
    if(pool.visible) pool.userData.spark.offset.y += dt*0.25;
  }
  const swimming = !!(S && S.swim);
  const px = S ? S.xv : 0;
  player.root.position.set(px, S ? S.jy : 0, 0);
  player.root.rotation.y = Math.PI;
  if(swimming){
    const sw = S.swim;
    player.root.rotation.z = 0;
    if(sw.phase === "dive"){
      const p = Math.min(1, sw.t/0.7);
      animHuman(player, t, 0, {});
      player.body.rotation.x = Math.PI/2*0.92*p; player.body.position.y = 0.3*p;
      player.arms[0].rotation.x = player.arms[1].rotation.x = -3.0;
      player.root.position.y = Math.sin(Math.PI*p)*1.2 + 0.9*(1-p);
    } else {
      animHuman(player, sw.ph, 0, {swim:true});
      player.body.position.y = 0.05;
      player.root.position.y = Math.sin(t*7)*0.04;
    }
  } else {
    animHuman(player, t, moving ? 13 : 3, {slide: !!(S && S.t < S.slideUntil), air: !!(S && S.jy > 0.05)});
    player.root.rotation.z = (S && S.t < S.slipUntil) ? Math.sin((S.slipUntil - S.t)*18)*0.35 : 0;
  }
  player.body.visible = !(S && S.t < S.inv && Math.floor(S.t*12)%2 === 0);
  bubble.visible = !!(S && S.t < S.shieldUntil && !swimming);
  if(bubble.visible) bubble.material.opacity = 0.22 + Math.sin(t*8)*0.06;
  const sliding = !!(S && !swimming && S.t < S.slideUntil);
  dust.visible = sliding; if(sliding){ dust.position.set(px + rnd(-0.1,0.1), 0.25, 0.7); dust.material.opacity = 0.7 + Math.random()*0.3; }
  blocker.root.visible = !!(S && S.blocker && !swimming);
  if(blocker.root.visible){
    const b = S.blocker;
    blocker.root.position.set(b.x, 0, b.z); blocker.root.rotation.y = Math.PI;   // facing you
    animHuman(blocker, t, 12, {});
    blocker.arms[0].rotation.z = -1.1 + Math.sin(t*10)*0.15; blocker.arms[1].rotation.z = 1.1 - Math.sin(t*10)*0.15;   // arms out to block
    const p = 1 + Math.max(0, b.shoutT - 1.0)*0.8;
    blocker.shout.scale.set(2.8*p, 0.7*p, 1);
    blocker.mouth.scale.set(0.05, b.shoutT > 0.9 ? 0.07 : 0.03, 0.02);
  }
  ilan.root.visible = !!(S && S.boss && !swimming);
  if(ilan.root.visible){
    if(S.doorZ === null){
      ilan.root.position.set(S.boss.x, 0, -25); ilan.root.rotation.y = Math.PI;
      animHuman(ilan, t, moving ? 12 : 3, {});
      if(S.boss.throwAnim > 0) ilan.arms[1].rotation.x = -2.8;
    } else {
      ilan.root.position.set(1.3, 0, S.doorZ + 1.2); ilan.root.rotation.y = Math.PI;
      animHuman(ilan, t, 3, {armsUp:true});
    }
  }
  player.shadow.scale.setScalar(0.42 * (1 - Math.min(0.5, (S ? S.jy : 0)*0.25)));
  player.shadow.position.y = 0.02 - (S ? S.jy : 0);
  player.shadow.visible = !swimming;
  chaser.root.visible = !!S && !swimming;
  if(S){
    chaser.root.position.set(S.chaserX, 0, S.chaserDist);
    chaser.root.rotation.y = Math.PI;
    const slip = S.t < S.chaserSlip;
    animHuman(chaser, t, moving ? 12 : 3, {armsUp: S.t < S.soapUntil || slip});
    chaser.root.rotation.z = slip ? Math.sin(t*14)*0.6 : 0;
  }
  const cx = px*0.6;
  let shx = 0, shy = 0;
  if(S && S.shake > 0){ shx = (Math.random()-0.5)*0.25; shy = (Math.random()-0.5)*0.2; }
  if(swimming){ camera.position.set(cx + shx, 2.9 + shy, 3.6); camera.lookAt(cx, -0.6, -2.2); }
  else if(!S){ camera.position.set(1.6, 2.2, 3.6); camera.lookAt(0, 1.1, 0); }   // menu: look at your character
  else { camera.position.set(cx + shx, 3.0 + shy + S.jy*0.25, 5.4); camera.lookAt(cx, 0.9, -6); }
  if(!S) player.root.rotation.y = Math.PI + Math.sin(t*0.6)*0.6;
  renderer.render(scene, camera);
}
function paintHUD(){
  if(!S) return;
  $(".g-time").textContent = Math.max(0, Math.ceil(DURATION - S.t)) + "″";
  const p = progress()*100;
  $(".g-bar i").style.width = p + "%"; $(".g-bar b").style.left = p + "%";
  $(".g-fire").textContent = "🔥 " + S.fire;
  $(".g-hearts").textContent = "❤️".repeat(Math.max(0, S.lives - S.hits)) + "🖤".repeat(Math.min(S.lives, S.hits)) + (S.shield ? "🩴" : "");
  const bf = [];
  if(S.t < S.shieldUntil) bf.push(`🫧 ${Math.ceil(S.shieldUntil - S.t)}`);
  if(S.t < S.magnetUntil) bf.push(`🧲 ${Math.ceil(S.magnetUntil - S.t)}`);
  if(S.t < S.doubleUntil) bf.push(`💰 ${Math.ceil(S.doubleUntil - S.t)}`);
  $(".g-buffs").innerHTML = bf.map(x=>`<span>${x}</span>`).join("");
  $(".g-combo").textContent = S.combo >= 3 ? `⚡${S.combo}${comboMult() > 1 ? " · x" + comboMult() : ""}` : "";
  // live mission check
  for(const m of todayMissions){
    if(!m.claimed && !S.missionsHit[m.mission] && MISSIONS[m.mission] && MISSIONS[m.mission].ok(S.stats)){
      S.missionsHit[m.mission] = true; flash(`✅ משימה: ${MISSIONS[m.mission].t}`, 1.6); sfx("mission");
    }
  }
}

/* ---------- Loop ---------- */
let hudT = 0;
function frame(ts){
  raf = requestAnimationFrame(frame);
  const dt = Math.min(0.05, (ts - last)/1000 || 0); last = ts;
  if(running && S && !S.paused && !S.over) update(dt);
  render3D(dt);
  hudT += dt; if(hudT > 0.1){ hudT = 0; paintHUD(); }
}
function startLoop(){ cancelAnimationFrame(raf); last = performance.now(); raf = requestAnimationFrame(frame); }
function countdown(n, done){
  const el = $(".g-count"); el.classList.add("on");
  const step = ()=>{
    if(n === 0){ el.textContent = "רוץ!"; setTimeout(()=>{ el.classList.remove("on"); done(); }, 450); return; }
    el.textContent = n--; setTimeout(step, 650);
  };
  step();
}
function resetWorld(){
  clearObjs();
  if(pool) pool.visible = false;
  if(saunaWall) saunaWall.visible = false;
  if(ilan) ilan.root.visible = false;
  if(blocker) blocker.root.visible = false;
  $(".g-swim").classList.remove("on"); $(".g-msg").classList.remove("on");
}
function play(){
  if(!glOK){ toast("הטלפון הזה לא תומך בגרפיקה של המשחק 😢", true); return; }
  resetWorld();
  S = newState(); running = false;
  screen(null);
  applyLook(player, look);
  const inv = getInv();
  if(inv.p_towel){ S.lives += Math.min(2, inv.p_towel); }
  if(inv.p_slippers){ S.shield = 1; }
  if(inv.p_magnet){ S.magnetUntil = 30; }
  if(inv.p_double){ S.double = true; }
  S.shampoo = Math.min(3, inv.p_shampoo || 0);
  setInv({});
  const pw = $(".g-powers"); pw.classList.toggle("on", S.shampoo > 0); pw.querySelector("b").textContent = S.shampoo;
  const used = [inv.p_towel&&`❤️ +${Math.min(2,inv.p_towel)} חיים`, inv.p_slippers&&"🩴 כפכפים", inv.p_magnet&&"🧲 מגנט", inv.p_double&&"💰 דאבל", S.shampoo&&`🧴 x${S.shampoo}`].filter(Boolean);
  if(used.length) setTimeout(()=>{ if(S && !S.over) flash(used.join(" · "), 1.6); }, 2300);
  paintHUD();
  startLoop();
  audioInit();
  countdown(3, ()=>{ running = true; musicStart(); });
}
function end(won){
  S.over = true; S.won = won; running = false; S.stats.won = won;
  if(S.swim){ S.swim = null; $(".g-swim").classList.remove("on"); }
  musicStop(); sfx(won ? "win" : "lose");
  const sc = score();
  $(".end-t").textContent = won ? "הגעת לסאונה! 🧖🔥" : "נתפסת! 🧴🧴";
  $(".end-p").textContent = won
    ? (S.hits === 0 ? "בלי החלקה אחת! המציל מוריד בפניך את הכובע 🎩" : `ברחת מ${CHASER_NAME} עם ${S.lives - S.hits} לבבות. חפיפה נדחתה!`)
    : `${CHASER_NAME} תפסה אותך ועשתה לך חפיפה מלאה. עם מרכך. פעמיים.`;
  $(".end-s").textContent = sc;
  $(".end-d").textContent = `🔥 ${S.fire} אש · ${Math.round(progress()*100)}% מהמסדרון`;
  lastScore = sc; lastWon = won; myName = "";
  lastEarn = Math.min(250, S.fire * (S.double ? 2 : 1) + (won ? 30 : 0));
  saved = false;
  $(".g-powers").classList.remove("on");
  setTimeout(()=>screen("end"), 800);
  saveResult();
  claimMissions();
}

/* ======================================================================
   SOUND (synthesized – no files)
   ====================================================================== */
let AC = null, master = null, muted = lsGet("sauna_mute") === "1", musicTimer = 0;
function audioInit(){
  if(AC) { if(AC.state === "suspended") AC.resume(); return; }
  try{ AC = new (window.AudioContext || window.webkitAudioContext)(); master = AC.createGain(); master.gain.value = muted ? 0 : 0.6; master.connect(AC.destination); }catch(e){ AC = null; }
}
function paintMute(){ $(".g-mute").textContent = muted ? "🔇" : "🔊"; }
function toggleMute(){ muted = !muted; lsSet("sauna_mute", muted ? "1" : "0"); if(master) master.gain.value = muted ? 0 : 0.6; paintMute(); }
function tone(f, d, type, vol, f2, when){
  if(!AC) return;
  const t0 = AC.currentTime + (when || 0), o = AC.createOscillator(), g = AC.createGain();
  o.type = type || "sine"; o.frequency.setValueAtTime(f, t0); if(f2) o.frequency.exponentialRampToValueAtTime(f2, t0 + d);
  g.gain.setValueAtTime(vol || 0.2, t0); g.gain.exponentialRampToValueAtTime(0.0001, t0 + d);
  o.connect(g); g.connect(master); o.start(t0); o.stop(t0 + d + 0.02);
}
let noiseBuf = null;
function noise(d, vol, freq, type){
  if(!AC) return;
  if(!noiseBuf){ noiseBuf = AC.createBuffer(1, AC.sampleRate, AC.sampleRate); const ch = noiseBuf.getChannelData(0); for(let i=0;i<ch.length;i++) ch[i] = Math.random()*2-1; }
  const t0 = AC.currentTime, src = AC.createBufferSource(), f = AC.createBiquadFilter(), g = AC.createGain();
  src.buffer = noiseBuf; f.type = type || "lowpass"; f.frequency.value = freq || 1200;
  g.gain.setValueAtTime(vol || 0.2, t0); g.gain.exponentialRampToValueAtTime(0.0001, t0 + d);
  src.connect(f); f.connect(g); g.connect(master); src.start(t0); src.stop(t0 + d + 0.02);
}
function sfx(k){
  if(!AC || muted) return;
  switch(k){
    case "coin":   tone(1320, 0.08, "square", 0.06); tone(1760, 0.1, "square", 0.05, null, 0.05); break;
    case "jump":   tone(320, 0.18, "triangle", 0.18, 640); break;
    case "slide":  noise(0.3, 0.18, 900); break;
    case "swish":  noise(0.08, 0.06, 2500, "highpass"); break;
    case "hit":    tone(140, 0.25, "sawtooth", 0.2, 60); noise(0.2, 0.2, 500); break;
    case "pop":    tone(900, 0.12, "sine", 0.2, 300); break;
    case "warn":   tone(880, 0.07, "square", 0.08); tone(880, 0.07, "square", 0.08, null, 0.12); break;
    case "throw":  noise(0.18, 0.12, 1800, "bandpass"); break;
    case "splash": noise(0.45, 0.25, 1400); break;
    case "stroke": noise(0.09, 0.08, 1600); break;
    case "power":  [660, 880, 1100, 1320].forEach((f,i)=>tone(f, 0.12, "triangle", 0.12, null, i*0.06)); break;
    case "combo":  tone(700, 0.1, "square", 0.08, 1400); break;
    case "mission":[523, 659, 784, 1046].forEach((f,i)=>tone(f, 0.18, "triangle", 0.12, null, i*0.09)); break;
    case "shout":  tone(520, 0.14, "square", 0.09, 680); tone(700, 0.55, "sawtooth", 0.07, 980, 0.14); break;
    case "boss":   [196, 185, 175].forEach((f,i)=>tone(f, 0.25, "sawtooth", 0.1, null, i*0.22)); break;
    case "win":    [523, 659, 784, 1046, 1318].forEach((f,i)=>tone(f, 0.22, "triangle", 0.14, null, i*0.1)); break;
    case "lose":   [392, 330, 262, 196].forEach((f,i)=>tone(f, 0.3, "triangle", 0.14, null, i*0.15)); break;
  }
}
const MELODY = [659,0,784,659, 587,0,523,587, 659,659,784,880, 784,0,659,0, 523,0,587,659, 587,0,523,494, 523,523,587,659, 523,0,0,0];
const BASS   = [131,131,196,196, 147,147,220,220, 165,165,247,247, 131,131,196,196];
function shout(speak){
  sfx("shout");
  if(speak && !muted && window.speechSynthesis){
    try{ const u = new SpeechSynthesisUtterance("עומרייייי!"); u.lang = "he-IL"; u.pitch = 1.7; u.rate = 0.85; speechSynthesis.cancel(); speechSynthesis.speak(u); }catch(e){}
  }
}
function musicStart(){
  musicStop();
  if(!AC) return;
  let i = 0;
  musicTimer = setInterval(()=>{
    if(muted || !S || S.paused || S.over) return;
    const n = MELODY[i % MELODY.length]; if(n) tone(n, 0.16, "square", 0.035);
    if(i % 2 === 0) tone(BASS[(i/2|0) % BASS.length], 0.22, "triangle", 0.07);
    i++;
  }, 190);
}
function musicStop(){ clearInterval(musicTimer); musicTimer = 0; }

/* ======================================================================
   DAILY MISSIONS
   ====================================================================== */
let todayMissions = [];
async function loadMissions(){
  try{ todayMissions = await rpc("sa_missions", {p_session:SESSION || null}) || []; }catch(e){ todayMissions = []; }
  paintMissions();
}
function paintMissions(){
  const el = $(".g-mis");
  if(!todayMissions.length){ el.style.display = "none"; return; }
  el.style.display = "block";
  const rew = todayMissions[0].reward;
  el.innerHTML = `<h4>🎯 משימות היום (+${rew}🔥 לכל אחת)</h4>` + todayMissions.map(m=>
    `<div class="${m.claimed?"ok":""}">${m.claimed ? "✅" : "⬜"} ${esc((MISSIONS[m.mission]||{t:m.mission}).t)}</div>`).join("")
    + (SESSION ? "" : `<div style="color:#6b5a45;font-size:12px">התחבר כדי לקבל את הפרסים</div>`);
}
async function claimMissions(){
  const done = todayMissions.filter(m=>!m.claimed && MISSIONS[m.mission] && MISSIONS[m.mission].ok(S.stats));
  const el = $(".end-m");
  if(!done.length){ el.textContent = ""; return; }
  if(!SESSION){ el.textContent = `🎯 השלמת ${done.length} משימות! התחבר כדי לקבל את הפרס`; return; }
  const got = [];
  for(const m of done){
    try{ const total = await rpc("sa_mission_claim", {p_session:SESSION, p_mission:m.mission}); m.claimed = true; wallet.coins = total; got.push(MISSIONS[m.mission].t); }
    catch(e){}
  }
  if(got.length){ el.textContent = `🎯 משימות הושלמו: ${got.join(" · ")} (+${got.length * todayMissions[0].reward}🔥)`; paintWallet(); paintMissions(); }
}

/* ======================================================================
   RESULTS / WALLET / SHOP / AVATAR / LEADERBOARD
   ====================================================================== */
let lastEarn = 0, saved = false, lastScore = 0, lastWon = false, myName = "";
async function saveResult(){
  const btn = $(".g-save-login");
  if(saved) return;
  if(!SESSION){
    btn.style.display = (lastScore > 0 || lastEarn > 0) ? "block" : "none";
    $(".end-e").textContent = "";
    loadLB();
    return;
  }
  btn.style.display = "none";
  saved = true;
  const msgs = [];
  if(lastEarn > 0){
    try{ const total = await rpc("sa_award", {p_session:SESSION, p_coins:lastEarn}); wallet.coins = total; msgs.push(`+${lastEarn} 🔥 נכנסו לארנק (יש לך ${total}) 🛒`); }
    catch(err){ msgs.push(errText(err)); }
  }
  if(lastScore > 0){
    try{
      const rank = await rpc("sa_score", {p_session:SESSION, p_score:lastScore, p_won:lastWon});
      myName = ME ? ME.name : "";
      msgs.push(rank === 1 ? "👑 מקום ראשון בטבלה!" : `🏆 מקום ${rank} בטבלה`);
    }catch(err){ msgs.push(errText(err)); }
  }
  $(".end-e").textContent = msgs.join(" · ");
  paintWallet();
  loadLB();
}

let wallet = {coins:0, owned:[], look:{}};
let look = {};
const invKey = ()=> "sauna_inv_" + (ME ? ME.name : "guest");
function getInv(){ try{ return JSON.parse(lsGet(invKey()) || "{}") || {}; }catch(e){ return {}; } }
function setInv(v){ lsSet(invKey(), JSON.stringify(v)); }
async function loadWallet(){
  if(!SESSION){ wallet = {coins:0, owned:[], look:{}}; look = {}; paintWallet(); if(renderer) applyLook(player, look); return; }
  try{
    const r = await rpc("sa_me", {p_session:SESSION});
    const w = Array.isArray(r) ? r[0] : r;
    if(w){ wallet = {coins:w.coins, owned:w.owned||[], look:w.look||{}}; look = wallet.look; }
  }catch(e){}
  paintWallet();
  if(renderer) applyLook(player, look);
}
function paintWallet(){
  root.querySelectorAll(".wal").forEach(e=>e.innerHTML = SESSION ? wallet.coins : `<button class="g-mini" data-a="login">🔐 התחבר כדי לאסוף ולקנות</button>`);
  const inv = getInv();
  const parts = Object.keys(inv).filter(k=>inv[k]>0 && ITEMS[k]).map(k=>ITEMS[k].e + (inv[k]>1?`x${inv[k]}`:""));
  $(".inv-line").textContent = parts.length ? "מוכן לריצה הבאה: " + parts.join(" ") : "";
  if($('[data-s="shop"]').classList.contains("on")) renderShop();
}
const AV_DEFAULT = {skin:"s2", hair:"short", hairc:"brown", suit:"blue"};
function renderAvatar(){
  const av = Object.assign({}, AV_DEFAULT, look.avatar || {});
  const hex = n => "#" + n.toString(16).padStart(6,"0");
  const row = (label, key, opts) => `<div class="g-av-row"><span>${label}</span>${opts.map(([v, txt, col])=>
    `<button class="${col?"sw":""} ${av[key]===v?"on":""}" data-av="${key}" data-v="${v}" ${col?`style="background:${col}" aria-label="${txt}"`:""}>${col?"":txt}</button>`).join("")}</div>`;
  $(".g-av").innerHTML =
    row("צבע עור", "skin", Object.keys(SKIN).map(k=>[k, k, hex(SKIN[k])])) +
    row("תסרוקת", "hair", [["short","קצר"],["long","ארוך"],["curly","מתולתל"],["pony","קוקו"],["spiky","קוצים"],["bald","קרחת"]]) +
    row("צבע שיער", "hairc", Object.keys(HAIRC).map(k=>[k, k, hex(HAIRC[k])])) +
    row("בגד ים", "suit", Object.keys(SUIT).map(k=>[k, k, hex(SUIT[k])]));
}
let avTimer = 0;
function setAvatar(key, v){
  const av = Object.assign({}, AV_DEFAULT, look.avatar || {}, {[key]:v});
  look = Object.assign({}, look, {avatar:av}); wallet.look = look;
  renderShop();
  if(renderer) applyLook(player, look);
  clearTimeout(avTimer);
  avTimer = setTimeout(async ()=>{
    try{ const lk = await rpc("sa_avatar", {p_session:SESSION, p_avatar:av}); if(lk){ look = lk; wallet.look = lk; } }
    catch(e){ toast(errText(e), true); }
  }, 500);
}
function renderShop(){
  $(".g-preview").innerHTML = figureHTML(look, "", true);
  renderAvatar();
  const inv = getInv();
  root.querySelectorAll(".g-items").forEach(sec=>{
    const slot = sec.dataset.sec;
    sec.innerHTML = Object.entries(ITEMS).filter(([,it])=>it.s===slot && !it.off).map(([k,it])=>{
      const icon = it.e || (it.c ? `<span style="display:inline-block;width:34px;height:18px;border-radius:4px;background:${it.c}"></span>`
                                 : `<span style="display:inline-block;width:30px;height:18px;background:#e8d7b0;clip-path:polygon(50% 0,100% 100%,0 100%)"></span>`);
      let b;
      if(slot === "power"){
        const have = inv[k] || 0, full = have >= (it.max||1);
        b = `<span class="g-inv">${have ? `יש לך: ${have}` : "&nbsp;"}</span>
             <button data-buy="${k}" ${full || wallet.coins < it.p ? "disabled":""}>${full ? "מלא ✔" : `קנה · ${it.p}🔥`}</button>`;
      } else if(wallet.owned.includes(k)){
        b = look[slot] === k ? `<button class="off" data-wear="${slot}" data-item="">להוריד</button>`
                             : `<button class="wear" data-wear="${slot}" data-item="${k}">ללבוש</button>`;
      } else {
        b = `<button data-buy="${k}" ${wallet.coins < it.p ? "disabled":""}>קנה · ${it.p}🔥</button>`;
      }
      return `<div class="g-item ${look[slot]===k?"on":""}"><span class="ie">${icon}</span><span>${it.n}</span>${it.d?`<span class="id">${it.d}</span>`:""}${b}</div>`;
    }).join("");
  });
}
async function buy(k){
  const it = ITEMS[k]; if(!it) return;
  try{
    const left = await rpc("sa_buy", {p_session:SESSION, p_item:k});
    wallet.coins = left;
    if(it.s === "power"){ const inv = getInv(); inv[k] = (inv[k]||0) + 1; setInv(inv); toast(`${it.e} ${it.n} מחכה לך בריצה הבאה!`); }
    else { wallet.owned.push(k); look = Object.assign({}, look, {[it.s]:k}); wallet.look = look; toast(`קנית ${it.n}! תראה איך זה יושב עליך 😎`); }
  }catch(e){ toast(errText(e), true); }
  paintWallet(); renderShop();
  if(renderer) applyLook(player, look);
}
async function wear(slot, k){
  try{
    const lk = await rpc("sa_equip", {p_session:SESSION, p_slot:slot, p_item:k||null});
    look = lk || {}; wallet.look = look;
  }catch(e){ toast(errText(e), true); }
  renderShop();
  if(renderer) applyLook(player, look);
}
function throwShampoo(){
  if(!S || !running || S.over || S.paused || S.swim || S.shampoo <= 0) return;
  S.shampoo--;
  const pw = $(".g-powers"); pw.querySelector("b").textContent = S.shampoo; if(!S.shampoo) pw.classList.remove("on");
  S.chaserSlip = S.t + 2.6; S.soapUntil = 0; S.pendingSoap = S.pendingSoap.filter(p=>p.msg);
  if(S.hits > 0){ S.hits--; flash(`${CHASER_NAME} החליקה על השמפו! 😂 +❤️`, 1.4); }
  else { S.fire += 5; flash(`${CHASER_NAME} החליקה על השמפו! 😂 +5🔥`, 1.4); }
}
async function loadLB(){
  let rows = [];
  try{ rows = await rpc("sauna_scores_top", {}); }catch(e){ root.querySelectorAll(".lb").forEach(l=>l.innerHTML = `<li>הטבלה לא נטענה 🥶</li>`); return; }
  const medals = ["🥇","🥈","🥉"];
  const html = rows.length ? rows.map((r,i)=>`
    <li class="${myName && r.name===myName ? "me":""}"><span class="r">${medals[i]||i+1}</span><span class="n">${esc(r.name)}${r.won?" 🧖":""}</span><span class="s">${r.score}</span>
    ${ADMIN_PIN ? `<button class="x" data-sdel="${r.id}" title="מחק">✕</button>`:""}</li>`).join("")
    : `<li>עוד אין שיאים. תהיה הראשון! 🏁</li>`;
  root.querySelectorAll(".lb").forEach(l=>l.innerHTML = html);
}

/* ---------- Open / close ---------- */
function open(){
  root.classList.add("on");
  document.documentElement.style.overflow = "hidden";
  const ok = init3D();
  $(".g-nogl").style.display = ok ? "none" : "block";
  resize3D();
  resetWorld();
  S = null; running = false;
  if(ok){ applyLook(player, look); startLoop(); }
  screen("start");
  paintMute();
  loadLB();
  loadWallet();
  loadMissions();
}
function close(){
  running = false; cancelAnimationFrame(raf); musicStop();
  resetWorld();
  root.classList.remove("on");
  document.documentElement.style.overflow = "";
}
root.addEventListener("click", async e=>{
  const a = e.target.closest("[data-a]");
  if(a){
    if(a.dataset.a === "play") play();
    if(a.dataset.a === "close") close();
    if(a.dataset.a === "resume"){ screen(null); countdown(2, ()=>{ if(S) S.paused = false; }); }
    if(a.dataset.a === "shop"){
      if(!SESSION){ openAuth(()=>{ screen("shop"); renderShop(); loadWallet(); }); return; }
      screen("shop"); renderShop(); loadWallet();
    }
    if(a.dataset.a === "login"){ openAuth(()=>loadWallet()); }
    if(a.dataset.a === "savelogin"){ openAuth(()=>saveResult()); }
    if(a.dataset.a === "back"){ screen(S && S.over ? "end" : "start"); paintWallet(); }
    if(a.dataset.a === "shampoo"){ throwShampoo(); }
    if(a.dataset.a === "mute"){ audioInit(); toggleMute(); }
    return;
  }
  const av = e.target.closest("[data-av]");
  if(av){ setAvatar(av.dataset.av, av.dataset.v); return; }
  const b = e.target.closest("[data-buy]");
  if(b){ b.disabled = true; buy(b.dataset.buy); return; }
  const w = e.target.closest("[data-wear]");
  if(w){ wear(w.dataset.wear, w.dataset.item); return; }
  if(e.target.closest(".g-close")){
    if(running && S && !S.over){ S.paused = true; screen("pause"); } else close();
    return;
  }
  const d = e.target.closest("[data-sdel]");
  if(d && ADMIN_PIN){
    if(!confirm("למחוק את השיא הזה?")) return;
    try{ await rpc("sauna_score_delete", {p_id:d.dataset.sdel, p_pin:ADMIN_PIN}); toast("השיא נמחק 🗑️"); }catch(err){ toast(errText(err), true); }
    loadLB();
  }
});
window.addEventListener("resize", ()=>{ if(root.classList.contains("on")) resize3D(); });
document.addEventListener("visibilitychange", ()=>{
  if(document.hidden && running && S && !S.over && !S.paused){ S.paused = true; screen("pause"); }
  if(AC){ if(document.hidden) AC.suspend(); else AC.resume(); }
});
const gbtn = document.getElementById("gameOpen");
if(gbtn) gbtn.addEventListener("click", open);
if(location.hash === "#game") setTimeout(open, 200);
window.saunaGame = { open, close, refresh: ()=>{ if(root.classList.contains("on")){ loadWallet(); loadLB(); loadMissions(); } } };
})();
