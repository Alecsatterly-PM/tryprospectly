(function () {
  var reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  var $ = function (id) { return document.getElementById(id); };

  function dots(n, on) {
    var h = "";
    for (var i = 0; i < n; i++) h += on(i) ? '<i class="on"></i>' : "<i></i>";
    return h;
  }

  document.querySelectorAll(".grid[data-cols]").forEach(function (g) {
    var cols = +g.dataset.cols, d = g.dataset;
    g.style.setProperty("--cols", cols);
    if (d.n) { g.innerHTML = dots(+d.n, function () { return true; }); return; }
    var picks = (d.pick || "").split(",").map(Number);
    g.innerHTML = dots(cols * +d.rows, d.on ? function (i) { return i < +d.on; } : function (i) { return picks.indexOf(i) >= 0; });
  });

  var bg = $("crowd2");
  function fillBg() {
    var step = 22, cols = Math.ceil(bg.clientWidth / step) + 1, rows = Math.ceil(bg.clientHeight / step) + 1;
    var one = 3 * cols + Math.floor(cols * 0.7);
    bg.style.setProperty("--cols", cols);
    bg.innerHTML = dots(cols * rows, function (i) { return i === one; });
  }
  if (bg) {
    fillBg();
    var lastW = innerWidth;
    addEventListener("resize", function () { if (innerWidth !== lastW) { lastW = innerWidth; fillBg(); } });
  }

  var ROLES = [
    { r: "ICU Registered Nurse", w: "Houston, TX · 20 mi · Active RN license · CCRN", c: [[90, "A. Nguyen, RN", "Critical care 7 yrs · TX license active", 1], [86, "D. Okafor, RN", "Cardiac ICU · CCRN"], [72, "L. Romero, RN", "Step-down unit · ask about ICU"]] },
    { r: "Senior Product Designer", w: "Austin, TX · Hybrid · B2B SaaS", c: [[92, "Maya R.", "Design lead at a fintech · design systems", 1], [88, "Jordan T.", "Senior designer, B2B SaaS · 12 mi away"], [74, "Sam O.", "Visual to product designer · missing B2B"]] },
    { r: "Real Estate Investment Analyst", w: "Boston, MA · On-site · Underwriting", c: [[91, "Jonathan B.", "9 yrs analysis · underwriting", 1], [87, "Tim K.", "Portfolio analyst · ask about JV deals"], [80, "Laura N.", "RE private equity, 4 yrs"]] },
  ];
  var list = $("list"), k = 0;
  function show() {
    var R = ROLES[k++ % ROLES.length];
    $("role").textContent = R.r;
    $("where").textContent = R.w;
    list.innerHTML = R.c.map(function (c) {
      return '<li class="' + (c[3] ? "opened" : "") + '"><span class="score">' + c[0] + '</span><span class="dot"></span><span class="who"><b>' + c[1] + "</b><span>" + c[2] + '</span></span><span class="act">' + (c[3] ? "Opened · reused free" : "Open · 1 profile") + "</span></li>";
    }).join("");
  }
  if (list) { show(); if (!reduce) setInterval(show, 6000); }

  var mc = document.querySelector(".mcta"), hero = document.querySelector(".hero");
  if (mc && hero) addEventListener("scroll", function () { mc.classList.toggle("hide", scrollY < hero.offsetHeight - 120); }, { passive: true });

  var PACKS = [[25, 19], [100, 69], [250, 149], [500, 299]], SEAT = 1680;
  function cheapest(n) {
    var c = [0];
    for (var i = 1; i <= n; i++) { c[i] = Infinity; PACKS.forEach(function (p) { var v = c[Math.max(0, i - p[0])] + p[1]; if (v < c[i]) c[i] = v; }); }
    return c[n];
  }
  var rng = $("rng"), field = $("dots");
  function update() {
    var n = +rng.value, month = cheapest(n), year = cheapest(n * 12);
    $("out").textContent = n;
    $("cost").textContent = "$" + month;
    field.innerHTML = dots(n, function () { return true; });
    $("saving").innerHTML = year < SEAT
      ? "<b>$" + (SEAT - year).toLocaleString() + "</b> less a year"
      : "<b>a seat is cheaper here</b>";
  }
  if (rng) { rng.addEventListener("input", update); update(); }
})();
