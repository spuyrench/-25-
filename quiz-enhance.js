// ============================================================
// quiz-enhance.js — 已做过追踪 + 新题/全部切换 + 四Tab模式
// 独立补丁，仅需在 index.html 尾部加 <script src="quiz-enhance.js">
// ============================================================

(function() {
  'use strict';

  // ---- Storage ----
  var DONE_KEY = 'q_done';
  var TIMES_KEY = 'q_times';
  var DAILY_TIME_KEY = 'q_daily_time';
  var SETTINGS_KEY = 'q_settings';

  // Restore settings from last session
  try {
    var saved = JSON.parse(localStorage.getItem(SETTINGS_KEY));
    if (saved) { Object.assign(S.settings, saved); }
  } catch(_) {}

  // Save settings on change
  var _orig_renderHome = renderHome;
  renderHome = function() {
    _orig_renderHome();
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({
      units: S.settings.units,
      timerMode: S.settings.timerMode,
      timePerQ: S.settings.timePerQ,
      timePerSet: S.settings.timePerSet,
      singleCount: S.settings.singleCount,
      multiCount: S.settings.multiCount
    }));
  };

  function done_get() {
    try { return JSON.parse(localStorage.getItem(DONE_KEY)) || {}; }
    catch(_) { return {}; }
  }
  function done_set(obj) { localStorage.setItem(DONE_KEY, JSON.stringify(obj)); }
  function done_mark(qid) { var m = done_get(); m[qid] = true; done_set(m); }
  function is_done(qid) { return !!done_get()[qid]; }

  function wb_remove(qid) {
    var b = wb_get();
    var i = b.findIndex(function(x) { return x.id === qid; });
    if (i >= 0) { b.splice(i, 1); localStorage.setItem('q_wb', JSON.stringify(b)); }
  }

  function times_get() {
    try { return JSON.parse(localStorage.getItem(TIMES_KEY)) || {}; }
    catch(_) { return {}; }
  }
  function times_add(qid, ms) {
    var t = times_get();
    if (!t[qid]) t[qid] = { total: 0, count: 0 };
    t[qid].total += ms;
    t[qid].count += 1;
    localStorage.setItem(TIMES_KEY, JSON.stringify(t));
  }
  function avg_time() {
    var t = times_get();
    var sum = 0, n = 0;
    Object.keys(t).forEach(function(k) { sum += t[k].total; n += t[k].count; });
    return n > 0 ? Math.round(sum / n / 1000) : null;
  }

  function daily_time_get() {
    try { return JSON.parse(localStorage.getItem(DAILY_TIME_KEY)) || []; }
    catch(_) { return []; }
  }
  function daily_time_add(ms) {
    var d = daily_time_get();
    var today = new Date().toISOString().slice(0, 10);
    var e = d.find(function(x) { return x.date === today; });
    if (e) { e.totalMs += ms; e.count += 1; }
    else { d.push({ date: today, totalMs: ms, count: 1 }); }
    if (d.length > 90) d.splice(0, d.length - 90);
    localStorage.setItem(DAILY_TIME_KEY, JSON.stringify(d));
  }

  // Count done questions in a given array
  function done_count_in(qs) {
    var d = done_get();
    return qs.filter(function(q) { return d[q.id]; }).length;
  }

  // Count wrong/marked questions in a given array
  function count_in(qs, ids) {
    var s = new Set(ids);
    return qs.filter(function(q) { return s.has(q.id); }).length;
  }

  // ---- State ----
  if (typeof S === 'undefined') { window.S = {}; }
  S.mode = S.mode || 'all';
  S.includeDone = S.includeDone || false;
  S.removeOnCorrect = S.removeOnCorrect !== undefined ? S.removeOnCorrect : true;

  // ---- Get selected-unit questions (used for counts) ----
  function unit_qs() {
    return QUESTIONS.filter(function(q) { return S.settings.units.indexOf(q.unit) >= 0; });
  }

  // ---- Override pool() ----
  var _original_pool = pool;
  pool = function() {
    var qs = _original_pool();
    if (qs.length === 0) return qs;

    if (S.mode === 'wrong') {
      var wbIds = {};
      wb_get().forEach(function(q) { wbIds[q.id] = true; });
      return qs.filter(function(q) { return wbIds[q.id]; });
    }

    if (S.mode === 'marked') {
      var mkIds = {};
      marks_get().forEach(function(id) { mkIds[id] = true; });
      return qs.filter(function(q) { return mkIds[q.id]; });
    }

    if (S.mode === 'done') {
      return qs.filter(function(q) { return is_done(q.id); });
    }

    // 'all' mode (刷题)
    if (!S.includeDone) {
      // 新题模式：只出未做过的
      return qs.filter(function(q) { return !is_done(q.id); });
    }
    // 全部模式：完全随机
    return qs;
  };

  // ---- Hook handleAnswer for done tracking ----
  var _original_handleAnswer = handleAnswer;
  handleAnswer = function(chosenIndices) {
    var q = S.quiz.questions[S.quiz.idx];
    var isMulti = q.type === 'multi';
    var ok;
    if (isMulti) {
      var cs = {}, ss = {};
      q.answer.forEach(function(v) { cs[v] = true; });
      chosenIndices.forEach(function(v) { ss[v] = true; });
      ok = Object.keys(cs).length === Object.keys(ss).length &&
           Object.keys(cs).every(function(v) { return ss[v]; });
    } else {
      ok = chosenIndices[0] === q.answer;
    }

    if (ok) {
      done_mark(q.id);
      if (S.mode === 'wrong' && S.removeOnCorrect) { wb_remove(q.id); }
    }

    // Track time spent on this question
    var prevTs = S.quiz.idx > 0 ? (S.quiz.answers[S.quiz.idx - 1].ts || S.quiz.startTs) : S.quiz.startTs;
    var spent = Date.now() - prevTs;
    if (spent > 0 && spent < 600000) { times_add(q.id, spent); daily_time_add(spent); }  // cap at 10 min to filter outliers

    return _original_handleAnswer(chosenIndices);
  };

  // ---- UI: Inject tab bar + toggle into home page ----
  var _original_renderHome = renderHome;
  renderHome = function() {
    _original_renderHome();

    var uqs = unit_qs();
    var wbCount = count_in(uqs, wb_get().map(function(q) { return q.id; }));
    var mkCount = count_in(uqs, marks_get());
    var dnCount = done_count_in(uqs);

    // Build tab bar
    var tabs = [
      { id: 'all',    label: '刷题', count: null },
      { id: 'wrong',  label: '错题',   count: wbCount },
      { id: 'marked', label: '标记', count: mkCount },
      { id: 'done',   label: '已做过', count: dnCount },
    ];

    var tabHTML = '<div class="settings-block"><div class="section-label">模式</div><div class="chip-row" id="modeChips">';
    tabs.forEach(function(t) {
      var num = t.count !== null ? ' ' + t.count : '';
      var active = S.mode === t.id ? ' active' : '';
      tabHTML += '<span class="chip' + active + '" data-mode="' + t.id + '">' + t.label + num + '</span>';
    });
    tabHTML += '</div>';

    // Toggle button for 刷题 mode
    if (S.mode === 'all') {
      var togLabel = S.includeDone ? '全部随机' : '仅新题';
      var togActive = S.includeDone ? ' active' : '';
      tabHTML += '<div style="margin-top:6px;"><span class="chip' + togActive + '" id="toggleInclude" style="border-style:dashed;">' + togLabel + '</span></div>';
    }

    var descs = {
      all:     S.includeDone ? '从全部题目中完全随机抽题' : '仅从未做过的题目中抽题',
      wrong:   '集中攻克错题本中的题目',
      marked:  '集中刷标记池中的题目',
      done:    '回顾已做过的题目，答错不会移除'
    };
    tabHTML += '<div class="app-desc" style="margin-top:4px;font-size:13px;color:var(--text-tertiary);">' + (descs[S.mode] || '') + '</div>';

    // Action chips: 答对移出 + 浏览 + 复习
    var actions = '';
    if (S.mode === 'wrong') {
      var rmActive = S.removeOnCorrect ? ' active' : '';
      actions += '<span class="chip' + rmActive + '" id="toggleRemove" style="border-style:dashed;">答对移出</span>';
    }
    if (S.mode !== 'all') {
      actions += '<span class="chip" id="btnBrowse">浏览</span>';
    }
    if (actions) tabHTML += '<div style="margin-top:6px;">' + actions + '</div>';
    tabHTML += '</div>';

    // Insert after first settings-block (unit chips)
    var unitBlock = document.querySelector('#app .settings-block');
    if (unitBlock) {
      unitBlock.insertAdjacentHTML('afterend', tabHTML);
    }

    // Bind tab clicks
    var chips = document.querySelectorAll('#modeChips .chip');
    chips.forEach(function(el) {
      el.addEventListener('click', function() {
        S.mode = el.dataset.mode;
        renderHome();
      });
    });

    // Bind browse button
    var browseBtn = document.getElementById('btnBrowse');
    if (browseBtn) {
      browseBtn.addEventListener('click', function() { browsePool(S.mode); });
    }

    // Bind remove toggle for wrong mode
    var rmTog = document.getElementById('toggleRemove');
    if (rmTog) {
      rmTog.addEventListener('click', function() {
        S.removeOnCorrect = !S.removeOnCorrect;
        renderHome();
      });
    }

    // Bind toggle
    var tog = document.getElementById('toggleInclude');
    if (tog) {
      tog.addEventListener('click', function() {
        S.includeDone = !S.includeDone;
        renderHome();
      });
    }
  };

  // ---- Browse pool modal ----
  function browsePool(mode) {
    var uqs = unit_qs();
    var qs, title;
    if (mode === 'wrong') {
      var wbIds = {};
      wb_get().forEach(function(q) { wbIds[q.id] = true; });
      qs = uqs.filter(function(q) { return wbIds[q.id]; });
      title = '错题浏览';
    } else if (mode === 'marked') {
      var mkIds = {};
      marks_get().forEach(function(id) { mkIds[id] = true; });
      qs = uqs.filter(function(q) { return mkIds[q.id]; });
      title = '标记浏览';
    } else if (mode === 'done') {
      qs = uqs.filter(function(q) { return is_done(q.id); });
      title = '已做过浏览';
    } else { return; }

    var overlay = document.getElementById('modalOverlay');
    var modal = document.getElementById('modal');
    overlay.classList.add('open');

    if (qs.length === 0) {
      modal.innerHTML = '<button class="modal-close" id="modalClose">&times;</button><div class="modal-title">' + title + '</div><div class="app-desc" style="text-align:center;padding:30px 0;">这里还空着，做几题就有了</div>';
    } else {
      var html = '<button class="modal-close" id="modalClose">&times;</button><div class="modal-title">' + title + '（' + qs.length + '）</div>';
      html += '<div class="review-list" style="max-height:60vh;overflow-y:auto;">';
      qs.forEach(function(q, i) {
        var rightAns = q.type === 'multi'
          ? q.answer.map(function(j) { return 'ABCDEF'[j] + '. ' + q.options[j].replace(/^[A-F]\.?\s*/, ''); }).join('；')
          : 'ABCDEF'[q.answer] + '. ' + q.options[q.answer].replace(/^[A-F]\.?\s*/, '');
        html += '<div class="review-item r-wrong" style="font-size:12px;" id="browse-item-' + q.id + '">';
        html += '<div style="display:flex;justify-content:space-between;align-items:flex-start;">';
        html += '<div style="font-weight:500;flex:1;">' + (i + 1) + '. ' + q.question + '</div>';
        if (mode === 'marked') {
          html += '<button class="btn-danger btn-sm mk-del" data-qid="' + q.id + '">取消标记</button>';
        }
        html += '</div>';
        html += '<div style="color:var(--success-text);font-size:11px;">答案：' + rightAns + '</div>';
        html += '</div>';
      });
      html += '</div>';
      modal.innerHTML = html;

      // Bind unmark buttons for marked browse
      document.querySelectorAll('.mk-del').forEach(function(btn) {
        btn.addEventListener('click', function() {
          var qid = parseInt(btn.dataset.qid);
          mark_remove(qid);
          var item = document.getElementById('browse-item-' + qid);
          if (item) item.style.opacity = '0.3';
          setTimeout(function() { browsePool('marked'); }, 200);
        });
      });
    }

    document.getElementById('modalClose').addEventListener('click', function() {
      overlay.classList.remove('open');
    });
    overlay.addEventListener('click', function(e) {
      if (e.target === overlay) { overlay.classList.remove('open'); }
    });
  }

  // ---- Hook renderStats to add rating labels ----
  var _original_renderStats = renderStats;
  renderStats = function() {
    _original_renderStats();

    // Add labels to rate stat boxes
    var boxes = document.querySelectorAll('.stats-grid .stat-box');
    var rateLabels = [
      { min: 90, label: '游刃有余' },
      { min: 80, label: '稳扎稳打' },
      { min: 70, label: '小有所成' },
      { min: 60, label: '静待花开' },
      { min: 0,  label: '来日可期' }
    ];
    function rateLabel(val) {
      var r = rateLabels.find(function(l) { return val >= l.min; });
      return r ? r.label : '努力';
    }
    // boxes[1] = 今日正确率, boxes[3] = 总正确率
    [1, 3].forEach(function(i) {
      if (boxes[i]) {
        var num = parseInt(boxes[i].querySelector('.stat-num').textContent) || 0;
        var lbl = boxes[i].querySelector('.stat-label');
        if (lbl) lbl.textContent = lbl.textContent.split(' · ')[0] + ' · ' + rateLabel(num);
      }
    });

    // Add average time stat box
    var avg = avg_time();
    if (avg !== null) {
      var box = document.querySelector('.stats-grid');
      if (box) {
        var label = avg < 20 ? '飞快' : avg < 40 ? '很快' : avg < 60 ? '正常' : avg < 90 ? '偏慢' : '较慢';
        box.insertAdjacentHTML('beforeend',
          '<div class="stat-box"><div class="stat-num">' + avg + 's</div><div class="stat-label">平均用时 · ' + label + '</div></div>');
      }
    }
  };

  // ---- Score ring count-up animation ----
  var _original_renderResults = renderResults;
  renderResults = function() {
    _original_renderResults();
    var el = document.querySelector('.score-val');
    if (!el) return;
    var target = parseInt(el.textContent) || 0;
    var current = 0;
    var duration = 500;
    var step = Math.max(1, Math.floor(target / (duration / 16)));
    function tick() {
      current = Math.min(target, current + step);
      el.textContent = current;
      if (current < target) requestAnimationFrame(tick);
    }
    tick();
  };

  // ---- Custom confirm modal (replaces native confirm) ----
  window.customConfirm = function(msg, onOk, onCancel) {
    var overlay = document.getElementById('modalOverlay');
    var modal = document.getElementById('modal');
    overlay.classList.add('open');
    modal.innerHTML = ''
      + '<div class="modal-title" style="font-size:15px;margin-bottom:20px;">' + msg + '</div>'
      + '<div style="display:flex;gap:8px;justify-content:flex-end;">'
      + '<button class="btn" id="cfmCancel">取消</button>'
      + '<button class="btn btn-primary" id="cfmOk" style="width:auto;">确定</button>'
      + '</div>';
    document.getElementById('cfmOk').addEventListener('click', function() {
      overlay.classList.remove('open');
      if (onOk) onOk();
    });
    document.getElementById('cfmCancel').addEventListener('click', function() {
      overlay.classList.remove('open');
      if (onCancel) onCancel();
    });
    overlay.addEventListener('click', function(e) {
      if (e.target === overlay) { overlay.classList.remove('open'); if (onCancel) onCancel(); }
    }, { once: true });
  }

  // ---- Page transition animation ----
  var _original_render = render;
  render = function() {
    _original_render();
    var app = document.getElementById('app');
    if (app) { app.style.animation = 'none'; app.offsetHeight; app.style.animation = 'fadeUp 0.32s cubic-bezier(0.34, 1.56, 0.64, 1)'; }
  };

  // ---- Enhanced keyboard navigation ----
  // Remove old listener bound to original onKey
  document.removeEventListener('keydown', onKey);
  window._hoveredOptIdx = -1;

  // Track mouse hover on options
  document.addEventListener('mouseover', function(e) {
    var btn = e.target.closest('.opt-btn');
    if (btn && !btn.disabled) {
      window._hoveredOptIdx = parseInt(btn.dataset.i);
    }
  });

  // Replace global onKey
  window._keyFocusIdx = -1;

  onKey = function(e) {
    var btns = document.querySelectorAll('.opt-btn');
    if (!btns.length) return;

    var key = e.key.toLowerCase();
    var map = { '1':0,'2':1,'3':2,'4':3,'5':4,'6':5,'a':0,'b':1,'c':2,'d':3,'e':4,'f':5 };

    // Arrow keys: move focus between options
    if (key === 'arrowdown' || key === 'arrowright') {
      e.preventDefault();
      window._keyFocusIdx = window._keyFocusIdx < 0 ? 0 : Math.min(btns.length - 1, window._keyFocusIdx + 1);
      updateKeyFocus(btns);
      return;
    }
    if (key === 'arrowup' || key === 'arrowleft') {
      e.preventDefault();
      window._keyFocusIdx = window._keyFocusIdx < 0 ? 0 : Math.max(0, window._keyFocusIdx - 1);
      updateKeyFocus(btns);
      return;
    }

    // 6 key removed

    // Enter: submit (multi) or go next (if answered)
    if (key === 'enter') {
      e.preventDefault();
      var answered = S.quiz.answers[S.quiz.idx] && S.quiz.answers[S.quiz.idx].ok !== null;
      if (answered) {
        // Go to next question
        document.removeEventListener('keydown', onKey);
        stopTimer();
        if (S.quiz.idx < S.quiz.questions.length - 1) { S.quiz.idx++; renderQuiz(); }
        else { S.page = 'results'; render(); }
      } else {
        // Submit multi-choice or trigger single-choice
        var q = S.quiz.questions[S.quiz.idx];
        if (q.type === 'multi') {
          var sel = [];
          btns.forEach(function(b) { if (b.classList.contains('selected')) sel.push(parseInt(b.dataset.i)); });
          handleAnswer(sel);
        } else if (window._keyFocusIdx >= 0) {
          handleAnswer([window._keyFocusIdx]);
        }
      }
      return;
    }

    // Escape: quit
    if (key === 'escape') {
      e.preventDefault();
      stopTimer();
      customConfirm('确定退出吗？已答题目会保存记录。', function() {
        var answered = S.quiz.answers.filter(function(a) { return a.ok !== null; });
        if (answered.length) {
          daily_add(answered.length, answered.filter(function(a) { return a.ok; }).length);
        }
        S.page = 'home'; render();
      });
      return;
    }

    // Number/letter keys: select option
    var i = map[key];
    if (i === undefined) return;
    e.preventDefault();

    var btn = btns[i];
    if (!btn || btn.disabled) return;

    var q = S.quiz.questions[S.quiz.idx];
    if (q.type === 'multi') {
      // Toggle selection
      if (btn.classList.contains('selected')) {
        btn.classList.remove('selected');
      } else {
        btn.classList.add('selected');
      }
      var sb = document.getElementById('btnSubmit');
      var sel = document.querySelectorAll('.opt-btn.selected').length;
      if (sb) sb.classList.toggle('hidden', sel === 0);
    } else {
      handleAnswer([i]);
    }
  };

  function updateKeyFocus(btns) {
    btns.forEach(function(b) { b.classList.remove('key-focus'); });
    if (window._keyFocusIdx >= 0 && window._keyFocusIdx < btns.length) {
      btns[window._keyFocusIdx].classList.add('key-focus');
    }
  }

  // Register new listener
  document.addEventListener('keydown', onKey);

  // ---- Mouse wheel for number inputs ----
  document.addEventListener('wheel', function(e) {
    var inp = e.target.closest('input[type="number"]');
    if (!inp) return;
    e.preventDefault();
    var step = 1;
    var val = parseInt(inp.value) || 0;
    var min = parseInt(inp.min) || 0;
    var max = parseInt(inp.max) || 999;
    if (e.deltaY < 0) { val = Math.min(max, val + step); }
    else { val = Math.max(min, val - step); }
    inp.value = val;
    inp.dispatchEvent(new Event('input', { bubbles: true }));
  }, { passive: false });

  // Re-render if on home page (first load happened before this patch)
  if (S.page === 'home') renderHome();

  console.log('[quiz-enhance] 已做过追踪+四模式Tab+新题/全部切换已激活');
})();
