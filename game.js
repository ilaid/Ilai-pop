/* ======================================================================
   ברח לסאונה! – endless-runner mini game for the sauna sign-up page.
   Uses globals from sauna.html: rpc, esc, lsGet, lsSet, ADMIN_PIN, toast
   ====================================================================== */
(function(){
"use strict";

/* ---------- Settings (easy to change) ---------- */
const CHASER_NAME = "הרודף";       // ← שם הדמות שרודפת (יוחלף כשנקבל שם)
const DURATION    = 60;            // seconds to reach the sauna
const LIVES       = 3;             // hits until caught

/* ---------- Styles ---------- */
const css = `
#game{position:fixed;inset:0;z-index:90;background:#111;display:none;touch-action:none;user-select:none;-webkit-user-select:none;overscroll-behavior:none}
#game.on{display:block}
#game canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
#game .g-close{position:absolute;top:10px;left:10px;z-index:3;width:42px;height:42px;border-radius:50%;border:3px solid #fff;background:#0008;color:#fff;font-size:20px;font-weight:900;cursor:pointer}
#game .g-screen{position:absolute;inset:0;z-index:2;display:none;align-items:center;justify-content:center;padding:16px;background:#0009;overflow-y:auto}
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
#game .g-save{display:flex;gap:6px;margin-top:12px}
#game .g-save input{flex:1;min-width:0;border:2px solid #d9c59f;border-radius:12px;padding:10px;font-family:inherit;font-size:16px}
#game .g-save button{border:none;border-radius:12px;padding:10px 14px;font-family:inherit;font-weight:900;font-size:16px;background:#17a34a;color:#fff;cursor:pointer}
#game .g-lb{margin-top:14px;text-align:right}
#game .g-lb h4{font-weight:900;font-size:18px;color:#0d2f78;margin-bottom:6px;text-align:center}
#game .g-lb ol{list-style:none;display:grid;gap:4px}
#game .g-lb li{display:flex;align-items:center;gap:8px;background:#fff;border-radius:10px;padding:6px 10px;font-weight:700}
#game .g-lb li.me{background:#effcf3;outline:2px solid #17a34a}
#game .g-lb .r{width:26px;text-align:center}
#game .g-lb .n{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#game .g-lb .s{font-weight:900;color:#c8161d}
#game .g-lb .x{border:none;background:#ffe1e1;color:#c8161d;border-radius:8px;width:26px;height:26px;font-weight:900;cursor:pointer}
#game .g-count{position:absolute;inset:0;z-index:2;display:none;align-items:center;justify-content:center;pointer-events:none;
  font-family:inherit;font-weight:900;font-size:120px;color:#ffd21f;-webkit-text-stroke:4px #3a2200;paint-order:stroke fill}
#game .g-count.on{display:flex}
`;
const st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);

/* ---------- DOM ---------- */
const root = document.createElement("div");
root.id = "game";
root.innerHTML = `
  <canvas></canvas>
  <button class="g-close" aria-label="סגור">✕</button>
  <div class="g-count"></div>
  <div class="g-screen" data-s="start"><div class="g-box">
    <div class="g-title">ברח לסאונה!</div>
    <p class="g-story">נגמר האימון. הסאונה מחכה בסוף המסדרון…<br>
      אבל <b>${esc(CHASER_NAME)}</b> רודף אחריך עם <b>שמפו ביד אחת ומרכך ביד השנייה</b> 🧴🧴 ורוצה לעשות לך חפיפה!<br>
      יש לך <b>דקה</b> להגיע לסאונה. 3 החלקות – ונתפסת.</p>
    <div class="g-ctrl">
      <div>👆 החלקת אצבע למעלה = <b>קפיצה</b> (שלוליות, נחשולים, שלט "רטוב")</div>
      <div>👇 למטה = <b>החלקה</b> (מתחת לברזנט שנפל)</div>
      <div>👈 👉 ימינה / שמאלה = <b>לזוז מסלול</b></div>
      <div>🔥 תאסוף אש בדרך = נקודות</div>
    </div>
    <button class="g-btn" data-a="play">יאללה רצים! ▶</button>
    <div class="g-lb"><h4>🏆 טבלת השיאים</h4><ol class="lb">טוען…</ol></div>
  </div></div>
  <div class="g-screen" data-s="end"><div class="g-box">
    <div class="g-title end-t"></div>
    <p class="g-story end-p"></p>
    <div class="g-score end-s"></div>
    <div class="g-sub end-d"></div>
    <form class="g-save"><input maxlength="24" placeholder="השם שלך לטבלה" required><button type="submit">שמור שיא 🏆</button></form>
    <div class="g-lb"><h4>🏆 טבלת השיאים</h4><ol class="lb"></ol></div>
    <button class="g-btn" data-a="play">עוד סיבוב 🔄</button>
    <button class="g-btn alt" data-a="close">חזרה להרשמה</button>
  </div></div>
  <div class="g-screen" data-s="pause"><div class="g-box">
    <div class="g-title">הפסקה ⏸️</div>
    <p class="g-story">${esc(CHASER_NAME)} מחכה… עם השמפו.</p>
    <button class="g-btn" data-a="resume">ממשיכים ▶</button>
    <button class="g-btn alt" data-a="close">יציאה</button>
  </div></div>`;
document.body.appendChild(root);

if(!CanvasRenderingContext2D.prototype.roundRect){
  CanvasRenderingContext2D.prototype.roundRect = function(x,y,w,h){ this.rect(x,y,w,h); };
}
const cv = root.querySelector("canvas");
const ctx = cv.getContext("2d");
const $ = s => root.querySelector(s);
function screen(name){ root.querySelectorAll(".g-screen").forEach(e=>e.classList.toggle("on", e.dataset.s===name)); }

/* ---------- Geometry / projection ---------- */
let W=0, H=0, DPR=1, Y0=0, FX=0, FY=0;
const CH = 1.5;          // camera height
const HALF = 1.75;       // corridor half width
const WALL = 2.3;        // wall height
const RIDGE = 2.8;       // roof ridge
const PZ = 2.6;          // player distance from camera
const FAR = 46;
const NEAR = 0.9;
function resize(){
  DPR = Math.min(window.devicePixelRatio||1, 2);
  W = root.clientWidth; H = root.clientHeight;
  cv.width = Math.round(W*DPR); cv.height = Math.round(H*DPR);
  ctx.setTransform(DPR,0,0,DPR,0,0);
  Y0 = H*0.45;
  FY = Math.min(H*0.5, W*1.1);
  FX = Math.min(W*0.62, FY*0.85);
}
const px = (x,z)=> W/2 + x*FX/z;
const py = (y,z)=> Y0 + (CH-y)*FY/z;
function poly(pts, fill, stroke, lw){
  ctx.beginPath(); ctx.moveTo(pts[0][0],pts[0][1]);
  for(let i=1;i<pts.length;i++) ctx.lineTo(pts[i][0],pts[i][1]);
  ctx.closePath();
  if(fill){ctx.fillStyle=fill; ctx.fill();}
  if(stroke){ctx.strokeStyle=stroke; ctx.lineWidth=lw||1; ctx.stroke();}
}
const P = (x,y,z)=>[px(x,z),py(y,z)];
function hash(a,b){ let h = (a*374761393 + b*668265263)|0; h = (h^(h>>>13))*1274126177|0; return (h^(h>>>16))>>>0; }
const TILE = ["#dcbc84","#cfa96f","#a98470","#e7d1a2","#8f6c5c","#d6b47c","#c49a6a"];

/* ---------- Game state ---------- */
let S = null, raf = 0, last = 0;
function newState(){
  return { t:0, dist:0, v:13, lane:0, xv:0, jy:0, vy:0, slideUntil:0, hits:0, inv:0, slipUntil:0,
    fire:0, objs:[], spawn:1.2, msg:"", msgUntil:0, shake:0, chaser:0.15, over:false, won:false, paused:false };
}

/* ---------- Spawning ---------- */
const rnd = (a,b)=> a + Math.random()*(b-a);
const pick = a => a[Math.floor(Math.random()*a.length)];
function spawnPattern(){
  const z = FAR;
  const r = Math.random();
  const lanes = [-1,0,1];
  let blocked = [];
  if(r < 0.36){                       // puddles in 1–2 lanes
    const n = Math.random() < 0.45 ? 2 : 1;
    blocked = lanes.slice().sort(()=>Math.random()-0.5).slice(0,n);
    blocked.forEach(l=>S.objs.push({k:"puddle", lane:l, z}));
  } else if(r < 0.52){                // wet-floor sign
    const l = pick(lanes); blocked=[l];
    S.objs.push({k:"sign", lane:l, z});
  } else if(r < 0.70){                // puddle wave across everything
    S.objs.push({k:"wave", lane:9, z});
    flash("🌊 נחשול!", 0.9);
  } else if(r < 0.88){                // fallen tarp – slide
    if(Math.random() < 0.5){ S.objs.push({k:"tarp", lane:9, z}); }
    else { const l = pick(lanes); blocked=[l]; S.objs.push({k:"tarp", lane:l, z}); }
  }
  // fire coins in a free lane
  const free = lanes.filter(l=>!blocked.includes(l));
  if(free.length && Math.random() < 0.8){
    const l = pick(free), n = 3 + Math.floor(Math.random()*3);
    for(let i=0;i<n;i++) S.objs.push({k:"fire", lane:l, z: z + 3 + i*1.4});
  }
}

/* ---------- Input ---------- */
function act(dir){
  if(!S || S.over || S.paused || !running) return;
  if(dir==="L") S.lane = Math.max(-1, S.lane-1);
  if(dir==="R") S.lane = Math.min(1, S.lane+1);
  if(dir==="U" && S.jy <= 0.001){ S.vy = 6.4; S.slideUntil = 0; }
  if(dir==="D"){ if(S.jy > 0.05) S.vy = -9; S.slideUntil = S.t + 0.7; }
}
let tx=0, ty=0, tUsed=true;
cv.addEventListener("touchstart", e=>{ const t=e.changedTouches[0]; tx=t.clientX; ty=t.clientY; tUsed=false; }, {passive:true});
cv.addEventListener("touchmove", e=>{
  e.preventDefault();
  if(tUsed) return;
  const t=e.changedTouches[0], dx=t.clientX-tx, dy=t.clientY-ty;
  if(Math.max(Math.abs(dx),Math.abs(dy)) < 26) return;
  tUsed = true;
  if(Math.abs(dx) > Math.abs(dy)) act(dx<0?"L":"R"); else act(dy<0?"U":"D");
}, {passive:false});
// mouse drag for desktop
let mDown=false;
cv.addEventListener("mousedown", e=>{ mDown=true; tx=e.clientX; ty=e.clientY; tUsed=false; });
window.addEventListener("mouseup", ()=>mDown=false);
cv.addEventListener("mousemove", e=>{
  if(!mDown || tUsed) return;
  const dx=e.clientX-tx, dy=e.clientY-ty;
  if(Math.max(Math.abs(dx),Math.abs(dy)) < 26) return;
  tUsed=true; if(Math.abs(dx)>Math.abs(dy)) act(dx<0?"L":"R"); else act(dy<0?"U":"D");
});
window.addEventListener("keydown", e=>{
  if(!root.classList.contains("on")) return;
  const k = e.key;
  const map = {ArrowLeft:"L",a:"L",ArrowRight:"R",d:"R",ArrowUp:"U",w:"U"," ":"U",ArrowDown:"D",s:"D"};
  if(map[k]){ e.preventDefault(); act(map[k]); }
  if(k==="Escape") close();
});

/* ---------- Helpers ---------- */
function flash(m, d){ S.msg = m; S.msgUntil = S.t + (d||1); }
function hit(kind){
  if(S.t < S.inv) return;
  S.hits++; S.inv = S.t + 1.4; S.shake = 0.35; S.slipUntil = S.t + 0.6;
  if(navigator.vibrate) try{navigator.vibrate(120)}catch(e){}
  flash(kind==="tarp" ? "נתקעת בברזנט! 😵" : kind==="sign" ? "נכנסת בשלט! 🚧" : "החלקת! 💦", 1);
  if(S.hits >= LIVES) end(false);
}
function progress(){ return Math.min(1, S.t/DURATION); }
function score(){
  return Math.min(3000, S.fire*10 + Math.floor(progress()*300) + (S.won ? 500 + (LIVES - S.hits)*150 : 0));
}

/* ---------- Update ---------- */
function update(dt){
  S.t += dt;
  S.v = 13 + S.t*0.12;
  const d = S.v*dt;
  S.dist += d;
  // lane smoothing
  S.xv += (S.lane - S.xv) * Math.min(1, dt*14);
  // jump physics
  if(S.jy > 0 || S.vy > 0){ S.vy -= 17*dt; S.jy = Math.max(0, S.jy + S.vy*dt); if(S.jy===0) S.vy = 0; }
  // spawn
  if(S.t < DURATION - 4){
    S.spawn -= dt;
    if(S.spawn <= 0){ spawnPattern(); S.spawn = Math.max(0.55, 1.25 - S.t*0.011) + Math.random()*0.35; }
  }
  // move + collide
  const myLane = Math.round(S.xv);
  const sliding = S.t < S.slideUntil;
  for(const o of S.objs){
    const pz = o.z; o.z -= d;
    if(o.done) continue;
    const same = o.lane === 9 || o.lane === myLane;
    if(o.k === "fire"){
      if(same && Math.abs(o.z - PZ) < 0.7 && S.jy < 1.4){ o.done = true; S.fire++; }
      continue;
    }
    if(pz >= PZ && o.z < PZ){
      o.done = true;
      if(!same) continue;
      if(o.k === "puddle" && S.jy < 0.3) hit("puddle");
      else if(o.k === "wave" && S.jy < 0.4) hit("wave");
      else if(o.k === "sign" && S.jy < 0.6) hit("sign");
      else if(o.k === "tarp" && !sliding) hit("tarp");
    }
  }
  S.objs = S.objs.filter(o => o.z > NEAR && !(o.k==="fire" && o.done));
  // chaser closeness
  const target = [0.16, 0.36, 0.58, 1][Math.min(S.hits,3)] + (S.t < S.inv ? 0.14 : 0);
  S.chaser += (target - S.chaser) * Math.min(1, dt*3);
  if(S.shake > 0) S.shake -= dt;
  if(S.t >= DURATION && !S.over) end(true);
}

/* ---------- Drawing ---------- */
function drawCorridor(){
  // ceiling + far glow
  ctx.fillStyle = "#cfd3d8"; ctx.fillRect(0,0,W,Y0+2);
  ctx.fillStyle = "#b9a17a"; ctx.fillRect(0,Y0,W,H-Y0);
  // floor tiles
  const TD = 0.7;
  const base = S.dist % TD, startRow = Math.floor(S.dist / TD);
  const maxI = Math.ceil(30/TD);
  for(let i=maxI;i>=0;i--){
    const za = Math.max(NEAR, i*TD - base), zb = i*TD - base + TD;
    if(zb <= NEAR) continue;
    const row = startRow + i;
    for(let c=0;c<5;c++){
      const xa = -HALF + c*0.7, xb = xa + 0.7;
      poly([P(xa,0,zb),P(xb,0,zb),P(xb,0,za),P(xa,0,za)], TILE[hash(row,c)%TILE.length], "rgba(80,60,40,.35)", 1);
    }
  }
  // walls (white tarp)
  const gL = ctx.createLinearGradient(0,0,W*0.4,0); gL.addColorStop(0,"#f4f4f2"); gL.addColorStop(1,"#d9dadc");
  poly([P(-HALF,0,NEAR),P(-HALF,WALL,NEAR),P(-HALF,WALL,FAR),P(-HALF,0,FAR)], gL);
  const gR = ctx.createLinearGradient(W,0,W*0.6,0); gR.addColorStop(0,"#f4f4f2"); gR.addColorStop(1,"#d9dadc");
  poly([P(HALF,0,NEAR),P(HALF,WALL,NEAR),P(HALF,WALL,FAR),P(HALF,0,FAR)], gR);
  // ceiling panels
  poly([P(-HALF,WALL,NEAR),P(0,RIDGE,NEAR),P(0,RIDGE,FAR),P(-HALF,WALL,FAR)], "#e3e5e8");
  poly([P(HALF,WALL,NEAR),P(0,RIDGE,NEAR),P(0,RIDGE,FAR),P(HALF,WALL,FAR)], "#d5d8dc");
  // far opening (bright) – or the sauna door
  const doorZ = PZ + Math.max(0, DURATION - S.t) * S.v;
  const endZ = Math.min(FAR, doorZ);
  if(doorZ < FAR) drawSaunaWall(doorZ);
  else {
    poly([P(-HALF,0,FAR),P(-HALF,WALL,FAR),P(0,RIDGE,FAR),P(HALF,WALL,FAR),P(HALF,0,FAR)], "#fbf6ea");
    poly([P(-0.5,0,FAR),P(-0.5,1.9,FAR),P(0.5,1.9,FAR),P(0.5,0,FAR)], "#c9ced6");
  }
  // frames (aluminium arches)
  const SP = 2.2, fb = S.dist % SP, fRow = Math.floor(S.dist / SP);
  for(let i=Math.floor(endZ/SP); i>=0; i--){
    const z = i*SP - fb + SP;
    if(z <= NEAR || z > endZ) continue;
    const lw = Math.max(1, 0.07*FX/z);
    ctx.lineJoin = "round";
    ctx.beginPath();
    const pts = [P(-HALF,0,z),P(-HALF,WALL,z),P(0,RIDGE,z),P(HALF,WALL,z),P(HALF,0,z)];
    ctx.moveTo(pts[0][0],pts[0][1]); for(const p of pts.slice(1)) ctx.lineTo(p[0],p[1]);
    ctx.strokeStyle = "#a9adb3"; ctx.lineWidth = lw; ctx.stroke();
    // diagonal brace every other frame
    if((fRow + i) % 2 === 0 && z + SP < endZ){
      ctx.beginPath(); ctx.moveTo(...P(-HALF,0.1,z)); ctx.lineTo(...P(-HALF,WALL,z+SP));
      ctx.moveTo(...P(HALF,0.1,z)); ctx.lineTo(...P(HALF,WALL,z+SP));
      ctx.strokeStyle = "#9fa3a9"; ctx.lineWidth = lw*0.7; ctx.stroke();
    }
    // ceiling light
    if((fRow + i) % 2 === 1){
      const a = P(-0.12,RIDGE-0.05,z), b = P(0.12,RIDGE-0.05,z+0.9);
      ctx.fillStyle = "#fffbe6"; ctx.fillRect(Math.min(a[0],b[0]), Math.min(a[1],b[1]), Math.abs(b[0]-a[0])+1, Math.abs(b[1]-a[1])+2);
    }
    // red cable along right wall top
  }
  ctx.beginPath(); ctx.moveTo(...P(HALF-0.05,WALL-0.05,NEAR)); ctx.lineTo(...P(HALF-0.05,WALL-0.05,endZ));
  ctx.strokeStyle = "#b8343a"; ctx.lineWidth = 2; ctx.stroke();
}
function drawSaunaWall(z){
  // wooden wall filling the corridor end
  poly([P(-HALF,0,z),P(-HALF,WALL,z),P(0,RIDGE,z),P(HALF,WALL,z),P(HALF,0,z)], "#8a5a2b", "#3d250e", 2);
  const s = FX/z;
  for(let y=0.25;y<WALL;y+=0.25){ ctx.beginPath(); ctx.moveTo(...P(-HALF,y,z)); ctx.lineTo(...P(HALF,y,z)); ctx.strokeStyle="#6e4419"; ctx.lineWidth=Math.max(1,0.02*s); ctx.stroke(); }
  // door
  poly([P(-0.5,0,z),P(-0.5,1.95,z),P(0.5,1.95,z),P(0.5,0,z)], "#5e3a17", "#2b1a08", Math.max(1,0.05*s));
  poly([P(-0.28,1.25,z),P(-0.28,1.7,z),P(0.28,1.7,z),P(0.28,1.25,z)], "#ffcf7a");
  // sign
  const a = P(-0.9,2.05,z), b = P(0.9,2.45,z);
  ctx.fillStyle = "#0b1f4d"; ctx.fillRect(a[0], b[1], b[0]-a[0], a[1]-b[1]);
  ctx.strokeStyle = "#ffd21f"; ctx.lineWidth = Math.max(1,0.04*s); ctx.strokeRect(a[0], b[1], b[0]-a[0], a[1]-b[1]);
  ctx.fillStyle = "#ffd21f"; ctx.font = `900 ${Math.max(8,0.3*s)}px Rubik, sans-serif`;
  ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.direction = "rtl";
  ctx.fillText("🔥 סאונה 🔥", (a[0]+b[0])/2, (a[1]+b[1])/2);
  // steam
  ctx.fillStyle = "rgba(255,255,255,.5)";
  for(let i=0;i<4;i++){ const q = P(-0.4+i*0.27, 2.0 + ((S.t*0.8+i*0.3)%1)*0.7, z); ctx.beginPath(); ctx.arc(q[0], q[1], Math.max(2,0.12*s), 0, 7); ctx.fill(); }
}
function drawObj(o){
  const z = o.z; if(z < NEAR || z > FAR) return;
  const s = FX/z;
  const x = o.lane === 9 ? 0 : o.lane;
  if(o.k === "puddle"){
    const c = P(x,0,z), ry = Math.max(1,(py(0,z-0.5)-py(0,z+0.5))/2);
    const g = ctx.createRadialGradient(c[0],c[1],1,c[0],c[1],0.45*s);
    g.addColorStop(0,"rgba(120,200,255,.95)"); g.addColorStop(1,"rgba(30,120,220,.85)");
    ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(c[0],c[1],0.45*s,ry,0,0,7); ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,.7)"; ctx.beginPath(); ctx.ellipse(c[0]-0.12*s,c[1]-ry*0.25,0.12*s,ry*0.25,0,0,7); ctx.fill();
  } else if(o.k === "wave"){
    const top = 0.45;
    ctx.beginPath();
    ctx.moveTo(...P(-HALF,0,z));
    for(let i=0;i<=20;i++){ const xx = -HALF + i*(2*HALF/20); ctx.lineTo(px(xx,z), py(top + Math.sin(i*1.3 + S.t*8)*0.07, z)); }
    ctx.lineTo(...P(HALF,0,z)); ctx.closePath();
    const g = ctx.createLinearGradient(0,py(top,z),0,py(0,z)); g.addColorStop(0,"#7fd3ff"); g.addColorStop(1,"#0a6fd6");
    ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = "#fff"; ctx.lineWidth = Math.max(1.5,0.06*s); ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,.9)";
    for(let i=0;i<7;i++){ ctx.beginPath(); ctx.arc(px(-HALF+0.3+i*0.5,z), py(top+0.05,z), Math.max(1.5,0.06*s), 0, 7); ctx.fill(); }
  } else if(o.k === "sign"){
    const bl = P(x-0.28,0,z), br = P(x+0.28,0,z), tp = P(x,0.8,z);
    poly([bl,[tp[0]-0.1*s,tp[1]],[tp[0]+0.1*s,tp[1]],br], "#ffd21f", "#a87a00", Math.max(1,0.03*s));
    const c = P(x,0.42,z);
    poly([[c[0],c[1]-0.17*s],[c[0]-0.15*s,c[1]+0.1*s],[c[0]+0.15*s,c[1]+0.1*s]], null, "#111", Math.max(1,0.03*s));
    ctx.fillStyle="#111"; ctx.font=`900 ${Math.max(6,0.17*s)}px Rubik,sans-serif`; ctx.textAlign="center"; ctx.textBaseline="middle";
    ctx.fillText("!", c[0], c[1]+0.01*s);
    ctx.font=`800 ${Math.max(5,0.08*s)}px Rubik,sans-serif`; ctx.direction="rtl"; ctx.fillText("זהירות רטוב", c[0], py(0.12,z));
  } else if(o.k === "tarp"){
    const w = o.lane === 9 ? HALF : 0.5;
    const yb = 0.85;
    const a = P(x-w,WALL,z), b = P(x+w,yb,z);
    ctx.fillStyle = "rgba(245,245,242,.96)"; ctx.fillRect(a[0], a[1], b[0]-a[0], b[1]-a[1]);
    ctx.strokeStyle = "#c6c8cc"; ctx.lineWidth = Math.max(1,0.015*s);
    for(let i=1;i<6;i++){ const xx = a[0] + (b[0]-a[0])*i/6; ctx.beginPath(); ctx.moveTo(xx,a[1]); ctx.lineTo(xx+0.03*s,b[1]); ctx.stroke(); }
    ctx.fillStyle = "#8d9197"; ctx.fillRect(a[0], b[1]-0.05*s, b[0]-a[0], 0.08*s);
    ctx.fillStyle = "#c8161d"; ctx.font = `900 ${Math.max(6,0.16*s)}px Rubik,sans-serif`; ctx.textAlign="center"; ctx.textBaseline="middle"; ctx.direction="rtl";
    ctx.fillText("⬇ להתכופף", (a[0]+b[0])/2, py(1.2,z));
  } else if(o.k === "fire"){
    const c = P(x, 0.55 + Math.sin(S.t*6 + z)*0.06, z);
    ctx.font = `${Math.max(8,0.42*s)}px serif`; ctx.textAlign="center"; ctx.textBaseline="middle";
    ctx.fillText("🔥", c[0], c[1]);
  }
}
function drawPlayer(){
  const z = PZ, s = FY/z, sx = FX/z;
  const x = px(S.xv, z), floor = py(0, z), y = py(S.jy, z);
  const sliding = S.t < S.slideUntil;
  const blink = S.t < S.inv && Math.floor(S.t*12)%2 === 0;
  // shadow
  ctx.fillStyle = "rgba(0,0,0,.25)"; ctx.beginPath(); ctx.ellipse(x, floor, 0.32*sx*(1-S.jy*0.2), 0.06*s, 0, 0, 7); ctx.fill();
  if(blink) return;
  ctx.save();
  ctx.translate(x, y);
  if(S.t < S.slipUntil) ctx.rotate(Math.sin((S.slipUntil - S.t)*18)*0.35);
  const h = (sliding ? 0.55 : 1.1) * s, u = h/10;
  const run = S.jy > 0 || sliding ? 0 : Math.sin(S.t*16);
  ctx.lineCap = "round";
  if(!sliding){
    // legs
    ctx.strokeStyle = "#e0a77c"; ctx.lineWidth = 1.3*u;
    ctx.beginPath(); ctx.moveTo(-0.8*u,-3.6*u); ctx.lineTo(-0.9*u, -0.6*u + run*0.9*u); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0.8*u,-3.6*u); ctx.lineTo(0.9*u, -0.6*u - run*0.9*u); ctx.stroke();
    // flip-flops
    ctx.fillStyle = "#1546a8";
    ctx.fillRect(-1.6*u, -0.7*u + run*0.9*u, 1.4*u, 0.6*u); ctx.fillRect(0.2*u, -0.7*u - run*0.9*u, 1.4*u, 0.6*u);
  } else {
    ctx.fillStyle = "#e0a77c"; ctx.fillRect(-2*u, -1.2*u, 4*u, 1.2*u);
  }
  // towel
  const ty = sliding ? -2.6*u : -5*u;
  ctx.fillStyle = "#fff"; ctx.fillRect(-2*u, ty, 4*u, 1.8*u);
  ctx.fillStyle = "#1aa3ff"; ctx.fillRect(-2*u, ty+0.6*u, 4*u, 0.4*u);
  // torso
  const tt = sliding ? -5.2*u : -8.6*u;
  ctx.fillStyle = "#e9b38a"; ctx.beginPath(); ctx.roundRect(-1.8*u, tt, 3.6*u, (ty - tt) + 0.2*u, 1.2*u); ctx.fill();
  // arms
  ctx.strokeStyle = "#e0a77c"; ctx.lineWidth = 1.1*u;
  ctx.beginPath(); ctx.moveTo(-1.8*u, tt+0.8*u); ctx.lineTo(-2.8*u, tt+3.4*u - run*u); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(1.8*u, tt+0.8*u); ctx.lineTo(2.8*u, tt+3.4*u + run*u); ctx.stroke();
  // head (from behind)
  ctx.fillStyle = "#e9b38a"; ctx.beginPath(); ctx.arc(0, tt-1.3*u, 1.4*u, 0, 7); ctx.fill();
  ctx.fillStyle = "#3b2414"; ctx.beginPath(); ctx.arc(0, tt-1.5*u, 1.4*u, Math.PI*0.95, Math.PI*2.05); ctx.fill();
  ctx.restore();
}
function drawChaser(){
  const lvl = S.chaser;
  const h = Math.min(H*0.42, W*0.8);
  const u = h/12;
  const baseX = Math.max(W*0.2, 5.8*u) + Math.sin(S.t*3)*6;
  const top = H - h*lvl - 4 + Math.abs(Math.sin(S.t*9))*6;
  ctx.save(); ctx.translate(baseX, top);
  // body
  ctx.fillStyle = "#7c3aed"; ctx.beginPath(); ctx.roundRect(-2.6*u, 2.6*u, 5.2*u, 9*u, 1.6*u); ctx.fill();
  // arms up holding bottles
  ctx.strokeStyle = "#e9b38a"; ctx.lineWidth = 1.1*u; ctx.lineCap = "round";
  const wv = Math.sin(S.t*10)*0.5*u;
  ctx.beginPath(); ctx.moveTo(-2.4*u,3.4*u); ctx.lineTo(-4.4*u,0.4*u+wv); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(2.4*u,3.4*u); ctx.lineTo(4.4*u,0.4*u-wv); ctx.stroke();
  bottle(-4.6*u, -2.2*u+wv, u, "#1aa3ff", "שמפו");
  bottle(4.6*u, -2.2*u-wv, u, "#ff6fb1", "מרכך");
  // head
  ctx.fillStyle = "#e9b38a"; ctx.beginPath(); ctx.arc(0, 1*u, 2*u, 0, 7); ctx.fill();
  // shower cap
  ctx.fillStyle = "#ffe14d"; ctx.beginPath(); ctx.arc(0, 0.4*u, 2.2*u, Math.PI, 0); ctx.fill();
  ctx.fillStyle = "#fff"; for(let i=-2;i<=2;i++){ ctx.beginPath(); ctx.arc(i*0.9*u, 0.4*u, 0.35*u, 0, 7); ctx.fill(); }
  // face: angry eyebrows + grin
  ctx.strokeStyle = "#222"; ctx.lineWidth = 0.35*u;
  ctx.beginPath(); ctx.moveTo(-1.3*u,0.6*u); ctx.lineTo(-0.4*u,1*u); ctx.moveTo(1.3*u,0.6*u); ctx.lineTo(0.4*u,1*u); ctx.stroke();
  ctx.fillStyle = "#222"; ctx.beginPath(); ctx.arc(-0.8*u,1.4*u,0.25*u,0,7); ctx.arc(0.8*u,1.4*u,0.25*u,0,7); ctx.fill();
  ctx.beginPath(); ctx.arc(0,2*u,0.9*u,0.1*Math.PI,0.9*Math.PI); ctx.stroke();
  // name tag
  ctx.font = `900 ${Math.max(12,1.1*u)}px Rubik,sans-serif`; ctx.textAlign="center"; ctx.textBaseline="bottom"; ctx.direction="rtl";
  ctx.lineWidth = 4; ctx.strokeStyle = "#000"; ctx.strokeText(CHASER_NAME, 0, -4.4*u);
  ctx.fillStyle = "#fff"; ctx.fillText(CHASER_NAME, 0, -4.4*u);
  ctx.restore();
}
function bottle(x,y,u,color,label){
  ctx.fillStyle = color; ctx.beginPath(); ctx.roundRect(x-1*u, y, 2*u, 3.4*u, 0.6*u); ctx.fill();
  ctx.fillStyle = "#fff"; ctx.fillRect(x-0.4*u, y-0.8*u, 0.8*u, 0.9*u);
  ctx.fillStyle = "#fff"; ctx.font = `800 ${Math.max(7,0.62*u)}px Rubik,sans-serif`; ctx.textAlign="center"; ctx.textBaseline="middle"; ctx.direction="rtl";
  ctx.fillText(label, x, y+1.7*u);
}
function drawHUD(){
  const pad = 12, top = 60;
  // progress bar
  const bw = W - pad*2 - 60, bx = pad + 60;
  ctx.fillStyle = "rgba(11,31,77,.85)"; ctx.beginPath(); ctx.roundRect(bx-4, 12, bw+8, 34, 17); ctx.fill();
  ctx.fillStyle = "#ffffff33"; ctx.beginPath(); ctx.roundRect(bx+30, 24, bw-60, 10, 5); ctx.fill();
  ctx.fillStyle = "#ffd21f"; ctx.beginPath(); ctx.roundRect(bx+30, 24, (bw-60)*progress(), 10, 5); ctx.fill();
  ctx.font = "20px serif"; ctx.textAlign="center"; ctx.textBaseline="middle";
  ctx.fillText("🏃", bx+30 + (bw-60)*progress(), 29);
  ctx.fillText("🧖", bx+bw-14, 29);
  ctx.font = "800 13px Rubik,sans-serif"; ctx.fillStyle="#fff"; ctx.fillText(Math.max(0,Math.ceil(DURATION - S.t))+"″", bx+14, 29);
  // lives + score
  ctx.font = "22px serif"; ctx.textAlign = "right";
  ctx.fillText("❤️".repeat(Math.max(0,LIVES - S.hits)) + "🖤".repeat(Math.min(LIVES,S.hits)), W - pad, top+4);
  ctx.textAlign = "left"; ctx.font = "900 22px Rubik,sans-serif"; ctx.fillStyle = "#fff";
  ctx.lineWidth = 4; ctx.strokeStyle = "#0b1f4d";
  ctx.strokeText("🔥 " + S.fire, pad, top+4); ctx.fillText("🔥 " + S.fire, pad, top+4);
  // message
  if(S.t < S.msgUntil){
    ctx.font = `900 ${Math.min(44, W*0.1)}px Rubik,sans-serif`; ctx.textAlign="center"; ctx.direction="rtl";
    ctx.lineWidth = 6; ctx.strokeStyle = "#3a2200"; ctx.fillStyle = "#ffd21f";
    ctx.strokeText(S.msg, W/2, H*0.24); ctx.fillText(S.msg, W/2, H*0.24);
  }
}
function draw(){
  ctx.save();
  if(S.shake > 0) ctx.translate((Math.random()-0.5)*14, (Math.random()-0.5)*10);
  drawCorridor();
  const objs = S.objs.slice().sort((a,b)=>b.z-a.z);
  // objects farther than the player, then player, then nearer objects
  for(const o of objs) if(o.z >= PZ) drawObj(o);
  drawPlayer();
  for(const o of objs) if(o.z < PZ) drawObj(o);
  drawChaser();
  ctx.restore();
  drawHUD();
}

/* ---------- Loop ---------- */
let running = false;
function frame(ts){
  raf = requestAnimationFrame(frame);
  const dt = Math.min(0.05, (ts - last)/1000 || 0); last = ts;
  if(running && !S.paused && !S.over) update(dt);
  draw();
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
function play(){
  screen(null);
  S = newState(); running = false;
  startLoop();
  countdown(3, ()=>{ running = true; });
}
function end(won){
  S.over = true; S.won = won; running = false;
  const sc = score();
  $(".end-t").textContent = won ? "הגעת לסאונה! 🧖🔥" : "נתפסת! 🧴🧴";
  $(".end-p").textContent = won
    ? (S.hits === 0 ? "בלי החלקה אחת! המציל מוריד בפניך את הכובע 🎩" : `ברחת מ${CHASER_NAME} עם ${LIVES - S.hits} לבבות. חפיפה נדחתה!`)
    : `${CHASER_NAME} תפס אותך ועשה לך חפיפה מלאה. עם מרכך. פעמיים.`;
  $(".end-s").textContent = sc;
  $(".end-d").textContent = `🔥 ${S.fire} אש · ${Math.round(progress()*100)}% מהמסדרון`;
  const inp = $(".g-save input"); inp.value = lsGet("sauna_game_name") || lsGet("sauna_name") || "";
  $(".g-save").style.display = sc > 0 ? "flex" : "none";
  $(".g-save button").disabled = false;
  lastScore = sc; lastWon = won; myName = "";
  setTimeout(()=>screen("end"), 700);
  loadLB();
}

/* ---------- Leaderboard ---------- */
let lastScore = 0, lastWon = false, myName = "";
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
$(".g-save").addEventListener("submit", async e=>{
  e.preventDefault();
  const name = $(".g-save input").value.trim();
  if(!name) return;
  $(".g-save button").disabled = true;
  try{
    const rank = await rpc("sauna_score_add", {p_name:name, p_score:lastScore, p_won:lastWon});
    lsSet("sauna_game_name", name); myName = name;
    toast(rank === 1 ? "👑 מקום ראשון! אתה מלך המסדרון!" : `נשמר! אתה במקום ${rank} 🏆`);
    $(".g-save").style.display = "none";
  }catch(err){ toast(errText(err), true); $(".g-save button").disabled = false; }
  loadLB();
});

/* ---------- Open / close ---------- */
function open(){
  root.classList.add("on");
  document.documentElement.style.overflow = "hidden";
  resize();
  S = newState(); running = false;
  startLoop();
  screen("start");
  loadLB();
}
function close(){
  running = false; cancelAnimationFrame(raf);
  root.classList.remove("on");
  document.documentElement.style.overflow = "";
}
root.addEventListener("click", async e=>{
  const a = e.target.closest("[data-a]");
  if(a){
    if(a.dataset.a === "play") play();
    if(a.dataset.a === "close") close();
    if(a.dataset.a === "resume"){ screen(null); countdown(2, ()=>{ S.paused = false; }); }
    return;
  }
  if(e.target.closest(".g-close")){
    if(running && !S.over){ S.paused = true; screen("pause"); } else close();
    return;
  }
  const d = e.target.closest("[data-sdel]");
  if(d && ADMIN_PIN){
    if(!confirm("למחוק את השיא הזה?")) return;
    try{ await rpc("sauna_score_delete", {p_id:d.dataset.sdel, p_pin:ADMIN_PIN}); toast("השיא נמחק 🗑️"); }catch(err){ toast(errText(err), true); }
    loadLB();
  }
});
window.addEventListener("resize", ()=>{ if(root.classList.contains("on")) resize(); });
document.addEventListener("visibilitychange", ()=>{
  if(document.hidden && running && S && !S.over && !S.paused){ S.paused = true; screen("pause"); }
});
const btn = document.getElementById("gameOpen");
if(btn) btn.addEventListener("click", open);
if(location.hash === "#game") setTimeout(open, 200);
window.saunaGame = { open, close };
})();
