/* 럭키드로우 웹앱
 * - 엑셀(A:이름 / B:희망선물 / C:상품이미지) 업로드 → 명단 구성
 * - 참가자별 희망선물이 반드시 나오도록 릴이 감속하며 정지
 * - 진행 상태는 localStorage 에 저장 (새로고침 유지)
 */
(function () {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));

  const LS_ROSTER = 'ld_roster_v1';
  const LS_DONE = 'ld_done_v1';
  const ITEM_H = 64;
  const REEL_H = 322;
  const centerOffset = (i) => (REEL_H - ITEM_H) / 2 - i * ITEM_H;

  const DEFAULT_ROSTER = [
    { name: '김민준', gift: '무선 이어폰', img: 'assets/earbuds.png' },
    { name: '이서연', gift: '스마트 워치', img: 'assets/watch.png' },
    { name: '박지훈', gift: '블루투스 스피커', img: 'assets/speaker.png' },
    { name: '최수아', gift: '보조배터리', img: 'assets/battery.png' },
    { name: '정하윤', gift: '캔들 세트', img: 'assets/candle.png' },
    { name: '강도윤', gift: '텀블러', img: 'assets/tumbler.png' },
    { name: '조은우', gift: '커피 기프티콘', img: 'assets/coffee.png' },
    { name: '윤서준', gift: '무선 이어폰', img: 'assets/earbuds.png' },
    { name: '임하린', gift: '스마트 워치', img: 'assets/watch.png' },
    { name: '한지우', gift: '블루투스 스피커', img: 'assets/speaker.png' },
    { name: '오세린', gift: '보조배터리', img: 'assets/battery.png' },
    { name: '서준호', gift: '캔들 세트', img: 'assets/candle.png' },
    { name: '문채원', gift: '텀블러', img: 'assets/tumbler.png' }
  ];

  const FALLBACK = [
    ['이어폰', 'earbuds'], ['헤드폰', 'earbuds'], ['워치', 'watch'], ['시계', 'watch'],
    ['스피커', 'speaker'], ['배터리', 'battery'], ['캔들', 'candle'], ['양초', 'candle'],
    ['텀블러', 'tumbler'], ['커피', 'coffee'], ['기프티콘', 'coffee'], ['상품권', 'coffee'],
    ['인형', 'teddy'], ['키보드', 'keyboard'], ['마우스', 'mouse'], ['와인', 'wine']
  ];

  let roster = [];
  let done = {};
  let current = -1;
  let spinning = false;
  let pendingRoster = null;
  let toastTimer = null;

  /* ---------------- utils ---------------- */
  function assetFor(gift) {
    const g = String(gift || '');
    for (const [k, f] of FALLBACK) if (g.includes(k)) return 'assets/' + f + '.png';
    return 'assets/gift.png';
  }
  function imgOf(p) { return p.img || assetFor(p.gift); }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2400);
  }
  function show(id) {
    $$('.screen').forEach((s) => s.classList.toggle('on', s.id === id));
  }

  /* ---------------- storage ---------------- */
  function load() {
    try {
      const r = JSON.parse(localStorage.getItem(LS_ROSTER) || 'null');
      if (Array.isArray(r) && r.length) roster = r;
    } catch (e) { /* ignore */ }
    if (!roster.length) roster = DEFAULT_ROSTER.map((p) => ({ ...p }));
    try {
      done = JSON.parse(localStorage.getItem(LS_DONE) || '{}') || {};
      if (typeof done !== 'object') done = {};
    } catch (e) { done = {}; }
  }
  function saveRoster() {
    try { localStorage.setItem(LS_ROSTER, JSON.stringify(roster)); }
    catch (e) { toast('저장 공간이 부족해요. 상품 사진 수를 줄여 주세요.'); }
  }
  function saveDone() {
    try { localStorage.setItem(LS_DONE, JSON.stringify(done)); } catch (e) { /* ignore */ }
  }

  /* ---------------- rendering ---------------- */
  function pendingCount() { return roster.filter((p) => !done[p.name]).length; }

  function renderHome() {
    $('#homeMeta').textContent = '👥 참가자 ' + roster.length + '명';
    $('#homeMeta2').textContent = '🎁 선물 ' + roster.length + '개';
  }

  function renderList() {
    const grid = $('#listGrid');
    const firstPending = roster.findIndex((p) => !done[p.name]);
    grid.innerHTML = roster.map((p, i) => {
      const isDone = !!done[p.name];
      const cls = 'pcard' + (isDone ? ' done' : '') + (!isDone && i === firstPending ? ' next' : '');
      const status = isDone ? '✓ ' + esc(done[p.name].gift) : (i === firstPending ? '다음 차례' : '대기');
      return '<button class="' + cls + '" data-i="' + i + '">' +
        '<span class="av">' + esc(p.name.slice(0, 1)) + '</span>' +
        '<span><span class="nm">' + esc(p.name) + '</span><span class="st">' + status + '</span></span>' +
        '</button>';
    }).join('');
    grid.querySelectorAll('.pcard').forEach((el) => {
      el.addEventListener('click', () => onPick(parseInt(el.dataset.i, 10)));
    });
    const d = roster.length - pendingCount();
    $('#listChip').textContent = d + '/' + roster.length;
    $('#statDone').textContent = d;
    $('#statWait').textContent = pendingCount();
  }

  function showList() {
    renderList();
    show('scList');
  }

  function onPick(i) {
    if (done[roster[i].name]) showResult(i, { fresh: false });
    else openDraw(i);
  }

  /* ---------------- reel ---------------- */
  function uniquePrizes() {
    const map = new Map();
    for (const p of roster) {
      if (!map.has(p.gift)) map.set(p.gift, { gift: p.gift, img: imgOf(p) });
    }
    return Array.from(map.values());
  }

  function renderRows(seq) {
    $('#reelRows').innerHTML = seq.map((it) =>
      '<div class="row"><img src="' + esc(it.img) + '" alt="">' + esc(it.gift) + '</div>'
    ).join('');
  }

  function setPos(pos) {
    $('#reelRows').style.transform = 'translate3d(0,' + centerOffset(pos).toFixed(2) + 'px,0)';
  }

  function resetReel() {
    const reel = $('#reel');
    reel.classList.remove('spinning', 'landed');
    const prizes = uniquePrizes();
    const pre = prizes.slice(-3);            // 위쪽에 채워 보일 앞부분
    const seq = [...pre];
    for (let c = 0; c < 4; c++) seq.push(...prizes);
    renderRows(seq);
    setPos(pre.length);                      // 첫 상품이 가운데 오도록
    $('#btnSpin').disabled = false;
    $('#drawHint').innerHTML = '버튼을 누르면 <b>두구두구</b> 시작돼요';
    $('#drawSub').textContent = '선물을 뽑아볼까요?';
  }

  function openDraw(i) {
    current = i;
    const p = roster[i];
    $('#drawName').textContent = p.name;
    resetReel();
    show('scDraw');
  }

  /* ---------------- spin ---------------- */
  function spin() {
    if (spinning) return;
    const p = roster[current];
    if (!p) return;
    spinning = true;

    const reel = $('#reel');
    reel.classList.remove('landed');
    reel.classList.add('spinning');
    $('#btnSpin').disabled = true;
    $('#drawSub').textContent = '두구두구두구…';
    $('#drawHint').innerHTML = '<b>두구두구두구…</b> 행운이 곧 도착해요';

    const prizes = uniquePrizes();
    const target = prizes.find((x) => x.gift === p.gift) || { gift: p.gift, img: imgOf(p) };
    const pre = prizes.slice(-3);
    const seq = [...pre];
    const cycles = 6;
    for (let c = 0; c < cycles; c++) seq.push(...prizes);
    const tail = prizes.filter((x) => x.gift !== target.gift);
    seq.push(target, ...(tail.length ? tail.slice(0, 3) : [prizes[0], prizes[0], prizes[0]]));
    const startPos = pre.length;
    const targetIndex = seq.length - 4;

    renderRows(seq);
    setPos(startPos);

    const dur = 3900;
    const t0 = performance.now();
    const ease = (t) => 1 - Math.pow(1 - t, 3);

    function frame(now) {
      const t = Math.min(1, (now - t0) / dur);
      setPos(startPos + ease(t) * (targetIndex - startPos));
      if (t < 1) requestAnimationFrame(frame);
      else land();
    }
    requestAnimationFrame(frame);

    function land() {
      setPos(targetIndex);
      reel.classList.remove('spinning');
      reel.classList.add('landed');

      const base = centerOffset(targetIndex);
      const rowsEl = $('#reelRows');
      if (rowsEl.animate) {
        rowsEl.animate([
          { transform: 'translate3d(0,' + base + 'px,0)' },
          { transform: 'translate3d(0,' + (base + 10) + 'px,0)' },
          { transform: 'translate3d(0,' + base + 'px,0)' }
        ], { duration: 280, easing: 'ease-out' });
      }

      done[p.name] = { gift: p.gift, at: Date.now() };
      saveDone();
      confetti();
      $('#drawSub').textContent = '따당!';

      setTimeout(() => {
        spinning = false;
        showResult(current, { fresh: true });
      }, 950);
    }
  }

  /* ---------------- result ---------------- */
  function showResult(i, opts) {
    opts = opts || {};
    const p = roster[i];
    if (!p) return;
    current = i;
    $('#resImg').src = imgOf(p);
    $('#resGift').textContent = p.gift;
    $('#resName').textContent = p.name;
    $('#resSub').textContent = opts.fresh ? '행운이 함께했어요' : '이미 추첨이 완료된 참가자예요';
    $('#confetti').innerHTML = '';
    if (opts.fresh) confetti();
    show('scResult');
  }

  function nextPendingAfter(i) {
    for (let k = 1; k <= roster.length; k++) {
      const j = (i + k) % roster.length;
      if (!done[roster[j].name]) return j;
    }
    return -1;
  }

  /* ---------------- confetti ---------------- */
  function confetti() {
    const box = $('#confetti');
    const colors = ['#FFD166', '#FF6FB5', '#7C5CFF', '#3DDC97', '#F5A623'];
    let html = '';
    for (let i = 0; i < 26; i++) {
      const left = Math.random() * 100;
      const dx = (Math.random() * 120 - 60).toFixed(0);
      const rot = (Math.random() * 720 - 360).toFixed(0);
      const dur = (2.2 + Math.random() * 1.6).toFixed(2);
      const delay = (Math.random() * 0.5).toFixed(2);
      const c = colors[i % colors.length];
      const w = 6 + Math.round(Math.random() * 4);
      const h = 10 + Math.round(Math.random() * 6);
      html += '<span class="cf" style="left:' + left.toFixed(1) + '%;background:' + c +
        ';width:' + w + 'px;height:' + h + 'px;--dx:' + dx + 'px;--rot:' + rot +
        'deg;animation-duration:' + dur + 's;animation-delay:' + delay + 's"></span>';
    }
    box.innerHTML = html;
    setTimeout(() => { box.innerHTML = ''; }, 4200);
  }

  /* ---------------- upload ---------------- */
  function setStatus(msg, cls) {
    const el = $('#upStatus');
    el.textContent = msg;
    el.className = 'upstatus' + (cls ? ' ' + cls : '');
  }

  function renderPreview(list, meta) {
    const sheet = $('#upSheet');
    if (!list || !list.length) { sheet.hidden = true; return; }
    $('#upRows').innerHTML = list.slice(0, 3).map((p) =>
      '<div class="tr"><div>' + esc(p.name) + '</div><div>' + esc(p.gift) + '</div>' +
      '<div><img src="' + esc(imgOf(p)) + '" alt=""></div></div>'
    ).join('');
    $('#upMore').textContent = list.length > 3 ? '… 외 ' + (list.length - 3) + '명 더 있어요' : '총 ' + list.length + '명';
    sheet.hidden = false;
  }

  function shrink(dataUrl, max) {
    max = max || 180;
    return new Promise((resolve) => {
      const im = new Image();
      im.onload = () => {
        try {
          const s = Math.min(1, max / Math.max(im.width, im.height));
          const c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(im.width * s));
          c.height = Math.max(1, Math.round(im.height * s));
          c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
          resolve(c.toDataURL('image/webp', 0.85));
        } catch (e) { resolve(dataUrl); }
      };
      im.onerror = () => resolve(dataUrl);
      im.src = dataUrl;
    });
  }

  async function handleFile(file) {
    if (!file) return;
    if (!/\.xlsx$/i.test(file.name)) { setStatus('.xlsx 파일만 지원해요. (엑셀에서 다른 이름으로 저장 → .xlsx)', 'err'); return; }
    $('#dropName').textContent = file.name;
    $('#dropDesc').textContent = '엑셀을 읽는 중…';
    setStatus('명단과 상품 사진을 읽는 중…');
    try {
      const buf = await file.arrayBuffer();
      const res = await LDXlsx.parse(buf);
      const list = [];
      for (const p of res.people) {
        let img = null;
        if (p.img) img = await shrink(p.img);
        list.push({ name: p.name, gift: p.gift, img: img || assetFor(p.gift) });
      }
      pendingRoster = list;
      renderPreview(list, res);
      setStatus(list.length + '명 · 사진 ' + res.images + '장 인식 완료', 'ok');
      $('#dropDesc').textContent = '다른 파일을 선택하려면 탭';
      $('#btnApply').disabled = false;
    } catch (err) {
      pendingRoster = null;
      $('#btnApply').disabled = true;
      renderPreview(null);
      setStatus(err && err.message ? err.message : '파일을 읽지 못했어요', 'err');
      $('#dropDesc').textContent = '탭해서 엑셀 파일 선택';
    }
  }

  function applyRoster() {
    if (!pendingRoster) return;
    const old = done;
    const nd = {};
    for (const p of pendingRoster) {
      const d = old[p.name];
      if (d && d.gift === p.gift) nd[p.name] = d;
    }
    roster = pendingRoster.map((p) => ({ ...p }));
    done = nd;
    pendingRoster = null;
    saveRoster();
    saveDone();
    $('#btnApply').disabled = true;
    renderHome();
    toast(roster.length + '명 명단을 불러왔어요');
    showList();
  }

  /* ---------------- events ---------------- */
  function bind() {
    $('#btnStart').addEventListener('click', showList);
    $('#btnHome').addEventListener('click', () => show('scHome'));
    $('#btnDrawBack').addEventListener('click', showList);
    $('#btnSpin').addEventListener('click', spin);
    $('#btnDone').addEventListener('click', showList);
    $('#btnNext').addEventListener('click', () => {
      const j = nextPendingAfter(current);
      if (j < 0) { toast('모든 참가자 추첨이 끝났어요 🎉'); showList(); }
      else openDraw(j);
    });

    $('#btnManage').addEventListener('click', () => {
      pendingRoster = null;
      $('#btnApply').disabled = true;
      renderPreview(roster, null);
      setStatus('현재 ' + roster.length + '명 명단 · 새 엑셀을 올리면 교체됩니다');
      show('scUpload');
    });
    $('#btnUpBack').addEventListener('click', () => show('scHome'));

    $('#dropZone').addEventListener('click', () => $('#fileInput').click());
    $('#dropZone').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('#fileInput').click(); }
    });
    ['dragenter', 'dragover'].forEach((ev) => $('#dropZone').addEventListener(ev, (e) => {
      e.preventDefault(); $('#dropZone').classList.add('drag');
    }));
    ['dragleave', 'drop'].forEach((ev) => $('#dropZone').addEventListener(ev, (e) => {
      e.preventDefault(); $('#dropZone').classList.remove('drag');
    }));
    $('#dropZone').addEventListener('drop', (e) => {
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) handleFile(f);
    });
    $('#fileInput').addEventListener('change', (e) => {
      const f = e.target.files && e.target.files[0];
      if (f) handleFile(f);
      e.target.value = '';
    });
    $('#btnApply').addEventListener('click', applyRoster);
    $('#btnReset').addEventListener('click', () => {
      if (!window.confirm('진행 상태를 모두 초기화할까요?\n(명단과 사진은 유지됩니다)')) return;
      done = {};
      saveDone();
      renderList();
      toast('진행 상태를 초기화했어요');
    });
  }

  /* ---------------- dev preview hooks ---------------- */
  function devParams() {
    const q = new URLSearchParams(location.search);
    if (q.get('demo') === '1') {
      roster.slice(0, 3).forEach((p) => { done[p.name] = { gift: p.gift, at: Date.now() }; });
      renderList();
    }
    const scr = q.get('screen');
    const i = parseInt(q.get('i') || '0', 10) || 0;
    if (scr === 'list') showList();
    else if (scr === 'draw') openDraw(i);
    else if (scr === 'result') showResult(i, { fresh: q.get('fresh') === '1' });
    else if (scr === 'upload') { $('#btnManage').click(); }
    if (q.get('autospin') === '1') setTimeout(spin, 250);
    if (q.get('testxlsx') === '1') {
      fetch('lucky_draw_template.xlsx').then((r) => r.arrayBuffer()).then((b) =>
        handleFile(new File([b], 'test.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
      ).then(() => {
        if (q.get('testapply') === '1') setTimeout(applyRoster, 1200);
      });
    }
  }

  /* ---------------- init ---------------- */
  load();
  renderHome();
  renderList();
  bind();
  show('scHome');
  devParams();

  // 테스트/디버그용
  window.__LD = {
    get roster() { return roster; },
    get done() { return done; },
    parseXlsx: (buf) => LDXlsx.parse(buf),
    spin,
    showResult,
    showList
  };
})();
