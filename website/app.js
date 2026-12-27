(function () {
  var runs = [1, 2, 3, 4, 5, 6, 8, 10, 12];
  var W = 320, H = 168, padL = 8, padB = 22;
  var colW = (W - padL - 6) / runs.length;
  var r = 3.15, gap = 1.7;
  var svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Leaf model: manual signatures grow with each run, vault stays at one signature">';
  svg += '<line x1="' + padL + '" y1="' + (H - padB) + '" x2="' + (W - 4) + '" y2="' + (H - padB) + '" stroke="#6B6254" stroke-width="1"/>';
  for (var i = 0; i < runs.length; i++) {
    var cx = padL + colW * i + colW / 2;
    var base = H - padB - 9;
    for (var k = 0; k < runs[i]; k++) {
      var cy = base - k * (r * 2 + gap);
      if (k < 1) svg += '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="#253B1A" stroke="#253B1A" stroke-width="1"/>';
      else svg += '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="none" stroke="#253B1A" stroke-width="1.05"/>';
    }
    svg += '<text x="' + cx + '" y="' + (H - 7) + '" text-anchor="middle" font-family="IBM Plex Mono, monospace" font-size="8" fill="#6B6254">' + runs[i] + '</text>';
  }
  svg += '</svg>';
  var chart = document.getElementById('leaf-chart');
  if (chart) chart.innerHTML = svg;

  var pattern = [0,0,1,0,1,0,0, 0,1,0,1,0,0,1, 1,1,2,1,2,1,0, 1,2,3,2,3,2,1, 0,1,2,3,2,1,1, 0,0,1,1,1,0,0];
  var heat = document.getElementById('heat');
  if (heat) {
    pattern.forEach(function (v) {
      var d = document.createElement('div');
      d.className = 'cell' + (v ? ' l' + v : '');
      heat.appendChild(d);
    });
  }

  var modeGrid = document.getElementById('mode-grid');
  if (modeGrid) {
    modeGrid.addEventListener('click', function (e) {
      var b = e.target.closest('.mode');
      if (!b) return;
      document.querySelectorAll('.mode').forEach(function (m) { m.classList.remove('on'); });
      b.classList.add('on');
      document.getElementById('mode-detail').textContent = b.getAttribute('data-detail');
    });
  }

  var stages = window.__qmsStages = [
    { kicker: 'Stage 01 / 04 · PQ Wallet or EOA', pill: 'Schedule & policy', title: 'One-Time Plan Signature & Funding', desc: 'The user connects PQ Wallet (EIP-6963) or an EOA in the dashboard, sets the interval, amount per run, daily cap, max runs, and slippage ceiling, and signs createPlan() once.', l1: 'Action Types', v1: 'DcaSwap / RecurringSend', l2: 'Min Interval', v2: '60 seconds', l3: 'Wallet Support', v3: 'PQAccountV2 + EOA' },
    { kicker: 'Stage 02 / 04 · Non-custodial escrow', pill: 'RecurringVault', title: 'RecurringVault Policy & Escrow', desc: 'RecurringVault (0xB03A...FEAf) escrows the plan balance per owner and locks immutable guardrails: rolling 24h dailyCap, maxSlippageBps, expiry, and unconditional owner withdrawPlan().', l1: 'Contract', v1: '0xB03A...EFEAf', l2: 'Max Slippage', v2: '1000 bps (10%)', l3: 'Owner Exit', v3: 'Always Unlocked' },
    { kicker: 'Stage 03 / 04 · viem keeper worker', pill: 'Keeper monitor', title: 'Due-Plan Polling & Qwap Quote', desc: 'The autonomous keeper polls active plans every 15s, fetches an off-chain Qwap router quote for due DCA plans, computes a nonzero minAmountOutHint, and relays execute() with a low-balance gas wallet.', l1: 'Keeper Wallet', v1: '0xaD79...0a9Ac', l2: 'Poll Cadence', v2: '15 seconds', l3: 'DCA Defense', v3: 'Pre-Trade Quote Hint' },
    { kicker: 'Stage 04 / 04 · QMS Testnet 2', pill: 'Verified execution', title: 'Atomic Swap / Send & Live Events', desc: 'RecurringVault advances nextRunAt atomically, validates dailyCap and slippage against Qwap output, executes the swap or transfer, resets approvals to 0, and emits on-chain telemetry.', l1: 'DEX Router', v1: 'Qwap (0x59Ca...1cb1)', l2: 'Live Runs', v2: 'Automated Runs', l3: 'Network', v3: 'QMS Testnet 2 (19480)' }
  ];
  function setStage(i) {
    var s = stages[i];
    document.querySelectorAll('#flow .card').forEach(function (c, idx) { c.classList.toggle('on', idx === i); });
    document.getElementById('fd-kicker').textContent = s.kicker;
    document.getElementById('fd-pill').textContent = s.pill;
    document.getElementById('fd-title').textContent = s.title;
    document.getElementById('fd-desc').textContent = s.desc;
    document.getElementById('fd-l1').textContent = s.l1;
    document.getElementById('fd-v1').textContent = s.v1;
    document.getElementById('fd-l2').textContent = s.l2;
    document.getElementById('fd-v2').textContent = s.v2;
    document.getElementById('fd-l3').textContent = s.l3;
    document.getElementById('fd-v3').textContent = s.v3;
  }
  var flow = document.getElementById('flow');
  if (flow) {
    flow.addEventListener('click', function (e) {
      var b = e.target.closest('[data-stage]');
      if (!b) return;
      setStage(Number(b.getAttribute('data-stage')));
    });
  }

  document.querySelectorAll('.tab').forEach(function (tab) {
    tab.addEventListener('click', function () {
      document.querySelectorAll('.tab').forEach(function (t) { t.classList.remove('on'); });
      tab.classList.add('on');
      document.querySelectorAll('.panel').forEach(function (p) { p.classList.remove('on'); });
      document.getElementById('tab-' + tab.getAttribute('data-tab')).classList.add('on');
    });
  });

  function copyText(text, btn) {
    function done() { var old = btn.textContent; btn.textContent = 'Copied'; setTimeout(function () { btn.textContent = old; }, 1200); }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done).catch(function () {});
  }
  document.querySelectorAll('.copy').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var id = btn.getAttribute('data-copy');
      var text = id ? document.getElementById(id).innerText : btn.getAttribute('data-copy-text');
      copyText(text || '', btn);
    });
  });

  var index = [
    { label: 'Overview', href: '#overview' },
    { label: 'How it works', href: '#how-it-works' },
    { label: 'Architecture', href: '#architecture' },
    { label: 'Security invariants', href: '#security' },
    { label: 'Contracts', href: '#contracts', tab: 'contracts' },
    { label: 'Roadmap', href: '#roadmap' },
    { label: 'FAQ', href: '#faq' },
    { label: 'RecurringVault 0xB03A…FEAf', href: 'https://testnet.qmsscan.io/address/0xB03A8E2d5F82Bd5582846028B62Eb8b5770EFEAf', ext: true },
    { label: 'Keeper 0xaD79…0a9Ac', href: 'https://testnet.qmsscan.io/address/0xaD79C351fd0Eaa737f765fCf17eDbbD71710a9Ac', ext: true },
    { label: 'Qwap Router 0x59Ca…1cb1', href: 'https://testnet.qmsscan.io/address/0x59Ca63b6C1e0B42377edB27d93AA9c1a211f1cb1', ext: true },
    { label: 'Launch dashboard', href: 'https://qms-recurring-dashboard.vercel.app', ext: true },
    { label: 'Telegram channel', href: 'https://t.me/qmsrecurringagent', ext: true }
  ];
  var input = document.getElementById('jump');
  var box = document.getElementById('jump-results');
  function renderJump() {
    var q = input.value.trim().toLowerCase();
    if (!q) { box.classList.remove('open'); box.innerHTML = ''; return; }
    var hits = index.filter(function (it) { return it.label.toLowerCase().indexOf(q) !== -1; });
    box.innerHTML = hits.map(function (it) {
      return '<a href="' + it.href + '"' + (it.ext ? ' target="_blank" rel="noopener"' : '') + (it.tab ? ' data-tab="' + it.tab + '"' : '') + '>' + it.label + '</a>';
    }).join('') || '<button type="button">No matches</button>';
    box.classList.add('open');
  }
  if (input && box) {
    input.addEventListener('input', renderJump);
    input.addEventListener('focus', renderJump);
    box.addEventListener('click', function (e) {
      var a = e.target.closest('a');
      if (a && a.getAttribute('data-tab')) {
        var t = document.querySelector('.tab[data-tab="' + a.getAttribute('data-tab') + '"]');
        if (t) t.click();
      }
      box.classList.remove('open');
    });
    document.addEventListener('click', function (e) {
      if (!e.target.closest('.jump')) box.classList.remove('open');
    });
  }

  var menu = document.getElementById('menu-btn');
  var nav = document.getElementById('navc');
  if (menu && nav) {
    menu.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      menu.setAttribute('aria-expanded', open ? 'true' : 'false');
      menu.textContent = open ? 'Close' : 'Menu';
    });
    nav.addEventListener('click', function (e) {
      if (!e.target.closest('a')) return;
      nav.classList.remove('open');
      menu.setAttribute('aria-expanded', 'false');
      menu.textContent = 'Menu';
    });
  }

  var links = Array.prototype.slice.call(document.querySelectorAll('.navc a[href^="#"]'));
  var sections = ['overview', 'how-it-works', 'architecture', 'contracts', 'roadmap'].map(function (id) { return document.getElementById(id); });
  function spy() {
    var y = window.scrollY + 90;
    var current = 'overview';
    sections.forEach(function (s) { if (s && s.offsetTop <= y) current = s.id; });
    links.forEach(function (a) { a.classList.toggle('on', a.getAttribute('href') === '#' + current); });
  }
  window.addEventListener('scroll', spy, { passive: true });
  function openContracts() {
    if (location.hash === '#contracts') {
      var t = document.querySelector('.tab[data-tab="contracts"]');
      if (t) t.click();
    }
  }
  window.addEventListener('hashchange', openContracts);
  openContracts();

  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var reveals = document.querySelectorAll('.reveal');
  if (reduce) reveals.forEach(function (el) { el.classList.add('in'); });
  else if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) { if (en.isIntersecting) en.target.classList.add('in'); });
    }, { threshold: 0.16 });
    reveals.forEach(function (el) { io.observe(el); });
  } else reveals.forEach(function (el) { el.classList.add('in'); });

  function pad2(n) { n = Number(n) || 0; return n < 10 ? '0' + n : String(n); }
  function setAll(key, text) {
    document.querySelectorAll('[data-stat="' + key + '"]').forEach(function (el) { if (el.textContent !== text) el.textContent = text; });
  }
  function apply(d) {
    var plans = Number(d.totalPlans), runCount = Number(d.automatedRuns);
    var eoa = Number(d.eoaPlans), pq = Number(d.pqPlans), owners = Number(d.uniqueOwners);
    if (![plans, runCount, eoa, pq, owners].every(function (v) { return Number.isFinite(v) && v >= 0; })) return false;
    setAll('plans', String(plans));
    setAll('runs', String(runCount));
    setAll('eoaPlans2', pad2(eoa));
    setAll('pqPlans2', pad2(pq));
    setAll('runs2', pad2(runCount));
    setAll('owners2', pad2(owners));
    setAll('split', pad2(eoa) + ' + ' + pad2(pq));
    if (Number.isFinite(Number(d.vaultTransactions))) setAll('vaultTx', String(Number(d.vaultTransactions)));
    var note = document.getElementById('metrics-note');
    if (note) note.textContent = 'Live totals: ' + plans + ' plans (' + pad2(eoa) + ' EOA + ' + pad2(pq) + ' PQAccountV2), ' + runCount + ' automated runs, ' + pad2(owners) + ' unique plan owners. Chain ID 19480.';
    var eoaBtn = document.getElementById('mode-eoa');
    if (eoaBtn) {
      var detail = 'Any standard EOA can fund a plan. ' + pad2(eoa) + ' of the ' + plans + ' on-chain plans were created by EOAs.';
      var shown = document.getElementById('mode-detail') && document.getElementById('mode-detail').textContent === eoaBtn.getAttribute('data-detail');
      eoaBtn.setAttribute('data-detail', detail);
      if (shown) document.getElementById('mode-detail').textContent = detail;
    }
    if (stages[3]) {
      stages[3].v2 = runCount + ' Automated Runs';
      var idx = -1;
      document.querySelectorAll('#flow .card').forEach(function (c, i) { if (c.classList.contains('on')) idx = i; });
      if (idx === 3) document.getElementById('fd-v2').textContent = stages[3].v2;
    }
    return true;
  }
  function refresh() {
    var ctrl = window.AbortController ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 12000) : null;
    fetch('/api/stats', { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined })
      .then(function (r) { if (!r.ok) throw new Error('stats'); return r.json(); })
      .then(function (d) {
        if (!d || !d.ok || !d.live) return;
        if (!apply(d)) return;
        var ind = document.getElementById('live-indicator');
        if (ind && Number.isFinite(Number(d.blockNumber))) ind.textContent = 'Live RPC · Block #' + Number(d.blockNumber).toLocaleString('en-US');
      })
      .catch(function () {})
      .then(function () { if (timer) clearTimeout(timer); });
  }
  refresh();
  setInterval(refresh, 60000);
})();
