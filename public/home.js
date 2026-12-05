(function () {
  var reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  var $ = function (id) { return document.getElementById(id); };

  function crowd(cv, opts) {
    if (!cv || !cv.getContext) return;
    var ctx = cv.getContext("2d"), dpr = Math.min(devicePixelRatio || 1, 2), W, H, pts = [], t = 0, visible = true;
    function size() {
      W = cv.clientWidth; H = cv.clientHeight;
      cv.width = W * dpr; cv.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      var gap = W < 700 ? 22 : 18; pts = [];
      for (var y = gap / 2; y < H; y += gap) for (var x = gap / 2; x < W; x += gap)
        pts.push({ x: x + (Math.random() - .5) * 8, y: y + (Math.random() - .5) * 8, ph: Math.random() * 6.28, r: 1 + Math.random() * 1.2, h: 0 });
      pick();
    }
    function pick() {
      if (!pts.length) return;
      pts.forEach(function (p) { p.h = 0; });
      var zx = opts.zone ? W * opts.zone : W / 2, tries = 0;
      for (var i = 0; i < opts.n && tries < 5000; tries++) {
        var p = pts[(Math.random() * pts.length) | 0];
        if (opts.zone && W > 960 && Math.abs(p.x - zx) > W * .28) continue;
        p.h = 1; i++;
      }
    }
    function draw() {
      ctx.clearRect(0, 0, W, H);
      for (var i = 0; i < pts.length; i++) {
        var p = pts[i];
        if (p.h) {
          ctx.fillStyle = "rgba(255,77,109,.18)"; ctx.beginPath(); ctx.arc(p.x, p.y, 10 + 3 * Math.sin(t * 3 + p.ph), 0, 6.283); ctx.fill();
          ctx.fillStyle = "#FF4D6D"; ctx.beginPath(); ctx.arc(p.x, p.y, 3.4, 0, 6.283); ctx.fill();
        } else {
          ctx.fillStyle = "rgba(246,241,233," + (.16 + .12 * Math.sin(t * 1.2 + p.ph)).toFixed(3) + ")";
          ctx.beginPath(); ctx.arc(p.x + Math.sin(t * .6 + p.ph) * 1.5, p.y + Math.cos(t * .5 + p.ph) * 1.5, p.r, 0, 6.283); ctx.fill();
        }
      }
    }
    function frame() {
      if (visible) { t += 0.016; draw(); }
      if (!reduce) requestAnimationFrame(frame);
    }
    size();
    var lastW = W;
    addEventListener("resize", function () { if (cv.clientWidth !== lastW || !reduce) { size(); lastW = W; if (reduce) draw(); } });
    if ("IntersectionObserver" in window) new IntersectionObserver(function (e) { visible = e[0].isIntersecting; }).observe(cv);
    if (opts.repick && !reduce) setInterval(function () { if (visible) pick(); }, opts.repick);
    frame();
  }
  crowd($("crowd"), { n: 9, repick: 5200, zone: .72 });
  crowd($("crowd2"), { n: 1 });

  var ROLES = [
    { r: "Senior Product Designer · Austin", n: "412", c: [[92, "Maya R.", "Design lead at a fintech · <i>design systems</i>"], [88, "Jordan T.", "Senior designer, B2B SaaS · 12 mi away"], [74, "Sam O.", "Visual to product designer · <s>missing B2B</s>"]] },
    { r: "ICU Registered Nurse · Houston", n: "1,086", c: [[90, "A. Nguyen, RN", "Critical care 7 yrs · <i>TX license active</i>"], [86, "D. Okafor, RN", "Cardiac ICU · <i>CCRN</i>"], [72, "L. Romero, RN", "Step-down unit · <s>ask about ICU</s>"]] },
    { r: "Real Estate Investment Analyst · Boston", n: "238", c: [[91, "Jonathan B.", "9 yrs analysis · <i>underwriting</i>"], [87, "Tim K.", "Portfolio analyst · <s>ask about JV deals</s>"], [80, "Laura N.", "RE private equity, 4 yrs"]] },
  ];
  var list = $("list"), k = 0;
  function ring(s) {
    var c = 2 * Math.PI * 21, o = c * (1 - s / 100), col = s >= 80 ? "#F2B83B" : "#A99FB3";
    return '<div class="ring"><svg viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="21" fill="none" stroke="rgba(255,255,255,.1)" stroke-width="5"/><circle cx="26" cy="26" r="21" fill="none" stroke="' + col + '" stroke-width="5" stroke-linecap="round" stroke-dasharray="' + c.toFixed(1) + '" stroke-dashoffset="' + o.toFixed(1) + '"/></svg><b>' + s + "</b></div>";
  }
  function show() {
    var R = ROLES[k++ % ROLES.length];
    $("role").textContent = R.r; $("count").textContent = R.n + " matched"; $("cr").textContent = "0";
    list.innerHTML = R.c.map(function (c) { return '<div class="cand">' + ring(c[0]) + '<div><div class="cand-name">' + c[1] + '</div><div class="cand-why">' + c[2] + "</div></div></div>"; }).join("");
    [].forEach.call(list.children, function (el, i) {
      setTimeout(function () { el.classList.add("in"); $("cr").textContent = String(i + 1); }, reduce ? 0 : 500 + i * 650);
    });
  }
  if (list) { show(); if (!reduce) setInterval(show, 5200); }

  var mc = document.querySelector(".mcta"), hero = document.querySelector(".hero");
  if (mc && hero) addEventListener("scroll", function () { mc.classList.toggle("hide", scrollY < hero.offsetHeight - 200); }, { passive: true });

  var PACKS = [[25, 19], [100, 69], [250, 149], [500, 299]], SEAT = 1680;
  function cheapest(n) {
    var c = [0];
    for (var i = 1; i <= n; i++) { c[i] = Infinity; PACKS.forEach(function (p) { var v = c[Math.max(0, i - p[0])] + p[1]; if (v < c[i]) c[i] = v; }); }
    return c[n];
  }
  var rng = $("rng"), dots = $("dots");
  function update() {
    var n = +rng.value, month = cheapest(n), year = cheapest(n * 12);
    $("out").textContent = n;
    $("cost").textContent = "$" + month;
    $("per").textContent = "for " + n + " new people this month";
    var html = "";
    for (var i = 0; i < n; i++) html += '<i style="animation-delay:' + Math.min(i, 120) * 4 + 'ms"></i>';
    dots.innerHTML = html;
    $("saving").innerHTML = year < SEAT
      ? "<b>$" + (SEAT - year).toLocaleString() + " less</b> over a year than one seat."
      : "<b>At this volume a seat costs less.</b> We’d rather tell you.";
  }
  if (rng) { rng.addEventListener("input", update); update(); }

  document.querySelectorAll(".stack").forEach(function (s) {
    var h = ""; for (var i = 0; i < +s.dataset.n / 5; i++) h += "<i></i>"; s.innerHTML = h;
  });
  var lib = $("lib");
  if (lib) { var h = ""; for (var i = 0; i < 60; i++) h += i % 7 === 0 ? '<i class="on"></i>' : "<i></i>"; lib.innerHTML = h; }
})();
