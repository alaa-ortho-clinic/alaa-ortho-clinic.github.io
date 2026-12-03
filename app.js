/* ملف التقويم — تطبيق إدارة مرضى التقويم */
(function () {
  'use strict';

  /* ============ helpers ============ */
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return ESC[c]; }); }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function pad2(n) { return String(n).padStart(2, '0'); }
  function todayISO() { var d = new Date(); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function nowHM() { var d = new Date(); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); }
  function toDate(iso) {
    if (!iso) return null;
    if (iso.length <= 10) return new Date(iso + 'T00:00:00');
    return new Date(iso.length === 16 ? iso + ':00' : iso);
  }
  function addDays(iso, n) {
    var d = toDate(iso); if (!d) return null;
    d.setDate(d.getDate() + n);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function diffDays(a, b) {
    var d1 = toDate(a), d2 = toDate(b);
    if (!d1 || !d2) return 0;
    return Math.round((d2 - d1) / 86400000);
  }
  var LOC = 'ar-EG-u-nu-latn';
  var AR = new Intl.Collator('ar-EG', { numeric: true, sensitivity: 'base' });
  function fmtLong(iso) {
    var d = toDate(iso); if (!d) return '—';
    try { return d.toLocaleDateString(LOC, { weekday: 'long', day: 'numeric', month: 'long' }); } catch (e) { return iso; }
  }
  function fmtShort(iso) {
    var d = toDate(iso); if (!d) return '—';
    try { return d.toLocaleDateString(LOC, { day: 'numeric', month: 'short' }); } catch (e) { return iso; }
  }
  function fmtTime(t) {
    if (!t) return '';
    var p = t.split(':'), h = Number(p[0]), m = Number(p[1]);
    var ap = h < 12 ? 'ص' : 'م';
    var hh = h % 12 || 12;
    return hh + ':' + pad2(m) + ' ' + ap;
  }
  function arabicNum(n) { return String(n); }

  /* ============ storage ============ */
  var DB = (function () {
    var p = null;
    function open() {
      if (p) return p;
      p = new Promise(function (res, rej) {
        var req = indexedDB.open('ortho-db', 1);
        req.onupgradeneeded = function () {
          var db = req.result;
          if (!db.objectStoreNames.contains('patients')) db.createObjectStore('patients', { keyPath: 'id' });
          if (!db.objectStoreNames.contains('visits')) db.createObjectStore('visits', { keyPath: 'id' }).createIndex('patientId', 'patientId');
          if (!db.objectStoreNames.contains('media')) db.createObjectStore('media', { keyPath: 'id' }).createIndex('patientId', 'patientId');
          if (!db.objectStoreNames.contains('appointments')) db.createObjectStore('appointments', { keyPath: 'id' }).createIndex('patientId', 'patientId');
          if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings');
        };
        req.onsuccess = function () { res(req.result); };
        req.onerror = function () { rej(req.error); };
      });
      return p;
    }
    function run(store, mode, fn) {
      return open().then(function (db) {
        return new Promise(function (res, rej) {
          var t = db.transaction(store, mode);
          var st = t.objectStore(store);
          var out;
          var r = fn(st);
          if (r) {
            r.onsuccess = function () { out = r.result; };
            r.onerror = function () { rej(r.error); };
          }
          t.oncomplete = function () { res(out); };
          t.onerror = function () { rej(t.error); };
          t.onabort = function () { rej(t.error); };
        });
      });
    }
    return {
      all: function (s) { return run(s, 'readonly', function (st) { return st.getAll(); }); },
      get: function (s, k) { return run(s, 'readonly', function (st) { return st.get(k); }); },
      put: function (s, v, k) { return run(s, 'readwrite', function (st) { return k === undefined ? st.put(v) : st.put(v, k); }); },
      del: function (s, k) { return run(s, 'readwrite', function (st) { return st.delete(k); }); },
      byIndex: function (s, i, v) { return run(s, 'readonly', function (st) { return st.index(i).getAll(v); }); },
      clear: function (s) { return run(s, 'readwrite', function (st) { return st.clear(); }); },
      bulkPut: function (s, arr) { return run(s, 'readwrite', function (st) { arr.forEach(function (v) { st.put(v); }); }); }
    };
  })();

  /* ============ state ============ */
  var S = {
    patients: [],
    visits: [],
    appointments: [],
    settings: { clinic: 'عيادة التقويم', doctor: '', interval: 28, apptTime: '16:00' },
    mediaCache: {},
    urlCache: {},
    q: '',
    filter: 'الكل',
    tab: 'visits',
    apptDate: todayISO()
  };

  function saveSettings() { return DB.put('settings', S.settings, 'app').catch(function () {}); }

  /* ============ data helpers ============ */
  function patientById(id) { for (var i = 0; i < S.patients.length; i++) if (S.patients[i].id === id) return S.patients[i]; return null; }
  function visitsOf(pid) {
    return S.visits.filter(function (v) { return v.patientId === pid; })
      .sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
  }
  function apptsOf(pid) {
    return S.appointments.filter(function (a) { return a.patientId === pid; })
      .sort(function (a, b) { return a.at < b.at ? 1 : a.at > b.at ? -1 : 0; });
  }
  function lastVisit(pid) { var v = visitsOf(pid); return v[0] || null; }
  function nextDue(p) {
    if (!p) return null;
    var v = visitsOf(p.id);
    var last = v[0];
    if (last && last.nextDate) return last.nextDate;
    var base = last ? last.date : (p.start || null);
    if (!base) return null;
    return addDays(base, Number(p.interval || S.settings.interval || 28));
  }
  function upcomingAppt(pid) {
    var t = todayISO();
    var list = apptsOf(pid).filter(function (a) { return a.status === 'محجوز' && a.at.slice(0, 10) >= t; });
    return list.length ? list[list.length - 1] : null;
  }
  function apptsOn(iso) {
    return S.appointments.filter(function (a) { return a.at.slice(0, 10) === iso; })
      .sort(function (a, b) { return a.at < b.at ? -1 : 1; });
  }
  function countByStatus(st) {
    return S.patients.filter(function (p) { return (p.status || 'نشط') === st; }).length;
  }

  /* ============ toast ============ */
  var toastTimer = null;
  function toast(msg) {
    var t = $('#toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2600);
  }

  /* ============ boot ============ */
  function showFail(msg) {
    var a = document.getElementById('app');
    if (a && !a.innerHTML) {
      a.innerHTML = '<div style="padding:24px;text-align:center;font:16px/1.8 -apple-system,Arial,sans-serif;color:#111;background:#fff;min-height:100vh"><h2>التطبيق مش قادر يشتغل هنا</h2><p>' + msg + '</p><p>افتح اللينك من Safari نفسه (انسخه والصقه في Safari)، ولازم تكون مش في وضع التصفح الخاص.</p><p style="direction:ltr">alaa-ortho.netlify.app</p></div>';
    }
  }
  window.addEventListener('error', function (e) { showFail('حصل خطأ: ' + (e && e.message ? e.message : '')); });
  window.addEventListener('unhandledrejection', function () { showFail('حصل خطأ في التخزين.'); });
  setTimeout(function () {
    if (!document.getElementById('app').innerHTML) {
      showFail(window.indexedDB ? 'تخزين المتصفح مش بيرد.' : 'المتصفح ده مش بيدعم التخزين.');
    }
  }, 4000);
  function boot() {
    if (!window.indexedDB) { showFail('المتصفح ده مش بيدعم التخزين.'); return; }
    Promise.all([DB.all('patients'), DB.all('visits'), DB.all('appointments'), DB.get('settings', 'app')])
      .then(function (r) {
        S.patients = r[0] || [];
        S.visits = r[1] || [];
        S.appointments = r[2] || [];
        if (r[3]) S.settings = Object.assign(S.settings, r[3]);
        if (new URLSearchParams(location.search).has('demo')) return seedDemo();
      })
      .catch(function (e) { console.error(e); })
      .then(function () {
        if (navigator.storage && navigator.storage.persist) { navigator.storage.persist().catch(function () {}); }
        window.addEventListener('hashchange', route);
        route();
        if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0) {
          navigator.serviceWorker.register('sw.js').catch(function () {});
        }
      });
  }

  function seedDemo() {
    var names = ['منى سعيد', 'أحمد فتحي', 'سارة عبد الله', 'يوسف الشريف', 'نورهان محمد', 'كريم مصطفى', 'هدى رجب', 'مصطفى علي'];
    var today = todayISO();
    var ps = names.map(function (n, i) {
      return {
        id: 'p' + i, code: 'OR-' + (101 + i), name: n, phone: '0100' + (1000000 + i * 12345),
        birth: '20' + (90 + i) + '-0' + ((i % 9) + 1) + '-1' + (i % 9), sex: i % 2 ? 'ذكر' : 'أنثى',
        start: addDays(today, -120 + i * 9), type: ['ثابت', 'شفاف', 'ثابت', 'متحرك'][i % 4],
        status: i > 5 ? 'متابعة' : 'نشط', interval: 28,
        dx: 'ازدحام متوسط، overbite طبيعي', history: 'لا يوجد', notes: '', createdAt: today, updatedAt: today
      };
    });
    var vs = [];
    ps.forEach(function (p, i) {
      for (var k = 0; k < 2; k++) {
        vs.push({
          id: 'v' + i + k, patientId: p.id, date: addDays(today, -(30 + i * 7 + k * 28)),
          upper: k === 0 ? '0.014 NiTi' : '0.016×0.022 NiTi',
          lower: k === 0 ? '0.014 NiTi' : '0.016×0.022 NiTi',
          procedures: ['تغيير سلك', 'ربط'],
          notes: k === 0 ? 'بدء التسوية، بدون ألم' : 'تقدم جيد، المسافات بتقفل',
          nextDate: addDays(today, -(i * 7) + 3)
        });
      }
    });
    var ap = [];
    for (var j = 0; j < 4; j++) {
      ap.push({
        id: 'a' + j, patientId: ps[j].id, at: today + 'T' + (15 + j) + ':00',
        note: j === 0 ? 'تغيير سلك' : '', status: 'محجوز'
      });
    }
    return Promise.all([DB.bulkPut('patients', ps), DB.bulkPut('visits', vs), DB.bulkPut('appointments', ap)])
      .then(function () { S.patients = ps; S.visits = vs; S.appointments = ap; });
  }

  /* ============ router ============ */
  function route() {
    var h = (location.hash || '#/').replace(/^#/, '');
    var parts = h.split('/').filter(Boolean);
    var view = { name: 'home', id: null, parts: parts };
    if (parts[0] === 'patients') view.name = 'patients';
    else if (parts[0] === 'patient' && parts[1]) { view.name = 'patient'; view.id = parts[1]; }
    else if (parts[0] === 'appts') view.name = 'appts';
    else if (parts[0] === 'settings') view.name = 'settings';
    revokeUrls();
    render(view);
  }
  function go(hash) { location.hash = hash; }

  function revokeUrls() {
    Object.keys(S.urlCache).forEach(function (k) { try { URL.revokeObjectURL(S.urlCache[k]); } catch (e) {} });
    S.urlCache = {};
  }
  function objUrl(blob, key) {
    if (!blob) return '';
    if (!S.urlCache[key]) S.urlCache[key] = URL.createObjectURL(blob);
    return S.urlCache[key];
  }

  /* ============ shell ============ */
  var ICONS = {
    home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5.5 9.5V21h13V9.5"/>',
    users: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5"/><path d="M16 5.5a3 3 0 0 1 0 5.6"/><path d="M17.5 20c0-2.6-.8-4.3-2-5.2"/>',
    cal: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17"/><path d="M8 3v4M16 3v4"/>',
    gear: '<circle cx="12" cy="12" r="3.2"/><path d="M12 2.8v2.4M12 18.8v2.4M4.2 12H2M22 12h-2.2M6.3 6.3 4.6 4.6M19.4 19.4l-1.7-1.7M6.3 17.7l-1.7 1.7M19.4 4.6l-1.7 1.7"/>'
  };
  function icon(name, size) {
    return '<svg viewBox="0 0 24 24" width="' + (size || 22) + '" height="' + (size || 22) + '" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + ICONS[name] + '</svg>';
  }

  function nav(active) {
    var items = [
      ['home', '#/', 'الرئيسية'],
      ['users', '#/patients', 'المرضى'],
      ['cal', '#/appts', 'المواعيد'],
      ['gear', '#/settings', 'الإعدادات']
    ];
    return '<nav class="tabbar">' + items.map(function (it) {
      return '<a href="' + it[1] + '" class="tab' + (active === it[0] ? ' on' : '') + '">' + icon(it[0]) + '<span>' + it[2] + '</span></a>';
    }).join('') + '</nav>';
  }

  function render(view) {
    var html = '';
    if (view.name === 'home') html = viewHome();
    else if (view.name === 'patients') html = viewPatients();
    else if (view.name === 'patient') html = viewPatient(view.id);
    else if (view.name === 'appts') html = viewAppts();
    else if (view.name === 'settings') html = viewSettings();
    var active = view.name === 'patient' ? 'users' : view.name;
    $('#app').innerHTML = '<div class="page">' + html + '</div>' + nav(active);
    if (view.name === 'settings') fillStorageInfo();
    window.scrollTo(0, 0);
  }

  /* ============ home ============ */
  function viewHome() {
    var today = todayISO();
    var list = apptsOn(today).filter(function (a) { return a.status !== 'ملغي'; });
    var due = S.patients.filter(function (p) { return (p.status || 'نشط') !== 'منتهي'; })
      .map(function (p) { return { p: p, due: nextDue(p) }; })
      .filter(function (x) { return x.due && x.due <= today; })
      .sort(function (a, b) { return a.due < b.due ? -1 : 1; });

    var apptRows = list.length ? list.map(function (a) {
      var p = patientById(a.patientId) || { name: '—', code: '' };
      return '<li class="row">' +
        '<a class="row-main" href="#/patient/' + a.patientId + '">' +
        '<div class="row-title">' + esc(p.name) + '</div>' +
        '<div class="row-sub">' + (a.note ? esc(a.note) : esc(p.code || '')) + '</div>' +
        '</a>' +
        '<div class="row-time">' + fmtTime(a.at.slice(11, 16)) + '</div>' +
        '<div class="row-actions">' +
        '<button class="mini ok" data-act="appt-status" data-id="' + a.id + '" data-status="حضر">حضر</button>' +
        '<button class="mini no" data-act="appt-status" data-id="' + a.id + '" data-status="غياب">غياب</button>' +
        '</div></li>';
    }).join('') : '<li class="empty">مفيش مواعيد النهاردة</li>';

    var dueRows = due.length ? due.slice(0, 12).map(function (x) {
      var late = diffDays(x.due, today);
      return '<li class="row"><a class="row-main" href="#/patient/' + x.p.id + '">' +
        '<div class="row-title">' + esc(x.p.name) + '</div>' +
        '<div class="row-sub">' + (late > 0 ? 'متأخر ' + late + ' يوم' : 'مستحق النهاردة') + '</div></a>' +
        '<button class="mini" data-act="quick-appt" data-id="' + x.p.id + '">موعد</button></li>';
    }).join('') : '<li class="empty">مفيش حد مستحق</li>';

    return '' +
      '<header class="topbar">' +
      '<div><h1>' + esc(S.settings.clinic || 'عيادة التقويم') + '</h1><p class="sub">' + fmtLong(today) + '</p></div>' +
      '<button class="fab-sm" data-act="new-patient" aria-label="مريض جديد">+</button>' +
      '</header>' +
      '<div class="stats">' +
      '<div class="stat"><b>' + S.patients.length + '</b><span>مريض</span></div>' +
      '<div class="stat"><b>' + countByStatus('نشط') + '</b><span>تحت العلاج</span></div>' +
      '<div class="stat"><b>' + list.length + '</b><span>مواعيد النهاردة</span></div>' +
      '</div>' +
      (S.patients.length === 0 ? '<section class="card start"><h2>ابدأ من هنا</h2><p class="muted">ضيف أول مريض، وبعدها سجّل الزيارات والمواعيد والصور.</p><button class="btn primary" data-act="new-patient">إضافة أول مريض</button></section>' : '') +
      '<section class="card">' +
      '<div class="card-head"><h2>مواعيد النهاردة</h2><a class="link" href="#/appts">الكل</a></div>' +
      '<ul class="list">' + apptRows + '</ul>' +
      '</section>' +
      '<section class="card">' +
      '<div class="card-head"><h2>مستحقين للمتابعة</h2><span class="pill">' + due.length + '</span></div>' +
      '<ul class="list">' + dueRows + '</ul>' +
      '</section>';
  }

  /* ============ patients ============ */
  function filteredPatients() {
    var q = S.q.trim();
    return S.patients.filter(function (p) {
      if (S.filter !== 'الكل' && (p.status || 'نشط') !== S.filter) return false;
      if (!q) return true;
      return (p.name || '').indexOf(q) > -1 || (p.phone || '').indexOf(q) > -1 || (p.code || '').toLowerCase().indexOf(q.toLowerCase()) > -1;
    }).sort(function (a, b) { return AR.compare(a.name || '', b.name || ''); });
  }

  function viewPatients() {
    var list = filteredPatients();
    var rows = list.length ? list.map(function (p) {
      var lv = lastVisit(p.id);
      var due = nextDue(p);
      var today = todayISO();
      var late = due && due <= today ? diffDays(due, today) : -1;
      return '<li class="row"><a class="row-main" href="#/patient/' + p.id + '">' +
        '<div class="row-title">' + esc(p.name) + '<span class="tag">' + esc(p.code || '') + '</span></div>' +
        '<div class="row-sub">' + (lv ? 'آخر زيارة ' + fmtShort(lv.date) : 'بدون زيارات') +
        (late > 0 ? ' · متأخر ' + late + ' يوم' : '') + '</div></a>' +
        '<span class="dot ' + (p.status === 'منتهي' ? 'grey' : (late > 0 ? 'red' : 'green')) + '"></span></li>';
    }).join('') : '<li class="empty">مفيش نتايج</li>';

    var filters = ['الكل', 'نشط', 'متابعة', 'منتهي'];
    return '' +
      '<header class="topbar"><div><h1>المرضى</h1><p class="sub">' + S.patients.length + ' مريض</p></div>' +
      '<button class="fab-sm" data-act="new-patient" aria-label="مريض جديد">+</button></header>' +
      '<div class="search"><input id="q" type="search" placeholder="ابحث بالاسم أو التليفون أو الكود" value="' + esc(S.q) + '"></div>' +
      '<div class="chips">' + filters.map(function (f) {
        return '<button class="chip' + (S.filter === f ? ' on' : '') + '" data-act="filter" data-v="' + f + '">' + f + '</button>';
      }).join('') + '</div>' +
      '<section class="card"><ul class="list">' + rows + '</ul></section>';
  }

  /* ============ patient ============ */
  function viewPatient(id) {
    var p = patientById(id);
    if (!p) return '<div class="card"><p>المريض مش موجود.</p><a class="btn" href="#/patients">رجوع</a></div>';
    var tabs = [['visits', 'الزيارات'], ['info', 'البيانات'], ['photos', 'الصور والأشعة'], ['appts', 'المواعيد']];
    var body = '';
    if (S.tab === 'visits') body = tabVisits(p);
    else if (S.tab === 'info') body = tabInfo(p);
    else if (S.tab === 'photos') body = tabPhotos(p);
    else body = tabAppts(p);

    return '' +
      '<header class="topbar"><a class="back" href="#/patients" aria-label="رجوع">›</a>' +
      '<div class="grow"><h1>' + esc(p.name) + '</h1><p class="sub">' + [p.code, p.type, p.phone].filter(Boolean).map(esc).join(' · ') + '</p></div>' +
      '<button class="icon-btn" data-act="edit-patient" data-id="' + p.id + '" aria-label="تعديل">✎</button></header>' +
      '<div class="quick">' +
      '<button class="btn primary" data-act="new-visit" data-id="' + p.id + '">زيارة جديدة</button>' +
      '<button class="btn" data-act="new-appt" data-id="' + p.id + '">موعد</button>' +
      '<button class="btn" data-act="add-photo" data-id="' + p.id + '">صورة</button>' +
      '</div>' +
      '<div class="chips tabs">' + tabs.map(function (t) {
        return '<button class="chip' + (S.tab === t[0] ? ' on' : '') + '" data-act="tab" data-v="' + t[0] + '">' + t[1] + '</button>';
      }).join('') + '</div>' +
      body;
  }

  function tabVisits(p) {
    var vs = visitsOf(p.id);
    if (!vs.length) return '<section class="card"><p class="empty">مفيش زيارات مسجلة. اضغط "زيارة جديدة".</p></section>';
    return '<section class="card">' + vs.map(function (v) {
      return '<article class="visit">' +
        '<div class="visit-head"><b>' + fmtLong(v.date) + '</b>' +
        (v.nextDate ? '<span class="pill">الجاي: ' + fmtShort(v.nextDate) + '</span>' : '') + '</div>' +
        (v.upper || v.lower ? '<div class="wires">' +
          '<span class="wire">علوي: ' + esc(v.upper || '—') + '</span>' +
          '<span class="wire">سفلي: ' + esc(v.lower || '—') + '</span></div>' : '') +
        (v.procedures && v.procedures.length ? '<div class="procs">' + v.procedures.map(function (x) { return '<span class="tag">' + esc(x) + '</span>'; }).join('') + '</div>' : '') +
        (v.notes ? '<p class="note">' + esc(v.notes) + '</p>' : '') +
        '<div class="visit-actions"><button class="mini" data-act="edit-visit" data-id="' + v.id + '">تعديل</button>' +
        '<button class="mini danger" data-act="del-visit" data-id="' + v.id + '">حذف</button></div>' +
        '</article>';
    }).join('') + '</section>';
  }

  function tabInfo(p) {
    var rows = [
      ['الكود', p.code], ['التليفون', p.phone], ['النوع', p.sex], ['تاريخ الميلاد', p.birth],
      ['بداية العلاج', p.start], ['نوع الجهاز', p.type], ['الحالة', p.status],
      ['التشخيص', p.dx], ['تاريخ مرضي', p.history], ['ملاحظات', p.notes]
    ];
    return '<section class="card"><dl class="dl">' + rows.map(function (r) {
      return '<div><dt>' + r[0] + '</dt><dd>' + (esc(r[1]) || '—') + '</dd></div>';
    }).join('') + '</dl>' +
      '<div class="visit-actions"><button class="mini" data-act="edit-patient" data-id="' + p.id + '">تعديل البيانات</button></div></section>';
  }

  function tabPhotos(p) {
    var list = S.mediaCache[p.id];
    if (!list) return '<section class="card"><p class="empty">بيتحمّل…</p></section>';
    if (!list.length) return '<section class="card"><p class="empty">مفيش صور أو أشعة. اضغط "صورة" لإضافة.</p></section>';
    var grid = list.sort(function (a, b) { return a.date < b.date ? 1 : -1; }).map(function (m) {
      var src = objUrl(m.thumb || m.blob, 'm' + m.id);
      return '<figure class="ph" data-act="open-photo" data-id="' + m.id + '" data-pid="' + p.id + '">' +
        '<img src="' + src + '" alt="' + esc(m.kind || '') + '">' +
        '<figcaption>' + esc(m.kind || '') + ' · ' + fmtShort(m.date) + '</figcaption></figure>';
    }).join('');
    return '<section class="card"><div class="grid">' + grid + '</div></section>';
  }

  function tabAppts(p) {
    var list = apptsOf(p.id);
    if (!list.length) return '<section class="card"><p class="empty">مفيش مواعيد.</p></section>';
    var rows = list.map(function (a) {
      var d = a.at.slice(0, 10);
      return '<li class="row"><div class="row-main"><div class="row-title">' + fmtLong(d) + '</div>' +
        '<div class="row-sub">' + fmtTime(a.at.slice(11, 16)) + ' · ' + esc(a.status) + (a.note ? ' · ' + esc(a.note) : '') + '</div></div>' +
        '<button class="mini danger" data-act="del-appt" data-id="' + a.id + '">حذف</button></li>';
    }).join('');
    return '<section class="card"><ul class="list">' + rows + '</ul></section>';
  }

  /* ============ appointments ============ */
  function viewAppts() {
    var d = S.apptDate;
    var list = apptsOn(d);
    var rows = list.length ? list.map(function (a) {
      var p = patientById(a.patientId) || { name: '—', code: '' };
      return '<li class="row"><div class="row-time">' + fmtTime(a.at.slice(11, 16)) + '</div>' +
        '<a class="row-main" href="#/patient/' + a.patientId + '"><div class="row-title">' + esc(p.name) + '</div>' +
        '<div class="row-sub">' + esc(a.status) + (a.note ? ' · ' + esc(a.note) : '') + '</div></a>' +
        '<div class="row-actions">' +
        '<button class="mini ok" data-act="appt-status" data-id="' + a.id + '" data-status="حضر">حضر</button>' +
        '<button class="mini no" data-act="appt-status" data-id="' + a.id + '" data-status="غياب">غياب</button>' +
        '</div></li>';
    }).join('') : '<li class="empty">مفيش مواعيد في اليوم ده</li>';

    return '' +
      '<header class="topbar"><div><h1>المواعيد</h1><p class="sub">' + fmtLong(d) + '</p></div>' +
      '<button class="fab-sm" data-act="new-appt" aria-label="موعد جديد">+</button></header>' +
      '<div class="daybar">' +
      '<button class="btn sm" data-act="day" data-d="-1">اليوم السابق</button>' +
      '<input type="date" id="apptDate" value="' + d + '">' +
      '<button class="btn sm" data-act="day" data-d="1">اليوم التالي</button>' +
      '</div>' +
      '<section class="card"><ul class="list">' + rows + '</ul></section>' +
      '<section class="card"><div class="card-head"><h2>تصدير للتقويم</h2></div>' +
      '<p class="muted">بيصدّر المواعيد الجاية كملف يفتح في تقويم الآيفون، فينبهك قبل الموعد بنص ساعة.</p>' +
      '<button class="btn" data-act="ics">تنزيل ملف التقويم</button></section>';
  }

  /* ============ settings ============ */
  function fillStorageInfo() {
    var elx = $('#storage-info');
    if (!elx) return;
    if (!navigator.storage || !navigator.storage.estimate) { elx.textContent = ''; return; }
    navigator.storage.estimate().then(function (e) {
      var mb = function (b) { return (b / 1048576).toFixed(1); };
      elx.textContent = 'المستخدم: ' + mb(e.usage || 0) + ' ميجا من أصل ' + mb(e.quota || 0) + ' ميجا متاحة.';
    }).catch(function () { elx.textContent = ''; });
  }

  function viewSettings() {
    return '' +
      '<header class="topbar"><div><h1>الإعدادات</h1></div></header>' +
      '<section class="card">' +
      '<div class="field"><label>اسم العيادة</label><input id="set-clinic" value="' + esc(S.settings.clinic) + '"></div>' +
      '<div class="field"><label>اسم الطبيب</label><input id="set-doctor" value="' + esc(S.settings.doctor) + '"></div>' +
      '<div class="field"><label>فترة المتابعة (أيام)</label><input id="set-interval" type="number" inputmode="numeric" value="' + esc(S.settings.interval) + '"></div>' +
      '<div class="field"><label>وقت الموعد الافتراضي</label><input id="set-apptTime" type="time" value="' + esc(S.settings.apptTime) + '"></div>' +
      '<button class="btn primary" data-act="save-settings">حفظ</button>' +
      '</section>' +
      '<section class="card">' +
      '<div class="card-head"><h2>النسخ الاحتياطي</h2></div>' +
      '<p class="muted">كل البيانات على الموبايل ده. اعمل نسخة احتياطية بانتظام واحفظها في iCloud أو على الكمبيوتر.</p>' +
      '<div class="quick"><button class="btn" data-act="backup">تنزيل نسخة احتياطية</button>' +
      '<label class="btn">استعادة من نسخة<input id="restore" type="file" accept="application/json" hidden></label></div>' +
      '<p class="muted" id="storage-info">بيتحسب…</p>' +
      '</section>' +
      '<section class="card">' +
      '<div class="card-head"><h2>على الآيفون</h2></div>' +
      '<ol class="steps"><li>افتح اللينك في Safari</li><li>اضغط زر المشاركة (المربع اللي فوق)</li><li>اختار "إضافة إلى الشاشة الرئيسية"</li></ol>' +
      '<p class="muted">بعد كده افتح التطبيق من الأيقونة على الشاشة الرئيسية بس. لو فتحت نفس اللينك من Safari هتلاقي نسخة فاضية، لأن الآيفون بيفصل بيانات كل واحد عن التاني. ولو حصل إنك دخلت بيانات في Safari، اعمل نسخة احتياطية واسترجعها جوه التطبيق.</p>' +
      '</section>' +
      '<section class="card"><div class="card-head"><h2>عن التطبيق</h2></div>' +
      '<p class="muted">ملف التقويم — نسخة 1.0. بيانات المرضى محفوظة على الجهاز فقط.</p></section>';
  }

  /* ============ sheets (forms) ============ */
  function openSheet(title, html) {
    closeSheet();
    var wrap = document.createElement('div');
    wrap.className = 'sheet-wrap';
    wrap.innerHTML = '<div class="sheet-backdrop" data-act="close-sheet"></div>' +
      '<div class="sheet" role="dialog" aria-modal="true"><div class="sheet-head"><h2>' + esc(title) + '</h2>' +
      '<button class="icon-btn" data-act="close-sheet" aria-label="إغلاق">✕</button></div>' +
      '<div class="sheet-body">' + html + '</div></div>';
    document.body.appendChild(wrap);
    document.body.classList.add('locked');
  }
  function closeSheet() {
    var w = $('.sheet-wrap');
    if (w) w.remove();
    document.body.classList.remove('locked');
  }

  var WIRES = ['', '0.014 NiTi', '0.016 NiTi', '0.018 NiTi', '0.016×0.022 NiTi', '0.017×0.025 NiTi', '0.019×0.025 NiTi', '0.016 SS', '0.018 SS', '0.017×0.025 SS', '0.019×0.025 SS', '0.021×0.025 SS', 'TMA 0.017×0.025', 'Reverse curve', 'Closing coil', '—'];
  var PROCS = ['تغيير سلك', 'ربط', 'فك ربط', 'تركيب براكت', 'حلقات', 'ميني سكرو', 'مطاطات', 'إزالة جهاز', 'ريتينر', 'أشعة', 'طبعة', 'تنظيف'];

  function wireField(id, label, val) {
    return '<div class="field"><label>' + label + '</label>' +
      '<input id="' + id + '" class="ltr" dir="ltr" list="wirelist" value="' + esc(val || '') + '" placeholder="0.016x0.022 NiTi" autocomplete="off"></div>';
  }

  function patientForm(p) {
    p = p || {};
    var html = '' +
      '<datalist id="wirelist">' + WIRES.filter(Boolean).map(function (w) { return '<option value="' + esc(w) + '">'; }).join('') + '</datalist>' +
      '<div class="field"><label>الاسم *</label><input id="f-name" value="' + esc(p.name) + '" autocomplete="off"></div>' +
      '<div class="two">' +
      '<div class="field"><label>الكود</label><input id="f-code" value="' + esc(p.code) + '"></div>' +
      '<div class="field"><label>التليفون</label><input id="f-phone" type="tel" inputmode="tel" value="' + esc(p.phone) + '"></div>' +
      '</div>' +
      '<div class="two">' +
      '<div class="field"><label>النوع</label><select id="f-sex"><option></option><option' + (p.sex === 'أنثى' ? ' selected' : '') + '>أنثى</option><option' + (p.sex === 'ذكر' ? ' selected' : '') + '>ذكر</option></select></div>' +
      '<div class="field"><label>تاريخ الميلاد</label><input id="f-birth" type="date" value="' + esc(p.birth) + '"></div>' +
      '</div>' +
      '<div class="two">' +
      '<div class="field"><label>بداية العلاج</label><input id="f-start" type="date" value="' + esc(p.start || todayISO()) + '"></div>' +
      '<div class="field"><label>نوع الجهاز</label><select id="f-type">' + ['ثابت', 'متحرك', 'شفاف', 'أخرى'].map(function (t) { return '<option' + (p.type === t ? ' selected' : '') + '>' + t + '</option>'; }).join('') + '</select></div>' +
      '</div>' +
      '<div class="two">' +
      '<div class="field"><label>الحالة</label><select id="f-status">' + ['نشط', 'متابعة', 'منتهي'].map(function (t) { return '<option' + ((p.status || 'نشط') === t ? ' selected' : '') + '>' + t + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label>فترة المتابعة (أيام)</label><input id="f-interval" type="number" inputmode="numeric" value="' + esc(p.interval || S.settings.interval) + '"></div>' +
      '</div>' +
      '<div class="field"><label>التشخيص</label><textarea id="f-dx" rows="2">' + esc(p.dx) + '</textarea></div>' +
      '<div class="field"><label>تاريخ مرضي / حساسية</label><textarea id="f-history" rows="2">' + esc(p.history) + '</textarea></div>' +
      '<div class="field"><label>ملاحظات</label><textarea id="f-notes" rows="2">' + esc(p.notes) + '</textarea></div>' +
      '<div class="sheet-actions"><button class="btn primary" data-act="save-patient" data-id="' + esc(p.id || '') + '">حفظ</button>' +
      '<button class="btn" data-act="close-sheet">إلغاء</button></div>';
    return html;
  }

  function visitForm(p, v) {
    v = v || {};
    var procs = v.procedures || [];
    return '' +
      '<div class="field"><label>التاريخ</label><input id="v-date" type="date" value="' + esc(v.date || todayISO()) + '"></div>' +
      '<div class="two">' + wireField('v-upper', 'سلك علوي', v.upper) + wireField('v-lower', 'سلك سفلي', v.lower) + '</div>' +
      '<div class="field"><label>الإجراءات</label><div class="chips wrap">' +
      PROCS.map(function (x) {
        return '<button type="button" class="chip' + (procs.indexOf(x) > -1 ? ' on' : '') + '" data-act="toggle-proc" data-v="' + x + '">' + x + '</button>';
      }).join('') + '</div></div>' +
      '<div class="field"><label>ملاحظات الزيارة</label><textarea id="v-notes" rows="3">' + esc(v.notes) + '</textarea></div>' +
      '<div class="field"><label>الموعد الجاي</label><input id="v-next" type="date" value="' + esc(v.nextDate || '') + '"></div>' +
      '<div class="sheet-actions"><button class="btn primary" data-act="save-visit" data-id="' + esc(p.id) + '" data-vid="' + esc(v.id || '') + '">حفظ</button>' +
      '<button class="btn" data-act="close-sheet">إلغاء</button></div>';
  }

  function apptForm(p, a) {
    a = a || {};
    var options = S.patients.slice().sort(function (x, y) { return AR.compare(x.name || '', y.name || ''); })
      .map(function (x) { return '<option value="' + x.id + '"' + (x.id === (a.patientId || (p && p.id)) ? ' selected' : '') + '>' + esc(x.name) + '</option>'; }).join('');
    return '' +
      '<div class="field"><label>المريض</label><select id="a-patient">' + options + '</select></div>' +
      '<div class="two">' +
      '<div class="field"><label>التاريخ</label><input id="a-date" type="date" value="' + esc(a.at ? a.at.slice(0, 10) : S.apptDate) + '"></div>' +
      '<div class="field"><label>الوقت</label><input id="a-time" type="time" value="' + esc(a.at ? a.at.slice(11, 16) : (S.settings.apptTime || '16:00')) + '"></div>' +
      '</div>' +
      '<div class="field"><label>ملاحظة</label><input id="a-note" value="' + esc(a.note) + '" placeholder="مثال: تغيير سلك"></div>' +
      '<div class="sheet-actions"><button class="btn primary" data-act="save-appt" data-id="' + esc(a.id || '') + '">حفظ</button>' +
      '<button class="btn" data-act="close-sheet">إلغاء</button></div>';
  }

  /* ============ media ============ */
  function pickPhoto(pid) {
    var inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = 'image/*';
    inp.multiple = true;
    inp.onchange = function () {
      var files = Array.prototype.slice.call(inp.files || []);
      if (!files.length) return;
      var kind = promptKind();
      var chain = Promise.resolve();
      files.forEach(function (f) {
        chain = chain.then(function () { return addPhoto(pid, f, kind); });
      });
      chain.then(function () { toast('تمت الإضافة'); route(); }).catch(function (e) { toast('فشل تحميل الصورة'); console.error(e); });
    };
    inp.click();
  }
  function promptKind() {
    var k = window.promptKindValue;
    return k || 'صورة';
  }

  function addPhoto(pid, file, kind) {
    return compress(file, 1600, 0.82).then(function (full) {
      return compress(file, 400, 0.7).then(function (thumb) {
        var m = {
          id: uid(), patientId: pid, date: todayISO(), kind: kind, note: '',
          blob: full, thumb: thumb, type: 'image/jpeg'
        };
        return DB.put('media', m).then(function () {
          S.mediaCache[pid] = (S.mediaCache[pid] || []).concat([m]);
        });
      });
    });
  }

  function compress(file, maxSide, quality) {
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var w = img.naturalWidth, h = img.naturalHeight;
        var scale = Math.min(1, maxSide / Math.max(w, h));
        var cw = Math.round(w * scale), ch = Math.round(h * scale);
        var c = document.createElement('canvas');
        c.width = cw; c.height = ch;
        var ctx = c.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, cw, ch);
        ctx.drawImage(img, 0, 0, cw, ch);
        URL.revokeObjectURL(url);
        c.toBlob(function (b) { b ? res(b) : rej(new Error('blob')); }, 'image/jpeg', quality);
      };
      img.onerror = function () { URL.revokeObjectURL(url); rej(new Error('img')); };
      img.src = url;
    });
  }

  function loadMedia(pid) {
    if (S.mediaCache[pid]) return Promise.resolve(S.mediaCache[pid]);
    return DB.byIndex('media', 'patientId', pid).then(function (list) {
      S.mediaCache[pid] = list;
      return list;
    });
  }

  function openPhoto(mid, pid) {
    var list = S.mediaCache[pid] || [];
    var m = null;
    for (var i = 0; i < list.length; i++) if (list[i].id === mid) m = list[i];
    if (!m) return;
    var src = objUrl(m.blob, 'f' + m.id);
    openSheet(m.kind + ' · ' + fmtShort(m.date),
      '<img class="big-photo" src="' + src + '" alt="">' +
      '<div class="sheet-actions"><button class="btn danger" data-act="del-photo" data-id="' + m.id + '" data-pid="' + pid + '">حذف الصورة</button>' +
      '<button class="btn" data-act="close-sheet">إغلاق</button></div>');
  }

  /* ============ backup ============ */
  function blobToB64(b) {
    return new Promise(function (res, rej) {
      var fr = new FileReader();
      fr.onload = function () { res(String(fr.result).split(',')[1] || ''); };
      fr.onerror = rej;
      fr.readAsDataURL(b);
    });
  }
  function b64ToBlob(b64, type) {
    var bin = atob(b64);
    var arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: type || 'image/jpeg' });
  }
  function download(name, text, mime) {
    var blob = new Blob([text], { type: mime || 'application/json;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
  }
  function exportBackup() {
    toast('بيتجهز…');
    DB.all('media').then(function (media) {
      var jobs = media.map(function (m) {
        return blobToB64(m.blob).then(function (b) {
          return { id: m.id, patientId: m.patientId, date: m.date, kind: m.kind, note: m.note, type: m.type, blob: b };
        });
      });
      return Promise.all(jobs);
    }).then(function (mediaOut) {
      var data = {
        v: 1, at: new Date().toISOString(),
        patients: S.patients, visits: S.visits, appointments: S.appointments,
        settings: S.settings, media: mediaOut
      };
      download('ortho-backup-' + todayISO() + '.json', JSON.stringify(data));
      toast('تم تنزيل النسخة');
    }).catch(function (e) { console.error(e); toast('فشل النسخ'); });
  }
  function importBackup(file) {
    var fr = new FileReader();
    fr.onload = function () {
      try {
        var data = JSON.parse(fr.result);
        if (!data || !data.patients) throw new Error('bad');
        if (!confirm('هيتم استبدال كل البيانات الحالية بالنسخة دي. متأكد؟')) return;
        Promise.all([DB.clear('patients'), DB.clear('visits'), DB.clear('appointments'), DB.clear('media')])
          .then(function () {
            var media = (data.media || []).map(function (m) {
              return { id: m.id, patientId: m.patientId, date: m.date, kind: m.kind, note: m.note, type: m.type, blob: b64ToBlob(m.blob, m.type) };
            });
            return Promise.all([
              DB.bulkPut('patients', data.patients || []),
              DB.bulkPut('visits', data.visits || []),
              DB.bulkPut('appointments', data.appointments || []),
              DB.bulkPut('media', media)
            ]);
          })
          .then(function () {
            S.patients = data.patients || [];
            S.visits = data.visits || [];
            S.appointments = data.appointments || [];
            S.settings = Object.assign(S.settings, data.settings || {});
            S.mediaCache = {};
            return saveSettings();
          })
          .then(function () { toast('تمت الاستعادة'); go('#/'); route(); })
          .catch(function (e) { console.error(e); toast('فشل الاستعادة'); });
      } catch (e) { toast('الملف مش صالح'); }
    };
    fr.readAsText(file);
  }

  /* ============ ics ============ */
  function icsEscape(s) { return String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n'); }
  function stampUTC() {
    var d = new Date();
    return d.getUTCFullYear() + pad2(d.getUTCMonth() + 1) + pad2(d.getUTCDate()) + 'T' + pad2(d.getUTCHours()) + pad2(d.getUTCMinutes()) + pad2(d.getUTCSeconds()) + 'Z';
  }
  function exportICS() {
    var t = todayISO();
    var list = S.appointments.filter(function (a) { return a.status === 'محجوز' && a.at.slice(0, 10) >= t; })
      .sort(function (a, b) { return a.at < b.at ? -1 : 1; });
    if (!list.length) { toast('مفيش مواعيد جاية'); return; }
    var lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Ortho Files//AR//EN', 'CALSCALE:GREGORIAN',
      'X-WR-CALNAME:' + icsEscape('مواعيد ' + (S.settings.clinic || 'التقويم'))];
    list.forEach(function (a) {
      var p = patientById(a.patientId) || { name: 'مريض', phone: '' };
      var dt = a.at.replace(/[-:]/g, '') + '00';
      lines.push('BEGIN:VEVENT');
      lines.push('UID:' + a.id + '@ortho-files');
      lines.push('DTSTAMP:' + stampUTC());
      lines.push('DTSTART:' + dt);
      lines.push('DURATION:PT30M');
      lines.push('SUMMARY:' + icsEscape(p.name + ' — ' + (a.note || 'تقويم')));
      if (p.phone) lines.push('DESCRIPTION:' + icsEscape(p.phone));
      lines.push('BEGIN:VALARM');
      lines.push('TRIGGER:-PT30M');
      lines.push('ACTION:DISPLAY');
      lines.push('DESCRIPTION:' + icsEscape('موعد ' + p.name));
      lines.push('END:VALARM');
      lines.push('END:VEVENT');
    });
    lines.push('END:VCALENDAR');
    download('ortho-appointments.ics', lines.join('\r\n'), 'text/calendar;charset=utf-8');
    toast('افتح الملف لإضافته للتقويم');
  }

  /* ============ mutations ============ */
  function savePatient(id) {
    var name = $('#f-name').value.trim();
    if (!name) { toast('اكتب الاسم'); return; }
    var p = id ? patientById(id) : null;
    var now = new Date().toISOString();
    var obj = p ? Object.assign({}, p) : { id: uid(), createdAt: now };
    obj.name = name;
    obj.code = $('#f-code').value.trim();
    obj.phone = $('#f-phone').value.trim();
    obj.sex = $('#f-sex').value;
    obj.birth = $('#f-birth').value;
    obj.start = $('#f-start').value;
    obj.type = $('#f-type').value;
    obj.status = $('#f-status').value;
    obj.interval = Number($('#f-interval').value) || S.settings.interval;
    obj.dx = $('#f-dx').value.trim();
    obj.history = $('#f-history').value.trim();
    obj.notes = $('#f-notes').value.trim();
    obj.updatedAt = now;
    DB.put('patients', obj).then(function () {
      var i = -1;
      S.patients.forEach(function (x, k) { if (x.id === obj.id) i = k; });
      if (i > -1) S.patients[i] = obj; else S.patients.push(obj);
      closeSheet();
      toast(p ? 'تم التعديل' : 'تمت إضافة المريض');
      if (!p) go('#/patient/' + obj.id); else route();
    });
  }

  function saveVisit(pid, vid) {
    var v = vid ? S.visits.filter(function (x) { return x.id === vid; })[0] : null;
    var obj = v ? Object.assign({}, v) : { id: uid(), patientId: pid, createdAt: new Date().toISOString() };
    obj.date = $('#v-date').value || todayISO();
    obj.upper = $('#v-upper').value.trim();
    obj.lower = $('#v-lower').value.trim();
    obj.procedures = $$('.sheet .chip.on').map(function (b) { return b.getAttribute('data-v'); });
    obj.notes = $('#v-notes').value.trim();
    obj.nextDate = $('#v-next').value || '';
    DB.put('visits', obj).then(function () {
      var i = -1;
      S.visits.forEach(function (x, k) { if (x.id === obj.id) i = k; });
      if (i > -1) S.visits[i] = obj; else S.visits.push(obj);
      closeSheet();
      toast('تم حفظ الزيارة');
      S.tab = 'visits';
      route();
    });
  }

  function saveAppt(id) {
    var a = id ? S.appointments.filter(function (x) { return x.id === id; })[0] : null;
    var obj = a ? Object.assign({}, a) : { id: uid(), status: 'محجوز' };
    obj.patientId = $('#a-patient').value;
    obj.at = $('#a-date').value + 'T' + ($('#a-time').value || '10:00');
    obj.note = $('#a-note').value.trim();
    if (!obj.patientId) { toast('اختار مريض'); return; }
    DB.put('appointments', obj).then(function () {
      var i = -1;
      S.appointments.forEach(function (x, k) { if (x.id === obj.id) i = k; });
      if (i > -1) S.appointments[i] = obj; else S.appointments.push(obj);
      closeSheet();
      toast('تم حفظ الموعد');
      route();
    });
  }

  function setApptStatus(id, status) {
    var a = S.appointments.filter(function (x) { return x.id === id; })[0];
    if (!a) return;
    a.status = status;
    DB.put('appointments', a).then(function () { toast(status); route(); });
  }

  function delVisit(id) {
    if (!confirm('حذف الزيارة؟')) return;
    DB.del('visits', id).then(function () {
      S.visits = S.visits.filter(function (x) { return x.id !== id; });
      toast('تم الحذف'); route();
    });
  }
  function delAppt(id) {
    if (!confirm('حذف الموعد؟')) return;
    DB.del('appointments', id).then(function () {
      S.appointments = S.appointments.filter(function (x) { return x.id !== id; });
      toast('تم الحذف'); route();
    });
  }
  function delPhoto(id, pid) {
    if (!confirm('حذف الصورة؟')) return;
    DB.del('media', id).then(function () {
      S.mediaCache[pid] = (S.mediaCache[pid] || []).filter(function (x) { return x.id !== id; });
      closeSheet(); toast('تم الحذف'); route();
    });
  }

  /* ============ events ============ */
  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-act]');
    if (!t) return;
    var act = t.getAttribute('data-act');
    var id = t.getAttribute('data-id');
    var v = t.getAttribute('data-v');

    if (act === 'close-sheet') { closeSheet(); return; }
    if (act === 'new-patient') { openSheet('مريض جديد', patientForm(null)); return; }
    if (act === 'edit-patient') { var p = patientById(id); if (p) openSheet('تعديل بيانات', patientForm(p)); return; }
    if (act === 'save-patient') { savePatient(id); return; }
    if (act === 'new-visit') { var pv = patientById(id); if (pv) openSheet('زيارة جديدة', visitForm(pv, null)); return; }
    if (act === 'edit-visit') {
      var vv = S.visits.filter(function (x) { return x.id === id; })[0];
      if (vv) openSheet('تعديل زيارة', visitForm(patientById(vv.patientId), vv));
      return;
    }
    if (act === 'save-visit') { saveVisit(id, t.getAttribute('data-vid')); return; }
    if (act === 'del-visit') { delVisit(id); return; }
    if (act === 'new-appt') { openSheet('موعد جديد', apptForm(id ? patientById(id) : null, null)); return; }
    if (act === 'save-appt') { saveAppt(id); return; }
    if (act === 'del-appt') { delAppt(id); return; }
    if (act === 'appt-status') { setApptStatus(id, t.getAttribute('data-status')); return; }
    if (act === 'quick-appt') {
      var pq = patientById(id);
      openSheet('موعد جديد', apptForm(pq, { patientId: id, at: todayISO() + 'T' + (S.settings.apptTime || '16:00') }));
      return;
    }
    if (act === 'tab') { S.tab = v; route(); return; }
    if (act === 'filter') { S.filter = v; render({ name: 'patients' }); return; }
    if (act === 'toggle-proc') { t.classList.toggle('on'); return; }
    if (act === 'add-photo') {
      var pid = id;
      openSheet('إضافة صورة أو أشعة', '<div class="chips wrap" id="kinds">' +
        ['صورة داخل الفم', 'صورة خارجية', 'بانوراما', 'سيفالو', 'CBCT', 'أخرى'].map(function (k, i) {
          return '<button type="button" class="chip' + (i === 0 ? ' on' : '') + '" data-act="pick-kind" data-v="' + k + '">' + k + '</button>';
        }).join('') + '</div>' +
        '<div class="sheet-actions"><button class="btn primary" data-act="do-add-photo" data-id="' + pid + '">اختار صور</button>' +
        '<button class="btn" data-act="close-sheet">إلغاء</button></div>');
      return;
    }
    if (act === 'pick-kind') {
      $$('#kinds .chip').forEach(function (b) { b.classList.remove('on'); });
      t.classList.add('on');
      return;
    }
    if (act === 'do-add-photo') {
      var kindEl = $('#kinds .chip.on');
      window.promptKindValue = kindEl ? kindEl.getAttribute('data-v') : 'صورة';
      var pid2 = id;
      closeSheet();
      setTimeout(function () { pickPhoto(pid2); }, 120);
      return;
    }
    if (act === 'open-photo') { openPhoto(id, t.getAttribute('data-pid')); return; }
    if (act === 'del-photo') { delPhoto(id, t.getAttribute('data-pid')); return; }
    if (act === 'day') {
      S.apptDate = addDays(S.apptDate, Number(t.getAttribute('data-d')));
      render({ name: 'appts' });
      return;
    }
    if (act === 'ics') { exportICS(); return; }
    if (act === 'backup') { exportBackup(); return; }
    if (act === 'save-settings') {
      S.settings.clinic = $('#set-clinic').value.trim() || 'عيادة التقويم';
      S.settings.doctor = $('#set-doctor').value.trim();
      S.settings.interval = Number($('#set-interval').value) || 28;
      S.settings.apptTime = $('#set-apptTime').value || '16:00';
      saveSettings().then(function () { toast('تم الحفظ'); });
      return;
    }
  });

  document.addEventListener('input', function (e) {
    if (e.target.id === 'q') {
      S.q = e.target.value;
      var pos = e.target.selectionStart;
      render({ name: 'patients' });
      var q = $('#q');
      if (q) { q.focus(); try { q.setSelectionRange(pos, pos); } catch (err) {} }
      return;
    }
    if (e.target.id === 'apptDate') { S.apptDate = e.target.value; render({ name: 'appts' }); return; }
  });

  document.addEventListener('change', function (e) {
    if (e.target.id === 'restore' && e.target.files && e.target.files[0]) {
      importBackup(e.target.files[0]);
    }
  });

  /* route hook for media loading */
  var origRoute = route;
  route = function () {
    var h = (location.hash || '#/').replace(/^#/, '');
    var parts = h.split('/').filter(Boolean);
    if (parts[0] === 'patient' && parts[1]) {
      var pid = parts[1];
      if (!S.mediaCache[pid]) {
        loadMedia(pid).then(function () {
          if (S.tab === 'photos') origRoute();
        });
      }
    }
    origRoute();
  };

  boot();
})();
