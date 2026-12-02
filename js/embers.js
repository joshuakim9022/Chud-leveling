/* CHUD Leveling: slow orange embers drifting up behind the app (decoration only).
   One small canvas, ~1 particle per 22k px² (max 60). Stops while the tab is hidden, while a gate or
   Siege match is open (body.in-gate), and entirely when the device asks for reduced motion. */
(function(){
  const rm = window.matchMedia ? matchMedia('(prefers-reduced-motion: reduce)') : {matches:false};
  const cv = document.createElement('canvas'); cv.id = 'embers'; cv.setAttribute('aria-hidden', 'true');
  document.body.prepend(cv);
  const cx = cv.getContext('2d');
  let W = 0, H = 0, dpr = 1, parts = [], raf = 0, last = 0;

  const spawn = (p, anywhere) => {
    p.x = Math.random()*W; p.y = anywhere ? Math.random()*H : H + 10;
    p.vy = -(6 + Math.random()*18); p.vx = (Math.random() - .5)*6;
    p.r = .6 + Math.random()*1.6; p.ph = Math.random()*6.28; p.sw = .4 + Math.random()*1.2;
    p.a = .25 + Math.random()*.6; p.hue = 18 + Math.random()*22;
    return p;
  };
  function size(){
    dpr = Math.min(1.5, window.devicePixelRatio || 1);
    W = window.innerWidth; H = window.innerHeight;
    cv.width = Math.round(W*dpr); cv.height = Math.round(H*dpr);
    cx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const n = Math.min(60, Math.round(W*H/22000));
    while (parts.length < n) parts.push(spawn({}, true));
    parts.length = n;
  }
  function frame(t){
    raf = 0;
    if (document.hidden || rm.matches) return;
    if (document.body.classList.contains('in-gate')) { setTimeout(kick, 1000); return; }   // a game is open: check back later
    const dt = Math.min(.05, (t - last)/1000 || .016); last = t;
    cx.clearRect(0, 0, W, H);
    cx.globalCompositeOperation = 'lighter';
    for (const p of parts) {
      p.ph += dt*p.sw;
      p.x += (p.vx + Math.sin(p.ph)*8)*dt; p.y += p.vy*dt;
      if (p.y < -10 || p.x < -10 || p.x > W + 10) spawn(p, false);
      const fl = p.a*(.65 + .35*Math.sin(p.ph*3));
      cx.fillStyle = `hsla(${p.hue},100%,55%,${fl*.18})`;
      cx.beginPath(); cx.arc(p.x, p.y, p.r*3.2, 0, 6.283); cx.fill();
      cx.fillStyle = `hsla(${p.hue + 10},100%,68%,${fl})`;
      cx.beginPath(); cx.arc(p.x, p.y, p.r, 0, 6.283); cx.fill();
    }
    cx.globalCompositeOperation = 'source-over';
    raf = requestAnimationFrame(frame);
  }
  function kick(){ if (!raf && !document.hidden && !rm.matches) { last = performance.now(); raf = requestAnimationFrame(frame); } }
  function onMotion(){ if (rm.matches) { cancelAnimationFrame(raf); raf = 0; cx.clearRect(0, 0, W, H); } else kick(); }

  size();
  window.addEventListener('resize', size);
  document.addEventListener('visibilitychange', kick);
  if (rm.addEventListener) rm.addEventListener('change', onMotion);
  kick();
})();
