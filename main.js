// Scroll reveals
const io = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
  }
}, { threshold: 0.12 });
document.querySelectorAll('.reveal').forEach((el) => io.observe(el));

// Copy-to-clipboard for verify commands
document.querySelectorAll('.copy').forEach((btn) => {
  btn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(btn.dataset.copy);
      const old = btn.textContent;
      btn.textContent = 'copied';
      btn.classList.add('done');
      setTimeout(() => { btn.textContent = old; btn.classList.remove('done'); }, 1600);
    } catch { /* clipboard unavailable: leave the command visible to copy manually */ }
  });
});

// Interactive hero background: signal runners on a jittered lattice.
// Always moving, trails connect and dissolve; idle = node pulses, pointer = local glow.
(() => {
  const canvas = document.getElementById('hero-canvas');
  if (!canvas) return;
  const hero = canvas.parentElement;
  const ctx = canvas.getContext('2d');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const mouse = { x: -1e4, y: -1e4 };
  let pointerIn = false;
  let nodes = [], rows = 0, cols = 0, runners = [];
  let W = 0, H = 0, nextPulse = 0;
  const flares = new Map();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const GREEN = '20,241,149';
  const SLATE = '147,161,176';
  const KNN_K = 5; // neighbours a flashing dot connects to

  const nid = (i, j) => (i < 0 || j < 0 || i >= rows || j >= cols) ? -1 : i * cols + j;

  function build() {
    const r = hero.getBoundingClientRect();
    W = r.width; H = r.height;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    nodes = []; runners = []; flares.clear();
    const gap = W < 640 ? 82 : 98;
    const jit = Math.round(gap * 0.24);
    rows = Math.floor(H / gap) + 1;
    cols = Math.floor(W / gap) + 1;
    for (let i = 0; i < rows; i++)
      for (let j = 0; j < cols; j++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 0.04 + Math.random() * 0.09;
        nodes.push({
          x: j * gap + (Math.random() - 0.5) * jit * 2,
          y: i * gap + (Math.random() - 0.5) * jit * 2,
          dx: Math.cos(ang) * spd,
          dy: Math.sin(ang) * spd,
          ph: Math.random() * Math.PI * 2
        });
      }
    const n = 0; // no runners: only drifting dots, pulses and cursor reaction
    for (let k = 0; k < n; k++) runners.push(spawn());
  }

  function neighbors(idx) {
    const i = Math.floor(idx / cols), j = idx % cols;
    return [nid(i, j + 1), nid(i, j - 1), nid(i + 1, j), nid(i - 1, j)].filter((v) => v >= 0);
  }

  function spawn() {
    const from = Math.floor(Math.random() * nodes.length);
    const nb = neighbors(from);
    const to = nb[Math.floor(Math.random() * nb.length)];
    return { from, to, prog: Math.random(), speed: 0.003 + Math.random() * 0.004, trail: [] };
  }

  function step(t) {
    for (const n of nodes) {
      n.x += n.dx; n.y += n.dy;
      if (n.x < -12) n.x = W + 12; else if (n.x > W + 12) n.x = -12;
      if (n.y < -12) n.y = H + 12; else if (n.y > H + 12) n.y = -12;
    }
    for (let r = 0; r < runners.length; r++) {
      const rn = runners[r];
      rn.prog += rn.speed;
      if (rn.prog >= 1) {
        // arrive: flare the node, pick next hop with a directional bias
        flares.set(rn.to, { start: t, dur: 550 });
        const nb = neighbors(rn.to).filter((v) => v !== rn.from);
        const from = rn.from;
        rn.from = rn.to;
        rn.to = (nb.length && Math.random() < 0.75) ? nb[Math.floor(Math.random() * nb.length)] : from;
        rn.prog = 0;
        rn.speed = 0.003 + Math.random() * 0.004;
      }
      const a = nodes[rn.from], b = nodes[rn.to];
      const x = a.x + (b.x - a.x) * rn.prog;
      const y = a.y + (b.y - a.y) * rn.prog;
      rn.trail.push({ x, y });
      if (rn.trail.length > 9) rn.trail.shift();
    }
    for (const [i, f] of flares) if (t - f.start > f.dur) flares.delete(i);
    if (!pointerIn && !reduced && t >= nextPulse && flares.size < 3 && nodes.length) {
      const idx = Math.floor(Math.random() * nodes.length);
      flares.set(idx, { start: t, dur: 1200 });
      nextPulse = t + 900 + Math.random() * 2200;
    }
  }

  function line(x1, y1, x2, y2, alpha, color) {
    ctx.strokeStyle = 'rgba(' + color + ',' + alpha + ')';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }

  function draw(t) {
    ctx.clearRect(0, 0, W, H);
    const KR = W * 0.1; // neighbour radius: 10% of the visible width, recomputed per frame
    // nodes
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const f = flares.get(i);
      const fl = f ? Math.max(0, 1 - (t - f.start) / f.dur) : 0;
      const near = pointerIn ? Math.max(0, 1 - Math.hypot(n.x - mouse.x, n.y - mouse.y) / KR) : 0;
      const glow = Math.max(fl * 0.8, near * 0.8);
      const base = 0.13 + 0.07 * Math.sin(t / 1300 + n.ph);
      const a = Math.max(base, glow);
      ctx.fillStyle = glow > 0.04 ? 'rgba(' + GREEN + ',' + a + ')' : 'rgba(' + SLATE + ',' + Math.min(1, a) + ')';
      ctx.beginPath();
      ctx.arc(n.x, n.y, 1.5 + glow * 1.6, 0, Math.PI * 2);
      ctx.fill();
      // flare pulse: connect to the k nearest neighbours within the dynamic radius
      if (fl > 0.05) {
        const near = [];
        for (const m of nodes) {
          if (m === n) continue;
          const dx = m.x - n.x, dy = m.y - n.y;
          const d2 = dx * dx + dy * dy;
          if (d2 < KR * KR) near.push({ m, d2 });
        }
        near.sort((a, b) => a.d2 - b.d2);
        for (let k = 0; k < Math.min(KNN_K, near.length); k++) {
          const m = near[k].m;
          ctx.lineWidth = 1.4;
          line(n.x, n.y, m.x, m.y, fl * 0.85, GREEN);
          ctx.lineWidth = 1;
        }
      }
      // pointer: connect nearby nodes to the cursor
      if (near > 0.1) line(n.x, n.y, mouse.x, mouse.y, near * 0.4, GREEN);
    }
    // runner trails
    for (const rn of runners) {
      const tr = rn.trail;
      for (let k = 1; k < tr.length; k++) {
        const a = (k / tr.length) * 0.55;
        line(tr[k - 1].x, tr[k - 1].y, tr[k].x, tr[k].y, a, GREEN);
      }
      if (tr.length) {
        const head = tr[tr.length - 1];
        ctx.fillStyle = 'rgba(' + GREEN + ',0.85)';
        ctx.beginPath();
        ctx.arc(head.x, head.y, 1.9, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  function loop(t) { step(t); draw(t); requestAnimationFrame(loop); }

  function point(cx, cy) {
    const r = hero.getBoundingClientRect();
    mouse.x = cx - r.left;
    mouse.y = cy - r.top;
    if (reduced) draw(0);
  }

  window.addEventListener('mousemove', (e) => { pointerIn = true; point(e.clientX, e.clientY); }, { passive: true });
  window.addEventListener('mouseout', () => { pointerIn = false; mouse.x = -1e4; mouse.y = -1e4; });
  window.addEventListener('mousedown', (e) => { pointerIn = true; point(e.clientX, e.clientY); }, { passive: true });
  window.addEventListener('touchstart', (e) => { const t = e.touches[0]; if (t) { pointerIn = true; point(t.clientX, t.clientY); } }, { passive: true });
  window.addEventListener('touchmove', (e) => { const t = e.touches[0]; if (t) { pointerIn = true; point(t.clientX, t.clientY); } }, { passive: true });
  window.addEventListener('touchend', () => { pointerIn = false; mouse.x = -1e4; mouse.y = -1e4; });
  window.addEventListener('resize', () => { build(); if (reduced) draw(0); });

  build();
  if (reduced) draw(0); else requestAnimationFrame(loop);
})();

// Live devnet balance badge for the shared portfolio payer
(async () => {
  const PAYER = '9swJ3NhMEBAWZ77cde9HG8jmFWL9Y5rDszKYbyVvceQP';
  const dot = document.getElementById('devnet-dot');
  const text = document.getElementById('devnet-text');
  if (!dot || !text) return;
  try {
    const res = await fetch('https://api.devnet.solana.com', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getBalance', params: [PAYER] }),
    });
    const data = await res.json();
    const sol = data.result.value / 1e9;
    dot.classList.add('on');
    text.textContent = 'devnet online · ' + sol.toFixed(2) + ' SOL';
  } catch {
    text.textContent = 'devnet';
  }
})();
