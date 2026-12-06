// The page the phone opens after scanning the QR code: a finger-drawing pad that posts its
// strokes back to the computer it came from. Same page as the Mac app (PhoneSignaturePage.swift).
export const PHONE_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<meta name="theme-color" content="#f3f1eb">
<title>Sign · LahLah PDF</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;font-family:-apple-system,system-ui,sans-serif;background:#f3f1eb;color:#1c1b19;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}
  header{padding:18px 20px 6px}
  .brand{display:flex;align-items:center;gap:8px;font-weight:700;font-size:15px;margin-bottom:14px}
  .mark{width:26px;height:26px;border-radius:50%;background:#fff;border:2px solid #e8743b;display:flex;align-items:center;justify-content:center;font-size:14px}
  .badge{font-size:10px;font-weight:600;color:#405ccc;background:#e6ebfb;border-radius:6px;padding:2px 6px}
  h1{font-size:21px;margin:0}
  p{margin:4px 0 0;color:#6b6961;font-size:14px;line-height:1.35}
  .pad{position:relative;margin:12px 16px;background:#fff;border-radius:14px;border:1px solid rgba(0,0,0,.08);box-shadow:0 1px 2px rgba(28,27,25,.06),0 8px 24px rgba(28,27,25,.08);height:46vh;min-height:200px;touch-action:none}
  canvas{position:absolute;inset:0;width:100%;height:100%;border-radius:14px;touch-action:none}
  .line{position:absolute;left:8%;right:8%;bottom:26%;border-bottom:1.5px dashed rgba(0,0,0,.16);pointer-events:none}
  .x{position:absolute;left:8%;bottom:calc(26% + 6px);color:#e8743b;font-size:20px;pointer-events:none}
  .row{display:flex;gap:10px;margin:0 16px}
  button{flex:1;font:600 17px -apple-system,system-ui,sans-serif;padding:14px 8px;border-radius:12px;border:1px solid rgba(0,0,0,.08);background:#fff;color:#1c1b19}
  button.primary{flex:1.6;background:#1c1b19;border-color:#1c1b19;color:#fff}
  button:disabled{opacity:.4}
  #err{color:#b42318;margin:12px 16px;min-height:1em}
  #done{display:none;text-align:center;padding:70px 24px}
  #done .tick{font-size:60px}
</style>
</head>
<body>
<div id="main">
  <header>
    <div class="brand"><span class="mark">&#x270D;&#xFE0E;</span>LahLah PDF <span class="badge">Local</span></div>
    <h1>Sign below</h1>
    <p>Draw with your finger. Turn your phone sideways for more room.</p>
  </header>
  <div class="pad" id="pad"><div class="line"></div><div class="x">&#x2715;</div><canvas id="c"></canvas></div>
  <div class="row">
    <button id="undo">Undo</button>
    <button id="clear">Clear</button>
    <button id="send" class="primary" disabled>Use Signature</button>
  </div>
  <p id="err"></p>
</div>
<div id="done">
  <div class="tick" style="color:#e8743b">&#x2714;&#xFE0E;</div>
  <h1>Signature sent</h1>
  <p>It is saved on your computer. You can close this page.</p>
</div>
<script>
const c = document.getElementById('c'), pad = document.getElementById('pad'), ctx = c.getContext('2d');
const sendBtn = document.getElementById('send');
let strokes = [], cur = null;

function size() {
  const r = pad.getBoundingClientRect(), d = window.devicePixelRatio || 1;
  c.width = r.width * d; c.height = r.height * d;
  ctx.setTransform(d, 0, 0, d, 0, 0);
  draw();
}
function draw() {
  const r = pad.getBoundingClientRect();
  ctx.clearRect(0, 0, r.width, r.height);
  ctx.lineWidth = 2.6; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#0a1a54';
  for (const s of strokes) {
    ctx.beginPath();
    ctx.moveTo(s[0][0], s[0][1]);
    if (s.length === 1) ctx.lineTo(s[0][0] + 0.1, s[0][1]);
    for (let i = 1; i < s.length - 1; i++) {
      const mx = (s[i][0] + s[i + 1][0]) / 2, my = (s[i][1] + s[i + 1][1]) / 2;
      ctx.quadraticCurveTo(s[i][0], s[i][1], mx, my);
    }
    if (s.length > 1) { const l = s[s.length - 1]; ctx.lineTo(l[0], l[1]); }
    ctx.stroke();
  }
  sendBtn.disabled = strokes.length === 0;
}
function pt(e) {
  const r = c.getBoundingClientRect();
  return [Math.round((e.clientX - r.left) * 10) / 10, Math.round((e.clientY - r.top) * 10) / 10];
}
c.addEventListener('pointerdown', e => {
  e.preventDefault(); c.setPointerCapture(e.pointerId);
  cur = [pt(e)]; strokes.push(cur); draw();
});
c.addEventListener('pointermove', e => {
  if (!cur) return;
  e.preventDefault();
  const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
  for (const ev of (evs.length ? evs : [e])) {
    const p = pt(ev), l = cur[cur.length - 1];
    if (Math.hypot(p[0] - l[0], p[1] - l[1]) >= 1) cur.push(p);
  }
  draw();
});
const end = () => { cur = null; };
c.addEventListener('pointerup', end);
c.addEventListener('pointercancel', end);
document.getElementById('clear').onclick = () => { strokes = []; draw(); };
document.getElementById('undo').onclick = () => { strokes.pop(); draw(); };
sendBtn.onclick = async () => {
  sendBtn.disabled = true; sendBtn.textContent = 'Sending…';
  document.getElementById('err').textContent = '';
  try {
    const r = await fetch(location.pathname, {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({width: c.clientWidth, height: c.clientHeight, strokes})
    });
    if (!r.ok) throw new Error(await r.text());
    document.getElementById('main').style.display = 'none';
    document.getElementById('done').style.display = 'block';
  } catch (err) {
    document.getElementById('err').textContent = 'Could not send: ' + err.message;
    sendBtn.disabled = false; sendBtn.textContent = 'Use Signature';
  }
};
window.addEventListener('resize', size);
size();
</script>
</body>
</html>
`;
