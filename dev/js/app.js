(function () {
  'use strict';

  var state = {
    data: null,
    sectionOrder: [],
    sectionsById: {},
    collapsedGroups: new Set(),
    hideIdeas: false,
    searching: false,
    currentId: null
  };

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    attrs = attrs || {};
    Object.keys(attrs).forEach(function (k) {
      if (k === 'class') node.className = attrs[k];
      else if (k === 'html') node.innerHTML = attrs[k];
      else if (k === 'text') node.textContent = attrs[k];
      else node.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) {
      if (c) node.appendChild(c);
    });
    return node;
  }

  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec'];

  // Dates are stored as YYYY-MM-DD; split them by hand so the viewer's
  // timezone can't shift them a day.
  function formatDate(iso) {
    var parts = iso.split('-');
    return parseInt(parts[2], 10) + ' ' + MONTHS[parseInt(parts[1], 10) - 1] + ' ' + parts[0];
  }

  var WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  function dateUTC(iso) {
    var parts = iso.split('-');
    return Date.UTC(+parts[0], +parts[1] - 1, +parts[2]);
  }

  // "20 Oct" plus "Tuesday · yesterday"; the year only shows when it isn't
  // the current one.
  function describeDay(iso) {
    var now = new Date();
    var today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    var days = Math.round((today - dateUTC(iso)) / 86400000);
    var parts = iso.split('-');
    var label = parseInt(parts[2], 10) + ' ' + MONTHS[parseInt(parts[1], 10) - 1];
    if (+parts[0] !== now.getFullYear()) label += ' ' + parts[0];
    var ago = null;
    if (days === 0) ago = 'today';
    else if (days === 1) ago = 'yesterday';
    else if (days > 1 && days < 14) ago = days + ' days ago';
    else if (days >= 14 && days < 63) ago = Math.floor(days / 7) + ' weeks ago';
    var weekday = WEEKDAYS[new Date(dateUTC(iso)).getUTCDay()];
    return { label: label, detail: ago ? weekday + ' · ' + ago : weekday };
  }

  function latestUpdate() {
    var updates = state.data.updates || [];
    return updates.length ? updates[0].date : state.data.site.updated;
  }

  function loadSeenUpdate() {
    try { return localStorage.getItem('stillmarch-updates-seen') || ''; } catch (e) { return ''; }
  }

  function saveSeenUpdate(date) {
    try { localStorage.setItem('stillmarch-updates-seen', date); } catch (e) {}
  }

  function badge(statusKey) {
    var meta = state.data.statuses[statusKey];
    if (!meta) return null;
    return el('span', { class: 'badge badge--' + statusKey, title: meta.desc }, [
      document.createTextNode(meta.label)
    ]);
  }

  /* ---------------- The Codex (concept guides) ----------------
     Every concept in the game has a short guide, grouped realm ›
     chapter › concept. A guide is "unlit" until this visitor opens
     it; lighting pages raises each realm's Obelisk (levels 0–4, as
     the in-game Obelisk grows with its region), earns a rank, and a
     fully lit realm gives back a fragment from the record. Nothing is
     locked: unlit guides show their question and open like any page. */

  var CODEX_KEY = 'stillmarch-codex';

  var codex = {
    data: null,
    realms: [],
    realmById: {},
    conceptById: {},
    order: [],
    liveOrder: [],
    store: { read: {} }
  };

  function initCodex() {
    var g = state.data.guides;
    if (!g) return;
    codex.data = g;
    g.concepts.forEach(function (c) { codex.conceptById[c.id] = c; });
    g.realms.forEach(function (realm) {
      codex.realms.push(realm);
      codex.realmById[realm.id] = realm;
      realm.conceptIds = [];
      realm.chapters.forEach(function (ch) {
        ch.concepts = ch.concepts.filter(function (cid) { return codex.conceptById[cid]; });
        ch.concepts.forEach(function (cid) {
          var c = codex.conceptById[cid];
          c.realm = realm;
          c.chapter = ch;
          realm.conceptIds.push(cid);
          codex.order.push(cid);
        });
      });
    });
    // Builds newest first, in the order the statuses list them.
    codex.liveOrder = Object.keys(state.data.statuses).filter(function (k) { return /^live/.test(k); });
    codex.store = loadCodexStore();
  }

  function loadCodexStore() {
    try {
      var raw = JSON.parse(localStorage.getItem(CODEX_KEY) || 'null');
      if (raw && raw.read) return raw;
    } catch (e) {}
    return { read: {} };
  }

  function saveCodexStore() {
    try { localStorage.setItem(CODEX_KEY, JSON.stringify(codex.store)); } catch (e) {}
  }

  function liveIndex(key) { return codex.liveOrder.indexOf(key); }

  // The newest build that changed a concept, if it's in the game.
  function conceptLatest(c) {
    var k = c.updated || c.status;
    if (liveIndex(k) !== -1) return k;
    return liveIndex(c.since) !== -1 ? c.since : null;
  }

  function isRead(id) { return Object.prototype.hasOwnProperty.call(codex.store.read, id); }

  // Read before the build that last changed it: worth another look.
  function isFresh(c) {
    if (!isRead(c.id)) return false;
    var latest = conceptLatest(c);
    var stamp = codex.store.read[c.id];
    return !!latest && liveIndex(stamp) !== -1 && liveIndex(latest) < liveIndex(stamp);
  }

  function readCount(ids) {
    var n = 0;
    (ids || codex.order).forEach(function (id) { if (isRead(id)) n++; });
    return n;
  }

  function realmLevel(realm) {
    var total = realm.conceptIds.length;
    var lit = readCount(realm.conceptIds);
    if (!lit) return 0;
    if (lit === total) return 4;
    var f = lit / total;
    return f >= 2 / 3 ? 3 : (f >= 1 / 3 ? 2 : 1);
  }

  function rankFor(count) {
    var ranks = codex.data.ranks;
    var total = codex.order.length;
    var found = 0;
    ranks.forEach(function (r, i) {
      var need = r.pages != null ? r.pages : Math.ceil(r.share * total);
      if (count >= need) found = i;
    });
    return found;
  }

  function rankNeed(i) {
    var r = codex.data.ranks[i];
    if (!r) return null;
    return r.pages != null ? r.pages : Math.ceil(r.share * codex.order.length);
  }

  function markRead(c) {
    var latestBuild = codex.liveOrder[0];
    if (isRead(c.id)) {
      if (isFresh(c)) {
        codex.store.read[c.id] = latestBuild;
        saveCodexStore();
        toast({ eyebrow: 'Re-inked', title: c.title, text: 'Updated since you last read it.' });
      }
      return;
    }
    var before = readCount();
    var rankBefore = rankFor(before);
    var levelBefore = realmLevel(c.realm);
    codex.store.read[c.id] = latestBuild;
    saveCodexStore();
    var after = before + 1;
    var rankAfter = rankFor(after);
    var levelAfter = realmLevel(c.realm);

    var litLine = 'Page lit · ' + after + ' / ' + codex.order.length;
    if (rankAfter > rankBefore) {
      var rank = codex.data.ranks[rankAfter];
      toast({ eyebrow: litLine + ' · New rank', title: rank.title, text: rank.text, kind: 'rank' });
    } else if (levelAfter > levelBefore) {
      toast({
        eyebrow: litLine + ' · ' + c.realm.title,
        title: levelAfter === 4 ? 'Every page lit' : 'The Obelisk rises to level ' + levelAfter,
        text: levelAfter === 4 ? 'A fragment of the record has been recovered.' : null,
        svg: obeliskSVG(levelAfter, c.realm),
        kind: 'realm'
      });
    } else {
      toast({ eyebrow: litLine, title: c.title });
    }
    refreshCodexNav();
  }

  /* -- Toasts -- */

  var toastQueue = [];
  function toast(t) {
    var wrap = $('#codexToasts');
    if (!wrap) {
      wrap = el('div', { id: 'codexToasts', class: 'codex-toasts', 'aria-live': 'polite' });
      document.body.appendChild(wrap);
    }
    var node = el('div', { class: 'codex-toast' + (t.kind ? ' codex-toast--' + t.kind : '') }, [
      t.svg ? el('span', { class: 'codex-toast__art', html: t.svg }) : null,
      el('div', { class: 'codex-toast__body' }, [
        el('span', { class: 'codex-toast__eyebrow', text: t.eyebrow }),
        el('span', { class: 'codex-toast__title', text: t.title }),
        t.text ? el('span', { class: 'codex-toast__text', text: t.text }) : null
      ])
    ]);
    node.addEventListener('click', function () { node.remove(); });
    toastQueue.push(node);
    wrap.appendChild(node);
    var max = window.matchMedia('(max-width: 860px)').matches ? 1 : 3;
    while (toastQueue.length > max) toastQueue.shift().remove();
    setTimeout(function () {
      node.classList.add('is-leaving');
      setTimeout(function () {
        node.remove();
        var i = toastQueue.indexOf(node);
        if (i !== -1) toastQueue.splice(i, 1);
      }, 400);
    }, t.kind ? 6500 : 3200);
  }

  /* -- The Obelisk glyph --
     Drawn after the 0.6.10 Obelisk: a slate shaft of four pillars with
     cold light in the gaps and a node chamber near the top. Level 1:
     bare shaft, capstone at its foot. 2: a graduated ring, capstone
     floating. 3: a meander and gold fittings, capstone higher. 4: four
     pylons, an armillary sphere and a halo. Level 0 is dormant: dark. */

  function obeliskSVG(level, realm) {
    var tone = realm && realm.tone === 'violet' ? ' obelisk--violet' : '';
    var capY = [128, 128, 30, 22, 16][level];
    var s = '<svg class="obelisk obelisk--l' + level + tone + '" viewBox="0 0 100 150" aria-hidden="true">';
    // platform
    s += '<ellipse class="obelisk__ground" cx="50" cy="138" rx="40" ry="7"/>';
    s += '<rect class="obelisk__stone" x="26" y="128" width="48" height="8" rx="1.5"/>';
    if (level >= 2) s += '<ellipse class="obelisk__ring" cx="50" cy="139" rx="34" ry="5"/>';
    if (level >= 3) s += '<ellipse class="obelisk__meander" cx="50" cy="139" rx="42" ry="8"/>';
    if (level >= 4) {
      [[14, 112], [86, 112], [22, 100], [78, 100]].forEach(function (p) {
        s += '<rect class="obelisk__stone" x="' + (p[0] - 2) + '" y="' + p[1] + '" width="4" height="' + (132 - p[1]) + '" rx="1"/>';
        s += '<circle class="obelisk__light" cx="' + p[0] + '" cy="' + (p[1] - 2) + '" r="1.8"/>';
      });
    }
    // light behind the shaft: shows through the gaps between the pillars
    s += '<rect class="obelisk__light obelisk__core" x="41" y="44" width="18" height="84"/>';
    // four pillars
    [40, 45.5, 51, 56.5].forEach(function (x) {
      s += '<rect class="obelisk__stone" x="' + x + '" y="44" width="3.5" height="84"/>';
    });
    // node chamber
    s += '<rect class="obelisk__stone" x="38" y="40" width="24" height="6" rx="1"/>';
    s += '<rect class="obelisk__light obelisk__chamber" x="42" y="47" width="16" height="7" rx="1"/>';
    if (level >= 3) {
      s += '<rect class="obelisk__gold" x="38" y="38.5" width="24" height="1.6"/>';
      s += '<rect class="obelisk__gold" x="38" y="80" width="24" height="1.6"/>';
      s += '<rect class="obelisk__gold" x="38" y="126" width="24" height="1.6"/>';
    }
    if (level >= 4) {
      s += '<ellipse class="obelisk__armillary" cx="50" cy="50" rx="20" ry="7"/>';
      s += '<ellipse class="obelisk__armillary" cx="50" cy="50" rx="7" ry="20"/>';
    }
    // capstone: lying at the foot, or floating above
    if (level <= 1) {
      s += '<polygon class="obelisk__stone obelisk__cap" points="68,135 82,135 84,129 70,129"/>';
    } else {
      s += '<polygon class="obelisk__stone obelisk__cap" points="40,' + (capY + 8) + ' 60,' + (capY + 8) + ' 55,' + capY + ' 45,' + capY + '"/>';
      s += '<rect class="obelisk__light obelisk__spark" x="47" y="' + (capY + 10) + '" width="6" height="' + (38 - capY - 10 + 2) + '"/>';
    }
    if (level >= 4) s += '<circle class="obelisk__halo" cx="50" cy="' + (capY - 3) + '" r="10"/>';
    s += '</svg>';
    return s;
  }

  var LEVEL_NAMES = ['Dormant', 'Level 1', 'Level 2', 'Level 3', 'Level 4'];

  /* -- Shared pieces -- */

  function progressBar(lit, total, cls) {
    var pct = total ? Math.round((lit / total) * 100) : 0;
    var bar = el('div', { class: 'codex-progress' + (cls ? ' ' + cls : ''), role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(total), 'aria-valuenow': String(lit) });
    var fill = el('span', { class: 'codex-progress__fill' });
    fill.style.width = pct + '%';
    bar.appendChild(fill);
    return bar;
  }

  function crumbs(parts) {
    var nav = el('nav', { class: 'codex-crumbs', 'aria-label': 'Breadcrumb' });
    parts.forEach(function (p, i) {
      if (i) nav.appendChild(el('span', { class: 'codex-crumbs__sep', text: '›' }));
      if (p.route) {
        var b = el('button', { type: 'button', class: 'codex-crumbs__link', text: p.label });
        b.addEventListener('click', function () { goTo(p.route); });
        nav.appendChild(b);
      } else {
        nav.appendChild(el('span', { class: 'codex-crumbs__here', text: p.label }));
      }
    });
    return nav;
  }

  // Guides read as knowledge of the world, so they carry no build or
  // patch labels. Only what isn't simply part of the world gets a tag.
  var CODEX_TAGS = { confirmed: 'Planned', idea: 'Idea', lore: 'Lore' };
  function statusChip(c) {
    var label = CODEX_TAGS[c.status];
    if (!label) return null;
    return el('span', { class: 'badge badge--' + c.status, text: label });
  }

  // A guide as one line of a contents page: a lit page shows its name,
  // an unlit one its question with the name beside it in small print.
  function conceptCard(c, opts) {
    opts = opts || {};
    var lit = isRead(c.id);
    var fresh = isFresh(c);
    var row = el('button', {
      type: 'button',
      class: 'codex-entry' + (lit ? ' is-lit' : ' is-unlit') + (fresh ? ' is-fresh' : ''),
      'data-concept': c.id
    });
    row.appendChild(el('span', { class: 'codex-entry__mark', 'aria-label': lit ? 'Read' : 'Not read yet', html: lit ? '&#9670;' : '&#9671;' }));
    var body = el('span', { class: 'codex-entry__body' });
    if (opts.eyebrow) body.appendChild(el('span', { class: 'codex-entry__eyebrow', text: opts.eyebrow }));
    if (lit) {
      body.appendChild(el('span', { class: 'codex-entry__title', text: c.title }));
    } else {
      body.appendChild(el('span', { class: 'codex-entry__hook', text: c.hook }));
      body.appendChild(el('span', { class: 'codex-entry__sub', text: c.title }));
    }
    row.appendChild(body);
    var chip = statusChip(c);
    if (fresh) row.appendChild(el('span', { class: 'codex-tag codex-tag--fresh', text: 'Updated' }));
    else if (chip) row.appendChild(chip);
    row.addEventListener('click', function () { goTo('guide/' + c.id); });
    return row;
  }

  function pickRumours(n, exclude) {
    var pool = codex.order.filter(function (id) { return !isRead(id) && id !== exclude; });
    var picked = [];
    while (pool.length && picked.length < n) {
      picked.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
    }
    return picked.map(function (id) { return codex.conceptById[id]; });
  }

  function rumourButton(label) {
    var btn = el('button', { type: 'button', class: 'codex-btn codex-btn--primary', text: label || 'Follow a rumour' });
    btn.addEventListener('click', function () {
      var r = pickRumours(1, state.currentRoute && state.currentRoute.replace('guide/', ''))[0];
      if (r) goTo('guide/' + r.id);
    });
    return btn;
  }

  /* -- Pages -- */

  function renderCodexHome(content) {
    var g = codex.data;
    var total = codex.order.length;
    var lit = readCount();
    var rankIdx = rankFor(lit);
    var rank = g.ranks[rankIdx];

    var head = el('div', { class: 'section-head' }, [
      el('div', { class: 'section-head__eyebrow', text: 'The Codex' }),
      el('h1', { text: g.title }),
      el('p', { class: 'section-head__dek', text: g.dek })
    ]);
    content.appendChild(head);

    // Rank panel
    var nextNeed = rankNeed(rankIdx + 1);
    var panel = el('section', { class: 'codex-rank block' }, [
      el('div', { class: 'codex-rank__who' }, [
        el('span', { class: 'codex-rank__eyebrow', text: 'Your rank' }),
        el('span', { class: 'codex-rank__title', text: rank.title }),
        el('span', { class: 'codex-rank__text', text: rank.text })
      ]),
      el('div', { class: 'codex-rank__meter' }, [
        el('div', { class: 'codex-rank__count' }, [
          el('strong', { text: String(lit) }),
          document.createTextNode(' of ' + total + ' pages lit')
        ]),
        progressBar(lit, total, 'codex-progress--big'),
        el('span', {
          class: 'codex-rank__next',
          text: nextNeed != null ? (nextNeed - lit) + ' more to ' + g.ranks[rankIdx + 1].title : 'Every page in the Codex is lit.'
        })
      ]),
      el('div', { class: 'codex-rank__actions' }, [
        lit < total ? rumourButton() : null,
        (function () {
          var b = el('button', { type: 'button', class: 'codex-btn', text: 'All ' + total + ' concepts' });
          b.addEventListener('click', function () { goTo('codex/index'); });
          return b;
        })()
      ])
    ]);
    content.appendChild(panel);

    // Rumours: three unread questions
    var rumours = pickRumours(3);
    if (rumours.length) {
      content.appendChild(el('h2', { class: 'block--h codex-h', text: 'Heard around the campfire' }));
      var row = el('div', { class: 'codex-list block' });
      rumours.forEach(function (c) { row.appendChild(conceptCard(c, { eyebrow: c.realm.title })); });
      content.appendChild(row);
    }

    // Realms
    content.appendChild(el('h2', { class: 'block--h codex-h', text: 'The realms' }));
    var grid = el('div', { class: 'codex-realms block' });
    codex.realms.forEach(function (realm) {
      var rl = readCount(realm.conceptIds);
      var rt = realm.conceptIds.length;
      var level = realmLevel(realm);
      var card = el('button', { type: 'button', class: 'codex-realm codex-realm--l' + level + (realm.tone ? ' codex-realm--' + realm.tone : '') }, [
        el('span', { class: 'codex-realm__art', html: obeliskSVG(level, realm) }),
        el('span', { class: 'codex-realm__body' }, [
          el('span', { class: 'codex-realm__eyebrow', text: realm.numeral + ' · ' + LEVEL_NAMES[level] }),
          el('span', { class: 'codex-realm__title', text: realm.title }),
          el('span', { class: 'codex-realm__dek', text: realm.dek }),
          el('span', { class: 'codex-realm__count', text: rl + ' / ' + rt }),
          progressBar(rl, rt)
        ])
      ]);
      card.addEventListener('click', function () { goTo('realm/' + realm.id); });
      grid.appendChild(card);
    });
    content.appendChild(grid);

    content.appendChild(el('div', { class: 'note block codex-how' }, [
      el('strong', { text: 'How the Codex works. ' }),
      document.createTextNode(g.how)
    ]));

    var foot = el('div', { class: 'codex-foot' });
    var reset = el('button', { type: 'button', class: 'codex-link', text: 'Forget what I\'ve read' });
    reset.addEventListener('click', function () {
      if (!confirm('Unlight every page in the Codex on this device?')) return;
      codex.store = { read: {} };
      saveCodexStore();
      refreshCodexNav();
      route(state.currentRoute, true);
    });
    foot.appendChild(el('span', { text: 'Your progress is kept in this browser only.' }));
    foot.appendChild(reset);
    content.appendChild(foot);
  }

  function renderCodexIndex(content) {
    content.appendChild(crumbs([{ label: 'Codex', route: 'codex' }, { label: 'Index' }]));
    var total = codex.order.length;
    content.appendChild(el('div', { class: 'section-head' }, [
      el('div', { class: 'section-head__eyebrow', text: 'The Codex' }),
      el('h1', { text: 'Every concept' }),
      el('p', { class: 'section-head__dek', text: total + ' concepts in ' + codex.realms.length + ' realms, ' + readCount() + ' lit. Filled diamonds are pages you have read.' })
    ]));
    var tree = el('div', { class: 'codex-index block' });
    codex.realms.forEach(function (realm) {
      var box = el('section', { class: 'codex-index__realm' });
      var h = el('button', { type: 'button', class: 'codex-index__realm-title' }, [
        el('span', { text: realm.numeral + '. ' + realm.title }),
        el('span', { class: 'codex-index__count', text: readCount(realm.conceptIds) + ' / ' + realm.conceptIds.length })
      ]);
      h.addEventListener('click', function () { goTo('realm/' + realm.id); });
      box.appendChild(h);
      realm.chapters.forEach(function (ch) {
        var chBox = el('div', { class: 'codex-index__chapter' }, [
          el('span', { class: 'codex-index__chapter-title', text: ch.title })
        ]);
        var ul = el('ul', { class: 'codex-index__list' });
        ch.concepts.forEach(function (cid) {
          var c = codex.conceptById[cid];
          var b = el('button', { type: 'button', class: 'codex-index__item' + (isRead(cid) ? ' is-lit' : '') }, [
            el('span', { class: 'codex-index__mark', html: isRead(cid) ? '&#9670;' : '&#9671;' }),
            el('span', { text: c.title }),
            statusChip(c)
          ]);
          b.addEventListener('click', function () { goTo('guide/' + cid); });
          ul.appendChild(el('li', {}, [b]));
        });
        chBox.appendChild(ul);
        box.appendChild(chBox);
      });
      tree.appendChild(box);
    });
    content.appendChild(tree);
  }

  // A chapter as a branch of the skill tree: one node per guide down a line.
  // The tree never changes shape: picking a node shows its answer in the
  // reading panel beside it (a sheet from the bottom on phones).
  function codexBranch(ch, reader) {
    var count = el('span', { class: 'codex-branch__count', text: readCount(ch.concepts) + ' / ' + ch.concepts.length });
    var branch = el('section', { class: 'codex-branch' }, [
      el('h2', { class: 'codex-branch__head' }, [el('span', { text: ch.title }), count])
    ]);
    reader.counts.push(function () { count.textContent = readCount(ch.concepts) + ' / ' + ch.concepts.length; });
    ch.concepts.forEach(function (cid) { branch.appendChild(codexNode(codex.conceptById[cid], reader)); });
    return branch;
  }

  function codexNode(c, reader) {
    var label = el('span', { class: 'codex-node__label' });
    var row = el('button', { type: 'button', class: 'codex-node__row', 'aria-controls': 'codexAnswer' }, [
      el('span', { class: 'codex-node__gem', 'aria-hidden': 'true' }),
      label
    ]);
    var node = el('div', { class: 'codex-node' }, [row]);

    function paint() {
      var lit = isRead(c.id), fresh = isFresh(c);
      node.className = 'codex-node' + (lit ? ' is-lit' : '') + (fresh ? ' is-fresh' : '') + (reader.current === c.id ? ' is-selected' : '');
      row.setAttribute('aria-pressed', reader.current === c.id ? 'true' : 'false');
      label.innerHTML = '';
      // One line either way, so lighting a page never moves the tree.
      label.appendChild(lit ? el('span', { class: 'codex-node__title', text: c.title }) : el('span', { class: 'codex-node__hook', text: c.hook }));
      var chip = statusChip(c);
      if (fresh) label.appendChild(el('span', { class: 'codex-tag codex-tag--fresh', text: 'Updated' }));
      else if (chip) label.appendChild(chip);
    }
    reader.paint[c.id] = paint;
    row.addEventListener('click', function () { reader.show(c); });
    paint();
    return node;
  }

  function codexReader(content, realm) {
    var panel = el('aside', { id: 'codexAnswer', class: 'codex-answer', 'aria-live': 'polite' });
    var scrim = el('div', { class: 'codex-answer__scrim' });
    // The pane starts hidden; this tab on the right edge opens and hides it.
    var tab = el('button', { type: 'button', class: 'codex-answer-tab', 'aria-controls': 'codexAnswer', 'aria-expanded': 'false' }, [
      el('span', { class: 'codex-answer-tab__chev', 'aria-hidden': 'true', text: '‹' }),
      el('span', { class: 'codex-answer-tab__label', text: 'Answers' })
    ]);
    var reader = { current: null, paint: {}, counts: [], panel: panel, scrim: scrim, tab: tab };

    function setOpen(open) {
      document.body.classList.toggle('has-answer', open);
      tab.setAttribute('aria-expanded', open ? 'true' : 'false');
      tab.setAttribute('aria-label', open ? 'Hide the answers' : 'Show the answers');
      tab.firstChild.textContent = open ? '›' : '‹';
    }
    function hide() { setOpen(false); }
    tab.addEventListener('click', function () { setOpen(!document.body.classList.contains('has-answer')); });

    function closeButton() {
      var b = el('button', { type: 'button', class: 'codex-answer__close', 'aria-label': 'Hide', html: '&times;' });
      b.addEventListener('click', hide);
      return b;
    }

    function empty() {
      var left = realm.conceptIds.length - readCount(realm.conceptIds);
      panel.className = 'codex-answer is-empty';
      panel.innerHTML = '';
      panel.appendChild(el('div', { class: 'codex-answer__top codex-answer__top--end' }, [closeButton()]));
      panel.appendChild(el('div', { class: 'codex-answer__empty' }, [
        el('div', { html: obeliskSVG(realmLevel(realm), realm) }),
        el('span', { class: 'codex-answer__eyebrow', text: realm.title }),
        el('p', { class: 'codex-answer__hint', text: left
          ? 'Pick a diamond on the tree to read its answer here. ' + left + (left === 1 ? ' page is' : ' pages are') + ' still unlit.'
          : 'Every page of ' + realm.title + ' is lit. Pick any diamond to read it again.' })
      ]));
    }

    reader.show = function (c) {
      var prev = reader.current;
      reader.current = c.id;
      var first = !isRead(c.id) || isFresh(c);
      panel.className = 'codex-answer' + (first ? ' is-inking' : '');
      panel.innerHTML = '';
      var closeBtn = closeButton();
      panel.appendChild(el('div', { class: 'codex-answer__top' }, [
        el('span', { class: 'codex-answer__eyebrow', text: c.chapter.title }),
        closeBtn
      ]));
      panel.appendChild(el('h2', { class: 'codex-answer__title', text: c.title }));
      panel.appendChild(el('p', { class: 'codex-answer__hook', text: c.hook }));
      panel.appendChild(el('p', { class: 'codex-answer__lead', text: c.summary }));
      if (c.points && c.points.length) {
        var ul = el('ul', { class: 'list' });
        c.points.forEach(function (pt) { ul.appendChild(el('li', { text: pt })); });
        panel.appendChild(ul);
      }
      if (c.numbers && c.numbers.length) panel.appendChild(factsList(c.numbers));
      if (c.tip) {
        panel.appendChild(el('div', { class: 'codex-tip' }, [
          el('span', { class: 'codex-tip__eyebrow', text: 'Campfire tip' }),
          el('span', { text: c.tip })
        ]));
      }
      var related = (c.related || []).filter(function (id) { return codex.conceptById[id]; }).length;
      var more = el('button', { type: 'button', class: 'codex-link codex-answer__more', text: 'The full guide →' });
      more.addEventListener('click', function () { document.body.classList.remove('has-answer'); goTo('guide/' + c.id); });
      panel.appendChild(el('p', { class: 'codex-answer__foot' }, [
        more,
        related ? el('span', { class: 'codex-answer__extras', text: 'and ' + related + (related === 1 ? ' related guide' : ' related guides') + ' to follow' }) : null
      ]));
      panel.scrollTop = 0;
      setOpen(true);

      if (first) {
        markRead(c);
        reader.counts.forEach(function (f) { f(); });
        refreshRealmHead(content, realm);
      }
      if (prev && prev !== c.id && reader.paint[prev]) reader.paint[prev]();
      reader.paint[c.id]();
    };

    scrim.addEventListener('click', hide);
    empty();
    return reader;
  }

  function refreshRealmHead(content, realm) {
    var lit = readCount(realm.conceptIds), total = realm.conceptIds.length, level = realmLevel(realm);
    var art = $('.codex-realm-head__art', content);
    if (art) art.innerHTML = obeliskSVG(level, realm);
    var eyebrow = $('.codex-realm-head .section-head__eyebrow', content);
    if (eyebrow) eyebrow.textContent = 'Realm ' + realm.numeral + ' · Obelisk ' + LEVEL_NAMES[level].toLowerCase();
    var litEl = $('.codex-realm-head__lit', content);
    if (litEl) litEl.textContent = lit + ' of ' + total + ' pages lit';
    var bar = $('.codex-realm-head__meter .codex-progress', content);
    if (bar) bar.replaceWith(progressBar(lit, total));
    // The fragment only changes when the last page is lit: redraw the page then.
    if (lit === total) {
      var frag = $('.codex-fragment', content);
      if (frag && !frag.classList.contains('is-found')) {
        frag.replaceWith(el('figure', { class: 'codex-fragment is-found block' }, [
          el('span', { class: 'codex-fragment__eyebrow', text: 'Fragment recovered' }),
          el('blockquote', { class: 'codex-fragment__text', text: '“' + realm.fragment.text + '”' }),
          el('figcaption', { class: 'codex-fragment__cite', text: realm.fragment.cite })
        ]));
      }
    } else {
      var locked = $('.codex-fragment__locked', content);
      if (locked) locked.textContent = 'Light all ' + total + ' pages of ' + realm.title + ' to recover it. ' + (total - lit) + ' to go.';
    }
  }

  function renderRealm(content, realm) {
    content.appendChild(crumbs([{ label: 'Codex', route: 'codex' }, { label: realm.title }]));
    var lit = readCount(realm.conceptIds);
    var total = realm.conceptIds.length;
    var level = realmLevel(realm);

    content.appendChild(el('div', { class: 'codex-realm-head' + (realm.tone ? ' codex-realm--' + realm.tone : '') }, [
      el('div', { class: 'codex-realm-head__art', html: obeliskSVG(level, realm) }),
      el('div', { class: 'section-head codex-realm-head__text' }, [
        el('div', { class: 'section-head__eyebrow', text: 'Realm ' + realm.numeral + ' · Obelisk ' + LEVEL_NAMES[level].toLowerCase() }),
        el('h1', { text: realm.title }),
        el('p', { class: 'section-head__dek', text: realm.dek }),
        el('div', { class: 'codex-realm-head__meter' }, [
          el('span', { class: 'codex-realm-head__lit', text: lit + ' of ' + total + ' pages lit' }),
          progressBar(lit, total)
        ])
      ])
    ]));

    var reader = codexReader(content, realm);
    var tree = el('div', { class: 'codex-tree' });
    realm.chapters.forEach(function (ch) { tree.appendChild(codexBranch(ch, reader)); });
    content.appendChild(el('div', { class: 'codex-reader block' }, [tree, reader.panel, reader.scrim, reader.tab]));
    document.body.classList.add('has-reader');

    // The fragment: the realm's reward for lighting every page.
    if (realm.fragment) {
      if (lit === total) {
        content.appendChild(el('figure', { class: 'codex-fragment is-found block' }, [
          el('span', { class: 'codex-fragment__eyebrow', text: 'Fragment recovered' }),
          el('blockquote', { class: 'codex-fragment__text', text: '“' + realm.fragment.text + '”' }),
          el('figcaption', { class: 'codex-fragment__cite', text: realm.fragment.cite })
        ]));
      } else {
        content.appendChild(el('figure', { class: 'codex-fragment block' }, [
          el('span', { class: 'codex-fragment__eyebrow', text: 'A fragment, still faded' }),
          el('p', { class: 'codex-fragment__locked', text: 'Light all ' + total + ' pages of ' + realm.title + ' to recover it. ' + (total - lit) + ' to go.' })
        ]));
      }
    }

    var idx = codex.realms.indexOf(realm);
    content.appendChild(pager(
      idx > 0 ? { label: codex.realms[idx - 1].title, route: 'realm/' + codex.realms[idx - 1].id } : null,
      idx < codex.realms.length - 1 ? { label: codex.realms[idx + 1].title, route: 'realm/' + codex.realms[idx + 1].id } : null
    ));
  }

  // A guide's key numbers as a ledger: what it is on the left, the number on
  // the right, joined by a dotted leader.
  function factsList(numbers, cls) {
    var dl = el('dl', { class: 'codex-facts' + (cls ? ' ' + cls : '') });
    dl.appendChild(el('div', { class: 'codex-facts__head', text: 'At a glance' }));
    numbers.forEach(function (row) {
      dl.appendChild(el('div', { class: 'codex-facts__row' }, [
        el('dt', { text: row[0] }),
        el('dd', { text: row[1] })
      ]));
    });
    return dl;
  }

  function renderGuide(content, c) {
    var wasRead = isRead(c.id);
    var wasFresh = isFresh(c);
    content.appendChild(crumbs([
      { label: 'Codex', route: 'codex' },
      { label: c.realm.title, route: 'realm/' + c.realm.id },
      { label: c.chapter.title }
    ]));

    var article = el('article', { class: 'codex-guide' + (wasRead && !wasFresh ? '' : ' is-inking') });
    var badges = el('div', { class: 'section-head__badges' }, [statusChip(c)]);
    if (wasFresh) badges.appendChild(el('span', { class: 'codex-tag codex-tag--fresh', text: 'Updated since you read it' }));

    article.appendChild(el('div', { class: 'section-head' }, [
      el('h1', { text: c.title }),
      el('p', { class: 'section-head__dek codex-guide__hook', text: c.hook }),
      badges.childNodes.length ? badges : null
    ]));

    article.appendChild(el('p', { class: 'codex-guide__lead block', text: c.summary }));

    if (c.points && c.points.length) {
      var ul = el('ul', { class: 'list' });
      c.points.forEach(function (p) { ul.appendChild(el('li', { text: p })); });
      article.appendChild(el('div', { class: 'block list-block' }, [ul]));
    }

    if (c.numbers && c.numbers.length) article.appendChild(factsList(c.numbers, 'block'));

    if (c.tip) {
      article.appendChild(el('div', { class: 'codex-tip block' }, [
        el('span', { class: 'codex-tip__eyebrow', text: 'Campfire tip' }),
        el('span', { text: c.tip })
      ]));
    }

    var related = (c.related || []).map(function (id) { return codex.conceptById[id]; }).filter(Boolean);
    if (related.length) {
      article.appendChild(el('h2', { class: 'block--h codex-h', text: 'Follow the thread' }));
      var grid = el('div', { class: 'codex-list block' });
      related.forEach(function (r) { grid.appendChild(conceptCard(r, { compact: true, eyebrow: r.realm.title })); });
      article.appendChild(grid);
    }

    var records = (c.record || []).filter(function (id) { return state.sectionsById[id]; });
    if (records.length) {
      var rec = el('p', { class: 'codex-record' }, [el('span', { class: 'codex-record__label', text: 'The full record' })]);
      records.forEach(function (id) {
        var b = el('button', { type: 'button', class: 'codex-link', text: state.sectionsById[id].title + ' →' });
        b.addEventListener('click', function () { goTo(id); });
        rec.appendChild(b);
      });
      article.appendChild(rec);
    }

    content.appendChild(article);

    var idx = codex.order.indexOf(c.id);
    var prev = codex.conceptById[codex.order[idx - 1]];
    var next = codex.conceptById[codex.order[idx + 1]];
    content.appendChild(pager(
      prev ? { label: isRead(prev.id) ? prev.title : prev.hook, route: 'guide/' + prev.id } : null,
      next ? { label: isRead(next.id) ? next.title : next.hook, route: 'guide/' + next.id } : null
    ));

    markRead(c);
  }

  function pager(prev, next) {
    var nav = el('div', { class: 'pagenav' });
    [[prev, '← Previous', 'pagenav__btn--prev'], [next, 'Next →', 'pagenav__btn--next']].forEach(function (p) {
      var btn = el('button', { class: 'pagenav__btn ' + p[2], type: 'button' });
      if (p[0]) {
        btn.appendChild(el('span', { class: 'pagenav__dir', text: p[1] }));
        btn.appendChild(el('span', { class: 'pagenav__title', text: p[0].label }));
        btn.addEventListener('click', function () { goTo(p[0].route); });
      } else {
        btn.hidden = true;
      }
      nav.appendChild(btn);
    });
    return nav;
  }

  /* -- Sidebar: realms with their progress, and guide search -- */

  function codexNavGroup() {
    var groupEl = el('div', { class: 'nav-group nav-group--codex' });
    var items = el('div', { class: 'nav-group__items' });
    codex.realms.forEach(function (realm) {
      var btn = el('button', { class: 'nav-item nav-item--realm', type: 'button', 'data-id': 'realm/' + realm.id, 'data-title': realm.title.toLowerCase() }, [
        el('span', { class: 'nav-item__glyph', html: obeliskSVG(realmLevel(realm), realm) }),
        el('span', { class: 'nav-item__label', text: realm.title }),
        el('span', { class: 'nav-item__count', text: readCount(realm.conceptIds) + '/' + realm.conceptIds.length })
      ]);
      btn.addEventListener('click', function () { clearSearch(); goTo('realm/' + realm.id); closeNav(); });
      items.appendChild(btn);
    });
    groupEl.appendChild(el('div', { class: 'nav-heading', text: 'Realms' }));
    groupEl.appendChild(items);
    return groupEl;
  }

  function refreshCodexNav() {
    codex.realms.forEach(function (realm) {
      var btn = $('.nav-item[data-id="realm/' + realm.id + '"]');
      if (!btn) return;
      $('.nav-item__glyph', btn).innerHTML = obeliskSVG(realmLevel(realm), realm);
      $('.nav-item__count', btn).textContent = readCount(realm.conceptIds) + '/' + realm.conceptIds.length;
    });
    var codexBtn = $('.nav-item[data-id="codex"] .nav-item__count');
    if (codexBtn) codexBtn.textContent = readCount() + '/' + codex.order.length;
    var tabCount = $('.sidebar-tab[data-tab="guides"] .sidebar-tab__count');
    if (tabCount) tabCount.textContent = readCount() + '/' + codex.order.length;
  }

  function findConcepts(query) {
    if (!query || !codex.data) return [];
    var words = query.split(/\s+/).filter(Boolean);
    var scored = [];
    codex.order.forEach(function (id) {
      var c = codex.conceptById[id];
      var title = c.title.toLowerCase();
      var body = (c.hook + ' ' + c.summary + ' ' + (c.points || []).join(' ') + ' ' + c.chapter.title + ' ' + c.realm.title).toLowerCase();
      var score = 0;
      for (var i = 0; i < words.length; i++) {
        if (title.indexOf(words[i]) !== -1) score += 3;
        else if (body.indexOf(words[i]) !== -1) score += 1;
        else return;
      }
      scored.push({ c: c, score: score });
    });
    scored.sort(function (a, b) { return b.score - a.score; });
    return scored;
  }

  /* ---------------- Boot ---------------- */

  fetch('data/game-data.json', { cache: 'no-cache' })
    .then(function (r) {
      if (!r.ok) throw new Error('Could not load game-data.json (' + r.status + ')');
      return r.json();
    })
    .then(function (data) {
      state.data = data;
      data.sections.forEach(function (s) {
        state.sectionsById[s.id] = s;
      });
      data.nav.forEach(function (group) {
        group.items.forEach(function (id) {
          if (state.sectionsById[id]) state.sectionOrder.push(id);
        });
      });
      initCodex();
      // The Elevator Pitch (the first pinned page) is the landing page, and
      // the logo leads back to it. Without one: the Codex, then the first page.
      var home = codex.data ? 'codex' : state.sectionOrder[0];
      data.nav.some(function (group) {
        if (!group.pinned) return false;
        if (state.sectionsById[group.items[0]]) home = group.items[0];
        return true;
      });
      state.home = home;
      buildShell();
      var initial = (location.hash || '').replace('#', '') || home;
      if (!routeExists(initial)) initial = home;
      goTo(initial, { replace: true });
    })
    .catch(function (err) {
      document.getElementById('main').innerHTML =
        '<div class="content"><p class="block--p">Could not load the archive data (' +
        (err && err.message ? err.message : 'unknown error') +
        '). Check that <code>data/game-data.json</code> is reachable from this page.</p></div>';
      console.error(err);
    });

  /* ---------------- Shell (sidebar, topbar) ---------------- */

  function buildShell() {
    document.title = state.data.site.title;
    $('#brandMark').textContent = state.data.site.title;
    var updated = latestUpdate();
    $('#brandSub').textContent = 'Build ' + state.data.site.build + ' · ' + formatDate(updated);
    $('#brandSub').title = 'Build ' + state.data.site.build + ', updated ' + formatDate(updated) + ' — see what changed';
    $('#brandSub').addEventListener('click', function () {
      if (state.sectionsById.updates) {
        goTo('updates');
        closeNav();
      }
    });
    $$('.home-link').forEach(function (a) {
      a.addEventListener('click', function (e) {
        e.preventDefault();
        clearSearch();
        goTo(state.home);
        closeNav();
      });
    });

    buildNav();
    buildSearch();

    var ideaToggle = $('#hideIdeasToggle');
    try { state.hideIdeas = localStorage.getItem('stillmarch-hide-ideas') === '1'; } catch (e) {}
    ideaToggle.checked = state.hideIdeas;
    ideaToggle.addEventListener('change', function () {
      state.hideIdeas = ideaToggle.checked;
      try { localStorage.setItem('stillmarch-hide-ideas', state.hideIdeas ? '1' : '0'); } catch (e) {}
      applyIdeaVisibility();
    });

    $('#hamburger').addEventListener('click', function () {
      document.querySelector('.app').classList.add('nav-open');
    });
    $('#scrim').addEventListener('click', closeNav);

    // Dark is the default, as on stillmarch.com; light is an opt-in.
    var themeToggle = $('#themeToggle');
    function setTheme(light) {
      if (light) document.documentElement.setAttribute('data-theme', 'light');
      else document.documentElement.removeAttribute('data-theme');
      themeToggle.textContent = light ? '\u263D Dark' : '\u2600 Light';
    }
    var saved = null;
    try { saved = localStorage.getItem('stillmarch-theme'); } catch (e) {}
    setTheme(saved === 'light');
    themeToggle.addEventListener('click', function () {
      var light = document.documentElement.getAttribute('data-theme') !== 'light';
      setTheme(light);
      try {
        if (light) localStorage.setItem('stillmarch-theme', 'light');
        else localStorage.removeItem('stillmarch-theme');
      } catch (e) {}
    });

    window.addEventListener('hashchange', function () {
      var id = (location.hash || '').replace('#', '');
      if (id && routeExists(id) && id !== state.currentRoute) {
        route(id);
      }
    });
  }

  function closeNav() {
    document.querySelector('.app').classList.remove('nav-open');
  }

  function loadCollapsedGroups() {
    try {
      var raw = localStorage.getItem('stillmarch-collapsed-groups');
      return raw ? new Set(JSON.parse(raw)) : new Set();
    } catch (e) { return new Set(); }
  }

  function saveCollapsedGroups() {
    try {
      localStorage.setItem('stillmarch-collapsed-groups', JSON.stringify(Array.from(state.collapsedGroups)));
    } catch (e) {}
  }

  // The sidebar has two tabs: the Guides (the Codex and its realms) and
  // the Record (What's New and the system pages, patch by patch).
  function buildTabs() {
    var tabs = el('div', { class: 'sidebar-tabs', role: 'tablist', 'aria-label': 'Sidebar' });
    var guides = el('button', { type: 'button', class: 'sidebar-tab', role: 'tab', 'data-tab': 'guides', 'aria-controls': 'paneGuides' }, [
      el('span', { class: 'sidebar-tab__label', text: 'Guides' }),
      el('span', { class: 'sidebar-tab__count', text: readCount() + '/' + codex.order.length })
    ]);
    var record = el('button', { type: 'button', class: 'sidebar-tab', role: 'tab', 'data-tab': 'record', 'aria-controls': 'paneRecord' }, [
      el('span', { class: 'sidebar-tab__label', text: 'Record' })
    ]);
    [guides, record].forEach(function (b) {
      b.addEventListener('click', function () { setTab(b.getAttribute('data-tab')); });
    });
    tabs.appendChild(guides);
    tabs.appendChild(record);
    var brand = $('.sidebar .brand');
    brand.parentNode.insertBefore(tabs, brand.nextSibling);
  }

  function setTab(tab) {
    if (!codex.data) tab = 'record';
    state.tab = tab;
    $$('.sidebar-tab').forEach(function (b) {
      var on = b.getAttribute('data-tab') === tab;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    var pg = $('#paneGuides');
    var pr = $('#paneRecord');
    if (pg) pg.hidden = tab !== 'guides';
    if (pr) pr.hidden = tab !== 'record';
  }

  // Lowercased text of a record page, for search.
  function sectionText(section) {
    if (section._text != null) return section._text;
    var parts = [section.title, section.dek || ''];
    (section.blocks || []).forEach(function (b) {
      if (b.text) parts.push(b.text);
      (b.items || []).forEach(function (i) { parts.push(typeof i === 'object' ? i.text : i); });
      (b.headers || []).forEach(function (h) { parts.push(h); });
      (b.rows || []).forEach(function (r) { parts.push(r.join(' ')); });
      if (b.caption) parts.push(b.caption);
    });
    section._text = parts.join(' ').toLowerCase();
    return section._text;
  }

  function buildNav() {
    state.collapsedGroups = loadCollapsedGroups();
    var wrap = $('#navGroups');
    wrap.innerHTML = '';
    var paneGuides = el('div', { id: 'paneGuides', class: 'nav-pane', role: 'tabpanel' });
    var paneRecord = el('div', { id: 'paneRecord', class: 'nav-pane', role: 'tabpanel' });
    wrap.appendChild(paneGuides);
    wrap.appendChild(paneRecord);

    if (codex.data) {
      var codexBtn = el('button', { class: 'nav-item nav-item--codex', type: 'button', 'data-id': 'codex', 'data-title': 'the codex' }, [
        el('span', { class: 'nav-item__label', text: 'The Codex' }),
        el('span', { class: 'nav-item__count', text: readCount() + '/' + codex.order.length })
      ]);
      codexBtn.addEventListener('click', function () { clearSearch(); goTo('codex'); closeNav(); });
      var indexBtn = el('button', { class: 'nav-item', type: 'button', 'data-id': 'codex/index', 'data-title': 'every concept index' }, [
        el('span', { class: 'nav-item__label', text: 'Every concept' })
      ]);
      indexBtn.addEventListener('click', function () { clearSearch(); goTo('codex/index'); closeNav(); });
      paneGuides.appendChild(el('div', { class: 'nav-group nav-group--pinned' }, [
        el('div', { class: 'nav-group__items' }, [codexBtn, indexBtn])
      ]));
      paneGuides.appendChild(codexNavGroup());
      buildTabs();
    }

    var ideaToggle = $('.idea-toggle');
    if (ideaToggle) paneRecord.appendChild(ideaToggle);

    // Pinned pages (the Pitch, What's New) are links in the top bar, so
    // they show whatever tab the sidebar is on.
    var top = $('#topNav');
    top.innerHTML = '';

    state.data.nav.forEach(function (group) {
      var collapsed = !group.pinned && state.collapsedGroups.has(group.group);
      var groupEl = el('div', { class: 'nav-group' + (group.pinned ? ' nav-group--pinned' : '') + (collapsed ? ' is-collapsed' : ''), 'data-group': group.group });

      var titleBtn = el('button', {
        class: 'nav-group__title', type: 'button',
        'aria-expanded': collapsed ? 'false' : 'true'
      }, [
        el('span', { class: 'nav-group__chevron', html: '&#9656;' }),
        el('span', { text: group.group })
      ]);

      var itemsWrap = el('div', { class: 'nav-group__items' });
      itemsWrap.hidden = collapsed;

      titleBtn.addEventListener('click', function () {
        var nowCollapsed = !groupEl.classList.contains('is-collapsed');
        groupEl.classList.toggle('is-collapsed', nowCollapsed);
        itemsWrap.hidden = nowCollapsed;
        titleBtn.setAttribute('aria-expanded', nowCollapsed ? 'false' : 'true');
        if (nowCollapsed) state.collapsedGroups.add(group.group);
        else state.collapsedGroups.delete(group.group);
        saveCollapsedGroups();
      });

      group.items.forEach(function (id) {
        var section = state.sectionsById[id];
        if (!section) return;
        var dot = null;
        if (section.status) {
          dot = el('span', { class: 'nav-item__dot' });
          dot.style.background = 'var(--' + section.status + ')';
        }
        if (section.generated === 'updates-timeline' && latestUpdate() > loadSeenUpdate()) {
          dot = el('span', { class: 'nav-item__new', text: 'New' });
        }
        var btn = el('button', { class: 'nav-item', type: 'button', 'data-id': id, 'data-title': section.title.toLowerCase() }, [
          el('span', { text: section.title }),
          dot
        ]);
        btn.addEventListener('click', function () {
          clearSearch();
          goTo(id);
          closeNav();
        });
        itemsWrap.appendChild(btn);
      });

      if (group.pinned) {
        // The home page is reached through the logo, so it gets no link here.
        $$('.nav-item', itemsWrap).forEach(function (b) {
          if (b.getAttribute('data-id') === state.home) return;
          b.classList.add('topbar__link');
          top.appendChild(b);
        });
        return;
      }
      groupEl.appendChild(titleBtn);
      groupEl.appendChild(itemsWrap);
      paneRecord.appendChild(groupEl);
    });

    setTab(codex.data ? 'guides' : 'record');
  }

  function expandGroupFor(id) {
    var groupEl = null;
    $$('.nav-group').forEach(function (g) {
      if ($('.nav-item[data-id="' + id + '"]', g)) groupEl = g;
    });
    if (!groupEl || !groupEl.classList.contains('is-collapsed')) return;
    groupEl.classList.remove('is-collapsed');
    $('.nav-group__items', groupEl).hidden = false;
    $('.nav-group__title', groupEl).setAttribute('aria-expanded', 'true');
    state.collapsedGroups.delete(groupEl.getAttribute('data-group'));
    saveCollapsedGroups();
  }

  /* -- Search: one box in the top bar for the guides and the record -- */

  var search = { rows: [], current: -1 };

  function recordHits(query) {
    var words = query.split(/\s+/).filter(Boolean);
    var hits = [];
    state.data.nav.forEach(function (group) {
      group.items.forEach(function (id) {
        var section = state.sectionsById[id];
        if (!section) return;
        var title = section.title.toLowerCase();
        var text = sectionText(section);
        var score = 0;
        for (var i = 0; i < words.length; i++) {
          if (title.indexOf(words[i]) !== -1) score += 3;
          else if (text.indexOf(words[i]) !== -1) score += 1;
          else return;
        }
        hits.push({ section: section, group: group.pinned ? state.data.site.title : group.group, score: score });
      });
    });
    hits.sort(function (a, b) { return b.score - a.score; });
    return hits;
  }

  function searchRow(title, sub, mark, open) {
    var i = search.rows.length;
    var row = el('button', { type: 'button', class: 'search-result', role: 'option', id: 'searchResult' + i }, [
      mark ? el('span', { class: 'search-result__mark', html: mark }) : null,
      el('span', { class: 'search-result__text' }, [
        el('span', { class: 'search-result__title', text: title }),
        el('span', { class: 'search-result__sub', text: sub })
      ])
    ]);
    // Keep the box open long enough for the click to land.
    row.addEventListener('mousedown', function (e) { e.preventDefault(); });
    row.addEventListener('click', function () { pickResult(i); });
    row.addEventListener('mousemove', function () { if (search.current !== i) setCurrent(i); });
    search.rows.push({ el: row, open: open });
    return row;
  }

  function runSearch(raw) {
    var query = (raw || '').trim().toLowerCase();
    var box = $('#searchResults');
    box.innerHTML = '';
    search.rows = [];
    search.current = -1;
    if (!query) { showResults(false); return; }

    var guides = findConcepts(query);
    var records = recordHits(query);
    var MAX = 6;
    if (guides.length) {
      box.appendChild(el('div', { class: 'search-results__head', text: 'Guides · ' + guides.length }));
      guides.slice(0, MAX).forEach(function (s) {
        var c = s.c;
        box.appendChild(searchRow(c.title, c.realm.title + ' · ' + c.chapter.title, isRead(c.id) ? '&#9670;' : '&#9671;',
          function () { goTo('guide/' + c.id); }));
      });
      if (guides.length > MAX) box.appendChild(el('div', { class: 'search-results__more', text: (guides.length - MAX) + ' more guides — try more words' }));
    }
    if (records.length) {
      box.appendChild(el('div', { class: 'search-results__head', text: 'The Record · ' + records.length }));
      records.slice(0, MAX).forEach(function (h) {
        box.appendChild(searchRow(h.section.title, h.group, null, function () { goTo(h.section.id); }));
      });
      if (records.length > MAX) box.appendChild(el('div', { class: 'search-results__more', text: (records.length - MAX) + ' more record pages — try more words' }));
    }
    if (!guides.length && !records.length) {
      box.appendChild(el('div', { class: 'search-results__none', text: 'Nothing in the guides or the record matches “' + raw.trim() + '”.' }));
    }
    showResults(true);
  }

  function showResults(on) {
    $('#searchResults').hidden = !on;
    $('#search').setAttribute('aria-expanded', on ? 'true' : 'false');
  }

  function setCurrent(i) {
    if (search.current >= 0 && search.rows[search.current]) search.rows[search.current].el.classList.toggle('is-current', false);
    search.current = i;
    var input = $('#search');
    if (i < 0 || !search.rows[i]) { input.removeAttribute('aria-activedescendant'); return; }
    var row = search.rows[i].el;
    row.classList.add('is-current');
    row.scrollIntoView({ block: 'nearest' });
    input.setAttribute('aria-activedescendant', row.id);
  }

  function pickResult(i) {
    var r = search.rows[i];
    if (!r) return;
    clearSearch();
    $('#search').blur();
    closeNav();
    r.open();
  }

  function clearSearch() {
    var input = $('#search');
    if (!input) return;
    input.value = '';
    runSearch('');
    $('#topbar').classList.toggle('is-searching', false);
  }

  function buildSearch() {
    var input = $('#search');
    var bar = $('#topbar');
    input.addEventListener('input', function () { runSearch(input.value); });
    input.addEventListener('focus', function () { if (input.value) runSearch(input.value); });
    input.addEventListener('blur', function () {
      setTimeout(function () {
        showResults(false);
        if (!input.value) bar.classList.toggle('is-searching', false);
      }, 120);
    });
    input.addEventListener('keydown', function (e) {
      var n = search.rows.length;
      if (e.key === 'ArrowDown' && n) { e.preventDefault(); setCurrent((search.current + 1) % n); }
      else if (e.key === 'ArrowUp' && n) { e.preventDefault(); setCurrent(search.current <= 0 ? n - 1 : search.current - 1); }
      else if (e.key === 'Enter' && n) { e.preventDefault(); pickResult(search.current >= 0 ? search.current : 0); }
      else if (e.key === 'Escape') { e.preventDefault(); if (input.value) clearSearch(); else input.blur(); }
    });
    // Phones: the search icon opens the box across the bar.
    $('#searchToggle').addEventListener('click', function () {
      bar.classList.toggle('is-searching', true);
      input.focus();
    });
    // "/" jumps to search from anywhere on the page.
    document.addEventListener('keydown', function (e) {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
      var t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      e.preventDefault();
      bar.classList.toggle('is-searching', true);
      input.focus();
    });
  }

  function applyIdeaVisibility() {
    $$('[data-status-item="idea"]').forEach(function (node) {
      node.hidden = state.hideIdeas;
    });
  }

  /* ---------------- Routing / render ---------------- */

  function routeExists(id) {
    if (!id) return false;
    if (codex.data) {
      if (id === 'codex' || id === 'codex/index') return true;
      var m = /^(realm|guide)\/(.+)$/.exec(id);
      if (m) return m[1] === 'realm' ? !!codex.realmById[m[2]] : !!codex.conceptById[m[2]];
    }
    return !!state.sectionsById[id];
  }

  function routeTitle(id) {
    if (state.sectionsById[id]) return state.sectionsById[id].title;
    if (id === 'codex') return codex.data.title;
    if (id === 'codex/index') return 'Every concept';
    var m = /^(realm|guide)\/(.+)$/.exec(id);
    if (m) return m[1] === 'realm' ? codex.realmById[m[2]].title : codex.conceptById[m[2]].title;
    return id;
  }

  function goTo(id, opts) {
    opts = opts || {};
    if (!routeExists(id)) return;
    if (opts.replace) {
      history.replaceState(null, '', '#' + id);
    } else if (location.hash !== '#' + id) {
      location.hash = id;
    }
    route(id);
  }

  // Record pages render as before; Codex routes render here.
  function route(id) {
    document.body.classList.remove('has-answer', 'has-reader');
    if (state.sectionsById[id]) {
      render(id);
      return;
    }
    state.currentRoute = id;
    state.currentId = null;
    trackView(id);
    if (state.tab !== 'guides') setTab('guides');

    var m = /^(realm|guide)\/(.+)$/.exec(id);
    var navId = id === 'codex/index' ? 'codex' : id;
    if (m && m[1] === 'guide') navId = 'realm/' + codex.conceptById[m[2]].realm.id;
    $$('.nav-item').forEach(function (btn) {
      btn.classList.toggle('active', btn.getAttribute('data-id') === navId);
    });

    var main = $('#main');
    main.innerHTML = '';
    var content = el('div', { class: 'content content--codex' });
    if (id === 'codex') renderCodexHome(content);
    else if (id === 'codex/index') renderCodexIndex(content);
    else if (m[1] === 'realm') renderRealm(content, codex.realmById[m[2]]);
    else renderGuide(content, codex.conceptById[m[2]]);
    main.appendChild(content);
    main.scrollTop = 0;
    window.scrollTo(0, 0);
  }

  /* ---------------- Analytics (GoatCounter) ---------------- */

  // Sections live behind #hashes, so GoatCounter's automatic count on page
  // load only ever sees "/". Count each section as its own page view instead.
  function trackView(id) {
    if (state.trackedId === id) return;
    var gc = window.goatcounter;
    if (!gc || !gc.count) {
      state.pendingTrackId = id;
      return;
    }
    state.trackedId = id;
    state.pendingTrackId = null;
    gc.count({ path: location.pathname + '#' + id, title: routeTitle(id) });
  }

  var gcScript = document.getElementById('goatcounter');
  if (gcScript) {
    gcScript.addEventListener('load', function () {
      if (state.pendingTrackId) trackView(state.pendingTrackId);
    });
  }

  function render(id) {
    var section = state.sectionsById[id];
    if (!section) return;
    state.currentId = id;
    state.currentRoute = id;
    trackView(id);
    if (state.tab !== 'record' && id !== state.home && !$('#topNav .nav-item[data-id="' + id + '"]')) setTab('record');

    expandGroupFor(id);
    $$('.nav-item').forEach(function (btn) {
      btn.classList.toggle('active', btn.getAttribute('data-id') === id);
    });

    var main = $('#main');
    main.innerHTML = '';
    var content = el('div', { class: 'content' });

    if (section.hero) content.appendChild(renderHero(section.hero));

    var head = el('div', { class: 'section-head' });
    var eyebrow = findGroupFor(id);
    head.appendChild(el('div', { class: 'section-head__eyebrow', text: eyebrow }));
    head.appendChild(el('h1', { text: section.title }));
    if (section.dek) head.appendChild(el('p', { class: 'section-head__dek', text: section.dek }));
    if (section.status) {
      var badges = el('div', { class: 'section-head__badges' }, [badge(section.status)]);
      head.appendChild(badges);
    }
    content.appendChild(head);

    (section.blocks || []).forEach(function (block) {
      var node = renderBlock(block);
      if (node) content.appendChild(node);
    });

    if (section.generated === 'backlog-index') {
      content.appendChild(buildBacklogIndex(id));
    }

    if (section.generated === 'updates-timeline') {
      content.appendChild(buildUpdatesTimeline());
    }

    content.appendChild(buildPageNav(id));

    main.appendChild(content);
    applyIdeaVisibility();
    main.scrollTop = 0;
    window.scrollTo(0, 0);
  }

  function buildBacklogIndex(selfId) {
    var wrap = el('div', { class: 'backlog-index block' });

    var wholeSections = [];
    var itemized = [];

    state.sectionOrder.forEach(function (id) {
      if (id === selfId) return;
      var section = state.sectionsById[id];
      if (section.status === 'idea') {
        wholeSections.push(section);
        return;
      }
      var found = [];
      (section.blocks || []).forEach(function (block) {
        if (block.type === 'p' && block.status === 'idea') {
          found.push(block.text);
        } else if (block.type === 'note' && block.status === 'idea') {
          found.push(block.text);
        } else if (block.type === 'list' || block.type === 'olist') {
          block.items.forEach(function (item) {
            var isObj = typeof item === 'object';
            var status = isObj ? item.status : block.status;
            if (status === 'idea') found.push(isObj ? item.text : item);
          });
        }
      });
      if (found.length) itemized.push({ section: section, items: found });
    });

    var total = wholeSections.length + itemized.reduce(function (n, g) { return n + g.items.length; }, 0);
    wrap.appendChild(el('p', {
      class: 'backlog-index__summary',
      text: total + ' idea' + (total === 1 ? '' : 's') + ' on record across ' + (wholeSections.length + itemized.length) + ' page' + ((wholeSections.length + itemized.length) === 1 ? '' : 's') + '.'
    }));

    if (wholeSections.length) {
      wrap.appendChild(el('h2', { class: 'block--h', text: 'Entire systems, not started' }));
      var cards = el('div', { class: 'backlog-cards' });
      wholeSections.forEach(function (section) {
        var card = el('button', { class: 'backlog-card', type: 'button' }, [
          el('span', { class: 'backlog-card__eyebrow', text: findGroupFor(section.id) }),
          el('span', { class: 'backlog-card__title', text: section.title }),
          section.dek ? el('span', { class: 'backlog-card__dek', text: section.dek }) : null
        ]);
        card.addEventListener('click', function () { goTo(section.id); });
        cards.appendChild(card);
      });
      wrap.appendChild(cards);
    }

    if (itemized.length) {
      wrap.appendChild(el('h2', { class: 'block--h', text: 'Ideas floated inside live systems' }));
      itemized.forEach(function (group) {
        var box = el('div', { class: 'backlog-group' });
        var head = el('button', { class: 'backlog-group__head', type: 'button' }, [
          el('span', { class: 'backlog-group__eyebrow', text: findGroupFor(group.section.id) }),
          el('span', { class: 'backlog-group__title', text: group.section.title + ' →' })
        ]);
        head.addEventListener('click', function () { goTo(group.section.id); });
        box.appendChild(head);
        var ul = el('ul', { class: 'list' });
        group.items.forEach(function (text) {
          ul.appendChild(el('li', { text: text }));
        });
        box.appendChild(ul);
        wrap.appendChild(box);
      });
    }

    if (!total) {
      wrap.appendChild(el('p', { class: 'backlog-index__summary', text: 'Nothing left on the backlog — everything proposed has shipped.' }));
    }

    return wrap;
  }

  function buildUpdatesTimeline() {
    var wrap = el('div', { class: 'timeline block' });
    var updates = state.data.updates || [];
    if (!updates.length) return wrap;

    // Anything newer than the last time this viewer opened the page gets a
    // "New" mark; opening the page counts as having seen everything.
    var seen = loadSeenUpdate();
    var latest = updates[0].date;
    saveSeenUpdate(latest);
    var navNew = $('.nav-item[data-id="updates"] .nav-item__new');
    if (navNew) navNew.remove();

    var oldest = updates[updates.length - 1].date;
    wrap.appendChild(el('p', {
      class: 'timeline__summary',
      text: updates.length + ' update' + (updates.length === 1 ? '' : 's') + ' since ' + formatDate(oldest) + '. Last updated ' + formatDate(latest) + '.'
    }));

    var days = [];
    updates.forEach(function (u) {
      var day = days[days.length - 1];
      if (!day || day.date !== u.date) {
        day = { date: u.date, items: [] };
        days.push(day);
      }
      day.items.push(u);
    });

    days.forEach(function (day) {
      var dayEl = el('section', { class: 'timeline__day' });
      var when = describeDay(day.date);
      dayEl.appendChild(el('h2', { class: 'timeline__date' }, [
        el('time', { datetime: day.date, title: formatDate(day.date), text: when.label }),
        el('span', { class: 'timeline__ago', text: when.detail })
      ]));
      var ol = el('ol', { class: 'timeline__entries' });
      day.items.forEach(function (u) {
        var isNew = seen && u.date > seen;
        var li = el('li', { class: 'timeline__entry' + (isNew ? ' is-new' : '') });
        var head = el('div', { class: 'timeline__head' }, [
          el('span', { class: 'timeline__title', text: u.title }),
          u.kind === 'site' ? el('span', { class: 'timeline__kind', text: 'Site' }) : null,
          isNew ? el('span', { class: 'timeline__new', text: 'New' }) : null
        ]);
        li.appendChild(head);
        li.appendChild(el('p', { class: 'timeline__text', text: u.text }));
        var links = (u.sections || []).filter(function (sid) { return state.sectionsById[sid]; });
        if (links.length) {
          var linkList = el('span', { class: 'timeline__link-list' });
          var linkRow = el('div', { class: 'timeline__links' }, [
            el('span', { class: 'timeline__links-label', text: 'Pages' }),
            linkList
          ]);
          links.forEach(function (sid) {
            var a = el('button', { class: 'timeline__link', type: 'button', text: state.sectionsById[sid].title });
            a.addEventListener('click', function () { goTo(sid); });
            linkList.appendChild(a);
          });
          li.appendChild(linkRow);
        }
        ol.appendChild(li);
      });
      dayEl.appendChild(ol);
      wrap.appendChild(dayEl);
    });

    return wrap;
  }

  function findGroupFor(id) {
    var found = 'The Chronicles';
    state.data.nav.forEach(function (g) {
      if (g.items.indexOf(id) !== -1) found = g.group;
    });
    return found;
  }

  function renderHero(hero) {
    var fig = el('figure', { class: 'hero hero--' + (hero.shape || 'wide') });
    var img = { src: hero.src, alt: hero.alt || '', loading: 'eager', decoding: 'async' };
    if (hero.srcset) img.srcset = hero.srcset;
    fig.appendChild(el('img', img));
    return fig;
  }

  function renderBlock(block) {
    switch (block.type) {
      case 'p': {
        var p = el('p', { class: 'block block--p' + (block.status ? ' is-annotated' : '') });
        p.appendChild(document.createTextNode(block.text));
        if (block.status) {
          p.setAttribute('data-status-item', block.status);
          p.appendChild(document.createElement('br'));
          p.appendChild(badge(block.status));
        }
        return p;
      }
      case 'h':
        return el('h2', { class: 'block--h', text: block.text });
      case 'list':
      case 'olist': {
        var tag = block.type === 'olist' ? 'ol' : 'ul';
        var list = el(tag, { class: block.type });
        var hasOwnItemStatus = block.items.some(function (item) {
          return typeof item === 'object' && item.status;
        });
        block.items.forEach(function (item) {
          var isObj = typeof item === 'object';
          var text = isObj ? item.text : item;
          var itemStatus = isObj ? item.status : null;
          var li = el('li', {});
          if (itemStatus) {
            li.setAttribute('data-status-item', itemStatus);
            li.appendChild(document.createTextNode(text));
            li.appendChild(document.createElement('br'));
            var b = badge(itemStatus);
            if (b) {
              b.classList.add('li-badge');
              li.appendChild(b);
            }
          } else {
            li.appendChild(document.createTextNode(text));
          }
          list.appendChild(li);
        });
        var wrap = el('div', { class: 'block list-block' });
        if (block.status && !hasOwnItemStatus) {
          wrap.setAttribute('data-status-item', block.status);
          var headBadge = badge(block.status);
          if (headBadge) {
            headBadge.classList.add('list-block__badge');
            wrap.appendChild(headBadge);
          }
        }
        wrap.appendChild(list);
        return wrap;
      }
      case 'chain': {
        var chain = el('div', { class: 'chain block' });
        block.items.forEach(function (text, i) {
          chain.appendChild(el('span', { class: 'chain__node', text: text }));
          if (i < block.items.length - 1) {
            chain.appendChild(el('span', { class: 'chain__arrow', html: '&#8594;' }));
          }
        });
        return chain;
      }
      case 'table': {
        var wrap = el('div', { class: 'table-wrap block' });
        if (block.caption) wrap.appendChild(el('div', { class: 'table-caption', text: block.caption }));
        var table = el('table');
        var thead = el('thead');
        var trh = el('tr');
        block.headers.forEach(function (h) { trh.appendChild(el('th', { text: h })); });
        thead.appendChild(trh);
        table.appendChild(thead);
        var tbody = el('tbody');
        block.rows.forEach(function (row) {
          var tr = el('tr');
          row.forEach(function (cell) { tr.appendChild(el('td', { text: cell })); });
          tbody.appendChild(tr);
        });
        table.appendChild(tbody);
        wrap.appendChild(table);
        return wrap;
      }
      case 'note': {
        var status = block.status || 'info';
        var note = el('div', { class: 'note note--' + status + ' block' });
        note.style.setProperty('--note-accent', 'var(--' + status + ')');
        note.setAttribute('data-status-item', status);
        note.appendChild(document.createTextNode(block.text));
        var noteBadge = badge(status);
        if (noteBadge) {
          noteBadge.classList.add('note__badge');
          note.appendChild(noteBadge);
        }
        return note;
      }
      case 'quote': {
        var bq = el('blockquote', { class: 'blockquote block' });
        bq.appendChild(document.createTextNode('“' + block.text + '”'));
        if (block.cite) bq.appendChild(el('cite', { text: block.cite }));
        return bq;
      }
      default:
        return null;
    }
  }

  function buildPageNav(id) {
    var idx = state.sectionOrder.indexOf(id);
    var prevId = idx > 0 ? state.sectionOrder[idx - 1] : null;
    var nextId = idx < state.sectionOrder.length - 1 ? state.sectionOrder[idx + 1] : null;
    var nav = el('div', { class: 'pagenav' });

    var prevBtn = el('button', { class: 'pagenav__btn pagenav__btn--prev', type: 'button' });
    if (prevId) {
      var ps = state.sectionsById[prevId];
      prevBtn.appendChild(el('span', { class: 'pagenav__dir', text: '← Previous' }));
      prevBtn.appendChild(el('span', { class: 'pagenav__title', text: ps.title }));
      prevBtn.addEventListener('click', function () { goTo(prevId); });
    } else {
      prevBtn.hidden = true;
    }

    var nextBtn = el('button', { class: 'pagenav__btn pagenav__btn--next', type: 'button' });
    if (nextId) {
      var ns = state.sectionsById[nextId];
      nextBtn.appendChild(el('span', { class: 'pagenav__dir', text: 'Next →' }));
      nextBtn.appendChild(el('span', { class: 'pagenav__title', text: ns.title }));
      nextBtn.addEventListener('click', function () { goTo(nextId); });
    } else {
      nextBtn.hidden = true;
    }

    nav.appendChild(prevBtn);
    nav.appendChild(nextBtn);
    return nav;
  }
})();
