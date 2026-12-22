// Browser-side half of the assistant. bridge.ts wraps this file (after normalize.js) in a function that defines `CFG`,
// and injects it into every page of the booking window via addInitScript.
//
// Rules this file keeps:
//  - It only ever runs on the booking site's own host (CFG.host), never on a payment gateway.
//  - It owns no state that matters: Node holds the pending question, so a page reload just re-renders it (`hello`).
//  - The microphone only runs while the user has tapped a mic button, and stops as soon as they stop or the answer arrives.
//  - Everything lives in a (closed) shadow root so it cannot clash with the site's CSS and the site cannot read it.
/* global CFG, spokenToDigits, spokenToMobile, spokenToEmail, spokenToName, yesNo, matchOption */
(function overlayMain() {
  if (window.top !== window) return;
  var host = location.hostname;
  if (host !== CFG.host && host !== 'www.' + CFG.host) return;

  var LANGS = [['en-IN', 'English'], ['hi-IN', 'हिन्दी'], ['gu-IN', 'ગુજરાતી']];
  var T = {
    'en-IN': {
      title: 'Booking assistant', listen: 'Tap the mic and speak', listening: 'Listening… tap to stop', typeHere: 'Or type your answer here', send: 'Send',
      yes: 'Yes', no: 'No', replay: 'Read aloud again', proceed: 'Proceed to payment', notYet: 'Not yet', submit: 'Continue', working: 'Working on it…',
      privacy: 'Voice is processed by Chrome’s speech service (Google). This app records nothing.', noVoice: 'No voice for this language is installed on this computer: showing text only.',
      micDenied: 'The microphone is blocked. Allow it for this site, or type your answer.', noSpeechSvc: 'Speech recognition is not available here. Please type your answer.',
      noSpeech: 'I did not hear anything. Tap the mic and try again.', required: 'Required', badMobile: 'Enter a 10-digit mobile number', badEmail: 'Enter a valid email address',
      badNumber: 'Enter a number', tapToProceed: 'Heard "yes". Now tap the green button to go to payment.', pickOne: 'Tap an option or say it', fixErrors: 'Please fix the highlighted fields.',
      handoverTitle: 'Payment page is ready', handoverBody: 'Your payment page is ready. Please choose a payment method and pay in this window. This assistant will not touch any payment details.',
      minimize: 'Minimise', expand: 'Expand', close: 'Close', micFor: 'Speak this field', heard: 'Heard', select: 'Select…'
    },
    'hi-IN': {
      title: 'बुकिंग सहायक', listen: 'माइक दबाकर बोलें', listening: 'सुन रहा हूँ… रोकने के लिए दबाएँ', typeHere: 'या यहाँ टाइप करें', send: 'भेजें',
      yes: 'हाँ', no: 'नहीं', replay: 'फिर से सुनें', proceed: 'पेमेंट के लिए आगे बढ़ें', notYet: 'अभी नहीं', submit: 'आगे बढ़ें', working: 'काम चल रहा है…',
      privacy: 'आवाज़ Chrome की स्पीच सेवा (Google) से प्रोसेस होती है। यह ऐप कुछ रिकॉर्ड नहीं करता।', noVoice: 'इस कंप्यूटर पर इस भाषा की आवाज़ इंस्टॉल नहीं है: केवल टेक्स्ट दिखाया जा रहा है।',
      micDenied: 'माइक्रोफ़ोन बंद है। इस साइट के लिए अनुमति दें, या टाइप करें।', noSpeechSvc: 'यहाँ बोलकर लिखना उपलब्ध नहीं है। कृपया टाइप करें।',
      noSpeech: 'कुछ सुनाई नहीं दिया। माइक दबाकर फिर बोलें।', required: 'ज़रूरी', badMobile: '10 अंकों का मोबाइल नंबर दर्ज करें', badEmail: 'सही ईमेल दर्ज करें',
      badNumber: 'संख्या दर्ज करें', tapToProceed: '"हाँ" सुना। अब पेमेंट पर जाने के लिए हरा बटन दबाएँ।', pickOne: 'विकल्प दबाएँ या बोलें', fixErrors: 'कृपया लाल निशान वाली जानकारी ठीक करें।',
      handoverTitle: 'पेमेंट पेज तैयार है', handoverBody: 'आपका पेमेंट पेज तैयार है। कृपया इसी विंडो में पेमेंट का तरीका चुनकर भुगतान करें। यह सहायक पेमेंट की कोई जानकारी नहीं छूएगा।',
      minimize: 'छोटा करें', expand: 'बड़ा करें', close: 'बंद करें', micFor: 'यह जानकारी बोलें', heard: 'सुना', select: 'चुनें…'
    },
    'gu-IN': {
      title: 'બુકિંગ સહાયક', listen: 'માઇક દબાવીને બોલો', listening: 'સાંભળી રહ્યો છું… અટકાવવા દબાવો', typeHere: 'અથવા અહીં ટાઇપ કરો', send: 'મોકલો',
      yes: 'હા', no: 'ના', replay: 'ફરી સાંભળો', proceed: 'પેમેન્ટ માટે આગળ વધો', notYet: 'હજી નહીં', submit: 'આગળ વધો', working: 'કામ ચાલુ છે…',
      privacy: 'અવાજ Chrome ની સ્પીચ સેવા (Google) દ્વારા પ્રોસેસ થાય છે. આ એપ કંઈ રેકોર્ડ કરતી નથી.', noVoice: 'આ કમ્પ્યુટર પર આ ભાષાનો અવાજ ઇન્સ્ટોલ નથી: ફક્ત ટેક્સ્ટ બતાવાય છે.',
      micDenied: 'માઇક્રોફોન બંધ છે. આ સાઇટ માટે પરવાનગી આપો, અથવા ટાઇપ કરો.', noSpeechSvc: 'અહીં બોલીને લખવાની સુવિધા ઉપલબ્ધ નથી. કૃપા કરીને ટાઇપ કરો.',
      noSpeech: 'કંઈ સંભળાયું નહીં. માઇક દબાવીને ફરી બોલો.', required: 'જરૂરી', badMobile: '10 અંકનો મોબાઇલ નંબર લખો', badEmail: 'સાચું ઇમેઇલ લખો',
      badNumber: 'સંખ્યા લખો', tapToProceed: '"હા" સાંભળ્યું. હવે પેમેન્ટ પર જવા માટે લીલું બટન દબાવો.', pickOne: 'વિકલ્પ દબાવો અથવા બોલો', fixErrors: 'કૃપા કરીને લાલ નિશાનવાળી માહિતી સુધારો.',
      handoverTitle: 'પેમેન્ટ પેજ તૈયાર છે', handoverBody: 'તમારું પેમેન્ટ પેજ તૈયાર છે. કૃપા કરીને આ જ વિન્ડોમાં પેમેન્ટની રીત પસંદ કરીને ચૂકવણી કરો. આ સહાયક પેમેન્ટની કોઈ માહિતીને અડશે નહીં.',
      minimize: 'નાનું કરો', expand: 'મોટું કરો', close: 'બંધ કરો', micFor: 'આ માહિતી બોલો', heard: 'સાંભળ્યું', select: 'પસંદ કરો…'
    }
  };

  var state = { enabled: false, lang: 'en-IN', ask: null, working: null, note: null, handover: false };
  var root = null, shadow = null, panelEl = null, toastEl = null, statusEl = null;
  var spokenFor = {};          // ask id (or note id) -> already read aloud
  var drafts = {};             // ask id -> { field key -> value } so a re-render keeps what the user typed
  var submitted = {};          // ask id -> true once sent
  var collapsed = false;
  var fieldSeq = 0;
  var rec = null, recBtn = null;
  var noteTimer = null;

  function t(k) { return (T[state.lang] || T['en-IN'])[k] || T['en-IN'][k] || k; }
  function call(msg) {
    return typeof window.__busCall === 'function' ? window.__busCall(msg).catch(function () { return null; }) : Promise.resolve(null);
  }
  function h(tag, props, kids) {
    var e = document.createElement(tag);
    for (var k in (props || {})) {
      var v = props[k];
      if (k === 'class') e.className = v;
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), v);
      else if (v === true) e.setAttribute(k, '');
      else if (v !== false && v != null) e.setAttribute(k, v);
    }
    (kids || []).forEach(function (c) { if (c != null && c !== false) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return e;
  }

  var CSS = [
    ':host{all:initial}',
    '*{box-sizing:border-box;font-family:system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans Devanagari","Noto Sans Gujarati",sans-serif}',
    '.panel{pointer-events:auto;position:fixed;left:50%;bottom:14px;transform:translateX(-50%);width:min(620px,calc(100vw - 24px));max-height:min(72vh,540px);overflow:auto;background:#fff;color:#111827;border:1px solid #cfd6df;border-radius:14px;box-shadow:0 8px 30px rgba(15,23,42,.32);padding:10px 14px 8px}',
    '.panel.busy{pointer-events:none;opacity:.5}',
    '.panel.collapsed .body{display:none}',
    '.head{display:flex;align-items:center;gap:6px;margin-bottom:4px}',
    '.head b{flex:1;font-size:12px;letter-spacing:.02em;color:#475569}',
    'select,input,button{font-size:14px}',
    '.head select{font-size:12px;padding:2px 5px;border-radius:8px;border:1px solid #cbd5e1;background:#fff}',
    '.icon{border:0;background:transparent;cursor:pointer;font-size:15px;line-height:1;padding:3px 7px;border-radius:8px;color:#475569}.icon:hover{background:#eef2f7}',
    '.q{font-size:17px;line-height:1.3;font-weight:600;white-space:pre-wrap;margin:0 0 6px}',
    '.hint{font-size:13px;color:#64748b;margin:0 0 8px;white-space:pre-wrap}',
    '.opts{display:flex;flex-wrap:wrap;gap:6px;margin:4px 0 8px}',
    '.opt{cursor:pointer;text-align:left;border:1.5px solid #c3cddb;background:#f8fafc;color:#111827;padding:7px 12px;border-radius:10px;min-width:100px}',
    '.opt:hover{border-color:#1a56db;background:#eef4ff}.opt.sel{border-color:#1a56db;background:#dbe8ff}',
    '.opt small{display:block;color:#64748b;font-size:12px;margin-top:1px}',
    '.opt .n{display:inline-block;min-width:20px;color:#1a56db;font-weight:700}',
    '.opt.primary{background:#15803d;border-color:#15803d;color:#fff;font-weight:700;font-size:15px;padding:9px 16px}.opt.primary:hover{background:#166534}',
    '.opt.primary.pulse{animation:pulse 1.2s infinite}',
    '.opt:disabled{opacity:.55;cursor:not-allowed}',
    '.row{display:flex;gap:6px;align-items:center;margin-top:4px}',
    '.row input[type=text],.row input[type=tel],.row input[type=email],.row input[type=number],.field select{flex:1;min-width:0;padding:8px 10px;border:1.5px solid #c3cddb;border-radius:8px;background:#fff}',
    'input:focus,select:focus{outline:2px solid #93b4f5;border-color:#1a56db}',
    '.mic{flex:none;width:38px;height:38px;border-radius:50%;border:0;background:#1a56db;color:#fff;cursor:pointer;font-size:17px}',
    '.mic.small{width:32px;height:32px;font-size:14px}',
    '.mic.on{background:#dc2626;animation:pulse 1s infinite}',
    '.send{flex:none;padding:8px 16px;border:0;border-radius:8px;background:#1a56db;color:#fff;font-weight:600;cursor:pointer}',
    '.send:disabled,.mic:disabled{opacity:.45;cursor:not-allowed}',
    '.status{min-height:14px;font-size:13px;margin:4px 0 0;color:#475569}.status.err{color:#b91c1c}',
    '.foot{font-size:11px;color:#94a3b8;margin-top:4px;display:flex;gap:10px;align-items:center}',
    '.foot button{border:0;background:none;color:#1a56db;cursor:pointer;font-size:11px;padding:0}',
    '.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:0 14px}.grid .field.chk{grid-column:1/-1}',
    '.chips{display:flex;flex-wrap:wrap;gap:8px;flex:1}',
    '.chip{cursor:pointer;border:1.5px solid #c3cddb;background:#f8fafc;color:#111827;padding:6px 16px;border-radius:999px;min-width:70px}',
    '.chip:hover{border-color:#1a56db;background:#eef4ff}.chip.sel{background:#1a56db;border-color:#1a56db;color:#fff;font-weight:600}',
    '.field.pre .fl::after{content:" ✓";color:#15803d;font-weight:700}.field.pre input{background:#f0fdf4;border-color:#86efac}',
    '.actions{position:sticky;bottom:-8px;background:linear-gradient(rgba(255,255,255,0),#fff 10px);padding:8px 0 8px;margin-top:0}',
    'fieldset{border:1px solid #e2e8f0;border-radius:10px;margin:0 0 6px;padding:2px 10px 6px}legend{font-size:12px;font-weight:700;color:#334155;padding:0 5px}',
    '.field{margin:5px 0}.field label{display:block;font-size:12.5px;font-weight:600;margin-bottom:2px;color:#334155}',
    '.field .fh{font-size:11px;color:#64748b;margin-top:1px}.field .fe{font-size:12px;color:#b91c1c;margin-top:2px}.field.bad input,.field.bad select{border-color:#dc2626}',
    '.field.chk label{display:flex;gap:8px;align-items:flex-start;font-weight:500;font-size:13px}.field.chk input{width:16px;height:16px;margin-top:1px}',
    '.toast{pointer-events:none;position:fixed;right:16px;top:16px;max-width:min(360px,calc(100vw - 32px));background:#0f172a;color:#fff;padding:8px 12px;border-radius:10px;font-size:13px;box-shadow:0 6px 24px rgba(0,0,0,.35);display:none}',
    '.toast.show{display:block}.toast .dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:#38bdf8;margin-right:8px;animation:pulse 1s infinite}',
    '@keyframes pulse{0%{box-shadow:0 0 0 0 rgba(220,38,38,.45)}70%{box-shadow:0 0 0 12px rgba(220,38,38,0)}100%{box-shadow:0 0 0 0 rgba(220,38,38,0)}}'
  ].join('\n');

  // ---- mount / unmount -------------------------------------------------------------------------------
  function mount() {
    if (root && root.isConnected) return;
    root = document.createElement('div');
    root.id = '__bus_assistant';
    root.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
    shadow = root.attachShadow({ mode: CFG.openShadow ? 'open' : 'closed' });
    shadow.appendChild(h('style', {}, [CSS]));
    toastEl = h('div', { class: 'toast', role: 'status', 'aria-live': 'polite' });
    panelEl = h('div', { class: 'panel', role: 'dialog', 'aria-live': 'polite' });
    panelEl.style.display = 'none';
    shadow.appendChild(toastEl);
    shadow.appendChild(panelEl);
    // Nothing the user does in the panel may reach the site's own handlers: a site modal that pulls focus back to itself
    // (Bootstrap-style focus trap) made typing in our fields impossible, and click-outside / hotkey handlers must not fire either.
    // Our own handlers sit on elements inside the shadow root, so they run before the event is stopped at the host.
    ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart', 'touchend', 'keydown', 'keyup', 'keypress',
      'input', 'change', 'focusin', 'focusout', 'wheel', 'contextmenu'].forEach(function (ev) { root.addEventListener(ev, function (e) { e.stopPropagation(); }); });
    // Speech stops the moment the user starts to answer (any key or tap inside the panel); the replay button then starts it again.
    shadow.addEventListener('pointerdown', function () { stopSpeech(); });
    shadow.addEventListener('keydown', function () { stopSpeech(); });
    document.documentElement.appendChild(root);
  }
  // Focus handlers on document/window (modal focus traps) must never see focus moving into our panel. We have no focus handlers ourselves.
  ['focusin', 'focusout', 'focus', 'blur'].forEach(function (ev) {
    window.addEventListener(ev, function (e) { if (root && e.target === root) e.stopImmediatePropagation(); }, true);
  });
  function unmount() {
    stopListening();
    try { window.speechSynthesis.cancel(); } catch (e) { /* ignore */ }
    if (root) { root.remove(); root = null; }
  }
  setInterval(function () { if (state.enabled && root && !root.isConnected) document.documentElement.appendChild(root); }, 1000);

  // ---- read aloud ------------------------------------------------------------------------------------
  function pickVoice(lang) {
    var voices = (window.speechSynthesis && window.speechSynthesis.getVoices()) || [];
    if (!voices.length) return { voice: null, any: false };
    var exact = voices.filter(function (v) { return v.lang.replace('_', '-').toLowerCase() === lang.toLowerCase(); });
    var base = voices.filter(function (v) { return v.lang.slice(0, 2).toLowerCase() === lang.slice(0, 2).toLowerCase(); });
    var pool = exact.length ? exact : base;
    if (!pool.length) return { voice: null, any: true };
    pool.sort(function (a, b) { return (b.localService ? 1 : 0) - (a.localService ? 1 : 0); });
    return { voice: pool[0], any: true };
  }
  var speechToken = 0;
  function stopSpeech() {
    speechToken++;   // also cancels a read-aloud that is still waiting for voices to load
    try { window.speechSynthesis.cancel(); } catch (e) { /* ignore */ }
  }
  function speak(text, attempt, token) {
    if (!window.speechSynthesis || !text) return;
    attempt = attempt || 0;
    if (token === undefined) token = ++speechToken;
    if (token !== speechToken) return;
    var lang = state.lang;
    var pick = pickVoice(lang);
    // Voices load lazily in Chrome: wait briefly for them before deciding there is none.
    if (!pick.any && attempt < 8) { setTimeout(function () { speak(text, attempt + 1, token); }, 250); return; }
    if (pick.any && !pick.voice) { setStatus(t('noVoice'), false); return; }
    try {
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(text);
      u.lang = lang;
      if (pick.voice) u.voice = pick.voice;
      u.rate = 0.98;
      window.speechSynthesis.speak(u);
    } catch (e) { /* reading aloud is best-effort */ }
  }
  function spokenText(ask) {
    var parts = [ask.question];
    if (ask.kind === 'choice' && ask.options) ask.options.forEach(function (o, i) { parts.push((i + 1) + '. ' + o.label); });
    return parts.join('. ');
  }
  function flashTitle() {
    if (document.hasFocus()) return;
    var orig = document.title, n = 0;
    var iv = setInterval(function () {
      document.title = (n++ % 2) ? orig : '❓ ' + t('title');
      if (document.hasFocus() || !state.ask) { document.title = orig; clearInterval(iv); }
    }, 900);
  }

  // ---- speech recognition (push to talk) -----------------------------------------------------------------
  function setStatus(msg, isErr) {
    if (!statusEl) return;
    statusEl.textContent = msg || '';
    statusEl.className = 'status' + (isErr ? ' err' : '');
  }
  function stopListening() {
    if (rec) { try { rec.onend = null; rec.stop(); } catch (e) { /* ignore */ } rec = null; }
    if (recBtn) { recBtn.classList.remove('on'); recBtn = null; }
  }
  function listen(btn, lang, onInterim, onFinal) {
    if (recBtn === btn) { stopListening(); setStatus('', false); return; } // second tap = stop
    stopListening();
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { setStatus(t('noSpeechSvc'), true); return; }
    try { window.speechSynthesis.cancel(); } catch (e) { /* ignore */ }
    var r = new SR();
    var heard = '';
    r.lang = lang; r.interimResults = true; r.continuous = false; r.maxAlternatives = 1;
    r.onresult = function (e) {
      heard = Array.prototype.map.call(e.results, function (x) { return x[0].transcript; }).join(' ').trim();
      onInterim(heard);
    };
    r.onerror = function (e) {
      var err = e.error;
      if (err === 'no-speech') setStatus(t('noSpeech'), true);
      else if (err === 'not-allowed' || err === 'audio-capture') setStatus(t('micDenied'), true);
      else if (err !== 'aborted') setStatus(t('noSpeechSvc'), true);
    };
    r.onend = function () {
      if (rec === r) { rec = null; }
      btn.classList.remove('on'); if (recBtn === btn) recBtn = null;
      if (heard) { setStatus(t('heard') + ': ' + heard, false); onFinal(heard); }
    };
    rec = r; recBtn = btn; btn.classList.add('on');
    setStatus(t('listening'), false);
    try { r.start(); } catch (e) { stopListening(); setStatus(t('noSpeechSvc'), true); }
  }

  // ---- sending answers -------------------------------------------------------------------------------
  function send(msg, e) {
    var ask = state.ask;
    if (!ask || submitted[ask.id]) return;
    submitted[ask.id] = true;
    stopListening();
    stopSpeech();
    msg.askId = ask.id;
    msg.lang = state.lang;
    msg.trusted = e ? e.isTrusted === true : false;
    call(msg);
    panelEl.classList.add('busy');
  }

  // ---- rendering -------------------------------------------------------------------------------------
  function header(showClose) {
    var sel = h('select', { 'aria-label': 'Language', onchange: function (e) { state.lang = e.target.value; call({ t: 'lang', lang: state.lang }); renderPanel(); } },
      LANGS.map(function (l) { return h('option', { value: l[0], selected: l[0] === state.lang }, [l[1]]); }));
    return h('div', { class: 'head' }, [
      h('b', {}, ['🚌 ' + t('title')]), sel,
      h('button', { class: 'icon', title: collapsed ? t('expand') : t('minimize'), onclick: function () { collapsed = !collapsed; renderPanel(); } }, [collapsed ? '▲' : '▼']),
      showClose ? h('button', { class: 'icon', title: t('close'), onclick: function () { state.handover = false; renderPanel(); } }, ['✕']) : null
    ]);
  }
  function footer(ask) {
    return h('div', { class: 'foot' }, [
      h('span', {}, [t('privacy')]),
      ask ? h('button', { onclick: function () { speak(spokenText(ask)); } }, ['🔊 ' + t('replay')]) : null
    ]);
  }
  function optionLabels(ask) { return (ask.options || []).map(function (o) { return o.label; }); }

  function renderPanel() {
    if (!panelEl) return;
    var ask = state.ask;
    panelEl.classList.toggle('collapsed', collapsed);
    panelEl.classList.toggle('busy', !!state.working && !!ask);
    panelEl.textContent = '';
    clearTimeout(lockTimer);
    statusEl = null;
    if (state.handover) {
      panelEl.style.display = 'block';
      panelEl.appendChild(header(true));
      panelEl.appendChild(h('div', { class: 'body' }, [h('div', { class: 'q' }, ['✅ ' + t('handoverTitle')]), h('p', { class: 'hint' }, [t('handoverBody')])]));
      return;
    }
    if (!ask) { panelEl.style.display = 'none'; return; }
    panelEl.style.display = 'block';
    statusEl = h('div', { class: 'status', 'aria-live': 'polite' });
    var body = h('div', { class: 'body' }, [h('div', { class: 'q' }, [ask.question]), ask.hint ? h('p', { class: 'hint' }, [ask.hint]) : null]);
    if (ask.kind === 'text') renderText(body, ask);
    else if (ask.kind === 'choice') renderChoice(body, ask);
    else if (ask.kind === 'confirm' || ask.kind === 'confirm_payment') renderConfirm(body, ask);
    else if (ask.kind === 'form') renderForm(body, ask);
    if (ask.kind !== 'form') body.appendChild(statusEl);
    body.appendChild(footer(ask));
    panelEl.appendChild(header(false));
    panelEl.appendChild(body);
  }

  function inputRow(ask, type, opts) {
    var d = drafts[ask.id] = drafts[ask.id] || {};
    var input = h('input', { type: type || 'text', placeholder: t('typeHere'), autocomplete: 'off', value: d.main || '' });
    input.addEventListener('input', function () { d.main = input.value; });
    var mic = h('button', { class: 'mic', title: t('listen'), 'aria-label': t('listen') }, ['🎤']);
    var go = h('button', { class: 'send' }, [t('send')]);
    function fire(via, e) {
      var v = input.value.trim();
      if (!v) return;
      var out = { t: 'answer', via: via, answer: v };
      if (opts && opts.labels) { var i = matchOption(v, opts.labels); if (i >= 0) { out.optionValue = opts.values[i]; out.answer = opts.labels[i]; } }
      send(out, e);
    }
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); fire('typed', e); } });
    go.addEventListener('click', function (e) { fire(input.dataset.voice === input.value ? 'voice' : 'typed', e); });
    mic.addEventListener('click', function () {
      listen(mic, state.lang, function (s) { input.value = s; d.main = s; }, function (s) {
        input.value = s; d.main = s; input.dataset.voice = s;
        if (opts && opts.autoSubmit && opts.labels) { // choices are on screen: an unambiguous spoken match is sent straight away
          var i = matchOption(s, opts.labels);
          if (i >= 0) send({ t: 'answer', via: 'voice', answer: opts.labels[i], optionValue: opts.values[i] });
        }
      });
    });
    return { row: h('div', { class: 'row' }, [input, mic, go]), input: input };
  }
  function renderText(body, ask) {
    var r = inputRow(ask, 'text');
    body.appendChild(r.row);
    setTimeout(function () { r.input.focus(); }, 0);
  }
  function renderChoice(body, ask) {
    var opts = ask.options || [];
    var labels = optionLabels(ask), values = opts.map(function (o) { return o.value || o.label; });
    var box = h('div', { class: 'opts' }, opts.map(function (o, i) {
      return h('button', { class: 'opt', onclick: function (e) { send({ t: 'answer', via: 'tap', answer: o.label, optionValue: values[i] }, e); } },
        [h('span', { class: 'n' }, [(i + 1) + '.']), ' ' + o.label, o.detail ? h('small', {}, [o.detail]) : null]);
    }));
    body.appendChild(box);
    body.appendChild(inputRow(ask, 'text', { labels: labels, values: values, autoSubmit: true }).row);
    setStatus(t('pickOne'), false);
  }
  var shownAt = {};   // ask id -> when the payment summary first appeared
  var lockTimer = null;
  var LOCK_MS = 2000;   // a stray click on the button that was just under the cursor must not confirm a payment
  function renderConfirm(body, ask) {
    var pay = ask.kind === 'confirm_payment';
    var yesBtn = h('button', { class: 'opt' + (pay ? ' primary' : ''), onclick: function (e) { send({ t: 'answer', via: 'tap', answer: pay ? 'proceed' : 'yes', optionValue: pay ? 'proceed' : 'yes' }, e); } }, [pay ? t('proceed') : t('yes')]);
    var noBtn = h('button', { class: 'opt', onclick: function (e) { send({ t: 'answer', via: 'tap', answer: 'no', optionValue: 'no' }, e); } }, [pay ? t('notYet') : t('no')]);
    body.appendChild(h('div', { class: 'opts' }, [yesBtn, noBtn]));
    if (pay) {
      var t0 = shownAt[ask.id] = shownAt[ask.id] || Date.now();
      var tick = function () {
        var left = Math.ceil((LOCK_MS - (Date.now() - t0)) / 1000);
        if (left > 0) { yesBtn.disabled = true; yesBtn.textContent = t('proceed') + ' (' + left + ')'; lockTimer = setTimeout(tick, 250); }
        else { yesBtn.disabled = false; yesBtn.textContent = t('proceed'); }
      };
      tick();
    }
    var mic = h('button', { class: 'mic', title: t('listen'), 'aria-label': t('listen') }, ['🎤']);
    mic.addEventListener('click', function () {
      listen(mic, state.lang, function () { /* interim not needed */ }, function (s) {
        var yn = yesNo(s);
        if (yn === 'no') send({ t: 'answer', via: 'voice', answer: 'no', optionValue: 'no' });
        else if (yn === 'yes' && pay) { yesBtn.classList.add('pulse'); setStatus(t('tapToProceed'), false); }   // payment can only be started by a tap
        else if (yn === 'yes') send({ t: 'answer', via: 'voice', answer: 'yes', optionValue: 'yes' });
      });
    });
    body.appendChild(h('div', { class: 'row' }, [mic, h('span', { class: 'hint' }, [t('listen')])]));
  }

  // ---- forms -----------------------------------------------------------------------------------------
  function validate(f, v) {
    var s = typeof v === 'string' ? v.trim() : v;
    if (f.type === 'checkbox') return f.required && !s ? t('required') : '';
    if (!s) return f.required ? t('required') : '';   // optional (the default) means optional
    if (f.type === 'tel' && !/^[6-9]\d{9}$/.test(s)) return t('badMobile');
    if (f.type === 'email' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s)) return t('badEmail');
    if (f.type === 'number' && !/^\d{1,3}$/.test(s)) return t('badNumber');
    return '';
  }
  function fieldVoice(f, s) {
    if (f.type === 'tel') return spokenToMobile(s);
    if (f.type === 'number') return spokenToDigits(s);
    if (f.type === 'email') return spokenToEmail(s);
    if (f.type === 'select') { var i = matchOption(s, f.options || []); return i >= 0 ? f.options[i] : ''; }
    return spokenToName(s);
  }
  function renderForm(body, ask) {
    var d = drafts[ask.id] = drafts[ask.id] || {};
    var controls = [];
    (ask.groups || []).forEach(function (g, gi) {
      var grid = h('div', { class: 'grid' });
      var fs = h('fieldset', {}, [h('legend', {}, [g.title]), grid]);
      g.fields.forEach(function (f) {
        var key = gi + ':' + f.id, err = h('div', { class: 'fe' });
        var wrap = h('div', { class: 'field' + (f.type === 'checkbox' ? ' chk' : '') });
        var cid = 'bus-f' + (++fieldSeq);
        var opts = f.options || [];
        var chips = f.type === 'select' && opts.length > 0 && opts.length <= 6;   // few choices: tap a chip (native dropdowns are huge and awkward)
        if (d[key] === undefined && f.value != null && f.value !== '' && f.type !== 'checkbox') { d[key] = f.value; wrap.classList.add('pre'); } // the AI already knew this
        var ctrl, read, write, ev = 'input';
        var onchange = function () { err.textContent = ''; wrap.classList.remove('bad', 'pre'); };
        if (chips) {
          ctrl = h('div', { class: 'chips', role: 'radiogroup', 'aria-labelledby': cid + '-l' });
          var btns = opts.map(function (o) {
            var b = h('button', { type: 'button', class: 'chip', role: 'radio', 'aria-checked': 'false' }, [o]);
            b.addEventListener('click', function () { write(o); onchange(); });
            ctrl.appendChild(b);
            return b;
          });
          write = function (v) { d[key] = v; btns.forEach(function (b) { var on = b.textContent === v; b.classList.toggle('sel', on); b.setAttribute('aria-checked', on ? 'true' : 'false'); }); };
          read = function () { return d[key] || ''; };
          write(d[key] || '');
        } else if (f.type === 'select') {
          ctrl = h('select', {}, [h('option', { value: '' }, [t('select')])].concat(opts.map(function (o) { return h('option', { value: o }, [o]); })));
          ctrl.value = d[key] || ''; ev = 'change';
          write = function (v) { ctrl.value = v; d[key] = v; };
          read = function () { return ctrl.value; };
        } else if (f.type === 'checkbox') {
          ctrl = h('input', { type: 'checkbox' }); ctrl.checked = !!d[key]; ev = 'change';
          write = function (v) { ctrl.checked = !!v; d[key] = !!v; };
          read = function () { return ctrl.checked; };
        } else {
          ctrl = h('input', { type: f.type === 'tel' ? 'tel' : f.type === 'email' ? 'email' : 'text', inputmode: f.type === 'tel' || f.type === 'number' ? 'numeric' : null, autocomplete: 'off', value: d[key] || '' });
          write = function (v) { ctrl.value = v; d[key] = v; };
          read = function () { return ctrl.value; };
        }
        ctrl.id = cid;
        if (!chips) ctrl.addEventListener(ev, function () { d[key] = read(); onchange(); });
        controls.push({ f: f, key: key, read: read, err: err, wrap: wrap });
        if (f.type === 'checkbox') {
          wrap.appendChild(h('label', { for: cid }, [ctrl, h('span', {}, [f.label])]));
        } else {
          wrap.appendChild(h('label', { for: chips ? null : cid, id: cid + '-l', class: 'fl' }, [f.label + (f.required ? ' *' : '')]));
          var row = h('div', { class: 'row' }, [ctrl]);
          var mic = h('button', { type: 'button', class: 'mic small', title: t('micFor'), 'aria-label': t('micFor') + ': ' + f.label }, ['🎤']);
          mic.addEventListener('click', function () {
            var lang = (f.latin === false) ? state.lang : 'en-IN'; // Latin-script fields are always recognised as English
            listen(mic, f.type === 'select' ? state.lang : lang, function (sp) { if (f.type === 'text') ctrl.value = sp; }, function (sp) {
              var v = fieldVoice(f, sp);
              if (v) { write(v); onchange(); }
              else setStatus(t('heard') + ': "' + sp + '"', true);
            });
          });
          row.appendChild(mic);
          wrap.appendChild(row);
        }
        if (f.hint) wrap.appendChild(h('div', { class: 'fh' }, [f.hint]));
        wrap.appendChild(err);
        grid.appendChild(wrap);
      });
      body.appendChild(fs);
    });
    var go = h('button', { class: 'send' }, [t('submit')]);
    go.addEventListener('click', function (e) {
      var bad = false, groups = (ask.groups || []).map(function (g) { return { title: g.title, values: {} }; });
      controls.forEach(function (c) {
        var v = c.read(), msg = validate(c.f, v);
        if (msg) { bad = true; c.err.textContent = msg; c.wrap.classList.add('bad'); }
        var gi = Number(c.key.split(':')[0]);
        groups[gi].values[c.f.id] = typeof v === 'string' ? v.trim() : v;
      });
      if (bad) { setStatus(t('fixErrors'), true); return; }
      send({ t: 'form', via: 'form', groups: groups }, e);
    });
    body.appendChild(h('div', { class: 'actions' }, [statusEl, go])); // status lives with the button so errors are never scrolled out of sight
  }

  // ---- state from Node -----------------------------------------------------------------------------
  function renderToast() {
    if (!toastEl) return;
    var noteVisible = !state.ask && !state.handover;
    var text = state.working || (noteVisible && state.note && state.note.text) || '';
    toastEl.classList.toggle('show', !!text);
    toastEl.textContent = '';
    if (text) toastEl.appendChild(h('span', {}, [state.working ? h('span', { class: 'dot' }) : null, text]));
  }
  window.__busRender = function (s) {
    var prevAsk = state.ask && state.ask.id;
    var prevNote = state.note && state.note.id;
    for (var k in s) state[k] = s[k];
    if (!state.enabled) { unmount(); return; }
    if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', function () { window.__busRender({}); }, { once: true }); return; }
    mount();
    renderPanel();
    renderToast();
    var nowAsk = state.ask && state.ask.id;
    if (prevAsk && !nowAsk && !state.handover) stopSpeech();   // answered (here or elsewhere): stop talking
    if (nowAsk && nowAsk !== prevAsk && !spokenFor[nowAsk]) {
      spokenFor[nowAsk] = true; flashTitle(); speak(spokenText(state.ask));
    }
    if (state.handover && !spokenFor.handover) { spokenFor.handover = true; speak(t('handoverBody')); }
    if (state.note && state.note.id !== prevNote) {
      if (state.note.speak && !spokenFor['n' + state.note.id]) { spokenFor['n' + state.note.id] = true; speak(state.note.text); }
      clearTimeout(noteTimer);
      noteTimer = setTimeout(function () { if (state.note) { state.note = null; renderToast(); } }, 9000);
    }
  };
  // Chrome fills the voice list lazily; nothing to do on change because speak() retries, but touching it starts the load.
  try { window.speechSynthesis.getVoices(); } catch (e) { /* ignore */ }

  // A fresh page (first load, reload, GSRTC's full navigations) asks Node what to show.
  call({ t: 'hello' }).then(function (s) { if (s) window.__busRender(s); });
})();
