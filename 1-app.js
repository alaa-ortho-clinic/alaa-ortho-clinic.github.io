/* Ortho File - orthodontic patient management app */
(function () {
  'use strict';

  /* ============ helpers ============ */
  /* show something immediately so the screen is never blank while the DB opens */
  var booted = false;
  try {
    var _bootEl = document.getElementById('app');
    if (_bootEl && !_bootEl.innerHTML) {
      _bootEl.innerHTML = '<div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;text-align:center;font:16px/1.8 -apple-system,Arial,sans-serif;color:#0f766e">' +
        '<div>جاري التحميل…<div style="color:#6b7280;font-size:14px;margin-top:6px">Loading…</div></div></div>';
    }
  } catch (e) {}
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
  function LOC() { try { return S.settings.lang === 'ar' ? 'ar-EG' : 'en-US'; } catch (e) { return 'en-US'; } }
  var AR = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
  function fmtLong(iso) {
    var d = toDate(iso); if (!d) return '—';
    try { return d.toLocaleDateString(LOC(), { weekday: 'long', day: 'numeric', month: 'long' }); } catch (e) { return iso; }
  }
  function fmtShort(iso) {
    var d = toDate(iso); if (!d) return '—';
    try { return d.toLocaleDateString(LOC(), { day: 'numeric', month: 'short' }); } catch (e) { return iso; }
  }
  function fmtTime(t) {
    if (!t) return '';
    var p = t.split(':'), h = Number(p[0]), m = Number(p[1]);
    var ap = h < 12 ? 'AM' : 'PM';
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
        var tries = 0;
        function attempt() {
          var req;
          try { req = indexedDB.open('ortho-db', 1); } catch (e) { rej(e); return; }
          req.onupgradeneeded = function () {
            var db = req.result;
            if (!db.objectStoreNames.contains('patients')) db.createObjectStore('patients', { keyPath: 'id' });
            if (!db.objectStoreNames.contains('visits')) db.createObjectStore('visits', { keyPath: 'id' }).createIndex('patientId', 'patientId');
            if (!db.objectStoreNames.contains('media')) db.createObjectStore('media', { keyPath: 'id' }).createIndex('patientId', 'patientId');
            if (!db.objectStoreNames.contains('appointments')) db.createObjectStore('appointments', { keyPath: 'id' }).createIndex('patientId', 'patientId');
            if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings');
          };
          req.onsuccess = function () { res(req.result); };
          req.onblocked = function () { /* another copy of the app still holds the database: keep waiting */ };
          req.onerror = function () {
            if (tries++ < 2) { setTimeout(attempt, 600); return; }
            rej(req.error);
          };
        }
        attempt();
      });
      p.catch(function () { p = null; });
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
      ,
      /* replace every store in ONE transaction: all of it lands, or none of it does */
      replaceAll: function (data) {
        var stores = ['patients', 'visits', 'appointments', 'media', 'settings'];
        return open().then(function (db) {
          return new Promise(function (res, rej) {
            var t, fail = null;
            try {
              t = db.transaction(stores, 'readwrite');
            } catch (e) { rej(e); return; }
            t.oncomplete = function () { res(true); };
            t.onerror = function () { rej(fail || t.error || new Error('transaction failed')); };
            t.onabort = function () { rej(fail || t.error || new Error('transaction aborted')); };
            try {
              stores.forEach(function (name) { t.objectStore(name).clear(); });
              (data.patients || []).forEach(function (v) { t.objectStore('patients').put(v); });
              (data.visits || []).forEach(function (v) { t.objectStore('visits').put(v); });
              (data.appointments || []).forEach(function (v) { t.objectStore('appointments').put(v); });
              (data.media || []).forEach(function (v) { t.objectStore('media').put(v); });
              if (data.settings) t.objectStore('settings').put(data.settings, 'app');
            } catch (e) {
              fail = e;
              try { t.abort(); } catch (e2) {}
            }
          });
        });
      },
      /* copy of everything currently stored, for undo */
      snapshot: function () {
        var stores = ['patients', 'visits', 'appointments', 'media'];
        return open().then(function (db) {
          return new Promise(function (res, rej) {
            var t = db.transaction(stores.concat(['settings']), 'readonly');
            var out = { patients: [], visits: [], appointments: [], media: [], settings: null };
            stores.forEach(function (name) {
              var r = t.objectStore(name).getAll();
              r.onsuccess = function () { out[name] = r.result || []; };
            });
            var rs = t.objectStore('settings').get('app');
            rs.onsuccess = function () { out.settings = rs.result || null; };
            t.oncomplete = function () { res(out); };
            t.onerror = function () { rej(t.error); };
            t.onabort = function () { rej(t.error); };
          });
        });
      }
    };
  })();

  /* ============ state ============ */
  var S = {
    patients: [],
    visits: [],
    appointments: [],
    settings: { clinic: 'Ortho Clinic', doctor: '', interval: 28, apptTime: '16:00', lang: 'en', theme: 'light' },
    mediaCache: {},
    urlCache: {},
    q: '',
    filter: 'All',
    tab: 'visits',
    apptDate: todayISO()
  };

  function saveSettings() { return DB.put('settings', S.settings, 'app').catch(function () {}); }

  /* ============ language & theme ============ */
  var AR_TXT = {"Home": "الرئيسية", "Patients": "المرضى", "Appointments": "المواعيد", "Settings": "الإعدادات", "Attended": "حضر", "No-show": "لم يحضر", "Booked": "محجوز", "Cancelled": "ملغي", "No appointments today": "لا توجد مواعيد اليوم", "Overdue by ": "متأخر بـ ", " day": " يوم", " days": " يوم", "Due today": "مستحق اليوم", "Book": "حجز", "Nobody is due": "لا يوجد مستحقون للمتابعة", "Get started": "ابدأ", "Add your first patient, then record visits, appointments and photos.": "أضف أول مريض، ثم سجّل الزيارات والمواعيد والصور.", "Add first patient": "أضف أول مريض", "Appointments today": "مواعيد اليوم", "All": "الكل", "Due for follow-up": "مستحقون للمتابعة", "In treatment": "تحت العلاج", "Today": "اليوم", " patient": " مريض", " patients": " مرضى", "Search by name, phone or code": "ابحث بالاسم أو التليفون أو الكود", "No results": "لا توجد نتائج", "Last visit ": "آخر زيارة ", "No visits": "لا توجد زيارات", "Active": "نشط", "Follow-up": "متابعة", "Completed": "منتهي", "Visits": "الزيارات", "Plan": "الخطة", "Info": "البيانات", "Photos & X-rays": "الصور والأشعة", "Hygiene": "العناية بالفم", "New visit": "زيارة جديدة", "Appointment": "موعد", "Photo": "صورة", "Patient not found.": "المريض غير موجود.", "Back": "رجوع", "No visits recorded. Tap \"New visit\".": "لا توجد زيارات مسجلة. اضغط \"زيارة جديدة\".", "Next visit": "الزيارة القادمة", "Next: ": "القادمة: ", "Upper: ": "علوي: ", "Lower: ": "سفلي: ", "Next visit plan": "خطة الزيارة القادمة", "Add photos": "أضف صور", "Edit": "تعديل", "Delete": "حذف", "Oral hygiene: ": "العناية بالفم: ", "On time": "في الموعد", "Late": "متأخر", "Broken brackets: ": "براكتس مكسورة: ", "Appliance: ": "الجهاز: ", "Code": "الكود", "Phone": "التليفون", "Sex": "النوع", "Date of birth": "تاريخ الميلاد", "Treatment start": "بداية العلاج", "Appliance type": "نوع الجهاز", "Functional appliance": "الجهاز الوظيفي", "Status": "الحالة", "Diagnosis": "التشخيص", "Medical history": "التاريخ المرضي", "Notes": "ملاحظات", "Edit info": "تعديل البيانات", "Female": "أنثى", "Male": "ذكر", "Fixed": "ثابت", "Removable": "متحرك", "Clear aligners": "تراكيب شفافة", "Other": "أخرى", "No photos or X-rays. Tap \"Photo\" to add.": "لا توجد صور أو أشعة. اضغط \"صورة\" للإضافة.", "Loading…": "جاري التحميل…", "Extra-oral photos": "صور خارج الفم", "Intra-oral photos": "صور داخل الفم", "Radiographs (X-rays)": "الأشعة", "Analysis": "التحاليل", "Extraoral photo": "صورة خارج الفم", "Intraoral photo": "صورة داخل الفم", "Panoramic": "بانوراما", "Cephalometric": "سيفالومترية", "Cephalometric analysis": "تحليل سيفالومتري", "Model analysis": "تحليل النماذج", "Facial analysis": "تحليل الوجه", "No appointments.": "لا توجد مواعيد.", "Summary": "ملخص", "Oral hygiene (latest)": "العناية بالفم (آخر زيارة)", "Appointment time": "الالتزام بالمواعيد", "Breaks brackets": "يكسر البراكتس", "None recorded": "لا يوجد", "Teeth affected": "الأسنان المتأثرة", "Visit history": "سجل الزيارات", "No hygiene or bracket records yet. They are filled in each visit.": "لا توجد سجلات للعناية بالفم أو البراكتس بعد. تُملأ في كل زيارة.", "Yes, in ": "نعم، في ", " visit(s)": " زيارة", "On time in ": "في الموعد ", " of ": " من ", " visits": " زيارة", "Good": "جيدة", "Fair": "متوسطة", "Poor": "ضعيفة", "Central incisor": "قاطع مركزي", "Lateral incisor": "قاطع جانبي", "Canine": "ناب", "1st premolar": "ضاحك أول", "2nd premolar": "ضاحك ثاني", "1st molar": "طاحن أول", "2nd molar": "طاحن ثاني", "3rd molar (wisdom)": "ضرس العقل", "Upper Right": "العلوي الأيمن", "Upper Left": "العلوي الأيسر", "Lower Left": "السفلي الأيسر", "Lower Right": "السفلي الأيمن", "Objectives": "الأهداف", "Treatment objectives": "أهداف العلاج", "Estimated duration (months)": "المدة المتوقعة (بالشهور)", "Extraction": "الخلع", "Teeth to extract (tap to select)": "الأسنان المطلوب خلعها (اضغط للاختيار)", "Extraction pattern / notes": "نمط الخلع / ملاحظات", "IPR": "التقليل بين الأسنان (IPR)", "IPR details": "تفاصيل الـ IPR", "Anchorage": "الثبات (Anchorage)", "Overall anchorage": "الثبات الكلي", "Anchorage: Upper Right": "الثبات: علوي أيمن", "Anchorage: Upper Left": "الثبات: علوي أيسر", "Anchorage: Lower Right": "الثبات: سفلي أيمن", "Anchorage: Lower Left": "الثبات: سفلي أيسر", "Mini-screws": "ميني سكرو", "Mini-screw sites / details": "أماكن الميني سكرو / تفاصيل", "Appliance": "الجهاز", "Other appliances (type, if any)": "أجهزة أخرى (النوع إن وجد)", "Bracket company": "شركة البراكتس", "Bracket brand / system": "ماركة / نظام البراكتس", "Bracket type": "نوع البراكت", "Slot size": "حجم السلوت", "Prescription": "الوصفة (Prescription)", "Upper bonding (teeth, direct/indirect, adhesive)": "تركيب البراكتس العلوية", "Lower bonding (teeth, direct/indirect, adhesive)": "تركيب البراكتس السفلية", "Upper wire sequence (pick wires in order)": "تسلسل الأسلاك العلوية (اختر بالترتيب)", "Lower wire sequence (pick wires in order)": "تسلسل الأسلاك السفلية (اختر بالترتيب)", "Wire sequence notes": "ملاحظات تسلسل الأسلاك", "Mechanics": "الميكانيكا", "Expansion": "التوسيع", "Distalization / molar correction": "تحريك الأضراس للخلف / تصحيحها", "Space closure": "غلق الفراغات", "Elastics": "المطاطات", "Other auxiliaries": "أجزاء مساعدة أخرى", "Finishing and retention": "الإنهاء والتثبيت", "Retention plan": "خطة التثبيت", "Other plan notes": "ملاحظات أخرى للخطة", "Yes": "نعم", "No": "لا", "Not decided": "لم يُحدد", "No treatment plan yet. Tap \"Edit plan\".": "لا توجد خطة علاج بعد. اضغط \"تعديل الخطة\".", "Edit plan": "تعديل الخطة", "Treatment plan": "خطة العلاج", "Name *": "الاسم *", "Medical history / allergies": "التاريخ المرضي / الحساسية", "Follow-up interval (days)": "مدة المتابعة (بالأيام)", "Choose photo": "اختر صورة", "Remove photo": "إزالة الصورة", "New patient": "مريض جديد", "Edit patient": "تعديل المريض", "Save": "حفظ", "Cancel": "إلغاء", "Date": "التاريخ", "Upper wire": "السلك العلوي", "Lower wire": "السلك السفلي", "Procedures": "الإجراءات", "Oral hygiene": "العناية بالفم", "Kept appointment time": "الالتزام بالموعد", "Broken brackets (tap the teeth)": "البراكتس المكسورة (اضغط على الأسنان)", "Appliance placed (type, if any)": "الجهاز المركّب (النوع إن وجد)", "Visit notes": "ملاحظات الزيارة", "Photos for this visit": "صور هذه الزيارة", "Next appointment": "الموعد القادم", "Plan for next visit (what to do)": "خطة الزيارة القادمة (المطلوب عمله)", "Edit visit": "تعديل الزيارة", "No new photos selected": "لم يتم اختيار صور", "Wire change": "تغيير سلك", "Ligation": "ربط", "Deligation": "فك ربط", "Bracket bonding upper": "تركيب براكتس علوي", "Bracket bonding lower": "تركيب براكتس سفلي", "Bands": "حلقات", "Mini-screw": "ميني سكرو", "Appliance placement": "تركيب جهاز", "Appliance removal": "إزالة جهاز", "Retainer": "مثبت", "X-ray": "أشعة", "Impression": "طبعة", "Scaling": "تنظيف", "Patient": "المريض", "Time": "الوقت", "Note": "ملاحظة", "New appointment": "موعد جديد", "e.g. Wire change": "مثال: تغيير سلك", "Previous day": "اليوم السابق", "Next day": "اليوم التالي", "No appointments on this day": "لا توجد مواعيد في هذا اليوم", "Export to calendar": "تصدير إلى التقويم", "Download calendar file": "تحميل ملف التقويم", "Exports upcoming appointments as a file that opens in the iPhone Calendar, with a reminder 30 minutes before each appointment.": "يصدّر المواعيد القادمة في ملف يفتح في تقويم الآيفون، مع تذكير قبل كل موعد بـ 30 دقيقة.", "Clinic name": "اسم العيادة", "Doctor name": "اسم الدكتور", "Default appointment time": "وقت الموعد الافتراضي", "Backup": "النسخ الاحتياطي", "Download backup": "تحميل نسخة احتياطية", "Restore from backup": "استرجاع من نسخة احتياطية", "Calculating…": "جاري الحساب…", "All data is stored on this phone only. Make a backup regularly and save it to iCloud or your computer.": "كل البيانات محفوظة على هذا التليفون فقط. اعمل نسخة احتياطية بانتظام واحفظها في iCloud أو على الكمبيوتر.", "Restoring checks the whole file first. If anything is wrong with it, nothing on this phone changes.": "الاسترجاع يفحص الملف كله أولًا. لو فيه أي مشكلة، لا يتغير شيء على التليفون.", "On iPhone": "على الآيفون", "About": "حول التطبيق", "Language": "اللغة", "Theme": "المظهر", "Light": "فاتح", "Dark": "داكن", "Plan saved": "تم حفظ الخطة", "Updated": "تم التحديث", "Patient added": "تمت إضافة المريض", "Enter a name": "اكتب الاسم", "Visit saved": "تم حفظ الزيارة", "Appointment saved": "تم حفظ الموعد", "Choose a patient": "اختر مريضًا", "Deleted": "تم الحذف", "Saved": "تم الحفظ", "Added": "تمت الإضافة", "Failed to upload photo": "فشل رفع الصورة", "Failed to load photo": "فشل تحميل الصورة", "Delete patient": "حذف المريض", "Delete this patient and all their visits, appointments and photos? This cannot be undone.": "حذف هذا المريض وكل زياراته ومواعيده وصوره؟ لا يمكن التراجع.", "Delete failed. Try again.": "فشل الحذف. حاول مرة أخرى.", "Delete this visit?": "حذف هذه الزيارة؟", "Delete this appointment?": "حذف هذا الموعد؟", "Delete this photo?": "حذف هذه الصورة؟", "Some photos failed": "بعض الصور فشلت", " photo(s) will be saved with this visit": " صورة ستحفظ مع هذه الزيارة", "Add photos to this visit": "أضف صورًا لهذه الزيارة", "Add photo or X-ray": "إضافة صورة أو أشعة", "Choose photos": "اختر الصور", "Delete photo": "حذف الصورة", "Close": "إغلاق", "Open the file to add it to Calendar": "افتح الملف لإضافته إلى التقويم", "Preparing…": "جاري التجهيز…", "Backup downloaded": "تم تحميل النسخة الاحتياطية", "Backup failed": "فشل النسخ الاحتياطي", "Restoring…": "جاري الاسترجاع…", "Restored": "تم الاسترجاع", "Undo": "تراجع", "Previous data is back": "عادت البيانات السابقة", "Undo failed, nothing was changed": "فشل التراجع، لم يتغير شيء", "Restore failed. Nothing was changed.": "فشل الاسترجاع. لم يتغير شيء.", "Could not read the file": "تعذر قراءة الملف", "The file is empty": "الملف فارغ", "Not a backup file (it is not valid JSON)": "ليس ملف نسخة احتياطية (ليس JSON صالحًا)", "Undoing\u2026": "\u062c\u0627\u0631\u064a \u0627\u0644\u062a\u0631\u0627\u062c\u0639\u2026", "Nothing to undo": "لا يوجد شيء للتراجع", "— Choose wire —": "— اختر السلك —", "No wires added yet": "لم تُضف أسلاك بعد", "Add": "إضافة", "Due next week": "مستحقون الأسبوع القادم", "Used: ": "المستخدم: ", " MB of ": " ميجا من ", " MB available.": " ميجا متاحة.", "Ortho File, version 1.7. Patient data is stored on this device only.": "Ortho File، الإصدار 1.5. بيانات المرضى محفوظة على هذا الجهاز فقط.", "After that, open the app only from the Home Screen icon. If you open the same link in Safari you will see an empty copy, because iPhone keeps the data of each separately. If you entered data in Safari, make a backup and restore it inside the app.": "بعدها افتح التطبيق من أيقونة الشاشة الرئيسية فقط. لو فتحت نفس اللينك في Safari هتشوف نسخة فاضية، لأن الآيفون يحفظ بيانات كل واحد على حدة. لو أدخلت بيانات في Safari، اعمل نسخة احتياطية واسترجعها داخل التطبيق.", "Problems": "المشاكل", "Problem list": "قائمة المشاكل", "Add problem": "أضف مشكلة", "Describe the problem…": "صف المشكلة…", "No problems recorded. Add the first one above.": "لا توجد مشاكل مسجلة. أضف أول مشكلة بالأعلى.", "Skeletal AP": "سكيليتال أمامي/خلفي (AP)", "Skeletal vertical": "سكيليتال رأسي (V)", "Skeletal transverse": "سكيليتال عرضي (T)", "Chief complaint": "شكوى المريض", "Dental": "دينتال (سني)", "Soft tissue": "الأنسجة الرخوة", "TMJ": "المفصل الصدغي TMJ", "Skeletal": "سكيليتال", "Soft tissue": "الأنسجة الرخوة", "Other problems": "مشاكل أخرى", "No other problems recorded.": "مفيش مشاكل تانية مسجلة.", "Edit problem list": "تعديل قائمة المشاكل", "Treatment plan (TTT)": "خطة العلاج (TTT)", "Edit TTT": "تعديل خطة العلاج", "No TTT yet. Tap \"Edit TTT\".": "مفيش خطة علاج TTT لسه. اضغط \"تعديل خطة العلاج\".", "No problem list yet. Tap \"Edit problem list\".": "مفيش قائمة مشاكل لسه. اضغط \"تعديل قائمة المشاكل\".", "Problem deleted": "تم حذف المشكلة", "Problem added": "تمت إضافة المشكلة", "Exam": "الفحص", "Ceph": "السيفالومتري", "Examination": "الفحص", "Cephalometrics": "القياسات السيفالومترية", "Edit exam": "تعديل الفحص", "Edit ceph": "تعديل السيفالومتري", "No examination yet. Tap \"Edit exam\".": "لا يوجد فحص بعد. اضغط \"تعديل الفحص\".", "No cephalometrics yet. Tap \"Edit ceph\".": "لا توجد قياسات سيفالومترية بعد. اضغط \"تعديل السيفالومتري\".", "Extra-oral examination": "الفحص خارج الفم", "Intra-oral examination": "الفحص داخل الفم", "Cast analysis": "تحليل النماذج", "Panoramic findings": "نتائج البانوراما", "Cephalometric interpretation": "تفسير السيفالومتري", "End date": "تاريخ الانتهاء", "Case summary": "ملخص الحالة", "Plan type": "نوع الخطة", "Bracket level": "مستوى البراكت", "Modification": "تعديلات", "Treatment sequence": "تسلسل العلاج", "Cast photo": "صورة نماذج", };
  function t(s) { return (S.settings.lang === 'ar' && AR_TXT[s]) || s; }
  function applyLang() {
    var ar = S.settings.lang === 'ar';
    try {
      document.documentElement.lang = ar ? 'ar' : 'en';
      document.documentElement.dir = ar ? 'rtl' : 'ltr';
    } catch (e) {}
  }
  function applyTheme() {
    try { document.documentElement.setAttribute('data-theme', S.settings.theme === 'dark' ? 'dark' : 'light'); } catch (e) {}
  }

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
    var list = apptsOf(pid).filter(function (a) { return a.status === 'Booked' && a.at.slice(0, 10) >= t; });
    return list.length ? list[list.length - 1] : null;
  }
  function apptsOn(iso) {
    return S.appointments.filter(function (a) { return a.at.slice(0, 10) === iso; })
      .sort(function (a, b) { return a.at < b.at ? -1 : 1; });
  }
  function countByStatus(st) {
    return S.patients.filter(function (p) { return (p.status || 'Active') === st; }).length;
  }


  /* ============ migrate old Arabic stored values to English ============ */
  var MIG = {
    'نشط': 'Active', 'متابعة': 'Follow-up', 'منتهي': 'Completed',
    'محجوز': 'Booked', 'حضر': 'Attended', 'غياب': 'No-show', 'ملغي': 'Cancelled',
    'ذكر': 'Male', 'أنثى': 'Female', 'ثابت': 'Fixed', 'متحرك': 'Removable', 'شفاف': 'Clear aligners', 'أخرى': 'Other',
    'تغيير سلك': 'Wire change', 'ربط': 'Ligation', 'فك ربط': 'Deligation', 'تركيب براكت': 'Bracket bonding', 'حلقات': 'Bands',
    'ميني سكرو': 'Mini-screw', 'مطاطات': 'Elastics', 'إزالة جهاز': 'Appliance removal', 'ريتينر': 'Retainer', 'أشعة': 'X-ray',
    'طبعة': 'Impression', 'تنظيف': 'Scaling', 'Cleaning': 'Scaling',
    'صورة': 'Photo', 'صورة داخل الفم': 'Intraoral photo', 'صورة خارجية': 'Extraoral photo', 'بانوراما': 'Panoramic', 'سيفالو': 'Cephalometric'
  };
  function mg(v) { return Object.prototype.hasOwnProperty.call(MIG, v) ? MIG[v] : v; }
  function migrateAll() {
    var jobs = [];
    S.patients.forEach(function (p) {
      var c = false;
      ['status', 'sex', 'type'].forEach(function (k) { if (p[k] && mg(p[k]) !== p[k]) { p[k] = mg(p[k]); c = true; } });
      if (c) jobs.push(DB.put('patients', p));
    });
    S.appointments.forEach(function (a) {
      if (a.status && mg(a.status) !== a.status) { a.status = mg(a.status); jobs.push(DB.put('appointments', a)); }
    });
    S.visits.forEach(function (v) {
      if (v.procedures && v.procedures.some(function (x) { return mg(x) !== x; })) {
        v.procedures = v.procedures.map(mg); jobs.push(DB.put('visits', v));
      }
    });
    if (S.settings.clinic === 'عيادة التقويم') { S.settings.clinic = 'Ortho Clinic'; jobs.push(saveSettings()); }
    return DB.all('media').then(function (ms) {
      ms.forEach(function (m) { if (m.kind && mg(m.kind) !== m.kind) { m.kind = mg(m.kind); jobs.push(DB.put('media', m)); } });
      return Promise.all(jobs);
    });
  }

  /* ============ toast ============ */
  var toastTimer = null;
  function toast(msg, actionLabel, actionFn, ms) {
    var t = $('#toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.remove('act');
    if (actionLabel && actionFn) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'toast-act';
      b.textContent = actionLabel;
      b.addEventListener('click', function () {
        t.classList.remove('show', 'act');
        clearTimeout(toastTimer);
        actionFn();
      });
      t.appendChild(b);
      t.classList.add('act');
    }
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show', 'act'); }, ms || (actionLabel ? 9000 : 2600));
  }

  /* ============ boot ============ */
  function showFail(msg) {
    var a = document.getElementById('app');
    if (!a || booted) return;
    a.innerHTML = '<div style="padding:28px 20px;text-align:center;font:16px/1.8 -apple-system,Arial,sans-serif;color:#111;background:#fff;min-height:100vh">' +
      '<h2 style="color:#0f766e;margin:0 0 10px">التطبيق مش قادر يفتح</h2>' +
      '<p style="margin:0 0 6px">بيانات المرضى على التليفون سليمة، دي مشكلة تحميل بس.</p>' +
      '<p style="color:#6b7280;font-size:13px;margin:0 0 18px">' + msg + '</p>' +
      '<button onclick="location.reload()" style="font:16px/1 -apple-system,Arial,sans-serif;padding:12px 22px;border:0;border-radius:12px;background:#0f766e;color:#fff">حاول تاني</button>' +
      '<p style="color:#6b7280;font-size:12px;margin-top:18px">لو لسه مش بيفتح: اقفل التطبيق خالص (اسحب لفوق) وافتحه تاني.</p>' +
      '<p style="color:#9ca3af;font-size:11px;margin-top:14px">alaa-ortho-clinic.github.io</p></div>';
  }
  window.addEventListener('error', function (e) { showFail('An error occurred: ' + (e && e.message ? e.message : '')); });
  window.addEventListener('unhandledrejection', function () { showFail('A storage error occurred.'); });
  setTimeout(function () {
    if (!booted) {
      showFail(window.indexedDB ? 'Browser storage is not responding.' : 'This browser does not support storage.');
    }
  }, 15000);
  function boot() {
    if (!window.indexedDB) { showFail('This browser does not support storage.'); return; }
    Promise.all([DB.all('patients'), DB.all('visits'), DB.all('appointments'), DB.get('settings', 'app')])
      .then(function (r) {
        S.patients = r[0] || [];
        S.visits = r[1] || [];
        S.appointments = r[2] || [];
        if (r[3]) S.settings = Object.assign(S.settings, r[3]);
        if (new URLSearchParams(location.search).has('demo')) return seedDemo();
      })
      .then(function () {
        return Promise.race([
          migrateAll().catch(function (e) { console.error(e); }),
          new Promise(function (r) { setTimeout(r, 2500); })
        ]);
      })
      .catch(function (e) { console.error(e); })
      .then(function () {
        if (navigator.storage && navigator.storage.persist) { navigator.storage.persist().catch(function () {}); }
        window.addEventListener('hashchange', route);
        applyLang(); applyTheme();
        route();
        booted = true;
        if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0) {
          navigator.serviceWorker.register('sw.js').catch(function () {});
        }
      });
  }

  function seedDemo() {
    var names = ['Mona Saeed', 'Ahmed Fathy', 'Sara Abdullah', 'Youssef Elsherif', 'Nourhan Mohamed', 'Karim Mostafa', 'Hoda Ragab', 'Mostafa Ali'];
    var today = todayISO();
    var ps = names.map(function (n, i) {
      return {
        id: 'p' + i, code: 'OR-' + (101 + i), name: n, phone: '0100' + (1000000 + i * 12345),
        birth: '20' + (90 + i) + '-0' + ((i % 9) + 1) + '-1' + (i % 9), sex: i % 2 ? 'Male' : 'Female',
        start: addDays(today, -120 + i * 9), type: ['Fixed', 'Clear aligners', 'Fixed', 'Removable'][i % 4],
        status: i > 5 ? 'Follow-up' : 'Active', interval: 28,
        dx: 'Moderate crowding, normal overbite', history: 'None', notes: '', createdAt: today, updatedAt: today
      };
    });
    var vs = [];
    ps.forEach(function (p, i) {
      for (var k = 0; k < 2; k++) {
        vs.push({
          id: 'v' + i + k, patientId: p.id, date: addDays(today, -(30 + i * 7 + k * 28)),
          upper: k === 0 ? '0.014 NiTi' : '0.016×0.022 NiTi',
          lower: k === 0 ? '0.014 NiTi' : '0.016×0.022 NiTi',
          procedures: ['Wire change', 'Ligation'],
          notes: k === 0 ? 'Started leveling, no pain' : 'Good progress, spaces closing',
          nextDate: addDays(today, -(i * 7) + 3)
        });
      }
    });
    var ap = [];
    for (var j = 0; j < 4; j++) {
      ap.push({
        id: 'a' + j, patientId: ps[j].id, at: today + 'T' + (15 + j) + ':00',
        note: j === 0 ? 'Wire change' : '', status: 'Booked'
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
      ['home', '#/', t('Home')],
      ['users', '#/patients', t('Patients')],
      ['cal', '#/appts', t('Appointments')],
      ['gear', '#/settings', t('Settings')]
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
    var list = apptsOn(today).filter(function (a) { return a.status !== 'Cancelled'; });
    var due = S.patients.filter(function (p) { return (p.status || 'Active') !== 'Completed'; })
      .map(function (p) { return { p: p, due: nextDue(p) }; })
      .filter(function (x) { return x.due && x.due <= today; })
      .sort(function (a, b) { return a.due < b.due ? -1 : 1; });
    var weekEnd = addDays(today, 7);
    var dueSoon = S.patients.filter(function (p) { return (p.status || 'Active') !== 'Completed'; })
      .map(function (p) { return { p: p, due: nextDue(p) }; })
      .filter(function (x) { return x.due && x.due > today && x.due <= weekEnd; })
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
        '<button class="mini ok" data-act="appt-status" data-id="' + a.id + '" data-status="Attended">' + t('Attended') + '</button>' +
        '<button class="mini no" data-act="appt-status" data-id="' + a.id + '" data-status="No-show">' + t('No-show') + '</button>' +
        '</div></li>';
    }).join('') : '<li class="empty">' + t('No appointments today') + '</li>';

    var dueRows = due.length ? due.slice(0, 12).map(function (x) {
      var late = diffDays(x.due, today);
      return '<li class="row"><a class="row-main" href="#/patient/' + x.p.id + '">' +
        '<div class="row-title">' + esc(x.p.name) + '</div>' +
        '<div class="row-sub">' + (late > 0 ? t('Overdue by ') + late + (late === 1 ? t(' day') : t(' days')) : t('Due today')) + '</div></a>' +
        '<button class="mini" data-act="quick-appt" data-id="' + x.p.id + '">' + t('Book') + '</button></li>';
    }).join('') : '<li class="empty">' + t('Nobody is due') + '</li>';

    return '' +
      '<header class="topbar">' +
      '<div><h1>' + esc(S.settings.clinic || 'Ortho Clinic') + '</h1><p class="sub">' + fmtLong(today) + '</p></div>' +
      '<button class="fab-sm" data-act="new-patient" aria-label="New patient">+</button>' +
      '</header>' +
      '<div class="stats">' +
      '<div class="stat"><b>' + S.patients.length + '</b><span>' + t('Patients') + '</span></div>' +
      '<div class="stat"><b>' + countByStatus('Active') + '</b><span>' + t('In treatment') + '</span></div>' +
      '<div class="stat"><b>' + list.length + '</b><span>' + t('Today') + '</span></div>' +
      '</div>' +
      (S.patients.length === 0 ? '<section class="card start"><h2>' + t('Get started') + '</h2><p class="muted">' + t('Add your first patient, then record visits, appointments and photos.') + '</p><button class="btn primary" data-act="new-patient">' + t('Add first patient') + '</button></section>' : '') +
      '<section class="card">' +
      '<div class="card-head"><h2>' + t('Appointments today') + '</h2><a class="link" href="#/appts">' + t('All') + '</a></div>' +
      '<ul class="list">' + apptRows + '</ul>' +
      '</section>' +
      '<section class="card">' +
      '<div class="card-head"><h2>' + t('Due for follow-up') + '</h2><span class="pill">' + due.length + '</span></div>' +
      '<ul class="list">' + dueRows + '</ul>' +
      '</section>' +
      (dueSoon.length ? '<section class="card">' +
      '<div class="card-head"><h2>' + t('Due next week') + '</h2><span class="pill">' + dueSoon.length + '</span></div>' +
      '<ul class="list">' + dueSoon.slice(0, 12).map(function (x) {
        return '<li class="row"><a class="row-main" href="#/patient/' + x.p.id + '">' +
          '<div class="row-title">' + esc(x.p.name) + '</div>' +
          '<div class="row-sub">' + fmtLong(x.due) + '</div></a>' +
          '<button class="mini" data-act="quick-appt" data-id="' + x.p.id + '">' + t('Book') + '</button></li>';
      }).join('') + '</ul></section>' : '');
  }

  /* ============ patients ============ */
  function avatarHTML(p, cls) {
    if (p.avatar) return '<img class="avatar ' + (cls || '') + '" src="' + p.avatar + '" alt="">';
    var ch = (p.name || '?').trim().charAt(0).toUpperCase() || '?';
    return '<span class="avatar ph-av ' + (cls || '') + '">' + esc(ch) + '</span>';
  }
  function avatarFromFile(file) {
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function () {
        var n = 240, w = img.naturalWidth, h = img.naturalHeight, m = Math.min(w, h);
        var c = document.createElement('canvas'); c.width = n; c.height = n;
        var x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, n, n);
        x.drawImage(img, (w - m) / 2, (h - m) / 2, m, m, 0, 0, n, n);
        URL.revokeObjectURL(url);
        res(c.toDataURL('image/jpeg', 0.8));
      };
      img.onerror = function () { URL.revokeObjectURL(url); rej(new Error('img')); };
      img.src = url;
    });
  }
  function pickAvatar() {
    openPicker(false, function (files) {
      var f = files[0]; if (!f) return;
      avatarFromFile(f).then(function (d) {
        window.pendingAvatar = d;
        var el = document.getElementById('av-prev');
        if (el) el.innerHTML = '<img class="avatar lg" src="' + d + '" alt="">';
      }).catch(function () { toast(t('Failed to load photo')); });
    });
  }

  function filteredPatients() {
    var q = S.q.trim();
    return S.patients.filter(function (p) {
      if (S.filter !== 'All' && (p.status || 'Active') !== S.filter) return false;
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
      return '<li class="row ' + gcls(p) + '"><a class="row-av" href="#/patient/' + p.id + '">' + avatarHTML(p) + '</a><a class="row-main" href="#/patient/' + p.id + '">' +
        '<div class="row-title">' + esc(p.name) + '<span class="tag">' + esc(p.code || '') + '</span></div>' +
        '<div class="row-sub">' + (lv ? t('Last visit ') + fmtShort(lv.date) : t('No visits')) +
        (late > 0 ? ' · ' + t('Overdue by ') + late + (late === 1 ? t(' day') : t(' days')) : '') + '</div></a>' +
        '<span class="dot ' + (p.status === 'Completed' ? 'grey' : (late > 0 ? 'red' : 'green')) + '"></span></li>';
    }).join('') : '<li class="empty">' + t('No results') + '</li>';

    var filters = ['All', 'Active', 'Follow-up', 'Completed'];
    return '' +
      '<header class="topbar"><div><h1>' + t('Patients') + '</h1><p class="sub">' + S.patients.length + (S.patients.length === 1 ? t(' patient') : t(' patients')) + '</p></div>' +
      '<button class="fab-sm" data-act="new-patient" aria-label="New patient">+</button></header>' +
      '<div class="search"><input id="q" type="search" placeholder="' + t('Search by name, phone or code') + '" value="' + esc(S.q) + '"></div>' +
      '<div class="chips">' + filters.map(function (f) {
        return '<button class="chip' + (S.filter === f ? ' on' : '') + '" data-act="filter" data-v="' + f + '">' + t(f) + '</button>';
      }).join('') + '</div>' +
      '<section class="card"><ul class="list">' + rows + '</ul></section>';
  }

  /* ============ patient ============ */
  function gcls(p) { return p && p.sex === 'Male' ? 'g-m' : (p && p.sex === 'Female' ? 'g-f' : ''); }
  function viewPatient(id) {
    var p0 = patientById(id);
    return '<div class="' + gcls(p0) + '">' + viewPatientInner(id) + '</div>';
  }
  function viewPatientInner(id) {
    var p = patientById(id);
    if (!p) return '<div class="card"><p>' + t('Patient not found.') + '</p><a class="btn" href="#/patients">' + t('Back') + '</a></div>';
    var tabs = [['visits', t('Visits')], ['plan', t('Plan')], ['info', t('Info')], ['photos', t('Photos & X-rays')], ['hygiene', t('Hygiene')], ['exam', t('Exam')], ['ceph', t('Ceph')], ['problems', t('Problems')], ['appts', t('Appointments')]];
    var body = '';
    if (S.tab === 'visits') body = tabVisits(p);
    else if (S.tab === 'plan') body = tabPlan(p);
    else if (S.tab === 'info') body = tabInfo(p);
    else if (S.tab === 'photos') body = tabPhotos(p);
    else if (S.tab === 'hygiene') body = tabHygiene(p);
    else if (S.tab === 'exam') body = tabExam(p);
    else if (S.tab === 'ceph') body = tabCeph(p);
    else if (S.tab === 'problems') body = tabProblems(p);
    else body = tabAppts(p);

    return '' +
      '<header class="topbar"><a class="back" href="#/patients" aria-label="Back">' + (S.settings.lang === 'ar' ? '›' : '‹') + '</a>' + avatarHTML(p) +
      '<div class="grow"><h1>' + esc(p.name) + '</h1><p class="sub">' + [p.code, p.type, p.phone].filter(Boolean).map(esc).join(' · ') + '</p></div>' +
      '<button class="icon-btn" data-act="edit-patient" data-id="' + p.id + '" aria-label="Edit">✎</button></header>' +
      '<div class="quick">' +
      '<button class="btn primary" data-act="new-visit" data-id="' + p.id + '">' + t('New visit') + '</button>' +
      '<button class="btn" data-act="new-appt" data-id="' + p.id + '">' + t('Appointment') + '</button>' +
      '<button class="btn" data-act="add-photo" data-id="' + p.id + '">' + t('Photo') + '</button>' +
      '</div>' +
      '<div class="chips tabs">' + tabs.map(function (t) {
        return '<button class="chip' + (S.tab === t[0] ? ' on' : '') + '" data-act="tab" data-v="' + t[0] + '">' + t[1] + '</button>';
      }).join('') + '</div>' +
      body;
  }

  function visitPhotos(v) {
    var list = (S.mediaCache[v.patientId] || []).filter(function (m) { return m.visitId === v.id; });
    if (!list.length) return '';
    return '<div class="grid vgrid">' + list.map(function (m) {
      return '<figure class="ph" data-act="open-photo" data-id="' + m.id + '" data-pid="' + v.patientId + '"><img src="' + objUrl(m.thumb || m.blob, 'm' + m.id) + '" alt="' + esc(m.kind || '') + '"></figure>';
    }).join('') + '</div>';
  }

  function tabVisits(p) {
    var vs = visitsOf(p.id);
    if (!vs.length) return '<section class="card"><p class="empty">' + t('No visits recorded. Tap "New visit".') + '</p></section>';
    var lastP = vs.filter(function (v) { return v.nextPlan || v.nextDate; })[0];
    var banner = lastP && lastP.nextPlan ? '<section class="card nextbanner"><b>' + t('Next visit') + (lastP.nextDate ? ' · ' + fmtLong(lastP.nextDate) : '') + '</b><div class="pre">' + esc(lastP.nextPlan) + '</div></section>' : '';
    return banner + '<section class="card">' + vs.map(function (v) {
      return '<article class="visit">' +
        '<div class="visit-head"><b>' + fmtLong(v.date) + '</b>' +
        (v.nextDate ? '<span class="pill">' + t('Next: ') + fmtShort(v.nextDate) + '</span>' : '') + '</div>' +
        (v.upper || v.lower ? '<div class="wires">' +
          '<span class="wire">' + t('Upper: ') + esc(v.upper || '—') + '</span>' +
          '<span class="wire">' + t('Lower: ') + esc(v.lower || '—') + '</span></div>' : '') +
        (v.procedures && v.procedures.length ? '<div class="procs">' + v.procedures.map(function (x) { return '<span class="tag">' + esc(t(x)) + '</span>'; }).join('') + '</div>' : '') +
        (v.hygiene || v.punctual || v.appliance ? '<div class="procs">' + (v.hygiene ? '<span class="tag">' + t('Oral hygiene: ') + esc(t(v.hygiene)) + '</span>' : '') + (v.punctual ? '<span class="tag">' + esc(t(v.punctual)) + '</span>' : '') + (v.appliance ? '<span class="tag">' + t('Appliance: ') + esc(v.appliance) + '</span>' : '') + '</div>' : '') +
        (v.broken ? '<p class="note"><b>' + t('Broken brackets: ') + '</b>' + esc(teethText(v.broken).replace(/\n/g, ' \u00b7 ')) + '</p>' : '') +
        (v.notes ? '<p class="note">' + esc(v.notes) + '</p>' : '') +
        (v.nextPlan ? '<div class="nextplan"><b>' + t('Next visit plan') + '</b>' + esc(v.nextPlan) + '</div>' : '') +
        visitPhotos(v) +
        '<div class="visit-actions"><button class="mini" data-act="add-photo" data-id="' + v.patientId + '" data-vid="' + v.id + '">' + t('Add photos') + '</button><button class="mini" data-act="edit-visit" data-id="' + v.id + '">' + t('Edit') + '</button>' +
        '<button class="mini danger" data-act="del-visit" data-id="' + v.id + '">' + t('Delete') + '</button></div>' +
        '</article>';
    }).join('') + '</section>';
  }

  function tabInfo(p) {
    var rows = [
      [t('Code'), p.code], [t('Phone'), p.phone], [t('Sex'), t(p.sex)], [t('Date of birth'), p.birth],
      [t('Treatment start'), p.start], [t('Appliance type'), t(p.type)], [t('Functional appliance'), p.functional], [t('Status'), t(p.status)],
      [t('Chief complaint'), p.cc], [t('IOTN'), p.iotn], [t('End date'), p.end],
      [t('Diagnosis'), p.dx], [t('Case summary'), p.summary], [t('Medical history'), p.history], [t('Notes'), p.notes]
    ];
    return '<section class="card"><dl class="dl">' + rows.map(function (r) {
      return '<div><dt>' + r[0] + '</dt><dd>' + (esc(r[1]) || '—') + '</dd></div>';
    }).join('') + '</dl>' +
      '<div class="visit-actions"><button class="mini" data-act="edit-patient" data-id="' + p.id + '">' + t('Edit info') + '</button>' +
      '<button class="mini danger" data-act="del-patient" data-id="' + p.id + '">' + t('Delete patient') + '</button></div></section>';
  }

  var PSECTIONS = [
    ['Extra-oral photos', function (k) { return /^extraoral/i.test(k); }],
    ['Intra-oral photos', function (k) { return /^intraoral/i.test(k); }],
    ['Radiographs (X-rays)', function (k) { return /^(panoramic|cephalometric|cbct)$/i.test(k); }],
    ['Analysis', function (k) { return /analysis/i.test(k); }],
    ['Other', function () { return true; }]
  ].map(function (x) { return [t(x[0]), x[1]]; });
  function tabPhotos(p) {
    var list = S.mediaCache[p.id];
    if (!list) return '<section class="card"><p class="empty">' + t('Loading…') + '</p></section>';
    if (!list.length) return '<section class="card"><p class="empty">' + t('No photos or X-rays. Tap "Photo" to add.') + '</p></section>';
    list = list.slice().sort(function (a, b) { return a.date < b.date ? 1 : -1; });
    var used = {}, out = '';
    PSECTIONS.forEach(function (sec) {
      var items = list.filter(function (m) { return !used[m.id] && sec[1](m.kind || ''); });
      if (!items.length) return;
      items.forEach(function (m) { used[m.id] = 1; });
      out += '<section class="card"><div class="card-head"><h2>' + sec[0] + ' (' + items.length + ')</h2></div><div class="grid">' + items.map(function (m) {
        var src = objUrl(m.thumb || m.blob, 'm' + m.id);
        return '<figure class="ph" data-act="open-photo" data-id="' + m.id + '" data-pid="' + p.id + '">' +
          '<img src="' + src + '" alt="' + esc(m.kind || '') + '">' +
          '<figcaption>' + esc(t(m.kind || '')) + ' · ' + fmtShort(m.date) + '</figcaption></figure>';
      }).join('') + '</div></section>';
    });
    return out;
  }

  function tabAppts(p) {
    var list = apptsOf(p.id);
    if (!list.length) return '<section class="card"><p class="empty">' + t('No appointments.') + '</p></section>';
    var rows = list.map(function (a) {
      var d = a.at.slice(0, 10);
      return '<li class="row"><div class="row-main"><div class="row-title">' + fmtLong(d) + '</div>' +
        '<div class="row-sub">' + fmtTime(a.at.slice(11, 16)) + ' · ' + esc(t(a.status)) + (a.note ? ' · ' + esc(a.note) : '') + '</div></div>' +
        '<button class="mini danger" data-act="del-appt" data-id="' + a.id + '">' + t('Delete') + '</button></li>';
    }).join('');
    return '<section class="card"><ul class="list">' + rows + '</ul></section>';
  }

  function tabHygiene(p) {
    var vs = visitsOf(p.id);
    var rec = vs.filter(function (v) { return v.hygiene || v.punctual || v.broken; });
    if (!rec.length) return '<section class="card"><p class="empty">' + t('No hygiene or bracket records yet. They are filled in each visit.') + '</p></section>';
    var hv = rec.filter(function (v) { return v.hygiene; })[0];
    var pv = rec.filter(function (v) { return v.punctual; });
    var onTime = pv.filter(function (v) { return v.punctual === 'On time'; }).length;
    var bv = rec.filter(function (v) { return v.broken; });
    var count = {};
    bv.forEach(function (v) {
      String(v.broken || '').split(',').forEach(function (c) { if (c) count[c] = (count[c] || 0) + 1; });
    });
    var codes = Object.keys(count).sort();
    var hist = rec.map(function (v) {
      var parts = [];
      if (v.hygiene) parts.push(t('Oral hygiene: ') + t(v.hygiene));
      if (v.punctual) parts.push(t(v.punctual));
      if (v.broken) parts.push(t('Broken brackets: ') + String(v.broken).split(',').filter(Boolean).map(function (c) { return c + ' ' + t(TNAMES[c % 10]); }).join(', '));
      return '<li class="row"><div class="row-main"><div class="row-title">' + fmtLong(v.date) + '</div>' +
        '<div class="row-sub">' + esc(parts.join(' \u00b7 ')) + '</div></div></li>';
    }).join('');
    return '<section class="card"><div class="card-head"><h2>' + t('Summary') + '</h2></div><dl class="dl">' +
      '<div><dt>' + t('Oral hygiene (latest)') + '</dt><dd>' + esc(hv ? t(hv.hygiene) : '—') + '</dd></div>' +
      '<div><dt>' + t('Appointment time') + '</dt><dd>' + (pv.length ? t('On time in ') + onTime + t(' of ') + pv.length + t(' visits') : '—') + '</dd></div>' +
      '<div><dt>' + t('Breaks brackets') + '</dt><dd>' + (codes.length ? t('Yes, in ') + bv.length + t(' visit(s)') : t('None recorded')) + '</dd></div>' +
      (codes.length ? '<div><dt>' + t('Teeth affected') + '</dt><dd>' + esc(codes.map(function (c) { return c + ' ' + t(TNAMES[c % 10]); }).join(', ')) + '</dd></div>' : '') +
      '</dl></section>' +
      '<section class="card"><div class="card-head"><h2>' + t('Visit history') + '</h2></div><ul class="list">' + hist + '</ul></section>';
  }

  var PROBLEM_CATS = ['Skeletal AP', 'Skeletal vertical', 'Skeletal transverse', 'Chief complaint', 'Dental', 'Soft tissue', 'TMJ'];
  /* AOA problem list - sections and options exactly as written on the AOA summary sheet */
  var PROBLEM = [
    ['h', 'Skeletal'],
    ['skap', 'A.P - class', 'sel', ['I', 'II', 'III']],
    ['skv', 'V - MMPA and face height ratio', 'sel', ['Decreased', 'Increased', 'Average']],
    ['skt', 'T - bilateral cross bite', 'sel', ['Bilateral cross bite', 'None']],
    ['skn', 'Notes', 'area'],
    ['h', 'Chief Complaint'],
    ['cc', 'In the patient own words', 'area'],
    ['h', 'Dental'],
    ['dapa', 'A.P - anterior classification', 'sel', ['I', 'II', 'III']],
    ['dapcr', 'A.P - canine classification (right)', 'sel', ['I', 'II', 'III']],
    ['dapcl', 'A.P - canine classification (left)', 'sel', ['I', 'II', 'III']],
    ['dappr', 'A.P - posterior (molar) classification (right)', 'sel', ['I', 'II', 'III']],
    ['dappl', 'A.P - posterior (molar) classification (left)', 'sel', ['I', 'II', 'III']],
    ['dapc', 'A.P - canine classification (old entry)', 'sel', ['I', 'II', 'III'], 'legacy'],
    ['dapp', 'A.P - posterior classification (old entry)', 'sel', ['I', 'II', 'III'], 'legacy'],
    ['doj', 'OJ (overjet)', 'text'],
    ['dv', 'V - overbite', 'sel', ['Open bite', 'Severe deep bite', 'Increased', 'Decreased', 'Average']],
    ['dt', 'T', 'sel', ['Crossbite', 'Scissor bite', 'Midline', 'Unilateral', 'Bilateral']],
    ['dcru', 'Jaws crowding - upper', 'sel', ['Mild up to 4mm', 'Moderate up to 9mm', 'Severe more than 9mm']],
    ['dcrl', 'Jaws crowding - lower', 'sel', ['Mild up to 4mm', 'Moderate up to 9mm', 'Severe more than 9mm']],
    ['dcr', 'Jaws crowding (old entry)', 'sel', ['Mild up to 4mm', 'Moderate up to 9mm', 'Severe more than 9mm'], 'legacy'],
    ['dshu', 'Shape - upper', 'sel', ['Oval', 'Ovoid', 'Square', 'Constricted']],
    ['dshl', 'Shape - lower', 'sel', ['Oval', 'Ovoid', 'Square', 'Constricted']],
    ['dsh', 'Shape (old entry)', 'sel', ['Oval', 'Ovoid', 'Square', 'Constricted'], 'legacy'],
    ['dctur', 'Canine tip - upper right', 'sel', ['Distal tip', 'Mesial tip', 'Normal']],
    ['dctul', 'Canine tip - upper left', 'sel', ['Distal tip', 'Mesial tip', 'Normal']],
    ['dctlr', 'Canine tip - lower right', 'sel', ['Distal tip', 'Mesial tip', 'Normal']],
    ['dctll', 'Canine tip - lower left', 'sel', ['Distal tip', 'Mesial tip', 'Normal']],
    ['dct', 'Canine tip (old entry)', 'sel', ['Distal tip', 'Mesial tip', 'Normal'], 'legacy'],
    ['diotn', 'IOTN - DHC grade', 'sel', ['1 - Extremely minor malocclusion', '2a - overjet >3.5 to 6mm, competent lips', '2b - reverse overjet 0 to 1mm', '2c - crossbite, 1mm or less discrepancy', '2d - contact point displacement >1 to 2mm', '2e - open bite >1 to 2mm', '2f - overbite 3.5mm or more, no gingival contact', '2g - pre/post-normal occlusion, no other anomaly', '3a - overjet >3.5 to 6mm, incompetent lips', '3b - reverse overjet >1 to 3.5mm', '3c - crossbite >1 to 2mm discrepancy', '3d - contact point displacement >2 to 4mm', '3e - open bite >2 to 4mm', '3f - deep overbite on gingiva/palate, no trauma', '4h - less extensive hypodontia', '4a - overjet >6 to 9mm', '4b - reverse overjet >3.5mm, no masticatory/speech problem', '4m - reverse overjet >1 to 3.5mm with masticatory/speech problem', '4c - crossbite >2mm discrepancy', '4l - posterior lingual crossbite, no occlusal contact', '4d - contact point displacement >4mm', '4e - open bite >4mm', '4f - complete overbite with gingival/palatal trauma', '4t - partially erupted, tipped/impacted teeth', '4x - supernumerary teeth', '5i - impeded eruption of teeth', '5h - extensive hypodontia', '5a - overjet greater than 9mm', '5m - reverse overjet >3.5mm with masticatory/speech difficulty', '5p - cleft lip/palate or craniofacial anomaly', '5s - submerged deciduous teeth']],
    ['diotnac', 'IOTN - AC (aesthetic)', 'sel', ['AC 1', 'AC 2', 'AC 3', 'AC 4', 'AC 5', 'AC 6', 'AC 7', 'AC 8', 'AC 9', 'AC 10']],
    ['dmidu', 'Midline - upper (side)', 'sel', ['On', 'Right', 'Left']],
    ['dmidumm', 'Midline - upper (mm)', 'text'],
    ['dmidl', 'Midline - lower (side)', 'sel', ['On', 'Right', 'Left']],
    ['dmidlmm', 'Midline - lower (mm)', 'text'],
    ['dspeeur', 'Curve of Spee - upper right', 'sel', ['Flat - Normal', 'Reverse - Open', 'Accented - Deep bite']],
    ['dspeeul', 'Curve of Spee - upper left', 'sel', ['Flat - Normal', 'Reverse - Open', 'Accented - Deep bite']],
    ['dspeelr', 'Curve of Spee - lower right', 'sel', ['Flat - Normal', 'Reverse - Open', 'Accented - Deep bite']],
    ['dspeell', 'Curve of Spee - lower left', 'sel', ['Flat - Normal', 'Reverse - Open', 'Accented - Deep bite']],
    ['dspee', 'Curve of Spee (old entry)', 'sel', ['Flat - Normal', 'Reverse - Open', 'Accented - Deep bite'], 'legacy'],
    ['dn', 'Notes', 'area'],
    ['h', 'ST (soft tissue)'],
    ['stcomp', 'Lips competence', 'sel', ['Competent', 'Incompetent']],
    ['stel', 'E Ricketts line', 'sel', ['Protruded', 'Retruded', 'Average']],
    ['stul', 'Upper lip (-2 to -4)', 'text'],
    ['stll', 'Lower lip (0 to -2)', 'text'],
    ['stfold', 'Nasolabial fold', 'sel', ['Increased', 'Decreased']],
    ['stnla', 'Nasolabial angle (90 - 110)', 'text'],
    ['stprof', 'Profile', 'sel', ['Convex II', 'Concave III', 'Straight I']],
    ['stsym', 'Smile symmetric', 'sel', ['Symmetrical', 'Asymmetric']],
    ['stside', 'If asymmetric - which side', 'text'],
    ['stgum', 'Smile', 'sel', ['Gummy', 'Normal']],
    ['starc', 'Smile arc', 'sel', ['Flat', 'Reverse', 'Parallel']],
    ['stcorr', 'Smile width corridors', 'sel', ['Increased', 'Decreased', 'Average']],
    ['stn', 'Notes', 'area'],
    ['h', 'TMJ'],
    ['tmj', 'TMJ', 'sel', ['Normal', 'Clicking', 'Pain', 'Limited opening', 'Deviation']],
    ['tmjn', 'Notes', 'area'],
    ['h', 'Pathology'],
    ['pcaries', 'Caries (which tooth)', 'text'],
    ['poral', 'Oral hygiene', 'sel', ['Fair', 'Accepted', 'Excellent']],
    ['pn', 'Notes', 'area']
  ];
  function tabProblems(p) {
    var probs = (p.problems || []).slice();
    var structured = recView(PROBLEM, p.prob, 'No problem list yet. Tap "Edit problem list".', 'edit-prob', 'Edit problem list', p.id);
    var add = '<section class="card"><div class="card-head"><h2>' + t('Other problems') + '</h2></div>' +
      '<div class="field"><select id="prob-cat">' + PROBLEM_CATS.map(function (c) { return '<option value="' + esc(c) + '">' + esc(t(c)) + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><input id="prob-text" placeholder="' + esc(t('Describe the problem\u2026')) + '" autocomplete="off"></div>' +
      '<button class="btn primary" data-act="prob-add" data-id="' + p.id + '">' + t('Add problem') + '</button></section>';
    if (!probs.length) return structured + add + '<section class="card"><p class="empty">' + t('No other problems recorded.') + '</p></section>';
    var out = '';
    function block(c) {
      var items = probs.map(function (x, i) { return [x, i]; }).filter(function (xi) { return xi[0] && xi[0].cat === c; });
      if (!items.length) return '';
      return '<section class="card"><div class="card-head"><h2>' + esc(t(c)) + ' (' + items.length + ')</h2></div><ul class="list">' + items.map(function (xi) {
        return '<li class="row"><div class="row-main"><div class="row-title">' + esc(xi[0].text) + '</div>' +
          '<div class="row-sub">' + fmtLong(xi[0].date || '') + '</div></div>' +
          '<button class="mini danger" data-act="prob-del" data-id="' + p.id + '" data-i="' + xi[1] + '">' + t('Delete') + '</button></li>';
      }).join('') + '</ul></section>';
    }
    PROBLEM_CATS.forEach(function (c) { out += block(c); });
    /* anything saved under an older category name still shows, so nothing disappears */
    var seen = {};
    probs.forEach(function (x) {
      var c = x && x.cat ? x.cat : '';
      if (!c || PROBLEM_CATS.indexOf(c) >= 0 || seen[c]) return;
      seen[c] = 1;
      out += block(c);
    });
    return structured + add + out;
  }

  /* generic record (exam / ceph): arr entries [key,label,type,opts] like PLAN */
  function recForm(arr, rec, pfx, saveAct, pid) {
    rec = rec || {};
    var html = '';
    arr.forEach(function (f) {
      if (f[0] === 'h') { html += '<h3 class="plan-h">' + t(f[1]) + '</h3>'; return; }
      if (f[4] === 'legacy') return;
      var id = pfx + f[0], v = rec[f[0]] || '';
      var label = t(f[1]) + (f[3] && f[2] === 'norm' ? ' (' + esc(f[3]) + ')' : '');
      if (f[2] === 'sel') {
        html += '<div class="field"><label>' + label + '</label><select id="' + id + '"><option value="">—</option>' + (v && f[3].indexOf(v) < 0 ? '<option selected>' + esc(v) + '</option>' : '') + f[3].map(function (o) { return '<option' + (v === o ? ' selected' : '') + '>' + esc(o) + '</option>'; }).join('') + '</select></div>';
      } else if (f[2] === 'area') {
        html += '<div class="field"><label>' + label + '</label><textarea id="' + id + '" rows="2">' + esc(v) + '</textarea></div>';
      } else {
        html += '<div class="field"><label>' + label + '</label><input id="' + id + '" value="' + esc(v) + '" autocomplete="off"></div>';
      }
    });
    return html + '<div class="sheet-actions"><button class="btn primary" data-act="' + saveAct + '" data-id="' + pid + '">' + t('Save') + '</button><button class="btn" data-act="close-sheet">' + t('Cancel') + '</button></div>';
  }
  function recView(arr, rec, emptyMsg, editAct, editLabel, pid) {
    rec = rec || {};
    var any = false, out = '';
    arr.forEach(function (f) {
      if (f[0] === 'h') { out += '<div class="dl-h">' + t(f[1]) + '</div>'; return; }
      if (f[4] === 'legacy' && !rec[f[0]]) return;
      if (rec[f[0]]) any = true;
      var label = t(f[1]) + (f[3] && f[2] === 'norm' ? ' (' + esc(f[3]) + ')' : '');
      out += '<div><dt>' + label + '</dt><dd>' + (esc(rec[f[0]]) || '—') + '</dd></div>';
    });
    return '<section class="card">' + (any ? '' : '<p class="empty">' + t(emptyMsg) + '</p>') +
      '<dl class="dl">' + out + '</dl><div class="visit-actions"><button class="mini" data-act="' + editAct + '" data-id="' + pid + '">' + t(editLabel) + '</button></div></section>';
  }
  function recSave(arr, prop, pfx, pid, done) {
    var p = patientById(pid); if (!p) return;
    var obj = Object.assign({}, p), rec = {};
    arr.forEach(function (f) { if (f[0] === 'h') return; if (f[4] === 'legacy') { var lv = p[prop] && p[prop][f[0]]; if (lv) rec[f[0]] = lv; return; } var el = document.getElementById(pfx + f[0]); if (el && el.value.trim()) rec[f[0]] = el.value.trim(); });
    obj[prop] = rec; obj.updatedAt = new Date().toISOString();
    DB.put('patients', obj).then(function () {
      S.patients.forEach(function (x, k) { if (x.id === obj.id) S.patients[k] = obj; });
      closeSheet(); toast(t('Saved')); route();
    });
  }

  var REL3 = ['Class I', 'Class II', 'Class III'];
  var EXAM = [
    ['h', 'Extra-oral examination'],
    ['face', 'Face type', 'sel', ['Mesocephalic', 'Brachycephalic', 'Dolicocephalic']],
    ['sym', 'Symmetry', 'sel', ['Symmetrical', 'Asymmetrical']],
    ['lafh', 'LAFH', 'sel', ['Average', 'Increased', 'Decreased']],
    ['show', 'Incisor show (smiling)', 'sel', ['Average', 'Increased', 'Decreased']],
    ['sarc', 'Smile arc', 'sel', ['Consonant', 'Non consonant', 'Flat', 'Reversed']],
    ['bcor', 'Buccal corridor', 'sel', ['Minimal', 'Average', 'Wide']],
    ['umid', 'Upper midline', 'sel', ['On facial', 'Shifted right', 'Shifted left']],
    ['opln', 'Occlusal plane', 'sel', ['Normal', 'Canted']],
    ['prof', 'Profile', 'sel', ['Straight', 'Convex', 'Concave']],
    ['nose', 'Nose', 'sel', ['Average', 'Upturned', 'Elongated']],
    ['nla', 'Nasolabial angle', 'sel', ['Normal', 'Acute', 'Obtuse']],
    ['mls', 'Mentolabial sulcus', 'sel', ['Normal', 'Acute', 'Obtuse']],
    ['lipc', 'Lip competence', 'sel', ['Competent', 'Incompetent', 'Potentially competent']],
    ['h', 'Intra-oral examination'],
    ['oh', 'Oral hygiene', 'sel', ['Good', 'Fair', 'Poor']],
    ['stc', 'Soft tissue condition', 'text'],
    ['tnum', 'Teeth number', 'text'],
    ['ppt', 'Poor prognosis teeth', 'text'],
    ['incr', 'Incisor relation', 'sel', ['Class I', 'Class II div 1', 'Class II div 2', 'Class III']],
    ['canr', 'Canine relation Rt', 'sel', REL3],
    ['canl', 'Canine relation Lt', 'sel', REL3],
    ['molr', 'Molar relation Rt', 'sel', REL3],
    ['moll', 'Molar relation Lt', 'sel', REL3],
    ['oj', 'Overjet (mm)', 'text'],
    ['spee', 'Curve of Spee', 'sel', ['Flat', 'Normal', 'Reverse', 'Accented']],
    ['midl', 'Midline', 'text'],
    ['xbite', 'Crossbite', 'text'],
    ['fshift', 'Functional shift', 'sel', ['None', 'Yes']],
    ['ob', 'Overbite', 'sel', ['Open bite', 'Severe deep bite', 'Average', 'Increased', 'Decreased']],
    ['tmj', 'TMJ', 'text'],
    ['h', 'Cast analysis'],
    ['afu', 'Arch form upper', 'sel', ['Oval', 'Ovoid', 'Square', 'Constricted']],
    ['afl', 'Arch form lower', 'sel', ['Oval', 'Ovoid', 'Square', 'Constricted']],
    ['cru', 'Crowding / spacing upper', 'sel', ['Mild (< 4 mm)', 'Moderate (4-9 mm)', 'Severe (> 9 mm)', 'Spacing']],
    ['crl', 'Crowding / spacing lower', 'sel', ['Mild (< 4 mm)', 'Moderate (4-9 mm)', 'Severe (> 9 mm)', 'Spacing']],
    ['bolo', 'Bolton overall ratio', 'text'],
    ['bola', 'Bolton anterior ratio', 'text'],
    ['casto', 'Other cast findings', 'area'],
    ['pano', 'Panoramic findings', 'area']
  ];
  var CEPH = [
    ['sna', 'SNA', 'norm', '82 \u00b1 3\u00b0'],
    ['snb', 'SNB', 'norm', '78 \u00b1 3\u00b0'],
    ['anb', 'ANB', 'norm', '3 \u00b1 1\u00b0'],
    ['snmp', 'SN to maxillary plane', 'norm', '8 \u00b1 3\u00b0'],
    ['wits', 'Wits appraisal', 'norm', '0 \u00b1 1'],
    ['uimp', 'Upper incisor to maxillary plane angle', 'norm', '109 \u00b1 6\u00b0'],
    ['limp', 'Lower incisor to mandibular plane angle', 'norm', '93 \u00b1 5\u00b0'],
    ['iia', 'Interincisal angle', 'norm', '125 \u00b1 10\u00b0'],
    ['mmpa', 'Maxillary-mandibular planes angle', 'norm', '27\u00b0 \u00b1 3'],
    ['uafh', 'Upper anterior face height', 'norm', '45 mm'],
    ['lafh', 'Lower anterior face height', 'norm', '56 mm'],
    ['fhr', 'Face height ratio', 'norm', '55%'],
    ['leuc', 'L inc. edge to U inc. root centroid', 'norm', '0-2 mm'],
    ['liapo', 'Lower incisor to APo line', 'norm', '0-2 mm'],
    ['llep', 'Lower lip to Ricketts E-plane', 'norm', '0 \u00b1 2 mm'],
    ['ulep', 'Upper lip to Ricketts E-plane', 'norm', '(-2) \u2013 (-4) mm'],
    ['nla', 'Nasolabial angle', 'norm', '90\u00b0 - 110\u00b0'],
    ['liuc', 'Lower incisor to upper centroid', 'norm', '0 \u00b1 2 mm'],
    ['h', 'Cephalometric interpretation'],
    ['cisk', 'Skeletal class', 'text'],
    ['ciui', 'Upper incisors', 'text'],
    ['cili', 'Lower incisors', 'text'],
    ['civ', 'Vertical pattern', 'text'],
    ['cicvm', 'CVM', 'text'],
    ['cist', 'Soft tissue', 'text']
  ];
  function tabExam(p) { return recView(EXAM, p.exam, 'No examination yet. Tap "Edit exam".', 'edit-exam', 'Edit exam', p.id); }
  function tabCeph(p) { return recView(CEPH, p.ceph, 'No cephalometrics yet. Tap "Edit ceph".', 'edit-ceph', 'Edit ceph', p.id) + aiCephCard(p); }

  /* ============ appointments ============ */
  function viewAppts() {
    var d = S.apptDate;
    var list = apptsOn(d);
    var rows = list.length ? list.map(function (a) {
      var p = patientById(a.patientId) || { name: '—', code: '' };
      return '<li class="row"><div class="row-time">' + fmtTime(a.at.slice(11, 16)) + '</div>' +
        '<a class="row-main" href="#/patient/' + a.patientId + '"><div class="row-title">' + esc(p.name) + '</div>' +
        '<div class="row-sub">' + esc(t(a.status)) + (a.note ? ' · ' + esc(a.note) : '') + '</div></a>' +
        '<div class="row-actions">' +
        '<button class="mini ok" data-act="appt-status" data-id="' + a.id + '" data-status="Attended">' + t('Attended') + '</button>' +
        '<button class="mini no" data-act="appt-status" data-id="' + a.id + '" data-status="No-show">' + t('No-show') + '</button>' +
        '</div></li>';
    }).join('') : '<li class="empty">' + t('No appointments on this day') + '</li>';

    return '' +
      '<header class="topbar"><div><h1>' + t('Appointments') + '</h1><p class="sub">' + fmtLong(d) + '</p></div>' +
      '<button class="fab-sm" data-act="new-appt" aria-label="New appointment">+</button></header>' +
      '<div class="daybar">' +
      '<button class="btn sm" data-act="day" data-d="-1">' + t('Previous day') + '</button>' +
      '<input type="date" id="apptDate" value="' + d + '">' +
      '<button class="btn sm" data-act="day" data-d="1">' + t('Next day') + '</button>' +
      '</div>' +
      '<section class="card"><ul class="list">' + rows + '</ul></section>' +
      '<section class="card"><div class="card-head"><h2>' + t('Export to calendar') + '</h2></div>' +
      '<p class="muted">' + t('Exports upcoming appointments as a file that opens in the iPhone Calendar, with a reminder 30 minutes before each appointment.') + '</p>' +
      '<button class="btn" data-act="ics">' + t('Download calendar file') + '</button></section>';
  }

  /* ============ settings ============ */
  function fillStorageInfo() {
    var elx = $('#storage-info');
    if (!elx) return;
    if (!navigator.storage || !navigator.storage.estimate) { elx.textContent = ''; return; }
    navigator.storage.estimate().then(function (e) {
      var mb = function (b) { return (b / 1048576).toFixed(1); };
      elx.textContent = t('Used: ') + mb(e.usage || 0) + t(' MB of ') + mb(e.quota || 0) + t(' MB available.');
    }).catch(function () { elx.textContent = ''; });
  }

  function viewSettings() {
    return '' +
      '<header class="topbar"><div><h1>' + t('Settings') + '</h1></div></header>' +
      '<section class="card">' +
      '<div class="two">' +
      '<div class="field"><label>' + t('Language') + '</label><select id="set-lang">' + [['en', 'English'], ['ar', 'العربية']].map(function (o) { return '<option value="' + o[0] + '"' + ((S.settings.lang || 'en') === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label>' + t('Theme') + '</label><select id="set-theme">' + [['light', t('Light')], ['dark', t('Dark')]].map(function (o) { return '<option value="' + o[0] + '"' + ((S.settings.theme || 'light') === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></div>' +
      '</div>' +
      '<div class="field"><label>' + t('Clinic name') + '</label><input id="set-clinic" value="' + esc(S.settings.clinic) + '"></div>' +
      '<div class="field"><label>' + t('Doctor name') + '</label><input id="set-doctor" value="' + esc(S.settings.doctor) + '"></div>' +
      '<div class="field"><label>' + t('Follow-up interval (days)') + '</label><input id="set-interval" type="number" inputmode="numeric" value="' + esc(S.settings.interval) + '"></div>' +
      '<div class="field"><label>' + t('Default appointment time') + '</label><input id="set-apptTime" type="time" value="' + esc(S.settings.apptTime) + '"></div>' +
      '<button class="btn primary" data-act="save-settings">' + t('Save') + '</button>' +
      '</section>' +
      '<section class="card">' +
      '<div class="card-head"><h2>' + t('Backup') + '</h2></div>' +
      '<p class="muted">' + t('All data is stored on this phone only. Make a backup regularly and save it to iCloud or your computer.') + '</p>' +
      '<p class="muted">' + t('Restoring checks the whole file first. If anything is wrong with it, nothing on this phone changes.') + '</p>' +
      '<div class="quick"><button class="btn" data-act="backup">' + t('Download backup') + '</button>' +
      '<label class="btn">' + t('Restore from backup') + '<input id="restore" type="file" hidden></label></div>' +
      '<p class="muted" id="storage-info">' + t('Calculating…') + '</p>' +
      '</section>' +
      '<section class="card">' +
      '<div class="card-head"><h2>' + t('On iPhone') + '</h2></div>' +
      '<ol class="steps"><li>Open the link in Safari</li><li>Tap the Share button (the square with an arrow)</li><li>Choose "Add to Home Screen"</li></ol>' +
      '<p class="muted">' + t('After that, open the app only from the Home Screen icon. If you open the same link in Safari you will see an empty copy, because iPhone keeps the data of each separately. If you entered data in Safari, make a backup and restore it inside the app.') + '</p>' +
      '</section>' +
      aiSettingsCard() +
      '<section class="card"><div class="card-head"><h2>' + t('About') + '</h2></div>' +
      '<p class="muted">' + t('Ortho File, version 1.7. Patient data is stored on this device only.') + '</p></section>';
  }

  /* ============ sheets (forms) ============ */
  function openSheet(title, html) {
    closeSheet();
    var wrap = document.createElement('div');
    wrap.className = 'sheet-wrap';
    wrap.innerHTML = '<div class="sheet-backdrop" data-act="close-sheet"></div>' +
      '<div class="sheet" role="dialog" aria-modal="true"><div class="sheet-head"><h2>' + esc(title) + '</h2>' +
      '<button class="icon-btn" data-act="close-sheet" aria-label="Close">✕</button></div>' +
      '<div class="sheet-body">' + html + '</div></div>';
    document.body.appendChild(wrap);
    document.body.classList.add('locked');
  }
  function closeSheet() {
    var w = $('.sheet-wrap');
    if (w) w.remove();
    document.body.classList.remove('locked');
  }

  var WIRES = (function () {
    var w = [''];
    function add(prefix, sizes, suffix) { sizes.forEach(function (z) { w.push(prefix + z + (suffix ? ' ' + suffix : '')); }); }
    var round = ['0.012', '0.014', '0.016', '0.018', '0.020'];
    var rect = ['0.016×0.016', '0.016×0.022', '0.017×0.025', '0.018×0.025', '0.019×0.025', '0.021×0.025'];
    var rect22 = ['0.016×0.022', '0.017×0.022', '0.018×0.022', '0.019×0.022', '0.021×0.025'];
    add('', round, 'NiTi'); add('', rect, 'NiTi');
    add('', round, 'Heat-activated NiTi'); add('', rect, 'Heat-activated NiTi');
    add('', ['0.014', '0.016', '0.018'], 'Copper NiTi 35°C'); add('', ['0.016×0.022', '0.017×0.025', '0.019×0.025'], 'Copper NiTi 35°C');
    add('', ['0.016', '0.018', '0.020'], 'Australian'); 
    add('', ['0.008', '0.010', '0.012', '0.014', '0.016', '0.018', '0.020'], 'SS');
    add('', ['0.016×0.016', '0.016×0.022', '0.017×0.025', '0.018×0.025', '0.019×0.025', '0.021×0.025'], 'SS');
    add('', ['0.015', '0.0175'], 'Braided SS'); add('', ['0.016×0.022', '0.017×0.025', '0.019×0.025'], 'Braided SS');
    add('', ['0.016×0.016', '0.017×0.025', '0.019×0.025', '0.021×0.025'], 'TMA / Beta-titanium');
    add('', ['0.016', '0.018', '0.016×0.022', '0.017×0.025', '0.019×0.025'], 'Elgiloy');
    add('', ['0.016×0.022', '0.017×0.025', '0.019×0.025'], 'Reverse curve NiTi');
    add('', ['0.016×0.022', '0.017×0.025', '0.019×0.025'], 'Reverse curve SS');
    w.push('Closing coil spring', 'Open coil spring', 'NiTi closing coil 9 mm', 'NiTi closing coil 12 mm', 'Power chain', 'Ligature wire 0.009', 'Ligature wire 0.010', 'Ligature wire 0.012', 'Lacebacks', 'Burstone arch', 'Utility arch', 'Retainer wire 0.0175 braided', 'Retainer wire 0.030 SS', '—');
    return w;
  })();
  var FUNCTIONAL = ['None', 'Twin block', 'Herbst appliance', 'Bionator', 'Frankel', 'Activator', 'Forsus', 'MARA', 'Jasper jumper', 'Sabbagh Universal Spring (SUS)', 'AdvanSync', 'Xbow', 'Dynamax', 'Bimler', 'Klammt', 'Headgear', 'Face mask (reverse pull)', 'Other'];
  var BRACKETS = ['Metal MBT 0.022', 'Metal MBT 0.018', 'Metal Roth 0.022', 'Metal Roth 0.018', 'Metal Damon / self-ligating', 'Ceramic 0.022', 'Ceramic self-ligating', 'Sapphire', 'Lingual', 'Plastic', 'Metal Edgewise 0.022', 'None'];
  var BR_COMPANY = ['3M Unitek', 'Ormco', 'Dentsply Sirona (GAC)', 'American Orthodontics', 'Dentaurum', 'Forestadent', 'Leone', 'TP Orthodontics', 'Rocky Mountain Orthodontics', 'G&H Orthodontics', 'Ortho Organizers', 'Orthotechnology', 'ODP', 'Morelli', 'Aditek', 'Strite', 'Hubit', 'Protect', 'Denrotary', 'Other'];
  var BR_BRAND = ['Victory Series (3M)', 'Clarity Advanced (3M)', 'Clarity SL (3M)', 'Clarity Ultra (3M)', 'SmartClip (3M)', 'APC Flash-Free (3M)', 'Damon Q2 (Ormco)', 'Damon Clear (Ormco)', 'Damon Ultima (Ormco)', 'Mini Diamond (Ormco)', 'Mini Master (American Orthodontics)', 'Radiance (American Orthodontics)', 'Empower (American Orthodontics)', 'Ovation (GAC)', 'In-Ovation R (GAC)', 'In-Ovation C (GAC)', 'Mystique (GAC)', 'Discovery (Dentaurum)', 'Discovery SL (Dentaurum)', 'Equilibrium 2 (Dentaurum)', 'Quick (Forestadent)', 'Mini Sprint (Forestadent)', 'Gemini (3M)', 'Vision LP (American Orthodontics)', 'Inspire Ice (Ormco)', 'Opal (Ultradent)', 'Carriere SLX (Henry Schein)', 'Synergy (RMO)', 'Master Series (American Orthodontics)', 'Incognito (lingual)', 'Harmony (lingual)', 'Generic / unbranded'];
  var BR_TYPE = ['Metal conventional', 'Metal self-ligating passive', 'Metal self-ligating active', 'Ceramic conventional', 'Ceramic self-ligating', 'Sapphire', 'Composite / plastic', 'Lingual', 'Mini metal', 'Metal with ceramic insert'];
  var ANCHORAGE = ['Minimum', 'Moderate', 'Maximum', 'Absolute (mini-screws)', 'Headgear', 'Transpalatal arch', 'Lingual arch', 'Nance button', 'Class II elastics', 'Class III elastics', 'Reciprocal'];
  var EXTRACTION = ['Non-extraction', 'Upper 4s only', 'Upper and lower 4s', 'Upper 5s and lower 5s', 'Upper 4s, lower 5s', 'Lower incisor extraction', 'Upper 6s', 'Lower 6s', 'Third molars', 'Asymmetric extraction', 'Not decided yet'];
  var PROCS = ['Wire change', 'Ligation', 'Deligation', 'Bracket bonding upper', 'Bracket bonding lower', 'Bands', 'Mini-screw', 'Elastics', 'Appliance placement', 'Appliance removal', 'Retainer', 'X-ray', 'Impression', 'Scaling'];
  var APPLIANCES = ['Rapid palatal expander (RPE)', 'Hyrax expander', 'Haas expander', 'MARPE (miniscrew-assisted RPE)', 'Quad helix', 'Transpalatal arch (TPA)', 'Nance appliance', 'Lingual holding arch', 'Herbst appliance', 'Twin block', 'Bionator', 'Frankel appliance', 'Activator', 'Forsus', 'MARA', 'Carriere appliance', 'Pendulum appliance', 'Distal jet', 'Headgear', 'Face mask (reverse pull)', 'Lip bumper', 'Tongue crib / habit breaker', 'Space maintainer', 'Clear aligners', 'Retainer (fixed)', 'Retainer (removable)', 'Other'];
  var HYGIENE = ['Good', 'Fair', 'Poor'];
  var PUNCTUAL = ['On time', 'Late'];

  function wireOptions(val) {
    var groups = {}, order = [];
    WIRES.filter(Boolean).forEach(function (w) {
      var g = /^[0-9]/.test(w) ? w.replace(/^\S+\s*/, '') : 'Springs, chains and auxiliaries';
      if (!groups[g]) { groups[g] = []; order.push(g); }
      groups[g].push(w);
    });
    var h = '<option value="">' + t('— Choose wire —') + '</option>';
    if (val && WIRES.indexOf(val) < 0) h += '<option value="' + esc(val) + '" selected>' + esc(val) + '</option>';
    order.forEach(function (g) {
      h += '<optgroup label="' + esc(g) + '">' + groups[g].map(function (w) { return '<option value="' + esc(w) + '"' + (w === val ? ' selected' : '') + '>' + esc(w) + '</option>'; }).join('') + '</optgroup>';
    });
    return h;
  }
  function wireField(id, label, val) {
    return '<div class="field"><label>' + label + '</label>' +
      '<select id="' + id + '" class="ltr" dir="ltr">' + wireOptions(val) + '</select></div>';
  }
  var QUADS = [['UR', 'Upper Right', 1], ['UL', 'Upper Left', 2], ['LL', 'Lower Left', 3], ['LR', 'Lower Right', 4]];
  var TNAMES = ['', 'Central incisor', 'Lateral incisor', 'Canine', '1st premolar', '2nd premolar', '1st molar', '2nd molar', '3rd molar (wisdom)'];
  var ANCH_SIDE = ['Minimum (reinforce)', 'Moderate', 'Maximum', 'Absolute (mini-screw)', 'Transpalatal arch', 'Nance button', 'Lingual arch', 'Headgear', 'Class II elastics', 'Class III elastics'];
  function teethPicker(id, val) {
    var set = {}; String(val || '').split(',').forEach(function (x) { if (x) set[x] = 1; });
    var h = '<input type="hidden" id="' + id + '" value="' + esc(val || '') + '"><div class="teeth">';
    QUADS.forEach(function (q) {
      var nums = [1, 2, 3, 4, 5, 6, 7, 8]; if (q[0] === 'UR' || q[0] === 'LR') nums.reverse();
      h += '<div class="quad"><div class="quad-h">' + t(q[1]) + ' (' + q[0] + ')</div><div class="chips wrap">' + nums.map(function (n) {
        var code = q[2] * 10 + n;
        return '<button type="button" class="chip tooth' + (set[code] ? ' on' : '') + '" data-act="tooth" data-v="' + code + '" data-for="' + id + '"><b>' + code + '</b> ' + t(TNAMES[n]) + '</button>';
      }).join('') + '</div></div>';
    });
    return h + '</div>';
  }
  function teethText(val) {
    var codes = String(val || '').split(',').filter(Boolean), out = [];
    QUADS.forEach(function (q) {
      var l = codes.filter(function (c) { return Math.floor(c / 10) === q[2]; }).sort().map(function (c) { return c + ' ' + t(TNAMES[c % 10]); });
      if (l.length) out.push(t(q[1]) + ': ' + l.join(', '));
    });
    return out.join('\n');
  }
  function seqPicker(id, val) {
    var items = String(val || '').split(' → ').filter(Boolean);
    return '<input type="hidden" id="' + id + '" value="' + esc(val || '') + '"><div class="seq" data-for="' + id + '">' + seqChips(items) + '</div>' +
      '<div class="seq-add"><select id="' + id + '-sel" class="ltr" dir="ltr">' + wireOptions('') + '</select><button type="button" class="mini" data-act="seq-add" data-for="' + id + '">' + t('Add') + '</button></div>';
  }
  function seqChips(items) {
    return items.map(function (w, i) { return '<button type="button" class="chip on" data-act="seq-del" data-v="' + i + '">' + (i + 1) + '. ' + esc(w) + ' ✕</button>'; }).join('') || '<span class="muted">' + t('No wires added yet') + '</span>';
  }

  var PLAN = [
    ['h', 'Objectives'],
    ['goals', 'Treatment objectives', 'area', 'e.g. Align, level, correct Class II, close spaces'],
    ['dur', 'Estimated duration (months)', 'num'],
    ['ptype', 'Plan type', 'sel', ['Growth modification', 'Extraction', 'Non-extraction', 'Orthognathic surgery']],
    ['h', 'Extraction'],
    ['ext', 'Extraction', 'yn'],
    ['extteeth', 'Teeth to extract (tap to select)', 'teeth'],
    ['extpat', 'Extraction pattern / notes', 'dl', EXTRACTION],
    ['h', 'IPR'],
    ['ipr', 'IPR', 'yn'],
    ['iprd', 'IPR details', 'area', 'e.g. Lower 3-3, 0.3 mm per contact'],
    ['h', 'Anchorage'],
    ['anch', 'Overall anchorage', 'dl', ANCHORAGE],
    ['aUR', 'Anchorage: Upper Right', 'sel', ANCH_SIDE],
    ['aUL', 'Anchorage: Upper Left', 'sel', ANCH_SIDE],
    ['aLR', 'Anchorage: Lower Right', 'sel', ANCH_SIDE],
    ['aLL', 'Anchorage: Lower Left', 'sel', ANCH_SIDE],
    ['ms', 'Mini-screws', 'yn'],
    ['msd', 'Mini-screw sites / details', 'text'],
    ['h', 'Appliance'],
    ['bco', 'Bracket company', 'dl', BR_COMPANY],
    ['bbr', 'Bracket brand / system', 'dl', BR_BRAND],
    ['bty', 'Bracket type', 'dl', BR_TYPE],
    ['bsl', 'Slot size', 'dl', ['0.018', '0.022']],
    ['bpr', 'Prescription', 'dl', ['MBT', 'Roth', 'Andrews', 'Alexander', 'Ricketts', 'Standard Edgewise', 'Damon', 'Custom / digital']],
    ['fun', 'Functional appliance', 'sel', FUNCTIONAL],
    ['appx', 'Other appliances (type, if any)', 'dl', APPLIANCES],
    ['bup', 'Upper bonding (teeth, direct/indirect, adhesive)', 'dl', BRACKETS],
    ['blo', 'Lower bonding (teeth, direct/indirect, adhesive)', 'dl', BRACKETS],
    ['blvl', 'Bracket level', 'text'],
    ['mod', 'Modification', 'text'],
    ['sequ', 'Upper wire sequence (pick wires in order)', 'seq'],
    ['seql', 'Lower wire sequence (pick wires in order)', 'seq'],
    ['seq', 'Wire sequence notes', 'area', ''],
    ['h', 'Mechanics'],
    ['exp', 'Expansion', 'dl', ['None', 'RPE', 'Quad helix', 'Slow expansion', 'MARPE', 'Arch wire expansion']],
    ['dist', 'Distalization / molar correction', 'dl', ['None', 'Distal jet', 'Headgear', 'Mini-screw supported', 'Class II elastics', 'Pendulum']],
    ['clos', 'Space closure', 'dl', ['None', 'Sliding mechanics', 'Loop mechanics', 'En masse retraction', 'Two-step retraction']],
    ['ela', 'Elastics', 'text'],
    ['aux', 'Other auxiliaries', 'text'],
    ['tseq', 'Treatment sequence', 'area'],
    ['h', 'Finishing and retention'],
    ['ret', 'Retention plan', 'dl', ['Fixed lower retainer', 'Fixed upper and lower retainers', 'Essix upper and lower', 'Hawley', 'Essix + fixed lower', 'Not decided yet']],
    ['pn', 'Other plan notes', 'area']
  ];
  function planForm(p) {
    var pl = p.plan || {}, lists = '', html = '';
    PLAN.forEach(function (f, i) {
      if (f[0] === 'h') { html += '<h3 class="plan-h">' + t(f[1]) + '</h3>'; return; }
      if (f[4] === 'legacy') return;
      var id = 'pl-' + f[0], v = pl[f[0]] || '';
      if (f[2] === 'yn') {
        html += '<div class="field"><label>' + t(f[1]) + '</label><select id="' + id + '">' + ['', 'Yes', 'No', 'Not decided'].map(function (o) { return '<option value="' + o + '"' + (v === o ? ' selected' : '') + '>' + (o ? t(o) : '—') + '</option>'; }).join('') + '</select></div>';
      } else if (f[2] === 'dl') {
        lists += dlOptions('pll-' + f[0], f[3]);
        html += dlField(id, t(f[1]), v, 'pll-' + f[0], '');
      } else if (f[2] === 'teeth') {
        html += '<div class="field"><label>' + t(f[1]) + '</label>' + teethPicker(id, v) + '</div>';
      } else if (f[2] === 'seq') {
        html += '<div class="field"><label>' + t(f[1]) + '</label>' + seqPicker(id, v) + '</div>';
      } else if (f[2] === 'sel') {
        html += '<div class="field"><label>' + t(f[1]) + '</label><select id="' + id + '"><option value="">—</option>' + (v && f[3].indexOf(v) < 0 ? '<option selected>' + esc(v) + '</option>' : '') + f[3].map(function (o) { return '<option' + (v === o ? ' selected' : '') + '>' + esc(o) + '</option>'; }).join('') + '</select></div>';
      } else if (f[2] === 'area') {
        html += '<div class="field"><label>' + t(f[1]) + '</label><textarea id="' + id + '" rows="2" placeholder="' + esc(f[3] || '') + '">' + esc(v) + '</textarea></div>';
      } else if (f[2] === 'num') {
        html += '<div class="field"><label>' + t(f[1]) + '</label><input id="' + id + '" type="number" inputmode="numeric" value="' + esc(v) + '"></div>';
      } else {
        html += '<div class="field"><label>' + t(f[1]) + '</label><input id="' + id + '" value="' + esc(v) + '" autocomplete="off"></div>';
      }
    });
    return lists + html + '<div class="sheet-actions"><button class="btn primary" data-act="save-plan" data-id="' + p.id + '">' + t('Save') + '</button><button class="btn" data-act="close-sheet">' + t('Cancel') + '</button></div>';
  }
  /* TTT - treatment plan options exactly as written on the AOA summary sheet (page 3) */
  var TTT = [
    ['h', 'Camouflage'],
    ['cam1', 'Class I', 'sel', ['Extraction Upper + Lower', 'Non-Extraction upper and lower']],
    ['cam2', 'Class II', 'sel', ['Non-Extraction', 'Extraction Upper Only', 'Extraction Upper and Lower if sever crowding']],
    ['cam3', 'Class III', 'sel', ['Non-Extraction', 'Extraction Lower Only', 'Extraction Upper and Lower if crowding']],
    ['h', 'Orthognathic Surgery'],
    ['osa2', 'A.P - Class II', 'sel', ['Non-Extraction', 'Extraction Lower only', 'Extraction U & L', 'Class III Elastic']],
    ['osa3', 'A.P - Class III', 'sel', ['Non-Extraction', 'Extraction Upper only', 'Extraction U & L', 'Class II Elastic']],
    ['osv', 'Vertical', 'sel', ['Gummy Smile - All Maxillary impaction', 'Deep Bite - 3 Point landing & Vertical elastics in first week after Surgery', 'Open Bite - Posterior Max impaction']],
    ['ost', 'Transverse', 'sel', ['Max Widening (SARPE)', 'Max Asymmetry (Coextraction Hemifacial Microsomia)']],
    ['h', 'Anchorage and mechanics'],
    ['anch', 'Anchorage', 'sel', ['Mild', 'Moderate', 'Max']],
    ['mech', 'Mechanics', 'area'],
    ['h', 'Retention'],
    ['ret', 'Retention', 'sel', ['Fixed', 'Removable']],
    ['retr', 'Removable type', 'sel', ['Vaccum or modified vaccum with palatal wires', 'Hawley (growing patient with anterior or deep bite who requires vertical settling, constricted maxilla)']],
    ['tttn', 'Notes', 'area']
  ];
  function tabPlan(p) {
    var pl = p.plan || {}, any = false, out = '';
    PLAN.forEach(function (f) {
      if (f[0] === 'h') { out += '<div class="dl-h">' + t(f[1]) + '</div>'; return; }
      if (f[4] === 'legacy' && !rec[f[0]]) return;
      if (pl[f[0]]) any = true;
      var shown = f[2] === 'teeth' ? teethText(pl[f[0]]) : f[2] === 'seq' ? String(pl[f[0]] || '').split(' → ').filter(Boolean).map(function (w, i) { return (i + 1) + '. ' + w; }).join('\n') : pl[f[0]];
      out += '<div><dt>' + t(f[1]) + '</dt><dd>' + (esc(f[2] === 'teeth' || f[2] === 'seq' ? shown : t(String(shown || ''))) || '—') + '</dd></div>';
    });
    var tttCard = recView(TTT, p.ttt, 'No TTT yet. Tap "Edit TTT".', 'edit-ttt', 'Edit TTT', p.id);
    return tttCard + '<section class="card">' + (any ? '' : '<p class="empty">' + t('No treatment plan yet. Tap "Edit plan".') + '</p>') +
      '<dl class="dl">' + out + '</dl><div class="visit-actions"><button class="mini" data-act="edit-plan" data-id="' + p.id + '">' + t('Edit plan') + '</button></div></section>';
  }
  function savePlan(id) {
    var p = patientById(id); if (!p) return;
    var obj = Object.assign({}, p), pl = {};
    PLAN.forEach(function (f) { if (f[0] === 'h') return; var el = document.getElementById('pl-' + f[0]); if (el && el.value.trim()) pl[f[0]] = el.value.trim(); });
    obj.plan = pl; obj.updatedAt = new Date().toISOString();
    DB.put('patients', obj).then(function () {
      S.patients.forEach(function (x, k) { if (x.id === obj.id) S.patients[k] = obj; });
      closeSheet(); toast(t('Plan saved')); route();
    });
  }
  function dlField(id, label, val, list, ph) {
    return '<div class="field"><label>' + label + '</label><input id="' + id + '" list="' + list + '" value="' + esc(val || '') + '" placeholder="' + (ph || '') + '" autocomplete="off"></div>';
  }
  function dlOptions(id, arr) {
    return '<datalist id="' + id + '">' + arr.map(function (w) { return '<option value="' + esc(w) + '">'; }).join('') + '</datalist>';
  }

  function patientForm(p) {
    p = p || {};
    window.pendingAvatar = undefined;
    var html = '' +
      '<div class="av-pick"><div id="av-prev">' + avatarHTML(p, 'lg') + '</div><div class="av-btns">' +
      '<button type="button" class="mini" data-act="pick-avatar">' + t('Choose photo') + '</button>' +
      '<button type="button" class="mini" data-act="clear-avatar">' + t('Remove photo') + '</button></div></div>' +
      '<datalist id="wirelist">' + WIRES.filter(Boolean).map(function (w) { return '<option value="' + esc(w) + '">'; }).join('') + '</datalist>' +
      '<div class="field"><label>' + t('Name *') + '</label><input id="f-name" value="' + esc(p.name) + '" autocomplete="off"></div>' +
      '<div class="two">' +
      '<div class="field"><label>' + t('Code') + '</label><input id="f-code" value="' + esc(p.code) + '"></div>' +
      '<div class="field"><label>' + t('Phone') + '</label><input id="f-phone" type="tel" inputmode="tel" value="' + esc(p.phone) + '"></div>' +
      '</div>' +
      '<div class="two">' +
      '<div class="field"><label>' + t('Sex') + '</label><select id="f-sex"><option></option><option value="Female"' + (p.sex === 'Female' ? ' selected' : '') + '>' + t('Female') + '</option><option value="Male"' + (p.sex === 'Male' ? ' selected' : '') + '>' + t('Male') + '</option></select></div>' +
      '<div class="field"><label>' + t('Date of birth') + '</label><input id="f-birth" type="date" value="' + esc(p.birth) + '"></div>' +
      '</div>' +
      '<div class="two">' +
      '<div class="field"><label>' + t('Treatment start') + '</label><input id="f-start" type="date" value="' + esc(p.start || todayISO()) + '"></div>' +
      '<div class="field"><label>' + t('Appliance type') + '</label><select id="f-type">' + ['Fixed', 'Removable', 'Clear aligners', 'Other'].map(function (ty) { return '<option value="' + ty + '"' + (p.type === ty ? ' selected' : '') + '>' + t(ty) + '</option>'; }).join('') + '</select></div>' +
      '</div>' +
      '<div class="two">' +
      '<div class="field"><label>' + t('Status') + '</label><select id="f-status">' + ['Active', 'Follow-up', 'Completed'].map(function (st) { return '<option value="' + st + '"' + ((p.status || 'Active') === st ? ' selected' : '') + '>' + t(st) + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label>' + t('Follow-up interval (days)') + '</label><input id="f-interval" type="number" inputmode="numeric" value="' + esc(p.interval || S.settings.interval) + '"></div>' +
      '</div>' +
      dlOptions('funclist', FUNCTIONAL) +
      '<div class="field"><label>' + t('Functional appliance') + '</label><input id="f-functional" list="funclist" value="' + esc(p.functional) + '" autocomplete="off"></div>' +
      '<div class="field"><label>' + t('Chief complaint') + '</label><textarea id="f-cc" rows="2">' + esc(p.cc) + '</textarea></div>' +
      '<div class="two">' +
      '<div class="field"><label>' + t('IOTN') + '</label><input id="f-iotn" value="' + esc(p.iotn) + '" autocomplete="off"></div>' +
      '<div class="field"><label>' + t('End date') + '</label><input id="f-end" type="date" value="' + esc(p.end) + '"></div>' +
      '</div>' +
      '<div class="field"><label>' + t('Diagnosis') + '</label><textarea id="f-dx" rows="2">' + esc(p.dx) + '</textarea></div>' +
      '<div class="field"><label>' + t('Case summary') + '</label><textarea id="f-summary" rows="2">' + esc(p.summary) + '</textarea></div>' +
      '<div class="field"><label>' + t('Medical history / allergies') + '</label><textarea id="f-history" rows="2">' + esc(p.history) + '</textarea></div>' +
      '<div class="field"><label>' + t('Notes') + '</label><textarea id="f-notes" rows="2">' + esc(p.notes) + '</textarea></div>' +
      '<div class="sheet-actions"><button class="btn primary" data-act="save-patient" data-id="' + esc(p.id || '') + '">' + t('Save') + '</button>' +
      '<button class="btn" data-act="close-sheet">' + t('Cancel') + '</button>' +
      (p.id ? '<button class="btn danger" data-act="del-patient" data-id="' + esc(p.id) + '">' + t('Delete patient') + '</button>' : '') + '</div>';
    return html;
  }

  function visitForm(p, v) {
    v = v || {};
    window.vfPending = [];
    var procs = v.procedures || [];
    return dlOptions('wirelist', WIRES.filter(Boolean)) +
      '<div class="field"><label>' + t('Date') + '</label><input id="v-date" type="date" value="' + esc(v.date || todayISO()) + '"></div>' +
      '<div class="two">' + wireField('v-upper', t('Upper wire'), v.upper) + wireField('v-lower', t('Lower wire'), v.lower) + '</div>' +
      '<div class="field"><label>' + t('Procedures') + '</label><div class="chips wrap">' +
      PROCS.map(function (x) {
        return '<button type="button" class="chip' + (procs.indexOf(x) > -1 ? ' on' : '') + '" data-act="toggle-proc" data-v="' + x + '">' + t(x) + '</button>';
      }).join('') + '</div></div>' +
      '<div class="two">' +
      '<div class="field"><label>' + t('Oral hygiene') + '</label><select id="v-hygiene"><option value="">\u2014</option>' + HYGIENE.map(function (x) { return '<option value="' + x + '"' + (v.hygiene === x ? ' selected' : '') + '>' + t(x) + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label>' + t('Kept appointment time') + '</label><select id="v-punctual"><option value="">\u2014</option>' + PUNCTUAL.map(function (x) { return '<option value="' + x + '"' + (v.punctual === x ? ' selected' : '') + '>' + t(x) + '</option>'; }).join('') + '</select></div>' +
      '</div>' +
      '<div class="field"><label>' + t('Broken brackets (tap the teeth)') + '</label>' + teethPicker('v-broken', v.broken) + '</div>' +
      dlOptions('appllist', APPLIANCES) +
      '<div class="field"><label>' + t('Appliance placed (type, if any)') + '</label><input id="v-appliance" list="appllist" value="' + esc(v.appliance) + '" placeholder="e.g. Quad helix" autocomplete="off"></div>' +
      '<div class="field"><label>' + t('Visit notes') + '</label><textarea id="v-notes" rows="3">' + esc(v.notes) + '</textarea></div>' +
      '<div class="field"><label>' + t('Photos for this visit') + '</label><div class="seq-add"><select id="v-pkind">' + PKINDS.map(function (k) { return '<option value="' + k + '">' + t(k) + '</option>'; }).join('') + '</select>' +
      '<button type="button" class="mini" data-act="vf-photos">' + t('Add photos') + '</button></div><div id="v-plist" class="muted">' + t('No new photos selected') + '</div></div>' +
      '<div class="field"><label>' + t('Next appointment') + '</label><input id="v-next" type="date" value="' + esc(v.nextDate || '') + '"></div>' +
      '<div class="field"><label>' + t('Plan for next visit (what to do)') + '</label><textarea id="v-nextplan" rows="3" placeholder="e.g. Change to 0.016x0.022 NiTi, place elastics, check mini-screw">' + esc(v.nextPlan) + '</textarea></div>' +
      '<div class="sheet-actions"><button class="btn primary" data-act="save-visit" data-id="' + esc(p.id) + '" data-vid="' + esc(v.id || '') + '">' + t('Save') + '</button>' +
      '<button class="btn" data-act="close-sheet">' + t('Cancel') + '</button></div>';
  }

  function apptForm(p, a) {
    a = a || {};
    var options = S.patients.slice().sort(function (x, y) { return AR.compare(x.name || '', y.name || ''); })
      .map(function (x) { return '<option value="' + x.id + '"' + (x.id === (a.patientId || (p && p.id)) ? ' selected' : '') + '>' + esc(x.name) + '</option>'; }).join('');
    return '' +
      '<div class="field"><label>' + t('Patient') + '</label><select id="a-patient">' + options + '</select></div>' +
      '<div class="two">' +
      '<div class="field"><label>' + t('Date') + '</label><input id="a-date" type="date" value="' + esc(a.at ? a.at.slice(0, 10) : S.apptDate) + '"></div>' +
      '<div class="field"><label>' + t('Time') + '</label><input id="a-time" type="time" value="' + esc(a.at ? a.at.slice(11, 16) : (S.settings.apptTime || '16:00')) + '"></div>' +
      '</div>' +
      '<div class="field"><label>' + t('Note') + '</label><input id="a-note" value="' + esc(a.note) + '" placeholder="' + t('e.g. Wire change') + '"></div>' +
      '<div class="sheet-actions"><button class="btn primary" data-act="save-appt" data-id="' + esc(a.id || '') + '">' + t('Save') + '</button>' +
      '<button class="btn" data-act="close-sheet">' + t('Cancel') + '</button></div>';
  }

  /* ============ media ============ */
  var PKINDS = ['Extraoral photo', 'Intraoral photo', 'Cast photo', 'Panoramic', 'Cephalometric', 'CBCT', 'Cephalometric analysis', 'Model analysis', 'Facial analysis', 'Other'];
  /* One file input, attached to the page and reused: iOS often ignores
     .click() on a detached input, which made the picker open only sometimes. */
  var pickerInput = null, pickerCb = null;
  function openPicker(multiple, cb) {
    if (!pickerInput) {
      pickerInput = document.createElement('input');
      pickerInput.type = 'file';
      pickerInput.accept = 'image/*';
      pickerInput.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0.01';
      pickerInput.addEventListener('change', function () {
        var files = Array.prototype.slice.call(pickerInput.files || []);
        pickerInput.value = '';
        var cb = pickerCb; pickerCb = null;
        if (cb && files.length) cb(files);
      });
      document.body.appendChild(pickerInput);
    }
    pickerInput.multiple = !!multiple;
    pickerInput.value = '';
    pickerCb = cb;
    pickerInput.click();
  }
  function pickPhoto(pid) {
    openPicker(true, function (files) {
      var kind = promptKind();
      var chain = Promise.resolve();
      files.forEach(function (f) {
        chain = chain.then(function () { return addPhoto(pid, f, kind); });
      });
      chain.then(function () { toast(t('Added')); route(); }).catch(function (e) { toast(t('Failed to upload photo')); console.error(e); });
    });
  }
  function promptKind() {
    var k = window.promptKindValue;
    return k || 'Photo';
  }

  function addPhoto(pid, file, kind) {
    return loadImg(file).then(function (img) {
      return drawBlob(img, 1600, 0.82).then(function (full) {
        return drawBlob(img, 400, 0.7).then(function (thumb) {
          var m = {
            id: uid(), patientId: pid, visitId: window.photoVisitId || '', date: todayISO(), kind: kind, note: '',
            blob: full, thumb: thumb, type: 'image/jpeg'
          };
          return DB.put('media', m).then(function () {
            S.mediaCache[pid] = (S.mediaCache[pid] || []).concat([m]);
          });
        });
      });
    });
  }

  function loadImg(file) {
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); res(img); };
      img.onerror = function () { URL.revokeObjectURL(url); rej(new Error('img')); };
      img.src = url;
    });
  }

  function drawBlob(img, maxSide, quality) {
    return new Promise(function (res, rej) {
      var w = img.naturalWidth, h = img.naturalHeight;
      if (!w || !h) { rej(new Error('img')); return; }
      var scale = Math.min(1, maxSide / Math.max(w, h));
      var cw = Math.max(1, Math.round(w * scale)), ch = Math.max(1, Math.round(h * scale));
      var c = document.createElement('canvas');
      c.width = cw; c.height = ch;
      var ctx = c.getContext('2d');
      if (!ctx) { rej(new Error('canvas')); return; }
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, cw, ch);
      try { ctx.drawImage(img, 0, 0, cw, ch); } catch (e) { rej(e); return; }
      c.toBlob(function (b) {
        c.width = 0; c.height = 0;
        b ? res(b) : rej(new Error('blob'));
      }, 'image/jpeg', quality);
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
    openSheet(t(m.kind) + ' · ' + fmtShort(m.date),
      '<img class="big-photo" src="' + src + '" alt="">' +
      '<div class="sheet-actions"><button class="btn danger" data-act="del-photo" data-id="' + m.id + '" data-pid="' + pid + '">' + t('Delete photo') + '</button>' +
      '<button class="btn" data-act="close-sheet">' + t('Close') + '</button></div>');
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
    toast(t('Preparing…'));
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
      toast(t('Backup downloaded'));
    }).catch(function (e) { console.error(e); toast(t('Backup failed')); });
  }
  var MAX_RECORDS = 50000;
  var lastRestore = null;   /* snapshot taken just before the last restore, for undo */

  function badFile(msg) { var e = new Error(msg); e.friendly = true; throw e; }
  function isRecord(x) { return !!x && typeof x === 'object' && !Array.isArray(x); }
  function hasId(x) { return (typeof x === 'string' && x.trim() !== '') || (typeof x === 'number' && isFinite(x)); }

  /* Read and check the whole file, and decode every photo, without touching stored data.
     Throws an Error with a short, readable reason when the file cannot be trusted. */
  function prepareBackup(raw) {
    if (!isRecord(raw)) badFile('the file is not a backup');
    if (raw.v != null && isFinite(Number(raw.v)) && Number(raw.v) > 1) badFile('it was made by a newer version of the app');
    var data = { patients: [], visits: [], appointments: [], media: [] };
    var label = { patients: 'patient', visits: 'visit', appointments: 'appointment', media: 'photo' };
    var total = 0;
    ['patients', 'visits', 'appointments', 'media'].forEach(function (name) {
      var list = raw[name];
      if (list == null) return;
      if (!Array.isArray(list)) badFile('the ' + name + ' list is damaged');
      var ids = {};
      list.forEach(function (r, i) {
        var where = label[name] + ' ' + (i + 1);
        if (!isRecord(r)) badFile(where + ' is not a record');
        if (!hasId(r.id)) badFile(where + ' has no id');
        if (ids[String(r.id)]) badFile('two ' + name + ' share the same id');
        ids[String(r.id)] = 1;
        if (name !== 'patients' && !hasId(r.patientId)) badFile(where + ' is not linked to a patient');
        data[name].push(r);
        total++;
      });
    });
    if (total > MAX_RECORDS) badFile('it holds too many records for this phone');

    var patientIds = {};
    data.patients.forEach(function (p) { patientIds[String(p.id)] = 1; });
    var orphans = 0;
    ['visits', 'appointments', 'media'].forEach(function (name) {
      data[name].forEach(function (r) { if (!patientIds[String(r.patientId)]) orphans++; });
    });

    /* decode every photo now, so a damaged image is found before anything is written */
    data.media = data.media.map(function (m, i) {
      var where = 'photo ' + (i + 1);
      var type = (typeof m.type === 'string' && m.type.trim()) ? m.type.trim() : 'image/jpeg';
      if (!/^image\//i.test(type)) badFile(where + ' is not an image');
      if (typeof m.blob !== 'string' || !m.blob) badFile(where + ' has no image data');
      var b64 = m.blob.replace(/\s+/g, '');
      if (!b64.length || b64.length % 4 === 1 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) badFile(where + ' has damaged image data');
      var blob;
      try { blob = b64ToBlob(b64, type); } catch (e) { badFile(where + ' has damaged image data'); }
      if (!blob || !blob.size) badFile(where + ' has empty image data');
      return { id: m.id, patientId: m.patientId, date: m.date, kind: m.kind, note: m.note, type: type, blob: blob };
    });

    var settings;
    if (isRecord(raw.settings)) {
      settings = {
        clinic: (typeof raw.settings.clinic === 'string' && raw.settings.clinic.trim()) ? raw.settings.clinic.trim() : 'Ortho Clinic',
        doctor: typeof raw.settings.doctor === 'string' ? raw.settings.doctor : '',
        interval: (function () { var n = Number(raw.settings.interval); return (isFinite(n) && n >= 1 && n <= 400) ? Math.round(n) : 28; })(),
        apptTime: /^\d{2}:\d{2}$/.test(String(raw.settings.apptTime || '')) ? String(raw.settings.apptTime) : '16:00',
        lang: raw.settings.lang === 'ar' ? 'ar' : 'en',
        theme: raw.settings.theme === 'dark' ? 'dark' : 'light'
      };
    } else {
      settings = { clinic: S.settings.clinic, doctor: S.settings.doctor, interval: S.settings.interval, apptTime: S.settings.apptTime, lang: S.settings.lang, theme: S.settings.theme };
    }
    data.settings = settings;

    var at = (typeof raw.at === 'string' && raw.at.length >= 10) ? raw.at.slice(0, 10) : '';
    return {
      data: data,
      at: at,
      counts: {
        patients: data.patients.length,
        visits: data.visits.length,
        appointments: data.appointments.length,
        media: data.media.length,
        orphans: orphans
      }
    };
  }

  function applyRestored(data) {
    S.patients = data.patients || [];
    S.visits = data.visits || [];
    S.appointments = data.appointments || [];
    S.settings = Object.assign({ clinic: 'Ortho Clinic', doctor: '', interval: 28, apptTime: '16:00', lang: 'en', theme: 'light' }, data.settings || {});
    applyLang(); applyTheme();
    S.mediaCache = {};
    revokeUrls();
  }

  function resetRestoreInput() {
    var inp = document.getElementById('restore');
    if (inp) { try { inp.value = ''; } catch (e) {} }
  }

  function undoRestore() {
    var snap = lastRestore;
    if (!snap) { toast(t('Nothing to undo')); return; }
    lastRestore = null;
    toast(t('Undoing…'));
    DB.replaceAll({
      patients: snap.patients, visits: snap.visits, appointments: snap.appointments,
      media: snap.media, settings: snap.settings || S.settings
    }).then(function () {
      applyRestored(snap);
      toast(t('Previous data is back'));
      go('#/'); route();
    }).catch(function (e) {
      lastRestore = snap;
      console.error(e);
      toast(t('Undo failed, nothing was changed'));
    });
  }

  function importBackup(file) {
    if (!file) return;
    var fr = new FileReader();
    fr.onerror = function () { toast(t('Could not read the file')); resetRestoreInput(); };
    fr.onload = function () {
      var plan;
      var text = String(fr.result || '');
      if (!text.trim()) { toast(t('The file is empty')); resetRestoreInput(); return; }
      var parsed;
      try { parsed = JSON.parse(text); }
      catch (e) { toast(t('Not a backup file (it is not valid JSON)')); resetRestoreInput(); return; }
      try { plan = prepareBackup(parsed); }
      catch (e) {
        console.error(e);
        toast('This backup was not used: ' + (e && e.message ? e.message : 'it is damaged') + '. Your data is unchanged.');
        resetRestoreInput();
        return;
      }
      var c = plan.counts;
      var msg = 'Replace ALL current data with this backup?\n\n' +
        'Backup contains: ' + c.patients + ' patients, ' + c.visits + ' visits, ' +
        c.appointments + ' appointments, ' + c.media + ' photos' +
        (plan.at ? '\nBackup date: ' + plan.at : '') +
        (c.orphans ? '\n\nNote: ' + c.orphans + ' record(s) point to a patient that is not in this file.' : '') +
        '\n\nYou can undo right after restoring.';
      if (!confirm(msg)) { resetRestoreInput(); return; }
      if (!c.patients && S.patients.length) {
        if (!confirm('This backup has NO patients, so all ' + S.patients.length + ' patients on this phone will be removed. Continue?')) { resetRestoreInput(); return; }
      }
      var snap = null;
      toast(t('Restoring…'));
      DB.snapshot()
        .then(function (s) { snap = s; return DB.replaceAll(plan.data); })
        .then(function () {
          applyRestored(plan.data);
          lastRestore = snap;
          toast(t('Restored'), t('Undo'), undoRestore, 9000);
          go('#/'); route();
        })
        .catch(function (e) {
          console.error(e);
          lastRestore = null;
          toast(t('Restore failed. Nothing was changed.'));
        })
        .then(resetRestoreInput);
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
    var list = S.appointments.filter(function (a) { return a.status === 'Booked' && a.at.slice(0, 10) >= t; })
      .sort(function (a, b) { return a.at < b.at ? -1 : 1; });
    if (!list.length) { toast('No upcoming appointments'); return; }
    var lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Ortho Files//EN//EN', 'CALSCALE:GREGORIAN',
      'X-WR-CALNAME:' + icsEscape('Appointments - ' + (S.settings.clinic || 'Ortho'))];
    list.forEach(function (a) {
      var p = patientById(a.patientId) || { name: 'Patient', phone: '' };
      var dt = a.at.replace(/[-:]/g, '') + '00';
      lines.push('BEGIN:VEVENT');
      lines.push('UID:' + a.id + '@ortho-files');
      lines.push('DTSTAMP:' + stampUTC());
      lines.push('DTSTART:' + dt);
      lines.push('DURATION:PT30M');
      lines.push('SUMMARY:' + icsEscape(p.name + ' - ' + (a.note || 'Orthodontics')));
      if (p.phone) lines.push('DESCRIPTION:' + icsEscape(p.phone));
      lines.push('BEGIN:VALARM');
      lines.push('TRIGGER:-PT30M');
      lines.push('ACTION:DISPLAY');
      lines.push('DESCRIPTION:' + icsEscape('Appointment: ' + p.name));
      lines.push('END:VALARM');
      lines.push('END:VEVENT');
    });
    lines.push('END:VCALENDAR');
    download('ortho-appointments.ics', lines.join('\r\n'), 'text/calendar;charset=utf-8');
    toast(t('Open the file to add it to Calendar'));
  }

  /* ============ mutations ============ */
  function savePatient(id) {
    var name = $('#f-name').value.trim();
    if (!name) { toast(t('Enter a name')); return; }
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
    obj.functional = $('#f-functional').value.trim();
    obj.cc = $('#f-cc').value.trim();
    obj.iotn = $('#f-iotn').value.trim();
    obj.end = $('#f-end').value;
    obj.summary = $('#f-summary').value.trim();
    obj.status = $('#f-status').value;
    obj.interval = Number($('#f-interval').value) || S.settings.interval;
    obj.dx = $('#f-dx').value.trim();
    obj.history = $('#f-history').value.trim();
    obj.notes = $('#f-notes').value.trim();
    obj.updatedAt = now;
    if (window.pendingAvatar !== undefined) { if (window.pendingAvatar) obj.avatar = window.pendingAvatar; else delete obj.avatar; }
    window.pendingAvatar = undefined;
    DB.put('patients', obj).then(function () {
      var i = -1;
      S.patients.forEach(function (x, k) { if (x.id === obj.id) i = k; });
      if (i > -1) S.patients[i] = obj; else S.patients.push(obj);
      closeSheet();
      toast(p ? t('Updated') : t('Patient added'));
      if (!p) go('#/patient/' + obj.id); else route();
    });
  }

  function saveVisit(pid, vid) {
    var v = vid ? S.visits.filter(function (x) { return x.id === vid; })[0] : null;
    var obj = v ? Object.assign({}, v) : { id: uid(), patientId: pid, createdAt: new Date().toISOString() };
    obj.date = $('#v-date').value || todayISO();
    obj.upper = $('#v-upper').value.trim();
    obj.lower = $('#v-lower').value.trim();
    obj.procedures = $$('.sheet .chip.on[data-act="toggle-proc"]').map(function (b) { return b.getAttribute('data-v'); });
    obj.notes = $('#v-notes').value.trim();
    obj.hygiene = $('#v-hygiene').value;
    obj.punctual = $('#v-punctual').value;
    obj.broken = $('#v-broken').value;
    obj.appliance = $('#v-appliance').value.trim();
    obj.nextDate = $('#v-next').value || '';
    obj.nextPlan = $('#v-nextplan').value.trim();
    var pend = window.vfPending || []; window.vfPending = [];
    DB.put('visits', obj).then(function () {
      window.photoVisitId = obj.id;
      var ch = Promise.resolve();
      pend.forEach(function (x) { ch = ch.then(function () { return addPhoto(pid, x.file, x.kind); }); });
      return ch.then(function () { window.photoVisitId = ''; }, function () { window.photoVisitId = ''; toast(t('Some photos failed')); });
    }).then(function () {
      var i = -1;
      S.visits.forEach(function (x, k) { if (x.id === obj.id) i = k; });
      if (i > -1) S.visits[i] = obj; else S.visits.push(obj);
      closeSheet();
      toast(t('Visit saved'));
      S.tab = 'visits';
      route();
    });
  }

  function saveAppt(id) {
    var a = id ? S.appointments.filter(function (x) { return x.id === id; })[0] : null;
    var obj = a ? Object.assign({}, a) : { id: uid(), status: 'Booked' };
    obj.patientId = $('#a-patient').value;
    obj.at = $('#a-date').value + 'T' + ($('#a-time').value || '10:00');
    obj.note = $('#a-note').value.trim();
    if (!obj.patientId) { toast(t('Choose a patient')); return; }
    DB.put('appointments', obj).then(function () {
      var i = -1;
      S.appointments.forEach(function (x, k) { if (x.id === obj.id) i = k; });
      if (i > -1) S.appointments[i] = obj; else S.appointments.push(obj);
      closeSheet();
      toast(t('Appointment saved'));
      route();
    });
  }

  function setApptStatus(id, status) {
    var a = S.appointments.filter(function (x) { return x.id === id; })[0];
    if (!a) return;
    a.status = status;
    DB.put('appointments', a).then(function () { toast(t(status)); route(); });
  }

  function delVisit(id) {
    if (!confirm(t('Delete this visit?'))) return;
    DB.del('visits', id).then(function () {
      S.visits = S.visits.filter(function (x) { return x.id !== id; });
      toast(t('Deleted')); route();
    });
  }
  function delAppt(id) {
    if (!confirm(t('Delete this appointment?'))) return;
    DB.del('appointments', id).then(function () {
      S.appointments = S.appointments.filter(function (x) { return x.id !== id; });
      toast(t('Deleted')); route();
    });
  }
  function delPatient(id) {
    var p = patientById(id);
    if (!p) return;
    if (!confirm(t('Delete this patient and all their visits, appointments and photos? This cannot be undone.'))) return;
    var vids = S.visits.filter(function (x) { return x.patientId === id; }).map(function (x) { return x.id; });
    var aids = S.appointments.filter(function (x) { return x.patientId === id; }).map(function (x) { return x.id; });
    DB.byIndex('media', 'patientId', id).then(function (ms) {
      var chain = Promise.resolve();
      (ms || []).forEach(function (m) { chain = chain.then(function () { return DB.del('media', m.id); }); });
      vids.forEach(function (vid) { chain = chain.then(function () { return DB.del('visits', vid); }); });
      aids.forEach(function (aid) { chain = chain.then(function () { return DB.del('appointments', aid); }); });
      return chain.then(function () { return DB.del('patients', id); });
    }).then(function () {
      S.patients = S.patients.filter(function (x) { return x.id !== id; });
      S.visits = S.visits.filter(function (x) { return x.patientId !== id; });
      S.appointments = S.appointments.filter(function (x) { return x.patientId !== id; });
      delete S.mediaCache[id];
      closeSheet();
      toast(t('Deleted'));
      go('#/patients');
    }).catch(function () { toast(t('Delete failed. Try again.')); });
  }
  function delPhoto(id, pid) {
    if (!confirm(t('Delete this photo?'))) return;
    DB.del('media', id).then(function () {
      S.mediaCache[pid] = (S.mediaCache[pid] || []).filter(function (x) { return x.id !== id; });
      closeSheet(); toast(t('Deleted')); route();
    });
  }

  /* ============ AI ceph analysis (Gemini). The key stays in this phone's localStorage only, never in backups. ============ */
  var AI_KEY_NAME = 'ortho_gemini_key', AI_MODEL_NAME = 'ortho_gemini_model';
  function aiKey() { try { return localStorage.getItem(AI_KEY_NAME) || ''; } catch (e) { return ''; } }
  function aiModel() { try { return localStorage.getItem(AI_MODEL_NAME) || 'gemini-flash-latest'; } catch (e) { return 'gemini-flash-latest'; } }
  function aiSettingsCard() {
    var has = !!aiKey();
    return '<section class="card"><div class="card-head"><h2>AI (Gemini) / الذكاء الاصطناعي</h2></div>' +
      '<p class="muted">' + (has ? 'Key saved on this phone. / المفتاح محفوظ على التليفون.' : 'Paste your Gemini API key. It stays on this phone only and is not included in backups. / الصق مفتاح Gemini هنا. بيتحفظ على التليفون بس ومش بيدخل في النسخ الاحتياطي.') + '</p>' +
      '<div class="field"><label>Gemini API key</label><input id="set-aikey" type="password" autocomplete="off" placeholder="' + (has ? '••••••••••••' : 'AIza…') + '"></div>' +
      '<div class="field"><label>Model</label><input id="set-aimodel" value="' + esc(aiModel()) + '" autocomplete="off"></div>' +
      '<div class="quick"><button class="btn primary" data-act="save-aikey">' + t('Save') + '</button>' +
      (has ? '<button class="btn" data-act="clear-aikey">Remove key / مسح المفتاح</button>' : '') + '</div></section>';
  }
  function aiCephCard(p) {
    return '<section class="card"><p class="muted">Reads the ceph report or X-ray with AI and fills the fields as an editable draft. The image is sent to Google Gemini. Always check the numbers. / يقرأ تقرير السيفالو أو الأشعة بالذكاء الاصطناعي ويملأ الخانات كمسودة تقدر تعدلها. الصورة بتتبعت لـ Google Gemini. راجع الأرقام دايمًا.</p>' +
      '<div class="visit-actions"><button class="mini" id="ai-ceph-btn" data-act="ai-ceph" data-id="' + p.id + '">Analyze with AI / تحليل بالذكاء الاصطناعي</button></div></section>';
  }
  function aiShrink(blob) {
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(blob), im = new Image();
      im.onload = function () {
        var m = 1600, s = Math.min(1, m / Math.max(im.width, im.height));
        var c = document.createElement('canvas'); c.width = Math.round(im.width * s); c.height = Math.round(im.height * s);
        c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        res(c.toDataURL('image/jpeg', 0.85).split(',')[1]);
      };
      im.onerror = function () { URL.revokeObjectURL(url); rej(new Error('image')); };
      im.src = url;
    });
  }
  var AI_PROMPT = 'You are assisting an orthodontist. Attached are cephalometric images for one patient: either a software-generated ceph analysis report (tables with printed measurements, e.g. Eastman / DigiScan / WebCeph) or a raw lateral cephalogram.\n' +
    'Return ONLY a JSON object with these string keys:\n' +
    'sna, snb, anb, snmp (SN to maxillary plane), wits, uimp (upper incisor to maxillary plane angle), limp (lower incisor to mandibular plane angle), iia (interincisal angle), mmpa (maxillary-mandibular planes angle), uafh (upper anterior face height mm), lafh (lower anterior face height mm), fhr (lower face height ratio %), leuc (L1 edge to U1 root centroid mm), liapo (L1 to A-Pog mm), llep (lower lip to E-plane mm), ulep (upper lip to E-plane mm), nla (nasolabial angle), liuc (lower incisor to upper centroid mm),\n' +
    'cisk (skeletal class interpretation), ciui (upper incisors), cili (lower incisors), civ (vertical pattern), cicvm (CVM stage, only if visible, else empty), cist (soft tissue),\n' +
    'plan (a short draft treatment plan suggestion for the orthodontist to review: problems, objectives, mechanics; mention extraction only as something to decide after cast analysis),\n' +
    'source ("report" if numbers were read from a printed report, "xray" if you estimated from the X-ray image), notes (anything unclear).\n' +
    'Rules: if a report with printed numbers is present, copy the printed numbers exactly (numbers only, no units) and NEVER estimate a value that is not printed; leave it as an empty string. If only a raw X-ray is available, give careful estimates and say so in notes. Do not invent values. Write the interpretation fields briefly in English.';
  function aiCeph(pid, btn) {
    var key = aiKey();
    if (!key) { toast('Add your Gemini key in Settings first / ضيف المفتاح في الإعدادات الأول'); return; }
    var p = patientById(pid); if (!p) return;
    if (!window.confirm('Send this patient\'s ceph image to Google Gemini for analysis? / تبعت صورة السيفالو للمريض لـ Google Gemini للتحليل؟')) return;
    var label = btn ? btn.textContent : '';
    function busy(on) { if (btn) { btn.disabled = on; btn.textContent = on ? 'Analyzing… / جاري التحليل…' : label; } }
    busy(true);
    loadMedia(pid).then(function (list) {
      var rep = list.filter(function (m) { return m.kind === 'Cephalometric analysis' && m.blob; });
      var raw = list.filter(function (m) { return m.kind === 'Cephalometric' && m.blob; });
      var use = (rep.length ? rep.slice(0, 3).concat(raw.slice(0, 1)) : raw.slice(0, 1));
      if (!use.length) throw new Error('No ceph image or ceph report found in this patient\'s Photos & X-rays. / مفيش صورة سيفالو أو تقرير في صور المريض.');
      return Promise.all(use.map(function (m) { return aiShrink(m.blob); }));
    }).then(function (imgs) {
      var parts = [{ text: AI_PROMPT }].concat(imgs.map(function (b) { return { inline_data: { mime_type: 'image/jpeg', data: b } }; }));
      return fetch('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(aiModel()) + ':generateContent', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({ contents: [{ role: 'user', parts: parts }], generationConfig: { responseMimeType: 'application/json', temperature: 0.1 } })
      });
    }).then(function (r) {
      return r.json().then(function (j) { if (!r.ok) throw new Error((j && j.error && j.error.message) || ('HTTP ' + r.status)); return j; });
    }).then(function (j) {
      var txt = j && j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts && j.candidates[0].content.parts.map(function (x) { return x.text || ''; }).join('');
      if (!txt) throw new Error('Empty answer from AI / رد فاضي من الـAI');
      var o; try { o = JSON.parse(txt.replace(/^```json\s*|```$/g, '')); } catch (e) { throw new Error('Could not read the AI answer / مقدرتش أقرأ رد الـAI'); }
      busy(false);
      var rec = Object.assign({}, p.ceph || {});
      CEPH.forEach(function (f) { if (f[0] === 'h' || f[2] === undefined) return; var v = o[f[0]]; if (v !== undefined && v !== null && String(v).trim() !== '') rec[f[0]] = String(v).trim(); });
      if (rec.cisk && rec.cisk.indexOf('[AI draft]') !== 0 && o.cisk) rec.cisk = '[AI draft] ' + rec.cisk;
      var html = recForm(CEPH, rec, 'ce-', 'save-ceph-ai', pid);
      var banner = '<div class="field"><p class="muted"><b>AI DRAFT / مسودة ذكاء اصطناعي</b> (' + esc(o.source || '?') + '): ' + esc(o.notes || '') + '<br>Check every value, edit, then Save. / راجع كل رقم وعدّل وبعدين احفظ.</p></div>';
      var planBox = '<div class="field"><label>AI draft plan (saved to TTT notes) / مسودة الخطة (تتحفظ في ملاحظات TTT)</label><textarea id="ce-aiplan" rows="6">' + esc(o.plan ? 'AI DRAFT, review before use. ' + o.plan : '') + '</textarea></div>';
      var i = html.lastIndexOf('<div class="sheet-actions">');
      openSheet(t('Cephalometrics'), banner + html.slice(0, i) + planBox + html.slice(i));
    }).catch(function (e) {
      busy(false);
      var m = String(e && e.message || e);
      if (/Failed to fetch|NetworkError|Load failed/i.test(m)) m = 'No internet or blocked / مفيش إنترنت';
      window.alert('AI: ' + m);
    });
  }
  function aiSaveCeph(pid) {
    var box = document.getElementById('ce-aiplan'), plan = box ? box.value.trim() : '';
    var p = patientById(pid); if (!p) return;
    if (!plan) { recSave(CEPH, 'ceph', 'ce-', pid); return; }
    var obj = Object.assign({}, p); obj.ttt = Object.assign({}, p.ttt || {});
    obj.ttt.tttn = (obj.ttt.tttn ? obj.ttt.tttn + '\n\n' : '') + plan;
    obj.updatedAt = new Date().toISOString();
    DB.put('patients', obj).then(function () {
      S.patients.forEach(function (x, k) { if (x.id === obj.id) S.patients[k] = obj; });
      recSave(CEPH, 'ceph', 'ce-', pid);
    });
  }

  /* ============ events ============ */
  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-act]');
    if (!el) return;
    var act = el.getAttribute('data-act');
    var id = el.getAttribute('data-id');
    var v = el.getAttribute('data-v');

    if (act === 'ai-ceph') { aiCeph(id, el); return; }
    if (act === 'save-ceph-ai') { aiSaveCeph(id); return; }
    if (act === 'save-aikey') {
      var kk = document.getElementById('set-aikey'), mm = document.getElementById('set-aimodel');
      try { if (kk && kk.value.trim()) localStorage.setItem(AI_KEY_NAME, kk.value.trim()); if (mm && mm.value.trim()) localStorage.setItem(AI_MODEL_NAME, mm.value.trim()); } catch (e) {}
      toast(t('Saved')); route(); return;
    }
    if (act === 'clear-aikey') { try { localStorage.removeItem(AI_KEY_NAME); } catch (e) {} toast(t('Deleted')); route(); return; }
    if (act === 'close-sheet') { closeSheet(); return; }
    if (act === 'new-patient') { openSheet(t('New patient'), patientForm(null)); return; }
    if (act === 'edit-patient') { var p = patientById(id); if (p) openSheet(t('Edit patient'), patientForm(p)); return; }
    if (act === 'edit-plan') { var pp = patientById(id); if (pp) openSheet(t('Treatment plan'), planForm(pp)); return; }
    if (act === 'save-plan') { savePlan(id); return; }
    if (act === 'edit-exam') { var pe = patientById(id); if (pe) openSheet(t('Examination'), recForm(EXAM, pe.exam, 'ex-', 'save-exam', id)); return; }
    if (act === 'save-exam') { recSave(EXAM, 'exam', 'ex-', id); return; }
    if (act === 'edit-ceph') { var pc = patientById(id); if (pc) openSheet(t('Cephalometrics'), recForm(CEPH, pc.ceph, 'ce-', 'save-ceph', id)); return; }
    if (act === 'save-ceph') { recSave(CEPH, 'ceph', 'ce-', id); return; }
    if (act === 'edit-prob') { var pp = patientById(id); if (pp) openSheet(t('Problem list'), recForm(PROBLEM, pp.prob, 'pr-', 'save-prob', id)); return; }
    if (act === 'save-prob') { recSave(PROBLEM, 'prob', 'pr-', id); return; }
    if (act === 'edit-ttt') { var pt = patientById(id); if (pt) openSheet(t('Treatment plan (TTT)'), recForm(TTT, pt.ttt, 'tt-', 'save-ttt', id)); return; }
    if (act === 'save-ttt') { recSave(TTT, 'ttt', 'tt-', id); return; }
    if (act === 'pick-avatar') { pickAvatar(); return; }
    if (act === 'clear-avatar') {
      window.pendingAvatar = '';
      var pv = document.getElementById('av-prev'), nm = document.getElementById('f-name');
      if (pv) pv.innerHTML = avatarHTML({ name: nm ? nm.value : '' }, 'lg');
      return;
    }
    if (act === 'save-patient') { savePatient(id); return; }
    if (act === 'new-visit') { var pv = patientById(id); if (pv) openSheet(t('New visit'), visitForm(pv, null)); return; }
    if (act === 'edit-visit') {
      var vv = S.visits.filter(function (x) { return x.id === id; })[0];
      if (vv) openSheet(t('Edit visit'), visitForm(patientById(vv.patientId), vv));
      return;
    }
    if (act === 'save-visit') { saveVisit(id, el.getAttribute('data-vid')); return; }
    if (act === 'del-visit') { delVisit(id); return; }
    if (act === 'del-patient') { delPatient(id); return; }
    if (act === 'new-appt') { openSheet(t('New appointment'), apptForm(id ? patientById(id) : null, null)); return; }
    if (act === 'save-appt') { saveAppt(id); return; }
    if (act === 'del-appt') { delAppt(id); return; }
    if (act === 'appt-status') { setApptStatus(id, el.getAttribute('data-status')); return; }
    if (act === 'prob-add') {
      var pp2 = patientById(id); if (!pp2) return;
      var cat = document.getElementById('prob-cat').value;
      var txt = document.getElementById('prob-text').value.trim(); if (!txt) return;
      var obj2 = Object.assign({}, pp2);
      obj2.problems = (obj2.problems || []).concat([{ cat: cat, text: txt, date: todayISO() }]);
      obj2.updatedAt = new Date().toISOString();
      DB.put('patients', obj2).then(function () {
        S.patients.forEach(function (x, k) { if (x.id === obj2.id) S.patients[k] = obj2; });
        toast(t('Problem added')); route();
      });
      return;
    }
    if (act === 'prob-del') {
      var pp3 = patientById(id); if (!pp3 || !pp3.problems) return;
      var obj3 = Object.assign({}, pp3);
      obj3.problems = obj3.problems.slice();
      obj3.problems.splice(parseInt(el.getAttribute('data-i'), 10), 1);
      obj3.updatedAt = new Date().toISOString();
      DB.put('patients', obj3).then(function () {
        S.patients.forEach(function (x, k) { if (x.id === obj3.id) S.patients[k] = obj3; });
        toast(t('Problem deleted')); route();
      });
      return;
    }
    if (act === 'quick-appt') {
      var pq = patientById(id);
      openSheet(t('New appointment'), apptForm(pq, { patientId: id, at: todayISO() + 'T' + (S.settings.apptTime || '16:00') }));
      return;
    }
    if (act === 'tab') { S.tab = v; route(); return; }
    if (act === 'filter') { S.filter = v; render({ name: 'patients' }); return; }
    if (act === 'toggle-proc') { el.classList.toggle('on'); return; }
    if (act === 'tooth') {
      el.classList.toggle('on');
      var hid = document.getElementById(el.getAttribute('data-for'));
      hid.value = $$('.tooth.on').map(function (b) { return b.getAttribute('data-v'); }).sort().join(',');
      return;
    }
    if (act === 'seq-add' || act === 'seq-del') {
      var sid = el.getAttribute('data-for') || el.parentNode.getAttribute('data-for');
      var hi = document.getElementById(sid), items = hi.value.split(' → ').filter(Boolean);
      if (act === 'seq-add') { var sv = document.getElementById(sid + '-sel').value; if (!sv) return; items.push(sv); }
      else items.splice(parseInt(v, 10), 1);
      hi.value = items.join(' → ');
      document.querySelector('.seq[data-for="' + sid + '"]').innerHTML = seqChips(items);
      return;
    }
    if (act === 'vf-photos') {
      var kd = document.getElementById('v-pkind').value;
      openPicker(true, function (files) {
        files.forEach(function (f) { (window.vfPending = window.vfPending || []).push({ file: f, kind: kd }); });
        var pl = document.getElementById('v-plist');
        if (pl) pl.textContent = window.vfPending.length + t(' photo(s) will be saved with this visit');
      });
      return;
    }
    if (act === 'add-photo') {
      var pid = id;
      window.photoVisitId = el.getAttribute('data-vid') || '';
      openSheet(window.photoVisitId ? t('Add photos to this visit') : t('Add photo or X-ray'), '<div class="chips wrap" id="kinds">' +
        PKINDS.map(function (k, i) {
          return '<button type="button" class="chip' + (i === 0 ? ' on' : '') + '" data-act="pick-kind" data-v="' + k + '">' + t(k) + '</button>';
        }).join('') + '</div>' +
        '<div class="sheet-actions"><button class="btn primary" data-act="do-add-photo" data-id="' + pid + '">' + t('Choose photos') + '</button>' +
        '<button class="btn" data-act="close-sheet">' + t('Cancel') + '</button></div>');
      return;
    }
    if (act === 'pick-kind') {
      $$('#kinds .chip').forEach(function (b) { b.classList.remove('on'); });
      el.classList.add('on');
      return;
    }
    if (act === 'do-add-photo') {
      var kindEl = $('#kinds .chip.on');
      window.promptKindValue = kindEl ? kindEl.getAttribute('data-v') : 'Photo';
      var pid2 = id;
      pickPhoto(pid2);
      closeSheet();
      return;
    }
    if (act === 'open-photo') { openPhoto(id, el.getAttribute('data-pid')); return; }
    if (act === 'del-photo') { delPhoto(id, el.getAttribute('data-pid')); return; }
    if (act === 'day') {
      S.apptDate = addDays(S.apptDate, Number(el.getAttribute('data-d')));
      render({ name: 'appts' });
      return;
    }
    if (act === 'ics') { exportICS(); return; }
    if (act === 'backup') { exportBackup(); return; }
    if (act === 'save-settings') {
      S.settings.lang = $('#set-lang').value === 'ar' ? 'ar' : 'en';
      S.settings.theme = $('#set-theme').value === 'dark' ? 'dark' : 'light';
      S.settings.clinic = $('#set-clinic').value.trim() || 'Ortho Clinic';
      S.settings.doctor = $('#set-doctor').value.trim();
      S.settings.interval = Number($('#set-interval').value) || 28;
      S.settings.apptTime = $('#set-apptTime').value || '16:00';
      applyLang(); applyTheme();
      saveSettings().then(function () { toast(t('Saved')); route(); });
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
          if (S.tab === 'photos' || S.tab === 'visits') origRoute();
        });
      }
    }
    origRoute();
  };

  boot();
})();
