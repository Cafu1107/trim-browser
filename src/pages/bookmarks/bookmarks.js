'use strict';
(() => {
  const api = window.trim;
  if (!api) return;
  const $ = (s) => document.querySelector(s);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  for (const el of document.querySelectorAll('[data-icon]')) el.innerHTML = icon(el.dataset.icon);

  let data = null;        // { tree: { bar, other }, icons, sources }
  let sel = 'bar';        // selected folder: 'bar' | 'other' | folder id
  let q = '';
  let editing = null;     // id of the row being edited
  let armed = null;       // folder id waiting for a second click to delete
  let armTimer = null;
  let seq = 0;
  const nodes = new Map(); // id -> { node, parent, list }

  const isRoot = (id) => id === 'bar' || id === 'other';
  const display = (u) => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.host.replace(/^www\./, '') + (x.pathname === '/' ? '' : x.pathname) : u; } catch { return u; } };
  const folderName = (id) => (isRoot(id) ? T(id === 'bar' ? 'bm.bar' : 'bm.other') : nodes.has(id) ? nodes.get(id).node.title : '');
  const listOf = (id) => (isRoot(id) ? data.tree[id] : nodes.has(id) ? nodes.get(id).node.children : null);
  const urlCount = (list) => list.reduce((n, x) => n + (x.type === 'url' ? 1 : urlCount(x.children)), 0);

  function index() {
    nodes.clear();
    const visit = (list, parent) => list.forEach((n) => {
      nodes.set(n.id, { node: n, parent, list });
      if (n.type === 'folder') visit(n.children, n.id);
    });
    visit(data.tree.bar, 'bar');
    visit(data.tree.other, 'other');
    if (!isRoot(sel) && !nodes.has(sel)) sel = 'bar';
  }

  function msg(text, bad = false) {
    const el = $('#msg');
    el.textContent = text;
    el.classList.toggle('bad', bad);
    clearTimeout(msg.t);
    if (text) msg.t = setTimeout(() => { el.textContent = ''; }, 3500);
  }

  // ------------------------------------------------------------ folder tree
  function treeHtml() {
    let html = '';
    const node = (id, name, depth, list, ic) => {
      html += `<button class="tn" data-folder="${id}" style="--d:${depth}" aria-current="${!q && sel === id}">${icon(ic)}<span class="name">${esc(name)}</span><span class="count">${urlCount(list)}</span></button>`;
      list.filter((n) => n.type === 'folder').forEach((f) => node(f.id, f.title, depth + 1, f.children, 'folder'));
    };
    node('bar', T('bm.bar'), 0, data.tree.bar, 'star');
    node('other', T('bm.other'), 0, data.tree.other, 'folder');
    $('#tree').innerHTML = html;
  }

  // ------------------------------------------------------------ rows
  function search() {
    const words = q.toLocaleLowerCase(T.lang).split(/\s+/).filter(Boolean);
    const out = [];
    for (const { node } of nodes.values()) {
      const text = `${node.title} ${node.url || ''}`.toLocaleLowerCase(T.lang);
      if (words.every((w) => text.includes(w))) out.push(node);
    }
    return out.slice(0, 300);
  }

  function rowHtml(n, i, count) {
    const folder = n.type === 'folder';
    const fav = !folder && (n.favicon || data.icons[n.id]);
    const ic = folder ? icon('folder') : fav ? `<img src="${esc(fav)}" alt="">` : icon('globe');
    let main;
    if (editing === n.id) {
      main = `<form class="edit" data-edit="${n.id}"><input name="title" value="${esc(n.title)}" aria-label="${T.html('bm.name')}" maxlength="300" spellcheck="false">`
        + (folder ? '' : `<input name="url" value="${esc(n.url)}" aria-label="${T.html('bm.url')}" spellcheck="false">`)
        + `<button class="btn sm primary">${T.html('bm.save')}</button><button class="btn sm" type="button" data-act="cancel">${T.html('bm.cancel')}</button></form>`;
    } else if (folder) {
      main = `<button class="title" data-act="open-folder">${esc(n.title)}</button><span class="sub">${esc(T('bm.items', { n: urlCount(n.children) }))}</span>`;
    } else {
      main = `<a class="title" href="${esc(n.url)}" title="${esc(n.url)}">${esc(n.title || n.url)}</a><span class="sub">${esc(q ? `${folderName(nodes.get(n.id).parent)} · ${display(n.url)}` : display(n.url))}</span>`;
    }
    const btn = (act, ic, key, off) => `<button class="icon-btn${act === 'delete' && armed === n.id ? ' armed' : ''}" data-act="${act}" title="${T.html(key)}" aria-label="${T.html(key)}"${off ? ' disabled' : ''}>${icon(ic)}</button>`;
    const acts = editing === n.id ? '' : `<div class="acts">${btn('edit', 'pencil', 'bm.editMenu')}${q ? '' : btn('up', 'up', 'bm.moveUp', i === 0) + btn('down', 'down', 'bm.moveDown', i === count - 1)}${btn('delete', 'trash', armed === n.id ? 'bm.confirmDelete' : 'bm.delete')}</div>`;
    return `<div class="row${folder ? ' folder' : ''}" data-id="${n.id}" draggable="${editing === n.id ? 'false' : 'true'}"><span class="ico">${ic}</span><div class="main">${main}</div>${acts}</div>`;
  }

  function draw() {
    if (!data) return;
    treeHtml();
    const list = q ? search() : listOf(sel);
    $('#crumb').textContent = q ? T('bm.results') : folderName(sel);
    $('#rows').innerHTML = list.length
      ? `<div class="card">${list.map((n, i) => rowHtml(n, i, list.length)).join('')}</div>`
      : `<div class="card empty">${T.html(q ? 'bm.noResults' : 'bm.emptyFolder')}</div>`;
    const ed = editing != null && $(`[data-edit="${editing}"] input`);
    if (ed && document.activeElement !== ed && !ed.dataset.focused) { ed.dataset.focused = '1'; ed.focus(); ed.select(); }
    const src = Object.entries(data.sources || {});
    $('#import').hidden = !src.length;
    $('#sources').innerHTML = src.map(([k, name]) => `<button class="btn sm" data-src="${esc(k)}">${esc(name)}</button>`).join('');
  }

  async function reload() {
    const s = ++seq;
    const d = await api.invoke('bookmarks');
    if (s !== seq) return;
    data = d;
    index();
    if (editing != null && !nodes.has(editing)) editing = null;
    draw();
  }

  // ------------------------------------------------------------ actions
  $('#tree').addEventListener('click', (e) => {
    const b = e.target.closest('[data-folder]');
    if (!b) return;
    const f = b.dataset.folder;
    sel = isRoot(f) ? f : Number(f);
    if (q) { q = ''; $('#q').value = ''; }
    editing = null;
    draw();
  });

  $('#rows').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const row = b.closest('.row');
    const id = Number(row.dataset.id);
    const hit = nodes.get(id);
    if (!hit) return;
    const act = b.dataset.act;
    if (act === 'open-folder') { sel = id; q = ''; $('#q').value = ''; draw(); }
    else if (act === 'edit') { editing = id; draw(); }
    else if (act === 'cancel') { editing = null; draw(); }
    else if (act === 'up' || act === 'down') {
      const i = hit.list.indexOf(hit.node);
      await api.invoke('bookmark-move', { id, parent: hit.parent, index: act === 'up' ? i - 1 : i + 1 });
    } else if (act === 'delete') {
      if (hit.node.type === 'folder' && hit.node.children.length && armed !== id) {
        armed = id;
        clearTimeout(armTimer);
        armTimer = setTimeout(() => { armed = null; draw(); }, 3000);
        draw();
        return;
      }
      armed = null;
      await api.invoke('bookmark-remove', id);
      msg(T('bm.deleted'));
    }
  });

  $('#rows').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target.closest('[data-edit]');
    if (!f) return;
    const id = Number(f.dataset.edit);
    const title = f.elements.title.value.trim();
    const patch = { id, title };
    if (f.elements.url) patch.url = normalize(f.elements.url.value);
    if (f.elements.url && !patch.url) { msg(T('bm.badUrl'), true); return; }
    const ok = await api.invoke('bookmark-update', patch);
    if (!ok) { msg(T('bm.badUrl'), true); return; }
    editing = null;
    draw();
  });
  $('#rows').addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && editing != null) { editing = null; draw(); }
  });
  $('#rows').addEventListener('error', (e) => { if (e.target.tagName === 'IMG') e.target.outerHTML = icon('globe'); }, true);

  // Typed addresses get https:// like in the address bar; other schemes must be ones a bookmark may hold.
  function normalize(v) {
    const s = String(v || '').trim();
    if (!s) return null;
    if (/^(https?|file|trim):/i.test(s)) return s;
    if (/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^localhost:/i.test(s)) return null;
    return /\s/.test(s) ? null : `https://${s}`;
  }

  const target = () => (q ? 'bar' : sel);
  $('#add').addEventListener('click', () => {
    $('#add-form').hidden = false;
    $('#add-url').value = '';
    $('#add-title').value = '';
    $('#add-title').focus();
  });
  $('#add-cancel').addEventListener('click', () => { $('#add-form').hidden = true; });
  $('#add-form').addEventListener('keydown', (e) => { if (e.key === 'Escape') $('#add-form').hidden = true; });
  $('#add-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const url = normalize($('#add-url').value);
    if (!url) { msg(T('bm.badUrl'), true); return; }
    const ok = await api.invoke('bookmark-add', { url, title: $('#add-title').value.trim() || display(url), parent: target() });
    if (!ok) { msg(T('bm.badUrl'), true); return; }
    $('#add-form').hidden = true;
  });

  $('#new-folder').addEventListener('click', async () => {
    const id = await api.invoke('bookmark-folder', { title: T('bm.newFolderName'), parent: target() });
    if (id == null) return;
    if (q) { q = ''; $('#q').value = ''; sel = 'bar'; }
    editing = id;
    if (nodes.has(id)) draw();
  });

  $('#sources').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-src]');
    if (!b) return;
    b.disabled = true;
    const r = await api.invoke('bookmark-import', b.dataset.src);
    b.disabled = false;
    if (!r || !r.ok) msg(T('bm.importFail'), true);
    else msg(r.count ? T('bm.imported', { n: r.count }) : T('bm.importNone'), !r.count);
  });

  let timer = null;
  $('#q').addEventListener('input', (e) => {
    clearTimeout(timer);
    timer = setTimeout(() => { q = e.target.value.trim(); editing = null; draw(); }, 100);
  });

  // ------------------------------------------------------------ drag & drop
  // Onto a folder (tree or row): move inside it. Onto a bookmark row: move before it.
  let dragId = null;
  const clearDrop = () => document.querySelectorAll('.drop').forEach((x) => x.classList.remove('drop'));
  function dropTarget(e) {
    const t = e.target.closest('.tn, .row');
    if (!t || dragId == null) return null;
    if (t.classList.contains('tn')) {
      const f = t.dataset.folder;
      return { el: t, parent: isRoot(f) ? f : Number(f) };
    }
    const id = Number(t.dataset.id);
    if (id === dragId) return null;
    const hit = nodes.get(id);
    if (!hit) return null;
    if (hit.node.type === 'folder') return { el: t, parent: id };
    return { el: t, parent: hit.parent, index: hit.list.indexOf(hit.node), before: id };
  }
  document.addEventListener('dragstart', (e) => {
    const row = e.target.closest && e.target.closest('.row[draggable="true"]');
    if (!row) return;
    dragId = Number(row.dataset.id);
    row.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/x-trim-bookmark', String(dragId));
  });
  document.addEventListener('dragend', () => {
    dragId = null;
    clearDrop();
    document.querySelectorAll('.dragging').forEach((x) => x.classList.remove('dragging'));
  });
  document.addEventListener('dragover', (e) => {
    const t = dropTarget(e);
    clearDrop();
    if (!t) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    t.el.classList.add('drop');
  });
  document.addEventListener('drop', async (e) => {
    const t = dropTarget(e);
    clearDrop();
    if (!t) return;
    e.preventDefault();
    const id = dragId;
    const hit = nodes.get(id);
    let index = t.index;
    // Moving down within the same list: the item's own slot disappears first.
    if (index != null && hit && hit.parent === t.parent && hit.list.indexOf(hit.node) < index) index--;
    const ok = await api.invoke('bookmark-move', { id, parent: t.parent, index });
    if (!ok) msg(T('bm.moveFail'), true);
  });

  api.on((name) => { if (name === 'bookmarks') reload(); });
  reload();
})();
