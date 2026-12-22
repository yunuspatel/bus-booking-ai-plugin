// Demo-only layer injected into every page of the recorded browser (never shipped, never part of the product):
//  - a visible mouse cursor with a click ripple (headless video has no cursor)
//  - a top HUD: which step of the flow we are in + the MCP tool call the "AI" just made and what came back
// The harness drives it through window.__demo.set(...) / .call(...) / .result(...).
(function () {
  if (window.top !== window) return;
  var CSS =
        '#__hud{position:fixed;left:0;right:0;top:0;height:78px;z-index:2147483645;background:#0f172a;color:#e2e8f0;font:14px/1.3 system-ui,-apple-system,Segoe UI,sans-serif;padding:8px 18px;box-sizing:border-box;border-bottom:3px solid #38bdf8;pointer-events:none}' +
    '#__hud .r1{display:flex;align-items:center;gap:12px;height:30px;font-size:17px;font-weight:600;white-space:nowrap;overflow:hidden}' +
    '#__hud .chip{background:#38bdf8;color:#0f172a;border-radius:999px;padding:2px 12px;font-size:13px;font-weight:800;letter-spacing:.4px;flex:none}' +
    '#__hud .sub{font-weight:400;color:#94a3b8;font-size:14px;overflow:hidden;text-overflow:ellipsis}' +
    '#__hud .r2{margin-top:6px;font:12.5px/1.35 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#cbd5e1}' +
    '#__hud .r2 .tag{display:inline-block;background:#334155;color:#e2e8f0;border-radius:4px;padding:0 6px;margin-right:8px;font-weight:700}' +
    '#__hud .ok{color:#4ade80}#__hud .bad{color:#f87171}#__hud .fn{color:#fbbf24}' +
    '#__cur{position:fixed;left:0;top:0;width:22px;height:22px;z-index:2147483646;pointer-events:none;transform:translate(-100px,-100px);transition:transform .02s linear;filter:drop-shadow(0 1px 2px rgba(0,0,0,.5))}' +
    '.__rip{position:fixed;z-index:2147483646;pointer-events:none;width:14px;height:14px;margin:-7px 0 0 -7px;border-radius:50%;border:3px solid #f97316;animation:__rip .55s ease-out forwards}' +
    '@keyframes __rip{from{transform:scale(.5);opacity:1}to{transform:scale(3.2);opacity:0}}';
  var state = { chip: '', title: '', sub: '', tag: '', line: '', ok: null };
  var hud, cur;
  function esc(s) { return String(s).replace(/[&<>]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]; }); }
  function draw() {
    if (!hud) return;
    var r2 = state.line
      ? '<span class="tag">' + esc(state.tag) + '</span>' + state.line
      : '';
    hud.innerHTML = '<div class="r1">' + (state.chip ? '<span class="chip">' + esc(state.chip) + '</span>' : '') + '<span>' + esc(state.title) + '</span>' +
      (state.sub ? '<span class="sub">' + esc(state.sub) + '</span>' : '') + '</div><div class="r2">' + r2 + '</div>';
  }
  function mount() {
    if (document.getElementById('__hud')) return;
    var st = document.createElement('style'); st.textContent = CSS; document.documentElement.appendChild(st);
    hud = document.createElement('div'); hud.id = '__hud'; document.documentElement.appendChild(hud);
    cur = document.createElement('div'); cur.id = '__cur';
    cur.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22"><path d="M3 2l7.5 18 2.6-7.4L20.5 10z" fill="#fff" stroke="#111" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    document.documentElement.appendChild(cur);
    draw();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
  document.addEventListener('mousemove', function (e) { if (cur) cur.style.transform = 'translate(' + (e.clientX - 3) + 'px,' + (e.clientY - 2) + 'px)'; }, true);
  document.addEventListener('mousedown', function (e) {
    var r = document.createElement('div'); r.className = '__rip'; r.style.left = e.clientX + 'px'; r.style.top = e.clientY + 'px';
    document.documentElement.appendChild(r); setTimeout(function () { r.remove(); }, 700);
  }, true);
  window.__demo = {
    set: function (chip, title, sub) { state.chip = chip; state.title = title; state.sub = sub || ''; draw(); },
    call: function (name, args) { state.tag = 'AI \u2192 MCP'; state.line = '<span class="fn">' + esc(name) + '</span> ' + esc(args || ''); draw(); },
    result: function (text, ok) { state.tag = ok ? 'MCP \u2192 AI' : 'MCP \u2192 AI (error)'; state.line = '<span class="' + (ok ? 'ok' : 'bad') + '">' + esc(text) + '</span>'; draw(); },
    clear: function () { state.line = ''; draw(); },
    state: function () { return state; },
    restore: function (s) { if (s) { state = s; draw(); } }
  };
})();
