/* Тренажёр лексики: Contracts + English for Business Communication.
   Telegram Mini App / обычная веб-страница. Блок → 4 стадии:
   1) карточки EN→RU, 2) карточки RU→EN, 3) спеллинг, 4) перевод предложений с самооценкой.
   Прогресс: localStorage + CloudStorage Telegram (ключ на каждый блок: v_<id>), при запуске копии
   сливаются по блокам – побеждает более свежая. Выученное хранится хэшем текста карточки,
   поэтому правки и добавления в data.js не сбивают прогресс. id блоков менять нельзя. */
(function () {
  'use strict';
  const DATA = window.VOCAB || [];
  const tg = window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.initData ? window.Telegram.WebApp : null;
  const STAGES = [
    { k: 's1', name: 'Карточки EN → RU', short: 'EN→RU', desc: 'Видишь английское, вспоминаешь перевод, переворачиваешь карточку.' },
    { k: 's2', name: 'Карточки RU → EN', short: 'RU→EN', desc: 'Видишь русское, вспоминаешь английское, переворачиваешь карточку.' },
    { k: 's3', name: 'Спеллинг', short: 'Спеллинг', desc: 'Пишешь английский вариант, бот проверяет сам.' },
    { k: 's4', name: 'Перевод предложений', short: 'Фразы', desc: 'Переводишь предложение, сверяешь с образцом и оцениваешь себя.' },
  ];

  /* ---------- утилиты ---------- */
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const hash = t => { let h = 5381; for (let i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };
  DATA.forEach(b => { b.cards.forEach(c => c.h = hash(c.en + '|' + c.ru)); b.sents.forEach(s => s.h = hash(s.ru)); });
  const defs = x => (x.de || x.dr) ? `<div class="defs">${x.de ? `<div><span>EN</span>${esc(x.de)}</div>` : ''}${x.dr ? `<div><span>RU</span>${esc(x.dr)}</div>` : ''}</div>` : '';
  const items = (b, k) => k === 's4' ? b.sents : b.cards;
  const haptic = t => { try { tg && tg.HapticFeedback && (t ? tg.HapticFeedback.notificationOccurred(t) : tg.HapticFeedback.impactOccurred('light')); } catch (e) {} };

  /* ---------- состояние ---------- */
  const KEY = 'vocab_trainer_v1';
  let S = { blocks: {} };
  try { const s = JSON.parse(localStorage.getItem(KEY)); if (s && s.blocks) S = s; } catch (e) {}
  const empty = () => ({ at: 0, s1: [], s2: [], s3: [], s4: [] });
  const bst = id => S.blocks[id] || (S.blocks[id] = empty());
  // сколько выучено: только хэши, которые есть в блоке сейчас
  const known = (b, k) => { const set = new Set((S.blocks[b.id] || {})[k] || []); return items(b, k).filter(x => set.has(x.h)).length; };
  const isKnown = (b, k, x) => ((S.blocks[b.id] || {})[k] || []).includes(x.h);
  let cloud = 'off', cloudLoaded = false;
  const cloudOk = () => !!(tg && tg.CloudStorage && tg.isVersionAtLeast && tg.isVersionAtLeast('6.9'));
  const dirty = new Set(); let cloudTimer = null;
  function save(id) {
    if (id) { bst(id).at = Date.now(); dirty.add(id); }
    try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {}
    clearTimeout(cloudTimer); cloudTimer = setTimeout(cloudSave, 800);
  }
  function cloudSave() {
    if (!cloudOk() || !cloudLoaded) return;          // пока облако не прочитано, не пишем – иначе затрём его
    [...dirty].forEach(id => {
      dirty.delete(id);
      try { tg.CloudStorage.setItem('v_' + id, JSON.stringify(S.blocks[id]), err => { if (err) { dirty.add(id); cloud = 'err'; } else cloud = 'ok'; }); }
      catch (e) { dirty.add(id); cloud = 'err'; }
    });
  }
  function cloudLoad(cb) {
    if (!cloudOk()) return cb();
    let fired = false; const out = () => { if (!fired) { fired = true; cb(); } };
    setTimeout(() => { if (!fired) cloud = 'err'; out(); }, 7000);
    try {
      tg.CloudStorage.getItems(DATA.map(b => 'v_' + b.id), (err, vals) => {
        if (err || !vals) { cloud = 'err'; return out(); }
        cloud = 'ok'; cloudLoaded = true;
        DATA.forEach(b => {
          let c = null; try { c = vals['v_' + b.id] ? JSON.parse(vals['v_' + b.id]) : null; } catch (e) {}
          const l = S.blocks[b.id];
          if (c && (!l || (c.at || 0) > (l.at || 0))) S.blocks[b.id] = Object.assign(empty(), c);
          else if (l && l.at && (!c || (l.at || 0) > (c.at || 0))) dirty.add(b.id);   // в облаке старее – допишем
        });
        save(); out();
      });
    } catch (e) { cloud = 'err'; out(); }
  }

  /* ---------- проверка ответов ---------- */
  const norm = s => s.toLowerCase().replace(/[’‘`´]/g, "'").replace(/[“”«»"]/g, '').replace(/…|\.\.\./g, ' ').replace(/[.,;:!?]/g, ' ').replace(/\s*\/\s*/g, '/').replace(/\s+/g, ' ').trim();
  // варианты ответа: части через « / » и «;», с содержимым скобок и без него
  function variants(en) {
    const out = new Set();
    [en, ...en.split(/\s+\/\s+|;\s*/)].forEach(p => {
      out.add(p); out.add(p.replace(/\([^)]*\)/g, ' ')); out.add(p.replace(/[()]/g, ' ')); out.add(p.replace(/(\S+)\s*\(([^)]*)\)/g, '$2'));
    });
    return [...out].map(norm).filter(Boolean);
  }
  const tok = s => s.split(/\s+/).filter(Boolean);
  const wkey = w => w.toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z0-9'%€$&\-]/g, '');
  // пословное сравнение с образцом (наибольшая общая подпоследовательность)
  function diff(model, user) {
    const a = tok(model), b = tok(user), A = a.map(wkey), B = b.map(wkey), n = a.length, m = b.length;
    const L = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] && A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    const ma = new Array(n).fill(false), mb = new Array(m).fill(false); let i = 0, j = 0;
    while (i < n && j < m) { if (A[i] && A[i] === B[j]) { ma[i] = mb[j] = true; i++; j++; } else if (L[i + 1][j] >= L[i][j + 1]) i++; else j++; }
    const real = A.filter(Boolean).length + B.filter(Boolean).length;
    return {
      model: a.map((w, k) => ma[k] || !A[k] ? esc(w) : '<mark>' + esc(w) + '</mark>').join(' ').replace(/<\/mark> <mark>/g, ' '),
      user: b.map((w, k) => mb[k] || !B[k] ? esc(w) : '<del>' + esc(w) + '</del>').join(' ').replace(/<\/del> <del>/g, ' '),
      score: real ? Math.round(200 * L[0][0] / real) : 0,
    };
  }

  /* ---------- навигация ---------- */
  const app = document.getElementById('app');
  let view = { name: 'home', src: 'all' }, sess = null;
  const openSet = new Set();
  function go(v) { view = Object.assign({ src: view.src }, v); render(); window.scrollTo(0, 0); }
  function goBack() {
    if (view.name === 'study') { sess = null; go({ name: 'block', id: view.id }); }
    else if (view.name === 'block') go({ name: 'home' });
  }
  function render() {
    if (tg && tg.BackButton) { view.name === 'home' ? tg.BackButton.hide() : tg.BackButton.show(); }
    if (view.name === 'home') home(); else if (view.name === 'block') block(); else study();
  }
  const meter = (b, k) => { const t = items(b, k).length, kn = known(b, k), p = t ? 100 * kn / t : 0; return `<div class="bar${p >= 100 ? ' full' : ''}"><i style="width:${p}%"></i></div>`; };

  function home() {
    const list = DATA.filter(b => view.src === 'all' || b.src === view.src);
    let words = 0, spelled = 0, sTot = 0, sDone = 0;
    DATA.forEach(b => { words += b.cards.length; spelled += known(b, 's3'); sTot += b.sents.length; sDone += known(b, 's4'); });
    const full = DATA.filter(b => STAGES.every(s => known(b, s.k) >= items(b, s.k).length)).length;
    const itemHtml = b => `<div class="card item" data-open="${b.id}"><div><div class="t">${esc(b.title)}</div><div class="muted small">${esc(b.sub)} · ${b.cards.length} слов · ${b.sents.length} предложений</div></div>
          <div class="meters">${STAGES.map(s => meter(b, s.k)).join('')}</div><div class="mlab">${STAGES.map(s => `<span>${s.short}</span>`).join('')}</div></div>`;
    const pctOf = bs => { let k = 0, t = 0; bs.forEach(b => STAGES.forEach(s => { k += known(b, s.k); t += items(b, s.k).length; })); return t ? Math.round(100 * k / t) : 0; };
    const grp = src => {
      const its = list.filter(b => b.src === src); if (!its.length) return '';
      const topics = []; its.forEach(b => { const name = b.title.replace(/ · \d+$/, ''); const last = topics[topics.length - 1]; if (last && last.name === name) last.bs.push(b); else topics.push({ name, bs: [b] }); });
      const sid = 'src-' + src, p = pctOf(its);
      return `<details class="sec" data-k="${sid}"${openSet.has(sid) ? ' open' : ''}><summary><span class="sh">${src === 'Contracts' ? 'Contracts' : 'English for Business Communication'}</span><span class="pc">${p}%</span><span class="chev">›</span></summary><div class="list">` +
        topics.map(tp => {
          if (tp.bs.length === 1) return itemHtml(tp.bs[0]);
          const tid = 'tp-' + tp.bs[0].id, tpp = pctOf(tp.bs);
          return `<details class="card tp" data-k="${tid}"${openSet.has(tid) ? ' open' : ''}><summary><div class="grow"><div class="t">${esc(tp.name)}</div><div class="muted small">${esc(tp.bs[0].sub)} · ${tp.bs.length} части · ${tp.bs.reduce((a, b) => a + b.cards.length, 0)} слов</div><div class="bar${tpp >= 100 ? ' full' : ''}" style="margin-top:8px"><i style="width:${tpp}%"></i></div></div><span class="chev">›</span></summary><div class="list inner">${tp.bs.map(itemHtml).join('')}</div></details>`;
        }).join('') + '</div></details>';
    };
    const note = cloud === 'ok' ? 'Прогресс сохраняется в облаке Telegram и доступен на всех твоих устройствах.'
      : cloud === 'err' ? 'Облако Telegram сейчас недоступно. Прогресс сохранён на этом устройстве и отправится в облако при следующем запуске.'
      : tg ? '' : 'Открой тренажёр кнопкой в боте, тогда прогресс будет сохраняться в облаке Telegram. Сейчас он хранится только в этом браузере.';
    app.innerHTML = `<h1>Тренажёр лексики</h1>
      <p class="lead">Клише из Helpful Pages учебника Contracts и лексика English for Business Communication. Каждый блок проходится в 4 стадии: карточки EN→RU и RU→EN, спеллинг, перевод предложений.</p>
      <div class="hero"><div class="card"><b>${spelled}/${words}</b>слов написано</div><div class="card"><b>${sDone}/${sTot}</b>предложений</div><div class="card"><b>${full}/${DATA.length}</b>блоков пройдено</div></div>
      <div class="tabs2">${[['all', 'Все'], ['Contracts', 'Contracts'], ['EBC', 'Business Comm.']].map(([k, l]) => `<button data-src="${k}" class="${view.src === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      ${grp('Contracts')}${grp('EBC')}${note ? `<p class="muted small" style="margin-top:22px">${note}</p>` : ''}`;
    app.querySelectorAll('details[data-k]').forEach(x => x.addEventListener('toggle', () => { x.open ? openSet.add(x.dataset.k) : openSet.delete(x.dataset.k); }));
    app.querySelectorAll('[data-src]').forEach(x => x.onclick = () => { view.src = x.dataset.src; render(); });
    app.querySelectorAll('[data-open]').forEach(x => x.onclick = () => { haptic(); go({ name: 'block', id: x.dataset.open }); });
  }

  function block() {
    const b = DATA.find(x => x.id === view.id);
    app.innerHTML = `<button class="back" data-a="back">← Все блоки</button>
      <h1>${esc(b.title)}</h1><p class="lead">${b.src === 'Contracts' ? 'Contracts' : 'English for Business Communication'} · ${esc(b.sub)}. Лучше проходить стадии по порядку.</p>
      <div class="list">${STAGES.map((s, i) => { const t = items(b, s.k).length, kn = known(b, s.k);
        return `<button class="card stage" data-st="${s.k}"><span class="n">Стадия ${i + 1}</span><span class="h">${s.name}</span><span class="muted small">${s.desc}</span>${meter(b, s.k)}<span class="small ${kn >= t ? '' : 'muted'}" style="${kn >= t ? 'color:var(--ok);font-weight:700' : ''}">${kn >= t ? 'Пройдено ✓' : `Выучено ${kn} из ${t}`}</span></button>`; }).join('')}</div>
      <h2>Слова блока</h2><div class="card" style="padding:6px 12px"><table class="words">${b.cards.map(c => `<tr><td><b>${esc(c.en)}</b>${c.de ? `<div class="muted small">${esc(c.de)}</div>` : ''}</td><td>${esc(c.ru)}${c.dr ? `<div class="muted small">${esc(c.dr)}</div>` : ''}</td></tr>`).join('')}</table></div>
      <div class="btns one" style="margin-top:18px"><button class="btn ghost" id="reset">Сбросить прогресс блока</button></div>`;
    app.querySelector('[data-a=back]').onclick = goBack;
    app.querySelectorAll('[data-st]').forEach(x => x.onclick = () => start(b, x.dataset.st));
    const r = app.querySelector('#reset');
    r.onclick = () => { if (r.dataset.c) { S.blocks[b.id] = empty(); save(b.id); haptic('warning'); render(); } else { r.dataset.c = 1; r.textContent = 'Точно сбросить? Нажми ещё раз'; r.className = 'btn bad'; } };
  }

  function start(b, k, again) {
    const all = items(b, k);
    if (again || known(b, k) >= all.length) { bst(b.id)[k] = []; save(b.id); }
    sess = { b, k, queue: shuffle(all.filter(x => !isKnown(b, k, x))), flip: false, checked: null, wrong: 0 };
    haptic(); go({ name: 'study', id: b.id });
  }
  function answer(right) {
    const { b, k } = sess, x = sess.queue.shift(), arr = bst(b.id)[k];
    if (right) { if (!arr.includes(x.h)) arr.push(x.h); haptic('success'); }
    else { sess.queue.push(x); sess.wrong++; haptic('error'); }
    sess.flip = false; sess.checked = null; save(b.id); render(); window.scrollTo(0, 0);
  }

  function study() {
    const { b, k, queue } = sess, S0 = STAGES.find(s => s.k === k), t = items(b, k).length, kn = known(b, k);
    const head = `<button class="back" data-a="back">← ${esc(b.title)}</button>
      <div class="top"><span>${S0.name}</span><span>выучено ${kn}/${t}${queue.length ? ` · осталось ${queue.length}` : ''}</span></div>
      <div class="bar" style="margin-bottom:14px"><i style="width:${100 * kn / t}%"></i></div>`;
    if (!queue.length) {
      const nx = STAGES.indexOf(S0) + 1;
      app.innerHTML = head + `<div class="done"><div class="big">Готово!</div><p class="lead">${sess.wrong ? `Ошибок по ходу: ${sess.wrong}. Все они повторены до правильного ответа.` : 'Стадия пройдена без единой ошибки.'}</p>
        <div class="btns one">${nx < 4 ? `<button class="btn" id="next">Дальше: ${STAGES[nx].name}</button>` : ''}<button class="btn sec" id="again">Пройти ещё раз</button></div></div>`;
      bindBack(); const n = app.querySelector('#next'); if (n) n.onclick = () => start(b, STAGES[nx].k);
      app.querySelector('#again').onclick = () => start(b, k, true); return;
    }
    const x = queue[0], ch = sess.checked;
    if (k === 's1' || k === 's2') {
      const en = k === 's1', fr = en ? x.en : x.ru, bk = en ? x.ru : x.en;
      app.innerHTML = head + `<div class="fc${sess.flip ? ' flip' : ''}" id="fc"><div class="in">
        <div class="face"><span class="lang">${en ? 'English' : 'Русский'}</span><div class="word">${esc(fr)}</div><span class="hint">нажми, чтобы перевернуть</span></div>
        <div class="face rear"><span class="lang">${en ? 'Русский' : 'English'}</span><div class="word">${esc(bk)}</div>${defs(x)}${x.ex ? `<div class="ex">${esc(x.ex)}</div>` : ''}</div></div></div>
        ${sess.flip ? '<div class="btns"><button class="btn bad" id="no">Не знал</button><button class="btn ok" id="yes">Знал</button></div>' : '<div class="btns one"><button class="btn" id="fl">Перевернуть</button></div>'}
        <p class="muted small">Карточки «Не знал» вернутся в конец очереди.</p>`;
      bindBack();
      const flip = () => { sess.flip = !sess.flip; haptic(); render(); };
      app.querySelector('#fc').onclick = flip;
      const f = app.querySelector('#fl'); if (f) f.onclick = flip;
      const y = app.querySelector('#yes'); if (y) { y.onclick = () => answer(true); app.querySelector('#no').onclick = () => answer(false); }
      return;
    }
    if (k === 's3') {
      app.innerHTML = head + `<div class="card task"><div class="lang">Напиши по-английски</div><div class="word">${esc(x.ru)}</div></div>
        <form id="f"><input class="ans" id="inp" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="English…" ${ch ? 'readonly' : ''} value="${ch ? esc(ch.val) : ''}"></form>
        ${ch ? `<div class="explain ${ch.ok ? 'ok' : 'bad'}"><b>${ch.ok ? 'Верно' : 'Не совсем'}</b>${ch.ok ? '' : `<div class="lbl">Ты написал</div><div>${ch.d.user || '—'}</div>`}<div class="lbl">Правильно</div><div>${ch.ok ? esc(x.en) : ch.d.model}</div>${defs(x)}${x.ex ? `<div class="lbl">Пример</div><div><i>${esc(x.ex)}</i></div>` : ''}</div>
          ${ch.ok ? '<div class="btns one"><button class="btn" id="nx">Дальше</button></div>' : '<div class="btns"><button class="btn sec" id="mine">Я был прав</button><button class="btn" id="nx">Дальше</button></div>'}`
        : `<div class="btns"><button class="btn sec" id="hint">Подсказка</button><button class="btn" id="chk">Проверить</button></div><div class="btns one"><button class="btn ghost" id="skip">Не знаю, покажи ответ</button></div><p class="muted small" id="hn"></p>`}
        <p class="muted small">Регистр и знаки препинания не важны. Варианты через «/» засчитываются по отдельности, слова в скобках можно не писать.</p>`;
      bindBack();
      const inp = app.querySelector('#inp');
      const check = () => { const v = inp.value.trim(); if (!v) { inp.focus(); return; } const ok = variants(x.en).includes(norm(v)); sess.checked = { val: v, ok, d: diff(x.en, v) }; haptic(ok ? 'success' : 'error'); render(); };
      app.querySelector('#f').onsubmit = e => { e.preventDefault(); if (sess.checked) answer(sess.checked.ok); else check(); };
      if (ch) { app.querySelector('#nx').onclick = () => answer(ch.ok); const m = app.querySelector('#mine'); if (m) m.onclick = () => answer(true); }
      else {
        inp.focus(); app.querySelector('#chk').onclick = check;
        app.querySelector('#skip').onclick = () => { sess.checked = { val: '', ok: false, d: diff(x.en, '') }; render(); };
        let h = 0; app.querySelector('#hint').onclick = () => { h++; const w = tok(x.en.split(/\s+\/\s+/)[0]); app.querySelector('#hn').textContent = 'Начало: ' + w.slice(0, h).join(' ') + (h < w.length ? ' …' : ''); };
      }
      return;
    }
    // s4: перевод предложения
    app.innerHTML = head + `<div class="card task"><div class="lang">Переведи на английский</div><div class="word">${esc(x.ru)}</div></div>
      <textarea class="ans" id="inp" spellcheck="false" placeholder="Твой перевод…" ${ch ? 'readonly' : ''}>${ch ? esc(ch.val) : ''}</textarea>
      ${ch ? `<div class="explain"><div class="lbl">Твой перевод (зачёркнуто то, чего нет в образце)</div><div>${ch.d.user || '—'}</div>
          <div class="lbl">Образец (выделено то, чего нет у тебя)</div><div>${ch.d.model}</div>
          <div class="lbl">Совпадение слов: ${ch.d.score}%. Образец — один из возможных вариантов, смысл и грамматику оцени сам.</div></div>
        <div class="btns"><button class="btn bad" id="no">Неправильно</button><button class="btn ok" id="yes">Правильно</button></div>`
      : `<div class="btns"><button class="btn sec" id="skip">Показать образец</button><button class="btn" id="chk">Проверить</button></div>`}
      <p class="muted small">В контрактах — shall / is to, не must. «Неправильно» вернёт предложение в конец очереди.</p>`;
    bindBack();
    const inp = app.querySelector('#inp');
    const check = () => { sess.checked = { val: inp.value.trim(), d: diff(x.en, inp.value.trim()) }; haptic(); render(); };
    if (ch) { app.querySelector('#yes').onclick = () => answer(true); app.querySelector('#no').onclick = () => answer(false); }
    else { app.querySelector('#chk').onclick = check; app.querySelector('#skip').onclick = check; }
  }
  function bindBack() { app.querySelector('[data-a=back]').onclick = goBack; }

  // клавиатура (для компьютера): пробел – перевернуть, → знал, ← не знал
  document.addEventListener('keydown', e => {
    if (view.name !== 'study' || !sess || !sess.queue.length || (sess.k !== 's1' && sess.k !== 's2')) return;
    if (e.key === ' ') { e.preventDefault(); sess.flip = !sess.flip; render(); }
    else if (sess.flip && e.key === 'ArrowRight') answer(true);
    else if (sess.flip && e.key === 'ArrowLeft') answer(false);
  });

  /* ---------- старт ---------- */
  if (tg) {
    try {
      tg.ready(); tg.expand();
      const theme = () => document.documentElement.setAttribute('data-theme', tg.colorScheme === 'dark' ? 'dark' : 'light');
      theme(); tg.onEvent && tg.onEvent('themeChanged', theme);
      tg.setHeaderColor && tg.isVersionAtLeast && tg.isVersionAtLeast('6.1') && tg.setHeaderColor('secondary_bg_color');
      tg.BackButton && tg.BackButton.onClick(goBack);
    } catch (e) {}
  }
  render();
  cloudLoad(() => { if (view.name !== 'study') render(); cloudSave(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { clearTimeout(cloudTimer); cloudSave(); } });
})();
