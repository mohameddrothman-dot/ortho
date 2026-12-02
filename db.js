/* =========================================================
   db.js — التخزين المحلي على الجهاز (IndexedDB)
   البيانات ما بتطلع من الجهاز أبداً.
   ========================================================= */
const DB = (() => {
  const NAME = 'ortho-db', VERSION = 2; // 2: مخازن صور الاستبيانات
  let db = null;

  function open() {
    if (db) return Promise.resolve(db);
    return new Promise((resolve, reject) => {
      const r = indexedDB.open(NAME, VERSION);
      r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains('patients')) d.createObjectStore('patients', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('sessions')) d.createObjectStore('sessions', { keyPath: 'id' }).createIndex('patientId', 'patientId');
        if (!d.objectStoreNames.contains('settings')) d.createObjectStore('settings', { keyPath: 'key' });
        // معلومات الصور بمخزن، والصور نفسها بمخزن تاني حتى ما تتحمّل كلها بالذاكرة
        if (!d.objectStoreNames.contains('photos')) d.createObjectStore('photos', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('photoData')) d.createObjectStore('photoData', { keyPath: 'id' });
      };
      // نسخة قديمة مفتوحة بمكان تاني: بدل شاشة فاضية، منقلّو شو يعمل (وبس تتسكّر بيكمّل لحالو)
      // (منستعمل مهلة كمان لأن onblocked ما بينطلق إذا في طلب تاني ناطر قبلنا)
      const stuck = () => {
        document.getElementById('main').innerHTML = '<div class="banner warn">في نسخة قديمة من التطبيق مفتوحة. سكّر كل صفحاتو (والتطبيق من قائمة التطبيقات المفتوحة) وارجع افتحو. وإذا ضلت هالرسالة، طفي الموبايل وشغّلو. بياناتك ما راحت.</div>';
      };
      const timer = setTimeout(stuck, 4000);
      r.onblocked = stuck;
      r.onsuccess = () => { clearTimeout(timer); db = r.result; db.onversionchange = () => { db.close(); db = null; }; resolve(db); };
      r.onerror = () => { clearTimeout(timer); reject(r.error); };
    });
  }

  /* تنفيذ عملية على مخزن أو أكتر وانتظار انتهائها */
  function run(stores, mode, fn) {
    return open().then(d => new Promise((resolve, reject) => {
      const t = d.transaction(stores, mode);
      let out;
      t.oncomplete = () => resolve(out);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
      const r = fn(t);
      if (r && 'onsuccess' in r) r.onsuccess = () => { out = r.result; };
    }));
  }

  const newId = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

  return {
    newId,
    getAll: store => run(store, 'readonly', t => t.objectStore(store).getAll()),
    put: (store, obj) => run(store, 'readwrite', t => t.objectStore(store).put(obj)),
    remove: (store, id) => run(store, 'readwrite', t => t.objectStore(store).delete(id)),

    /* حذف مريض مع كل جلساته وصوره */
    removePatient: (id, sessionIds, photoIds) => run(['patients', 'sessions', 'photos', 'photoData'], 'readwrite', t => {
      t.objectStore('patients').delete(id);
      sessionIds.forEach(s => t.objectStore('sessions').delete(s));
      photoIds.forEach(f => { t.objectStore('photos').delete(f); t.objectStore('photoData').delete(f); });
    }),
    removeSession: (id, photoIds) => run(['sessions', 'photos', 'photoData'], 'readwrite', t => {
      t.objectStore('sessions').delete(id);
      photoIds.forEach(f => { t.objectStore('photos').delete(f); t.objectStore('photoData').delete(f); });
    }),

    /* صور الاستبيانات */
    addPhoto: (meta, data) => run(['photos', 'photoData'], 'readwrite', t => {
      t.objectStore('photos').put(meta);
      t.objectStore('photoData').put({ id: meta.id, data });
    }),
    removePhoto: id => run(['photos', 'photoData'], 'readwrite', t => {
      t.objectStore('photos').delete(id);
      t.objectStore('photoData').delete(id);
    }),
    async getPhotoData(id) {
      const r = await run('photoData', 'readonly', t => t.objectStore('photoData').get(id));
      return r ? r.data : null;
    },

    async getSetting(key, def) {
      const r = await run('settings', 'readonly', t => t.objectStore('settings').get(key));
      return r ? r.value : def;
    },
    setSetting: (key, value) => run('settings', 'readwrite', t => t.objectStore('settings').put({ key, value })),

    /* دفعة صور من نسخة احتياطية */
    putPhotos: list => run(['photos', 'photoData'], 'readwrite', t => {
      list.forEach(({ data, ...meta }) => {
        t.objectStore('photos').put(meta);
        t.objectStore('photoData').put({ id: meta.id, data });
      });
    }),
    removePhotos: ids => run(['photos', 'photoData'], 'readwrite', t => {
      ids.forEach(id => { t.objectStore('photos').delete(id); t.objectStore('photoData').delete(id); });
    }),

    /* استبدال المرضى والجلسات بمحتوى النسخة الاحتياطية، وحذف الصور اللي مو بالنسخة (dropIds)،
       بعملية وحدة: يا بتنجح كلها يا ما بيتغيّر شي. */
    replaceAll: (patients, sessions, dropIds) => run(['patients', 'sessions', 'photos', 'photoData'], 'readwrite', t => {
      const ps = t.objectStore('patients'), ss = t.objectStore('sessions');
      ps.clear(); ss.clear();
      patients.forEach(p => ps.put(p));
      sessions.forEach(s => ss.put(s));
      dropIds.forEach(id => { t.objectStore('photos').delete(id); t.objectStore('photoData').delete(id); });
    })
  };
})();
