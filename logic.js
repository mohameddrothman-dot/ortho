/* =========================================================
   logic.js — قواعد البروتوكول والتواريخ
   إذا تغيّر البروتوكول، غيّر الأرقام بهالقسم بس.
   ========================================================= */
const PROTOCOL = {
  wireEvery: 21,      // تبديل السلك كل كم يوم
  xrayEvery: 28,      // التصوير كل كم يوم
  durationDays: 150,  // مدة البحث (5 أشهر)
  doneWindow: 3,      // الجلسة بتنحسب "منجز" إذا كانت ضمن ± هالعدد من الأيام عن الموعد
  combineWithin: 5,   // نبّه للجمع إذا موعد السلك والتصوير بينهن هالعدد من الأيام أو أقل
  lateAfter: 1        // المريض متأخر بعد كم يوم من الموعد (1 = من اليوم التالي)
};

const CATEGORIES = {
  active:   'بحث نشط',
  finished: 'بحث منتهي'
};

const DEFAULT_WA_TEMPLATE = 'مرحباً {الاسم}، بذكّرك بموعدك بقسم التقويم بتاريخ {الموعد} الساعة {الوقت}. د. محمد';
/* النص الافتراضي القديم (بدون ساعة): اللي حافظو متل ما هو بيتحدّث */
const OLD_WA_TEMPLATE = 'مرحباً {الاسم}، بذكّرك بموعدك بقسم التقويم بتاريخ {الموعد}. د. محمد';

/* ---------- أدوات التواريخ (كل التواريخ نصوص بصيغة YYYY-MM-DD) ---------- */
const DAY_NAMES = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

function pad2(n) { return String(n).padStart(2, '0'); }
function toDay(s) { const [y, m, d] = s.split('-').map(Number); return Math.round(Date.UTC(y, m - 1, d) / 864e5); }
function fromDay(n) { return new Date(n * 864e5).toISOString().slice(0, 10); }
function todayStr() { const d = new Date(); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
function addDays(s, n) { return fromDay(toDay(s) + n); }
function addMonths(s, n) {
  const [y, m, d] = s.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
}
function diffDays(a, b) { return toDay(a) - toDay(b); } // a - b
function weekday(s) { return new Date(toDay(s) * 864e5).getUTCDay(); }
function fmtDate(s) {
  if (!s) return '—';
  const [y, m, d] = s.split('-');
  return DAY_NAMES[weekday(s)] + ' ' + (+d) + '/' + (+m) + '/' + y;
}
function fmtShort(s) { if (!s) return '—'; const [, m, d] = s.split('-'); return (+d) + '/' + (+m); }
function daysTxt(n) {
  n = Math.abs(n);
  if (n === 1) return 'يوم واحد';
  if (n === 2) return 'يومين';
  if (n >= 3 && n <= 10) return n + ' أيام';
  return n + ' يوم';
}
/* أسبوع السبت ← الجمعة اللي فيه اليوم */
function weekRange(today) {
  const back = (weekday(today) + 1) % 7;
  const start = addDays(today, -back);
  return [start, addDays(start, 6)];
}

/* ---------- الجلسات ---------- */
function sortSessionsDesc(list) {
  return list.slice().sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || 0) - (a.createdAt || 0));
}
/* الموعد الجاي = الموعد المسجّل بآخر جلسة */
function nextAppointment(sessions) {
  const last = sortSessionsDesc(sessions)[0];
  if (!last || !last.nextDate) return null;
  return { date: last.nextDate, fromSession: last.id };
}

/* ---------- مواعيد البروتوكول (بحث نشط بس) ---------- */
function protocolItems(p, sessions, today) {
  if (p.category !== 'active' || !p.startDate) return [];
  const t = toDay(today), s0 = toDay(p.startDate), items = [];
  for (const type of ['wire', 'xray']) {
    const every = typeEvery(type), dues = typeDues(p, type).map(toDay);
    dues.forEach((due, i) => {
      const k = i + 1, w = PROTOCOL.doneWindow;
      const nextDue = i + 1 < dues.length ? dues[i + 1] : due + every;
      let match = sessions.find(x => x[type] && x.date && Math.abs(toDay(x.date) - due) <= w);
      let status = 'upcoming', lateDays = 0;
      if (match) status = 'done';
      // انعمل بس متأخر (بعد النافذة وقبل الموعد اللي بعدو من نفس النوع)
      else if ((match = sessions.find(x => x[type] && x.date && toDay(x.date) > due + w && toDay(x.date) < nextDue - w))) status = 'doneLate';
      else if (t - due >= PROTOCOL.lateAfter) { status = 'late'; lateDays = t - due; }
      items.push({ type, n: k, day: due - s0, due: fromDay(due), status, lateDays, doneDate: match ? match.date : null,
        moved: !!(p.moves && p.moves[type] && p.moves[type][k]) });
    });
  }
  return items.sort((a, b) => a.due.localeCompare(b.due) || (a.type === 'wire' ? -1 : 1));
}

/* ---------- سحب المواعيد ----------
   عدد المواعيد ثابت. كل موعد إلو تاريخ أصلي (البداية + المدة × رقمو)،
   إلا إذا انعدّل يدوياً — التعديلات محفوظة بـ p.moves = { wire: {رقم: تاريخ}, xray: {...} } */
function itemName(type) { return type === 'wire' ? 'تبديل سلك' : 'تصوير'; }
function itemLabel(i) { return itemName(i.type) + ' ' + i.n; }
function allDues(p) { return [...typeDues(p, 'wire'), ...typeDues(p, 'xray')]; }
function typeEvery(type) { return type === 'wire' ? PROTOCOL.wireEvery : PROTOCOL.xrayEvery; }
function origDue(p, type, n) { return addDays(p.startDate, n * typeEvery(type)); }
function typeDues(p, type) {
  const mv = (p.moves && p.moves[type]) || {}, out = [];
  for (let k = 1; k * typeEvery(type) <= PROTOCOL.durationDays; k++) out.push(mv[k] || origDue(p, type, k));
  return out;
}
/* تعديل موعد.
   shift = اسحب المواعيد اللي بعدو من نفس النوع بنفس الفرق
   shiftOther = اسحب كمان مواعيد النوع التاني اللي من تاريخو القديم وطالع
   المواعيد المنجزة ما بتنسحب. بيرجّع { moves } أو { error: {type, n} } إذا الترتيب بيخرب */
function moveAppointment(p, items, type, n, newDate, shift, shiftOther) {
  const dues = { wire: typeDues(p, 'wire'), xray: typeDues(p, 'xray') };
  const next = { wire: dues.wire.slice(), xray: dues.xray.slice() };
  const old = dues[type][n - 1], delta = diffDays(newDate, old);
  const done = (t, k) => items.some(i => i.type === t && i.n === k && (i.status === 'done' || i.status === 'doneLate'));
  next[type][n - 1] = newDate;
  for (const t of ['wire', 'xray']) {
    const same = t === type;
    if (same ? !shift : !shiftOther) continue;
    dues[t].forEach((d, i) => {
      if ((same ? i + 1 > n : d >= old) && !done(t, i + 1)) next[t][i] = addDays(d, delta);
    });
  }
  for (const t of ['wire', 'xray']) {
    for (let i = 0; i < next[t].length; i++) {
      const prev = i ? next[t][i - 1] : p.startDate;
      const changed = next[t][i] !== dues[t][i] || (i && next[t][i - 1] !== dues[t][i - 1]);
      if (changed && next[t][i] <= prev) return { error: { type: t, n: i + 1 } };
    }
  }
  const moves = { wire: {}, xray: {} };
  for (const t of ['wire', 'xray']) next[t].forEach((d, i) => { if (d !== origDue(p, t, i + 1)) moves[t][i + 1] = d; });
  return { moves };
}
/* مدة البحث الفعلية: 150 يوم، أو أطول إذا انسحب آخر موعد لبعد هيك */
function researchDays(p) {
  if (!p.startDate) return PROTOCOL.durationDays;
  const last = [...typeDues(p, 'wire'), ...typeDues(p, 'xray')].sort().pop();
  return Math.max(PROTOCOL.durationDays, diffDays(last, p.startDate));
}

/* ---------- الاستبيانات (مرضى البحث النشط) ---------- */
const SURVEY_SLOTS = [
  { d: 0, label: 'يوم الجلسة' },
  { d: 1, label: 'بعد يوم' },
  { d: 3, label: 'بعد 3 أيام' },
  { d: 7, label: 'بعد أسبوع' }
];
const SURVEY_RECENT = 14; // الاستبيان الناقص بيضل ظاهر بقائمة "المطلوب" لهالعدد من الأيام
const DEFAULT_SURVEY_TEMPLATE = 'مرحبا، اليوم كان عنا جلسة تبديل سلك، لا ننسى نعبي الاستبيانات بالتواريخ التالية:\n{التواريخ}';

/* الجلسات اللي إلها استبيانات: جلسات تبديل السلك (أو أي جلسة مرفوع عليها صور) */
function surveySessions(sessions, photos) {
  return sortSessionsDesc(sessions.filter(s => s.wire || photos.some(f => f.sessionId === s.id)));
}
function surveySlots(session, photos, today) {
  return SURVEY_SLOTS.map(sl => {
    const due = addDays(session.date, sl.d);
    const list = photos.filter(f => f.sessionId === session.id && f.slot === sl.d).sort((a, b) => a.createdAt - b.createdAt);
    const status = list.length ? 'done' : due > today ? 'upcoming' : due === today ? 'today' : 'missing';
    return { d: sl.d, label: sl.label, due, photos: list, status };
  });
}
function surveyMessage(tpl, name, date) {
  const dates = SURVEY_SLOTS.map(sl => '• ' + sl.label + ': ' + fmtDate(addDays(date, sl.d))).join('\n');
  return tpl.split('{الاسم}').join(name).split('{التواريخ}').join(dates);
}

/* أزواج سلك + تصوير قريبين من بعض ولسا مو منجزين */
function combineWarnings(items, today) {
  const recent = i => !today || diffDays(i.due, today) >= -PROTOCOL.doneWindow; // ما منعرض أزواج قديمة فاتت
  const open = i => i.status === 'upcoming' || i.status === 'late';
  const wires = items.filter(i => i.type === 'wire' && open(i));
  const xrays = items.filter(i => i.type === 'xray' && open(i));
  const out = [];
  for (const w of wires) for (const x of xrays) {
    const gap = Math.abs(diffDays(w.due, x.due));
    if (gap <= PROTOCOL.combineWithin && (recent(w) || recent(x))) out.push({ wire: w, xray: x, gap });
  }
  return out;
}

/* أول موعد بروتوكول لسا ما انعمل وبعد تاريخ معيّن (لاقتراح الموعد الجاي أوتوماتيكياً) */
function protocolNextAfter(items, date) {
  return items.find(i => (i.status === 'upcoming' || i.status === 'late') && (!date || i.due > date)) || null;
}

function protocolEnded(p, today) {
  return p.category === 'active' && p.startDate && diffDays(today, p.startDate) >= researchDays(p);
}

/* ---------- حالة المريض: التأخير ---------- */
function patientStatus(p, sessions, today) {
  const res = { lateReasons: [], maxLate: 0, lateGroup: 0, next: null, items: [] };
  res.next = nextAppointment(sessions);

  if (p.category === 'active') {
    res.items = protocolItems(p, sessions, today);
    // إذا آخر جلسة ما فيها موعد جاي، الموعد الجاي بيجي من البروتوكول أوتوماتيكياً
    if (!res.next) {
      const last = sortSessionsDesc(sessions)[0];
      const auto = protocolNextAfter(res.items.filter(i => i.status === 'upcoming'), last ? last.date : null);
      if (auto) res.next = { date: auto.due, auto: true, label: itemLabel(auto) };
    }
    const nextLate = res.next ? diffDays(today, res.next.date) : -1;
    for (const i of res.items) if (i.status === 'late') {
      res.lateReasons.push((i.type === 'wire' ? 'تبديل سلك' : 'تصوير') + ' متأخر ' + daysTxt(i.lateDays));
      res.maxLate = Math.max(res.maxLate, i.lateDays);
    }
    if (res.next && !res.next.auto && nextLate >= PROTOCOL.lateAfter) {
      res.lateReasons.push('فات الموعد (' + fmtShort(res.next.date) + ') ' + daysTxt(nextLate));
      res.maxLate = Math.max(res.maxLate, nextLate);
    }
    if (res.lateReasons.length) res.lateGroup = 1;
  } else { // بحث منتهي: بيطلع بالمتأخرين إذا فات موعدو
    const nextLate = res.next ? diffDays(today, res.next.date) : -1;
    if (res.next && nextLate >= PROTOCOL.lateAfter) {
      res.lateReasons.push('فات الموعد (' + fmtShort(res.next.date) + ') ' + daysTxt(nextLate));
      res.maxLate = nextLate;
      res.lateGroup = 2;
    }
  }
  return res;
}

/* أقرب موعد جاي للمريض (للرسالة) */
function upcomingDate(p, sessions, today) {
  const st = patientStatus(p, sessions, today);
  const cands = [];
  if (st.next && st.next.date >= today) cands.push(st.next.date);
  for (const i of st.items) if (i.status === 'upcoming' && i.due >= today) cands.push(i.due);
  cands.sort();
  return cands[0] || null;
}

/* ---------- واتساب ---------- */
function normalizePhone(phone) {
  let d = String(phone || '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('09') && d.length === 10) d = '963' + d.slice(1);
  else if (d.startsWith('9') && d.length === 9) d = '963' + d;
  return d;
}
function isValidSyrianPhone(phone) { return /^09\d{8}$/.test(String(phone || '').replace(/\s/g, '')); }
function waLink(phone, message) {
  const num = normalizePhone(phone);
  if (!num) return null;
  return 'https://wa.me/' + num + '?text=' + encodeURIComponent(message);
}
function fillTemplate(tpl, name, dateTxt, timeTxt) {
  if (!timeTxt) tpl = tpl.replace(/\s*(بال|ال)?ساعة\s*\{الوقت\}/, ''); // موعد بدون ساعة: منشيل "الساعة"
  else if (!tpl.includes('{الوقت}')) dateTxt += ' الساعة ' + timeTxt;  // نص معدّل ما فيه {الوقت}: الساعة بتلحق التاريخ
  return tpl.split('{الاسم}').join(name).split('{الموعد}').join(dateTxt).split('{الوقت}').join(timeTxt || '');
}

/* ---------- بحث بالاسم (بيتجاهل الهمزات والتشكيل) ---------- */
function normalizeArabic(s) {
  return String(s || '').toLowerCase()
    .replace(/[ً-ْـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
    .trim();
}

/* ---------- ساعة الموعد ----------
   محفوظة على المريض حسب التاريخ: p.times = { 'YYYY-MM-DD': 'HH:MM' } */
const HOURS = [8, 9, 10, 11, 12, 13, 14, 15, 16];
const MINUTES = ['00', '15', '30', '45'];
function fmtTime(t) {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  const part = h < 12 ? 'صباحاً' : h < 17 ? 'بعد الظهر' : 'مساءً';
  return (h % 12 || 12) + ':' + pad2(m) + ' ' + part;
}
function hourLabel(h) { return (h % 12 || 12) + (h < 12 ? ' ص' : ' م'); }
function apptTime(p, date) { return (p && p.times && p.times[date]) || ''; }
function setApptTime(times, date, time) {
  const out = { ...(times || {}) };
  if (time) out[date] = time; else delete out[date];
  return out;
}
/* لما تنسحب المواعيد، ساعاتها بتنسحب معها */
function shiftTimes(times, oldDates, newDates) {
  const out = { ...(times || {}) }, moved = [];
  oldDates.forEach((d, i) => {
    if (d === newDates[i] || !(times || {})[d]) return;
    moved.push([newDates[i], times[d]]);
    if (!newDates.includes(d)) delete out[d];
  });
  moved.forEach(([d, t]) => { out[d] = t; });
  return out;
}

/* ---------- المدفوعات ----------
   كل جلسة: session.paidSYP و session.paidUSD · كلفة العلاج: patient.costSYP و patient.costUSD */
const CURRENCIES = [['SYP', 'ل.س', 'ليرة سورية'], ['USD', '$', 'دولار']];
/* "١٥٠,٠٠٠" ← 150000 · الفاضي 0 · الغلط null */
function parseMoney(txt) {
  const s = String(txt || '').replace(/[٠-٩]/g, c => '٠١٢٣٤٥٦٧٨٩'.indexOf(c)).replace(/٫/g, '.').replace(/[\s,،٬]/g, '');
  if (!s) return 0;
  return /^\d+(\.\d{1,2})?$/.test(s) ? Number(s) : null;
}
function fmtMoney(n, cur) { return n.toLocaleString('en-US') + '\u00a0' + (cur === 'USD' ? '$' : 'ل.س'); }
function paidTotals(sessions) {
  const sum = cur => Math.round(sessions.reduce((n, s) => n + (s['paid' + cur] || 0), 0) * 100) / 100;
  return { SYP: sum('SYP'), USD: sum('USD') };
}
function moneyText(o) { return CURRENCIES.filter(([c]) => o[c]).map(([c]) => fmtMoney(o[c], c)).join(' + '); }
/* الباقي لكل عملة لحالها، وبس للعملة اللي إلها كلفة */
function remaining(p, paid) {
  const out = {};
  for (const [c] of CURRENCIES) if (p['cost' + c]) out[c] = Math.round((p['cost' + c] - paid[c]) * 100) / 100;
  return out;
}
