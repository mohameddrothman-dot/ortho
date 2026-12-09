/* =========================================================
   records.js — صور الأشعة المطلوبة: انعملت أو لسا (تعليم بس، بدون حفظ الصورة)
   كل برنامج بيعرّف بـ app.js:
     recSlots(p)      ← [{ id, title, due (تاريخ أو ''), wait, manual, items: [{ k, name, date, xray }] }]
     recPut(p, k, d)  ← بيسجّل تاريخ صورة على نسخة المريض (d فاضي = إلغاء)
     recNewItems()    ← الصور اللي بتنعلّم بنموذج المريض الجديد [{ k, name }]
   ========================================================= */
const DEFAULT_XRAY_TEMPLATE = 'مرحباً {الاسم}، يرجى تصوير: {الصور} من مركز {المركز}، وإحضارها معك بالموعد القادم. د. {الطبيب}';

function rq(s) { return '\'' + s + '\''; }
function recPending(p) {
  const t = todayStr();
  return recSlots(p).filter(s => s.due && s.due <= t)
    .map(s => ({ ...s, missing: s.items.filter(i => !i.date) })).filter(s => s.missing.length);
}
function xrayText(p, names) {
  let tpl = S.settings.xrayTemplate || DEFAULT_XRAY_TEMPLATE;
  const center = (S.settings.center || '').trim(), doctor = (S.settings.doctor || '').trim();
  if (!center) tpl = tpl.replace(/\s*من\s+مركز\s*\{المركز\}/, '');
  if (!doctor) tpl = tpl.replace(/\s*د\.\s*\{الطبيب\}/, '');
  if (/^مركز\s/.test(center)) tpl = tpl.replace(/مركز\s*\{المركز\}/, '{المركز}');
  return tpl.split('{الاسم}').join(p.name).split('{الصور}').join(names.join('، '))
    .split('{المركز}').join(center).split('{الطبيب}').join(doctor);
}
/* زر طلب الأشعة: بس للصور اللي بدها مركز أشعة */
function xrayButton(p, slot, small) {
  const names = slot.items.filter(i => !i.date && i.xray !== false).map(i => i.name);
  const link = names.length && p.phone ? waLink(p.phone, xrayText(p, names)) : null;
  if (!link) return '';
  const sent = (p.xraySent || {})[slot.id];
  return '<a class="btn xray' + (small ? ' small' : '') + '" href="' + esc(link) + '" target="_blank" rel="noopener" ' +
    'onclick="App.xraySent(event,' + rq(p.id) + ',' + rq(slot.id) + ')">' + I.wa + (sent ? 'إعادة طلب الأشعة' : 'اطلب الأشعة') + '</a>' +
    (sent && !small ? '<small class="hint">انطلبت ' + fmtShort(sent) + '</small>' : '');
}
/* بطاقة الأشعة بصفحة المريض */
function viewRecords(p) {
  const slots = recSlots(p), t = todayStr();
  if (!slots.length) return '';
  return '<div class="card records"><h3>صور الأشعة</h3>' + slots.map(s => {
    const open = s.due && s.due <= t, missing = s.items.filter(i => !i.date);
    const state = !missing.length ? 'ok' : open ? 'miss' : 'off';
    const badge = !missing.length ? '<span class="badge ok">كاملة ✓</span>' : open ? '<span class="badge late">ناقص ' + missing.length + '</span>'
      : '<span class="badge muted">' + (s.due ? 'بتاريخ ' + fmtShort(s.due) : esc(s.wait || 'لسا')) + '</span>';
    return '<div class="rec-block ' + state + '"><div class="rec-head"><b>' + esc(s.title) + '</b>' + badge + '</div>' +
      '<div class="rec-items">' + s.items.map(i => '<button type="button" class="rec-item' + (i.date ? ' done' : '') + '" onclick="App.openRecord(' + rq(p.id) + ',' + rq(i.k) + ')">' +
        '<b>' + (i.date ? '✓' : '○') + '</b><span>' + esc(i.name) + '</span><small>' + (i.date ? fmtShort(i.date) : 'لسا') + '</small></button>').join('') + '</div>' +
      (s.manual ? '<div class="rec-actions"><button type="button" class="btn small" onclick="App.pickRecordDue(' + rq(p.id) + ',' + rq(s.id) + ')">📅 ' + (s.due ? 'تغيير التاريخ' : 'حدد تاريخ التصوير') + '</button></div>' : '') +
      (open && missing.length ? '<div class="rec-actions">' + xrayButton(p, s) + '</div>' : '') + '</div>';
  }).join('') + '</div>';
}
/* الرئيسية: مين ناقصو صور */
function viewMissingRecords() {
  const t = todayStr(), list = [];
  for (const p of S.patients) for (const s of recPending(p)) list.push({ p, s });
  if (!list.length) return '';
  list.sort((a, b) => b.s.due.localeCompare(a.s.due) || a.p.name.localeCompare(b.p.name, 'ar'));
  return '<h2>صور أشعة ناقصة <span class="count">' + list.length + '</span></h2><div class="card list">' + list.map(({ p, s }) => {
    const ago = diffDays(t, s.due);
    return '<div class="row" onclick="go(\'patient/' + p.id + '\')"><div class="row-main"><div class="row-title">' + esc(p.name) + '</div>' +
      '<div class="row-sub"><span class="tag">' + esc(s.title) + '</span> ناقص: <b>' + s.missing.map(i => esc(i.name)).join('، ') + '</b>' +
      (ago > 0 ? ' · من ' + daysTxt(ago) : '') + '</div></div><span onclick="event.stopPropagation()">' + xrayButton(p, s, true) + '</span></div>';
  }).join('') + '</div>';
}
function recChecks(title, items) {
  if (!items.length) return '';
  return '<div class="lbl">' + title + '</div><div class="checks checks-1">' + items.map(i =>
    '<label class="check"><input type="checkbox" name="rec" value="' + esc(i.k) + '"><span>' + esc(i.name) + '</span></label>').join('') + '</div>';
}
/* بنموذج الجلسة: الصور الناقصة حالياً */
function recSessionChecks(pid) {
  const p = getPatient(pid);
  return recChecks('🩻 صور أشعة وصلت بهالجلسة', recPending(p).flatMap(s => s.missing.map(i => ({ k: i.k, name: s.title + ' — ' + i.name }))));
}
function recNewChecks() { return recChecks('🩻 صور الأشعة قبل البدء — علّم اللي انعمل', recNewItems()); }

function xraySettingsCard() {
  const st = S.settings;
  return '<div class="card form"><h3>رسالة طلب الأشعة</h3>' +
    '<label>مركز الأشعة <small>(اختياري)</small><input id="set-center" placeholder="مثلاً: مركز الشام للأشعة" value="' + esc(st.center) + '"></label>' +
    '<p class="hint">استعمل {الاسم} و{الصور} و{المركز} و{الطبيب}.</p>' +
    '<textarea id="xr-tpl" rows="4">' + esc(st.xrayTemplate) + '</textarea>' +
    '<div class="btn-row"><button class="btn primary" onclick="App.saveXrayMsg()">حفظ</button>' +
    '<button class="btn" onclick="App.resetXrayMsg()">النص الافتراضي</button></div>' +
    '<p class="hint">مثال: ' + esc(xrayText({ name: 'أحمد' }, ['بانوراما', 'سيفالومترية'])) + '</p></div>';
}

/* نافذة صغيرة بتاريخ */
function dateDialog(title, value, onSave, onClear) {
  const d = document.createElement('dialog');
  d.id = 'rd'; d.className = 'sheet';
  d.innerHTML = '<form class="form"><h3>' + esc(title) + '</h3><label>التاريخ<input type="date" name="d" required></label>' +
    '<div class="btn-row"><button class="btn primary" type="submit">حفظ</button>' +
    (onClear ? '<button class="btn danger-outline" type="button" data-a="clear">إلغاء التعليم</button>' : '') +
    '<button class="btn" type="button" data-a="close">إغلاق</button></div></form>';
  const f = d.querySelector('form');
  f.elements.d.value = value;
  f.onsubmit = async e => { e.preventDefault(); const v = f.elements.d.value; d.close(); await onSave(v); };
  d.addEventListener('click', async e => {
    const a = e.target.dataset.a;
    if (a === 'close') d.close();
    if (a === 'clear') { d.close(); await onClear(); }
  });
  d.addEventListener('close', () => d.remove());
  $('#main').appendChild(d);
  d.showModal();
}

const RECORD_ACTIONS = {
  openRecord(pid, k) {
    const slot = recSlots(getPatient(pid)).find(s => s.items.some(i => i.k === k)), item = slot.items.find(i => i.k === k);
    dateDialog(slot.title + ' — ' + item.name, item.date || todayStr(), v => App.setRecord(pid, k, v), item.date ? () => App.setRecord(pid, k, '') : null);
  },
  async setRecord(pid, k, date) {
    const p = { ...getPatient(pid) };
    recPut(p, k, date);
    await DB.put('patients', p); await load();
    toast(date ? 'انعلّمت ✓' : 'انلغى التعليم'); render();
  },
  pickRecordDue(pid, slotId) {
    const p = getPatient(pid);
    dateDialog('تاريخ التصوير', (p.recordDue || {})[slotId] || todayStr(), v => App.setRecordDue(pid, slotId, v), null);
  },
  async setRecordDue(pid, slotId, date) {
    const p = { ...getPatient(pid) };
    p.recordDue = { ...(p.recordDue || {}), [slotId]: date };
    await DB.put('patients', p); await load(); toast('انحفظ ✓'); render();
  },
  async xraySent(e, pid, slotId) {
    e.stopPropagation();
    const p = { ...getPatient(pid) };
    p.xraySent = { ...(p.xraySent || {}), [slotId]: todayStr() };
    await DB.put('patients', p); await load();
    setTimeout(render, 300);
  },
  async saveXrayMsg() {
    const center = $('#set-center').value.trim(), tpl = $('#xr-tpl').value.trim();
    if (!tpl) return toast('النص فاضي');
    await DB.setSetting('center', center); S.settings.center = center;
    await DB.setSetting('xrayTemplate', tpl); S.settings.xrayTemplate = tpl;
    toast('انحفظ ✓'); render();
  },
  async resetXrayMsg() {
    await DB.setSetting('xrayTemplate', DEFAULT_XRAY_TEMPLATE); S.settings.xrayTemplate = DEFAULT_XRAY_TEMPLATE;
    toast('رجع النص الافتراضي'); render();
  }
};
