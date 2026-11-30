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
  finished: 'بحث منتهي',
  archive:  'أرشيف',
  rare:     'حالة نادرة'
};

const DEFAULT_WA_TEMPLATE = 'مرحباً {الاسم}، بذكّرك بموعدك بقسم التقويم بتاريخ {الموعد}. د. محمد';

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
  return { date: last.nextDate, important: !!last.important, fromSession: last.id };
}

/* ---------- مواعيد البروتوكول (بحث نشط بس) ---------- */
function protocolItems(p, sessions, today) {
  if (p.category !== 'active' || !p.startDate) return [];
  const t = toDay(today), s0 = toDay(p.startDate), items = [];
  const kinds = [['wire', PROTOCOL.wireEvery], ['xray', PROTOCOL.xrayEvery]];
  for (const [type, every] of kinds) {
    for (let k = 1; k * every <= PROTOCOL.durationDays; k++) {
      const due = s0 + k * every;
      const w = PROTOCOL.doneWindow;
      let match = sessions.find(x => x[type] && x.date && Math.abs(toDay(x.date) - due) <= w);
      let status = 'upcoming', lateDays = 0;
      if (match) status = 'done';
      // انعمل بس متأخر (بعد النافذة وقبل الموعد اللي بعدو من نفس النوع)
      else if ((match = sessions.find(x => x[type] && x.date && toDay(x.date) > due + w && toDay(x.date) < due + every - w))) status = 'doneLate';
      else if (t - due >= PROTOCOL.lateAfter) { status = 'late'; lateDays = t - due; }
      items.push({ type, n: k, day: k * every, due: fromDay(due), status, lateDays, doneDate: match ? match.date : null });
    }
  }
  return items.sort((a, b) => a.due.localeCompare(b.due) || (a.type === 'wire' ? -1 : 1));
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
  return p.category === 'active' && p.startDate && diffDays(today, p.startDate) >= PROTOCOL.durationDays;
}

/* ---------- حالة المريض: التأخير ---------- */
function patientStatus(p, sessions, today) {
  const res = { lateReasons: [], maxLate: 0, lateGroup: 0, next: null, items: [] };
  if (p.category === 'archive') return res; // الأرشيف: ما في حساب مواعيد
  res.next = nextAppointment(sessions);

  if (p.category === 'active') {
    res.items = protocolItems(p, sessions, today);
    // إذا آخر جلسة ما فيها موعد جاي، الموعد الجاي بيجي من البروتوكول أوتوماتيكياً
    if (!res.next) {
      const last = sortSessionsDesc(sessions)[0];
      const auto = protocolNextAfter(res.items.filter(i => i.status === 'upcoming'), last ? last.date : null);
      if (auto) res.next = { date: auto.due, important: true, auto: true, label: (auto.type === 'wire' ? 'تبديل سلك ' : 'تصوير ') + auto.n };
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
  } else { // حالة نادرة أو بحث منتهي: بيطلع بالمتأخرين بس إذا الموعد "مهم"
    const nextLate = res.next ? diffDays(today, res.next.date) : -1;
    if (res.next && res.next.important && nextLate >= PROTOCOL.lateAfter) {
      res.lateReasons.push('فات موعد مهم (' + fmtShort(res.next.date) + ') ' + daysTxt(nextLate));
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
function fillTemplate(tpl, name, dateTxt) {
  return tpl.split('{الاسم}').join(name).split('{الموعد}').join(dateTxt);
}

/* ---------- بحث بالاسم (بيتجاهل الهمزات والتشكيل) ---------- */
function normalizeArabic(s) {
  return String(s || '').toLowerCase()
    .replace(/[ً-ْـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
    .trim();
}
