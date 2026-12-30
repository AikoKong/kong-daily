/* 少琪 · 日知 — personal daily brief */
(() => {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const CAT_ORDER = ['ai', 'coding', 'companies', 'tools', 'industry', 'research', 'china', 'world', 'local'];
  const CAT_NAME = {
    ai: 'AI、大模型与 Agent',
    coding: 'AI Coding、Codex、GitHub 与开源项目',
    companies: '国内外科技公司动态',
    tools: '数据分析、自动化与编程工具',
    industry: '互联网与产业趋势',
    research: '学术研究与前沿技术',
    china: '中国就业形势',
    world: '国际就业形势',
    local: '成都 / 宜宾本地玩乐'
  };
  const CAT_BADGE = {
    ai: 'AI · Agent', coding: 'AI Coding · 开源', companies: '科技公司',
    tools: '数据工具', industry: '产业趋势', research: '前沿研究',
    china: '中国就业', world: '国际就业', local: '本地玩乐'
  };
  const CAT_SHORT = {
    ai: 'AI 大模型', coding: 'AI Coding', companies: '科技公司',
    tools: '数据工具', industry: '产业趋势', research: '前沿研究',
    china: '中国就业', world: '国际就业', local: '本地玩乐'
  };
  const KEY_STORAGE = 'kong_news_code_v1';

  const state = {
    payload: null,
    selectedDate: null,
    category: 'all',
    view: 'today',
    query: '',
    audioKey: null,
    audioEl: null,
    audioUrl: null,
    audioDate: null,
    audioToken: 0
  };

  /* ---------- Helpers ---------- */
  const esc = (s = '') => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtDate = (iso = '') => iso.replaceAll('-', '.');
  const fmtDateShort = (iso = '') => iso.slice(5).replace('-', '.');
  const weekdayShort = (w = '') => w.replace('星期', '周');
  const todayISO = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  function b64ToBytes(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }
  async function sha256Text(text) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
  }
  function highlight(text, query) {
    const safe = esc(text);
    const q = query.trim();
    if (!q) return safe;
    const terms = q.split(/\s+/).filter(Boolean).map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (!terms.length) return safe;
    return safe.replace(new RegExp(`(${terms.join('|')})`, 'gi'), '<mark>$1</mark>');
  }
  const latestDay = () => state.payload.days[0];
  const selectedDay = () => state.payload.days.find(d => d.date === state.selectedDate) || latestDay();
  const dayItems = (day, catKey = null) => {
    const out = [];
    for (const cat of day.categories || []) {
      if (catKey && cat.key !== catKey) continue;
      for (const item of cat.items || []) out.push({ ...item, cat: cat.key, catName: CAT_NAME[cat.key] || cat.name || cat.key });
    }
    return out;
  };
  const dayStats = day => {
    const all = dayItems(day);
    const news = all.filter(i => i.cat !== 'local').length;
    const local = all.filter(i => i.cat === 'local').length;
    return { all, news, local };
  };

  /* ---------- Source linking ---------- */
  const SOURCE_HINTS = [
    ['官方博客', ['blog']], ['开放平台', ['platform']], ['官方微博', ['weibo']],
    ['微博', ['weibo']], ['36氪', ['36kr']], ['澎湃', ['thepaper']],
    ['本地宝', ['bendibao']], ['B站', ['bilibili']], ['哔哩', ['bilibili']],
    ['IT之家', ['ithome']], ['TechNode', ['technode']], ['新华', ['xinhuanet']],
    ['新浪', ['sina']], ['新京报', ['bjnews']], ['北京日报', ['bjd']],
    ['凤凰', ['ifeng']], ['腾讯', ['qq.com']],
    ['国资委', ['sasac']], ['人社部', ['mohrss']], ['中国政府网', ['gov.cn']],
    ['人民政府', ['gov.cn']], ['宜宾发布', ['yibinrm']], ['宜宾市融媒体', ['yibinrm']],
    ['宜宾', ['yibin']], ['四川观察', ['sctv']], ['四川新闻网', ['scnews', 'newssc']],
    ['四川', ['sc.gov', 'scnews', 'sctv']], ['广播电视台', ['cditv']],
    ['教育厅', ['edu.']], ['招聘', ['hotjob', 'rczp', '91kaoxin']], ['校招', ['hotjob']],
    ['铁路', ['railway', 'rczp']], ['Kimi', ['kimi']], ['OpenAI Developers', ['x.com']], ['OpenAI', ['openai']],
    ['上海证券报', ['cnstock']], ['中国证券网', ['cnstock']], ['财新', ['caixin']],
    ['新京报', ['bjnews']], ['证券时报', ['stcn']], ['经济观察', ['eeo']],
    ['中国人大网', ['npc.gov.cn']], ['人大网', ['npc.gov.cn']], ['新华网', ['xinhuanet']], ['新华社', ['xinhuanet']],
    ['Hugging Face', ['huggingface']], ['GitHub', ['github']], ['PyPI', ['pypi']],
    ['arXiv', ['arxiv']], ['AWS', ['aws.amazon']], ['OpenCode', ['opencode']], ['Bleed', ['bleed']],
    ['DeepSeek', ['deepseek']], ['Gitea', ['gitea']], ['The Decoder', ['the-decoder']],
    ['Anthropic', ['anthropic', 'claude']], ['Claude', ['claude', 'anthropic']],
    ['Layoffs', ['layoffs']], ['Endava', ['endava']], ['Hapoalim', ['hapoalim']],
    ['Globes', ['globes']], ['Infobae', ['infobae']], ['Fortune', ['fortune']],
    ['MarkTechPost', ['marktechpost']], ['TestingCatalog', ['testingcatalog']],
    ['9to5Mac', ['9to5mac']], ['City A.M.', ['cityam']], ['Irish Times', ['irishtimes']],
    ['AInvest', ['ainvest']], ['Economic Times', ['economictimes']],
    ['Revelio', ['reveliolabs']], ['EconoTimes', ['econotimes']],
    ['Employer Branding', ['employerbranding']], ['FourWeekMBA', ['fourweekmba']],
    ['Daily AI Thread', ['dailyaithread']], ['Molroo', ['molroo']],
    ['TechSifted', ['techsifted']], ["Tom’s Hardware", ['tomshardware']],
    ["Tom's Hardware", ['tomshardware']], ['SK hynix', ['skhynix']],
    ['Dev Community', ['dev.to']], ['Valley Morning', ['podcasts.apple']]
  ];
  const SOURCE_STOP = new Set(['the', 'and', 'for', 'with', 'news', 'daily', 'morning', 'briefing', 'official', 'center', 'help', 'developers', 'website', 'www', 'com', 'http', 'https', 'html', 'podcasts']);
  function sourceScore(label, url) {
    const cleanUrl = String(url || '').toLowerCase();
    let host = '';
    try { host = new URL(url).hostname.toLowerCase(); } catch {}
    const normHost = host.replace(/[^a-z0-9]+/g, '');
    const normUrl = cleanUrl.replace(/[^a-z0-9]+/g, '');
    const lowLabel = label.toLowerCase();
    let score = 0;
    for (const [phrase, hints] of SOURCE_HINTS) {
      if (lowLabel.includes(phrase.toLowerCase())) {
        for (const hint of hints) {
          if (host.includes(hint)) score += 10;
          else if (cleanUrl.includes(hint)) score += 2;
        }
      }
    }
    const tokens = (lowLabel.match(/[a-z0-9]{3,}/g) || []).filter(t => !/^\d+$/.test(t) && !SOURCE_STOP.has(t));
    for (const t of tokens) {
      const nt = t.replace(/[^a-z0-9]/g, '');
      if (nt && normHost.includes(nt)) score += 8;
      else if (nt && normUrl.includes(nt)) score += 1;
    }
    if (/公告|新闻稿/.test(label) && /(\.pdf|prnewswire|investors|91kaoxin|bendibao)/.test(cleanUrl)) score += 1;
    return score;
  }
  function pairSources(srcText, urls) {
    let parts = String(srcText || '').split(/[；;]\s*/).map(s => s.trim()).filter(Boolean);
    if (urls.length > parts.length) {
      parts = parts.flatMap(p => p.includes('/') ? p.split('/').map(s => s.trim()).filter(Boolean) : p);
    }
    const pairs = parts.map(name => ({ name, url: '' }));
    const used = new Set();
    const cands = [];
    parts.forEach((part, pi) => urls.forEach((u, ui) => {
      const sc = sourceScore(part, u);
      if (sc > 0) cands.push({ pi, ui, sc });
    }));
    cands.sort((a, b) => b.sc - a.sc || a.pi - b.pi || a.ui - b.ui);
    for (const c of cands) {
      if (pairs[c.pi].url || used.has(c.ui)) continue;
      pairs[c.pi].url = urls[c.ui];
      used.add(c.ui);
    }
    const remParts = pairs.filter(p => !p.url);
    const remUrls = urls.map((_, i) => i).filter(i => !used.has(i));
    if (remParts.length && remParts.length === remUrls.length) {
      remParts.forEach((p, k) => { p.url = urls[remUrls[k]]; used.add(remUrls[k]); });
    }
    const extra = urls.filter((_, i) => !used.has(i));
    return { pairs, extra };
  }

  /* ---------- Unlock ---------- */
  async function decryptVault(code) {
    const res = await fetch(`data/meta.json?ts=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error('数据文件还没准备好');
    const meta = await res.json();
    const enc = new TextEncoder();
    const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(code), 'PBKDF2', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: b64ToBytes(meta.salt), iterations: meta.iterations, hash: 'SHA-256' },
      keyMaterial,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt']
    );
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64ToBytes(meta.iv) }, key, b64ToBytes(meta.ciphertext));
    const audioSalt = meta.audio_salt ? b64ToBytes(meta.audio_salt) : b64ToBytes(meta.salt);
    const audioKey = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: audioSalt, iterations: meta.iterations, hash: 'SHA-256' },
      keyMaterial,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt']
    );
    return { payload: JSON.parse(new TextDecoder().decode(plain)), audioKey };
  }

  async function unlock(code, remember) {
    const btn = $('#unlock-btn');
    const err = $('#lock-error');
    btn.disabled = true;
    btn.textContent = '正在解锁…';
    err.textContent = '';
    try {
      const { payload, audioKey } = await decryptVault(code.trim());
      if (!payload || !Array.isArray(payload.days) || !payload.days.length) throw new Error('内容为空');
      state.payload = payload;
      state.audioKey = audioKey;
      state.selectedDate = payload.days[0].date;
      state.category = 'all';
      state.query = '';
      state.view = 'today';
      if (remember) localStorage.setItem(KEY_STORAGE, code.trim());
      $('#lock').hidden = true;
      $('#app').hidden = false;
      $('#passcode').value = '';
      renderAll();
      window.scrollTo(0, 0);
    } catch (e) {
      console.error(e);
      err.textContent = '访问码不对，或者数据还没同步。再试一次。';
      $('#passcode').focus();
      $('#passcode').select();
    } finally {
      btn.disabled = false;
      btn.textContent = '进入资讯台';
    }
  }

  function lock() {
    stopAudio();
    state.audioKey = null;
    localStorage.removeItem(KEY_STORAGE);
    state.payload = null;
    state.selectedDate = null;
    state.query = '';
    state.category = 'all';
    state.view = 'today';
    $('#app').hidden = true;
    $('#lock').hidden = false;
    $('#search').value = '';
    $('#lock-error').textContent = '';
    closeDrawer();
    $('#passcode').focus();
  }

  /* ---------- Render: sidebar ---------- */
  function renderSidebar() {
    const days = state.payload.days;
    $('#archive-count').textContent = days.length;
    $('#side-total').textContent = `共 ${days.length} 期`;
    const updated = state.payload.generated_at || '';
    $('#side-updated').textContent = updated ? `数据更新于 ${updated.slice(0, 16).replace('T', ' ')}` : '';
    const list = $('#date-list');
    list.innerHTML = '';
    days.forEach(day => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'date-item' + (day.date === state.selectedDate && state.view === 'today' ? ' active' : '');
      b.innerHTML = `<span class="date-num">${esc(fmtDateShort(day.date))}</span><span class="date-meta">${esc(weekdayShort(day.weekday))} · 第 ${esc(day.issue)} 期 · ${dayItems(day).length} 条</span>`;
      b.addEventListener('click', () => {
        state.selectedDate = day.date;
        state.category = 'all';
        state.query = '';
        $('#search').value = '';
        showView('today');
        closeDrawer();
      });
      list.appendChild(b);
    });
  }

  /* ---------- Render: cards ---------- */
  function renderCard(item, ctx = {}) {
    const tpl = $('#card-template');
    const node = tpl.content.firstElementChild.cloneNode(true);
    const cat = item.cat || 'ai';
    node.dataset.cat = cat;
    const badge = $('.cat-badge', node);
    badge.textContent = ctx.badge || CAT_BADGE[cat] || cat;
    badge.title = CAT_NAME[cat] || '';
    const dateEl = $('.card-date', node);
    let dateText = '';
    if (item.published_at && item.event_at && item.event_at !== item.published_at) {
      dateText = `事件 ${fmtDate(item.event_at)} · 报道 ${fmtDate(item.published_at)}`;
    } else if (item.published_at) {
      dateText = `${fmtDate(item.published_at)} 发布`;
    }
    dateEl.textContent = dateText + (ctx.day ? ` · 第 ${ctx.day.issue} 期` : '');
    if (!dateText && ctx.day) dateEl.textContent = `${fmtDate(ctx.day.date)} · 第 ${ctx.day.issue} 期`;

    const titleLink = $('.card-title a', node);
    const url = item.source_url || (item.urls && item.urls[0]) || '';
    titleLink.textContent = item.title || '';
    if (url) {
      titleLink.href = url;
      titleLink.target = '_blank';
      titleLink.rel = 'noopener';
    } else {
      titleLink.removeAttribute('href');
    }
    if (ctx.query) titleLink.innerHTML = highlight(item.title || '', ctx.query);

    const summary = $('.card-summary', node);
    const text = item.summary || '';
    if (ctx.query) summary.innerHTML = highlight(text, ctx.query); else summary.textContent = text;
    const expandBtn = $('.expand-btn', node);
    if (text.length > 110) {
      summary.classList.add('clamped');
      expandBtn.hidden = false;
      expandBtn.textContent = '展开全文';
      expandBtn.addEventListener('click', () => {
        const clamped = summary.classList.toggle('clamped');
        expandBtn.textContent = clamped ? '展开全文' : '收起';
      });
    } else {
      expandBtn.hidden = true;
    }

    const hlBox = $('.card-highlight', node);
    if (item.highlight) {
      $('p', hlBox).innerHTML = ctx.query ? highlight(item.highlight, ctx.query) : esc(item.highlight);
    } else hlBox.hidden = true;

    const whyBox = $('.card-why', node);
    if (item.why) {
      $('p', whyBox).innerHTML = ctx.query ? highlight(item.why, ctx.query) : esc(item.why);
    } else whyBox.hidden = true;

    const meBox = $('.card-me', node);
    if (item.me) {
      $('p', meBox).innerHTML = ctx.query ? highlight(item.me, ctx.query) : esc(item.me);
    } else meBox.hidden = true;

    const offBox = $('.card-official', node);
    if (item.official_url) {
      const label = document.createElement('span');
      label.className = 'source-label';
      label.textContent = '官方 / 项目';
      offBox.appendChild(label);
      const a = document.createElement('a');
      a.href = item.official_url;
      a.target = '_blank';
      a.rel = 'noopener';
      a.className = 'official-link';
      a.innerHTML = `${highlight(item.official_label || '官方链接', ctx.query || '')} ↗`;
      offBox.appendChild(a);
      offBox.hidden = false;
    } else offBox.hidden = true;

    const source = $('.card-source', node);
    const srcText = item.source || '';
    const allUrls = (item.urls && item.urls.length) ? item.urls : (url ? [url] : []);
    const { pairs, extra } = pairSources(srcText, allUrls);
    if (pairs.length || extra.length) {
      const label = document.createElement('span');
      label.className = 'source-label';
      label.textContent = '来源';
      source.appendChild(label);
      const link = (text, href, cls = '') => {
        const a = document.createElement('a');
        a.href = href;
        a.target = '_blank';
        a.rel = 'noopener';
        if (cls) a.className = cls;
        a.innerHTML = highlight(text, ctx.query || '');
        return a;
      };
      const plain = text => {
        const span = document.createElement('span');
        span.className = 'source-plain';
        span.innerHTML = highlight(text, ctx.query || '');
        return span;
      };
      if (pairs.length) {
        pairs.forEach((p, i) => {
          source.appendChild(p.url ? link(p.name, p.url) : plain(p.name));
          if (i < pairs.length - 1) {
            const sep = document.createElement('span');
            sep.className = 'source-sep';
            sep.textContent = '；';
            source.appendChild(sep);
          }
        });
      } else {
        source.appendChild(link('查看原文', url || allUrls[0] || '#'));
      }
      if (extra.length) {
        const wrap = document.createElement('details');
        wrap.className = 'more-links';
        const summary = document.createElement('summary');
        summary.textContent = `另有 ${extra.length} 个来源链接`;
        wrap.appendChild(summary);
        const list = document.createElement('div');
        list.className = 'more-link-list';
        extra.forEach((u, idx) => {
          const text = (() => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return `链接 ${idx + 1}`; } })();
          list.appendChild(link(`${text} ↗`, u, 'more-link'));
        });
        wrap.appendChild(list);
        source.appendChild(wrap);
      }
    } else {
      source.hidden = true;
    }
    return node;
  }

  /* ---------- Render: today ---------- */
  function renderHero(day) {
    const { all, news, local } = dayStats(day);
    const realToday = day.date === todayISO();
    const isLatest = day.date === latestDay().date;
    const isSite = day.format === 'site-v1';
    const catsCount = (day.categories || []).filter(c => c.items && c.items.length).length;
    const label = realToday ? '今日' : (isLatest ? '最新一期' : '历史存档');
    $('#hero-eyebrow').textContent = `${label} · 第 ${day.issue} 期`;
    $('#hero-weekday').textContent = day.weekday || '';
    $('#hero-date').textContent = fmtDate(day.date);
    if (isSite) {
      const podNote = day.podcast ? `本期播客 3+3+3+2 已同步，音频在资讯标题右侧，播客独有内容在页面底部。` : '';
      $('#hero-deck').textContent = `本期收录 ${all.length} 条高质量资讯，覆盖 ${catsCount} 个领域。播客负责精选，网站负责全面；${podNote}`;
      $('#hero-stats').innerHTML = `
        <div class="stat"><b>${all.length}</b><span>条资讯</span></div>
        <div class="stat"><b>${catsCount}</b><span>个领域</span></div>
        <div class="stat"><b>${day.issue}</b><span>第几期</span></div>
        <div class="stat"><b>${state.payload.days.length}</b><span>累计期数</span></div>`;
    } else {
      $('#hero-deck').textContent = `本期共 ${news} 条新闻 + ${local} 条本地玩乐${day.duration ? `，音频 ${day.duration}` : ''}。这是扩容前的播客存档，新一期起网站每天展示 20+ 条。`;
      $('#hero-stats').innerHTML = `
        <div class="stat"><b>${news}</b><span>条新闻</span></div>
        <div class="stat"><b>${local}</b><span>条本地玩乐</span></div>
        <div class="stat"><b>${day.issue}</b><span>第几期</span></div>
        <div class="stat"><b>${state.payload.days.length}</b><span>累计期数</span></div>`;
    }

    const hl = $('#hero-highlights');
    hl.innerHTML = '<div class="hl-label">今日重点</div>';
    const picked = [];
    const used = new Set();
    const add = it => {
      const key = it.source_url || it.title;
      if (!it || used.has(key)) return;
      used.add(key);
      picked.push(it);
    };
    all.filter(i => i.is_top).forEach(add);
    if (isSite) {
      for (const key of ['ai', 'companies', 'research', 'coding', 'tools', 'industry']) {
        const c = (day.categories || []).find(x => x.key === key);
        if (c && c.items && c.items.length) add({ ...c.items[0], cat: key });
        if (picked.length >= 3) break;
      }
    } else {
      for (const key of ['ai', 'china', 'world']) {
        const c = (day.categories || []).find(x => x.key === key);
        if (c && c.items && c.items.length) add({ ...c.items[0], cat: key });
      }
    }
    picked.slice(0, 3).forEach((it, idx) => {
      const a = document.createElement('a');
      a.className = 'hl-item';
      a.href = it.source_url || (it.urls && it.urls[0]) || '#';
      a.target = '_blank';
      a.rel = 'noopener';
      a.innerHTML = `<div class="hl-top"><span class="hl-cat">${esc(CAT_BADGE[it.cat] || it.catName || '')}</span><span class="hl-rank">0${idx + 1}</span></div><div class="hl-title">${esc(it.title)}</div>`;
      hl.appendChild(a);
    });
    $('#feed-title').textContent = realToday ? '今日全部资讯' : (isLatest ? '最新一期全部资讯' : `${fmtDate(day.date)} 全部资讯`);
    $('#feed-date-note').textContent = `${fmtDate(day.date)} · 共 ${all.length} 条`;
  }

  function renderTimeline(day) {
    const sec = $('#timeline-section');
    const wrap = $('#timeline');
    const items = dayItems(day)
      .filter(i => i.published_at)
      .slice()
      .sort((a, b) => String(b.published_at).localeCompare(String(a.published_at)));
    if (!items.length) {
      sec.hidden = true;
      wrap.innerHTML = '';
      return;
    }
    sec.hidden = false;
    wrap.innerHTML = '';
    items.slice(0, 12).forEach(item => {
      const url = item.source_url || (item.urls && item.urls[0]) || '#';
      const a = document.createElement('a');
      a.className = 'timeline-item';
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener';
      a.innerHTML = `<span class="tl-date">${esc(fmtDateShort(item.published_at))}</span><span class="tl-dot cat-${esc(item.cat)}"></span><span class="tl-body"><span class="tl-cat">${esc(CAT_BADGE[item.cat] || item.catName || '')}</span><span class="tl-title">${esc(item.title)}</span></span>`;
      wrap.appendChild(a);
    });
  }

  function renderFilters(day) {
    const row = $('#filter-row');
    row.innerHTML = '';
    const { all } = dayStats(day);
    const counts = { all: all.length };
    const cats = (day.categories || []).filter(c => c.items && c.items.length);
    for (const c of cats) counts[c.key] = c.items.length;
    const entries = [['all', '全部'], ...cats.map(c => [c.key, CAT_SHORT[c.key] || CAT_NAME[c.key] || c.name || c.key])];
    for (const [key, label] of entries) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'filter-chip' + (state.category === key ? ' active' : '');
      b.textContent = `${label} ${counts[key]}`;
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', state.category === key ? 'true' : 'false');
      b.addEventListener('click', () => {
        state.category = key;
        renderFilters(day);
        renderFeed(day);
      });
      row.appendChild(b);
    }
  }

  function renderFeed(day, root = $('#feed'), query = '') {
    root.innerHTML = '';
    const cats = (day.categories || []).filter(c => state.category === 'all' || c.key === state.category);
    if (!cats.length) {
      root.innerHTML = '<div class="empty-state"><strong>这个类别今天没有内容</strong>换一个分类看看。</div>';
      return;
    }
    const withItems = cats.filter(c => c.items && c.items.length);
    if (!withItems.length) {
      root.innerHTML = '<div class="empty-state"><strong>这里还没有资讯</strong>等下一期更新。</div>';
      return;
    }
    const singleCat = withItems.length === 1 && state.category !== 'all';
    const container = document.createElement('div');
    container.className = 'feed' + (singleCat ? ' single-col' : '');
    for (const cat of withItems) {
      const head = document.createElement('div');
      head.className = 'cat-head';
      head.style.gridColumn = '1 / -1';
      head.innerHTML = `<span class="cat-dot cat-${esc(cat.key)}"></span><h3>${esc(CAT_NAME[cat.key] || cat.name)}</h3><span class="cat-count">${cat.items.length} 条</span><span class="cat-line"></span>`;
      container.appendChild(head);
      cat.items.forEach((item, idx) => {
        const card = renderCard({ ...item, cat: cat.key, catName: CAT_NAME[cat.key] }, { day, query });
        card.style.animationDelay = `${Math.min(idx * 35, 240)}ms`;
        container.appendChild(card);
      });
    }
    root.appendChild(container);
  }

  /* ---------- Daily audio player ---------- */
  const fmtAudioTime = seconds => {
    const s = Math.max(0, Math.floor(Number(seconds) || 0));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };

  function stopAudio() {
    state.audioToken = (state.audioToken || 0) + 1;
    const a = state.audioEl;
    if (a) {
      try { a.pause(); } catch {}
      try { a.removeAttribute('src'); a.load(); } catch {}
    }
    if (state.audioUrl) {
      URL.revokeObjectURL(state.audioUrl);
      state.audioUrl = null;
    }
    state.audioEl = null;
    state.audioDate = null;
  }

  function renderAudio(day) {
    const slot = $('#audio-slot');
    if (!day || !day.audio) {
      stopAudio();
      slot.hidden = true;
      slot.innerHTML = '';
      return;
    }
    if (state.audioDate === day.date && state.audioEl) return;

    stopAudio();
    const myToken = state.audioToken;
    const meta = day.audio;
    const totalFromMeta = Number(meta.duration) || 0;

    slot.hidden = false;
    slot.innerHTML = '';
    const player = document.createElement('div');
    player.className = 'audio-player';
    player.innerHTML = `
      <button type="button" class="audio-play" aria-label="播放本期音频">
        <svg class="ico-play" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.2v13.6L19 12z"/></svg>
        <svg class="ico-pause" viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 5h4v14h-4zM13.5 5h4v14h-4z"/></svg>
      </button>
      <div class="audio-body">
        <div class="audio-head">
          <span class="audio-title">本期音频</span>
          <span class="audio-duration">${esc(meta.duration_text || '')}</span>
        </div>
        <input type="range" class="audio-range" min="0" max="${totalFromMeta || 100}" step="0.1" value="0" aria-label="播放进度">
      </div>
      <span class="audio-time">0:00</span>
      <button type="button" class="audio-speed" title="切换播放速度">1×</button>`;
    slot.appendChild(player);

    const audio = new Audio();
    audio.preload = 'none';
    state.audioEl = audio;
    state.audioDate = day.date;

    const playBtn = $('.audio-play', player);
    const range = $('.audio-range', player);
    const timeEl = $('.audio-time', player);
    const durEl = $('.audio-duration', player);
    const speedBtn = $('.audio-speed', player);
    let speed = 1;
    let total = totalFromMeta || 0;
    const hasSrc = () => !!audio.getAttribute('src');

    const setPlaying = playing => {
      player.classList.toggle('playing', playing);
      playBtn.setAttribute('aria-label', playing ? '暂停本期音频' : '播放本期音频');
    };
    const updateTime = () => {
      const cur = audio.currentTime || 0;
      if (isFinite(audio.duration) && audio.duration > 0) total = audio.duration;
      timeEl.textContent = fmtAudioTime(cur);
      if (total > 0) {
        range.max = total;
        if (!player.dataset.dragging) range.value = Math.min(cur, total);
        range.style.setProperty('--p', `${Math.min(100, cur / total * 100)}%`);
      }
      durEl.textContent = meta.duration_text || (total > 0 ? fmtAudioTime(total) : '');
    };

    audio.addEventListener('loadedmetadata', () => {
      if (isFinite(audio.duration) && audio.duration > 0) {
        total = audio.duration;
        range.max = total;
      }
      updateTime();
    });
    audio.addEventListener('timeupdate', updateTime);
    audio.addEventListener('play', () => setPlaying(true));
    audio.addEventListener('pause', () => setPlaying(false));
    audio.addEventListener('ended', () => {
      setPlaying(false);
      timeEl.textContent = '0:00';
      range.value = 0;
      range.style.setProperty('--p', '0%');
    });
    audio.addEventListener('error', () => {
      if (myToken !== state.audioToken) return;
      player.classList.remove('loading');
      setPlaying(false);
      durEl.textContent = '加载失败，稍后再试';
    });

    async function ensureLoaded() {
      if (hasSrc()) return true;
      if (!state.audioKey || myToken !== state.audioToken) return false;
      player.classList.add('loading');
      try {
        const res = await fetch(`${meta.file}?ts=${Date.now()}`, { cache: 'no-store' });
        if (!res.ok) throw new Error(`audio ${res.status}`);
        const buf = await res.arrayBuffer();
        if (myToken !== state.audioToken) return false;
        const bytes = new Uint8Array(buf);
        if (bytes.length < 13) throw new Error('audio payload invalid');
        const iv = bytes.slice(0, 12);
        const ct = bytes.slice(12);
        const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, state.audioKey, ct);
        if (myToken !== state.audioToken) return false;
        const blob = new Blob([plain], { type: meta.mime || 'audio/mp4' });
        state.audioUrl = URL.createObjectURL(blob);
        audio.src = state.audioUrl;
        audio.preload = 'auto';
        audio.playbackRate = speed;
        audio.load();
        return true;
      } catch (e) {
        console.error(e);
        if (myToken === state.audioToken) {
          player.classList.remove('loading');
          durEl.textContent = '加载失败，稍后再试';
        }
        return false;
      }
    }

    playBtn.addEventListener('click', async () => {
      if (audio.paused) {
        if (!hasSrc()) {
          const ok = await ensureLoaded();
          if (!ok) return;
        }
        player.classList.remove('loading');
        try { await audio.play(); } catch (e) { console.error(e); }
      } else {
        audio.pause();
      }
    });

    range.addEventListener('input', () => {
      player.dataset.dragging = '1';
      const cur = Number(range.value) || 0;
      range.style.setProperty('--p', `${total > 0 ? cur / total * 100 : 0}%`);
      timeEl.textContent = fmtAudioTime(cur);
    });
    range.addEventListener('change', async () => {
      delete player.dataset.dragging;
      const cur = Number(range.value) || 0;
      if (!hasSrc()) {
        const ok = await ensureLoaded();
        if (!ok) return;
      }
      if (hasSrc() && isFinite(audio.duration)) audio.currentTime = Math.min(cur, audio.duration || cur);
    });
    speedBtn.addEventListener('click', () => {
      const speeds = [1, 1.25, 1.5, 0.8];
      speed = speeds[(speeds.indexOf(speed) + 1) % speeds.length];
      audio.playbackRate = speed;
      speedBtn.textContent = `${speed}×`;
    });

    updateTime();
  }

  function renderPodcastExtras(day) {
    const box = $('#podcast-picks');
    const pod = day.podcast;
    if (!pod || !pod.categories || !pod.categories.length) {
      box.hidden = true;
      box.innerHTML = '';
      return;
    }
    const mainItems = dayItems(day);
    const mainUrls = new Set(mainItems.map(i => i.source_url).filter(Boolean));
    const norm = t => String(t || '').replace(/\s+/g, '').toLowerCase();
    const mainTitles = new Set(mainItems.map(i => norm(i.title)));
    const extras = [];
    let total = 0;
    for (const cat of pod.categories) {
      for (const item of cat.items || []) {
        total++;
        if (mainUrls.has(item.source_url) || mainTitles.has(norm(item.title))) continue;
        extras.push({ ...item, cat: cat.key, catName: CAT_NAME[cat.key] || cat.name || cat.key });
      }
    }
    if (!extras.length) {
      box.hidden = true;
      box.innerHTML = '';
      return;
    }
    box.hidden = false;
    box.innerHTML = `<summary><span class="pp-kicker">播客精选 · 3+3+3+2</span><span class="pp-title">本期播客共 ${total} 条，其中 ${total - extras.length} 条已并入上方资讯，另有 ${extras.length} 条播客独有内容</span><span class="pp-hint">展开</span></summary><div class="pp-list"></div>`;
    const list = $('.pp-list', box);
    extras.forEach(item => {
      const a = document.createElement('a');
      a.className = 'pp-item';
      a.href = item.source_url || (item.urls && item.urls[0]) || '#';
      a.target = '_blank';
      a.rel = 'noopener';
      a.innerHTML = `<span class="pp-cat">${esc(CAT_BADGE[item.cat] || item.catName)}</span><span class="pp-item-title">${esc(item.title)}</span><span class="pp-arrow">↗</span>`;
      list.appendChild(a);
    });
  }

  function renderToday() {
    const day = selectedDay();
    if (!day) return;
    renderHero(day);
    renderTimeline(day);
    renderFilters(day);
    renderFeed(day);
    renderPodcastExtras(day);
    renderAudio(day);
    renderSidebar();
  }

  /* ---------- Render: archive ---------- */
  function renderArchive() {
    const list = $('#archive-list');
    const days = state.payload.days;
    $('#archive-note').textContent = `共 ${days.length} 期 · 一天一期，不覆盖`;
    list.innerHTML = '';
    days.forEach(day => {
      const { all, news, local } = dayStats(day);
      const isSite = day.format === 'site-v1';
      const catsCount = (day.categories || []).filter(c => c.items && c.items.length).length;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'archive-card';
      let top = [];
      if (isSite) {
        top = all.filter(i => i.is_top).slice(0, 3);
        if (top.length < 3) {
          for (const key of ['ai', 'companies', 'research', 'coding', 'tools', 'industry']) {
            const c = (day.categories || []).find(x => x.key === key);
            if (c && c.items && c.items.length) top.push({ ...c.items[0], cat: key });
            if (top.length >= 3) break;
          }
        }
      } else {
        top = ['ai', 'china', 'world'].map(k => (day.categories.find(c => c.key === k) || { items: [] }).items[0]).filter(Boolean);
      }
      const badge = isSite
        ? `第 ${esc(day.issue)} 期 · ${all.length} 条资讯 · ${catsCount} 个领域${day.podcast ? ' · 含播客 3+3+3+2' : ''}`
        : `第 ${esc(day.issue)} 期 · ${news} 条新闻 + ${local} 条玩乐（扩容前存档）`;
      btn.innerHTML = `
        <div>
          <div class="archive-date">${esc(fmtDate(day.date))}</div>
          <div class="archive-weekday">${esc(day.weekday || '')}${day.duration ? ` · ${esc(day.duration)}` : ''}</div>
          <span class="archive-badge">${badge}</span>
        </div>
        <div class="archive-titles">
          ${top.map((it, i) => `<span>${String(i + 1).padStart(2, '0')}</span><a href="${esc(it.source_url || (it.urls && it.urls[0]) || '#')}" target="_blank" rel="noopener">${esc(it.title)}</a>`).join('')}
          <div style="color:var(--muted);font-size:10.5px;margin-top:4px">点击卡片查看当天全部 ${all.length} 条资讯 →</div>
        </div>`;
      btn.addEventListener('click', e => {
        if (e.target.closest('a')) return;
        state.selectedDate = day.date;
        state.category = 'all';
        showView('today');
      });
      list.appendChild(btn);
    });
    renderSidebar();
  }

  /* ---------- Render: feedback ---------- */
  function mdInline(raw) {
    let s = esc(raw);
    s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
    return s;
  }
  function mdToHtml(md) {
    const lines = String(md || '').replace(/\r/g, '').split('\n');
    let html = '';
    let listType = null;
    let para = [];
    const flushPara = () => {
      if (para.length) { html += `<p>${mdInline(para.join(' '))}</p>`; para = []; }
    };
    const closeList = () => {
      if (listType) { html += `</${listType}>`; listType = null; }
    };
    const openList = type => {
      if (listType !== type) { closeList(); html += `<${type}>`; listType = type; }
    };
    for (const raw of lines) {
      const line = raw.replace(/\s+$/, '');
      if (!line.trim()) { flushPara(); closeList(); continue; }
      if (/^\s*---+$/.test(line)) { flushPara(); closeList(); html += '<hr>'; continue; }
      let m;
      if ((m = line.match(/^\s*###\s+(.+)$/))) { flushPara(); closeList(); html += `<h3>${mdInline(m[1])}</h3>`; continue; }
      if ((m = line.match(/^\s*####\s+(.+)$/))) { flushPara(); closeList(); html += `<h4>${mdInline(m[1])}</h4>`; continue; }
      if ((m = line.match(/^\s*##\s+(.+)$/))) { flushPara(); closeList(); html += `<h3>${mdInline(m[1])}</h3>`; continue; }
      if ((m = line.match(/^\s*>\s?(.*)$/))) { flushPara(); closeList(); html += `<blockquote>${mdInline(m[1])}</blockquote>`; continue; }
      if ((m = line.match(/^\s*[-*]\s+(.+)$/))) { flushPara(); openList('ul'); html += `<li>${mdInline(m[1])}</li>`; continue; }
      if ((m = line.match(/^\s*\d+\.\s+(.+)$/))) { flushPara(); openList('ol'); html += `<li>${mdInline(m[1])}</li>`; continue; }
      closeList();
      para.push(line.trim());
    }
    flushPara();
    closeList();
    return html;
  }

  function renderFeedback() {
    const list = $('#feedback-list');
    const entries = state.payload.feedback || [];
    list.innerHTML = '';
    if (!entries.length) {
      list.innerHTML = '<div class="empty-state"><strong>还没有反馈记录</strong>每天听完播客后的反馈会更新到这里。</div>';
      return;
    }
    for (const entry of entries) {
      const card = document.createElement('article');
      card.className = 'feedback-card';
      card.id = `fb-${entry.date}`;
      card.innerHTML = `
        <div class="feedback-meta">
          <span class="feedback-date">${esc(fmtDate(entry.date))}</span>
          <span class="feedback-title">${esc(entry.title || '播客收听反馈')}</span>
        </div>
        <div class="feedback-body">${mdToHtml(entry.markdown)}</div>`;
      list.appendChild(card);
    }
    renderSidebar();
  }

  /* ---------- Render: search ---------- */
  function searchAll(query) {
    const q = query.trim().toLowerCase();
    if (!q) return { items: [], feedback: [] };
    const terms = q.split(/\s+/).filter(Boolean);
    const itemHits = [];
    for (const day of state.payload.days) {
      for (const item of dayItems(day)) {
        const title = (item.title || '').toLowerCase();
        const summary = (item.summary || '').toLowerCase();
        const highlightText = (item.highlight || '').toLowerCase();
        const why = (item.why || '').toLowerCase();
        const me = (item.me || '').toLowerCase();
        const source = (item.source || '').toLowerCase();
        const official = (item.official_label || '').toLowerCase();
        const hay = [title, summary, highlightText, why, me, source, official, CAT_NAME[item.cat], day.date].join(' ');
        if (!terms.every(t => hay.includes(t))) continue;
        let score = 0;
        for (const t of terms) {
          if (title.includes(t)) score += 6;
          if (highlightText.includes(t)) score += 3;
          if (summary.includes(t)) score += 2;
          if (why.includes(t)) score += 2;
          if (me.includes(t)) score += 2;
          if (source.includes(t)) score += 1;
        }
        itemHits.push({ item, day, score });
      }
    }
    itemHits.sort((a, b) => b.score - a.score || b.day.date.localeCompare(a.day.date));
    const fbHits = [];
    for (const fb of state.payload.feedback || []) {
      const hay = `${fb.title || ''}\n${fb.markdown || ''}`.toLowerCase();
      if (terms.every(t => hay.includes(t))) fbHits.push(fb);
    }
    return { items: itemHits, feedback: fbHits };
  }

  function extractSnippet(text, q, len = 160) {
    const clean = String(text || '').replace(/[#>*`\-]/g, ' ').replace(/\s+/g, ' ').trim();
    const idx = clean.toLowerCase().indexOf(q.trim().toLowerCase());
    if (idx < 0) return clean.slice(0, len) + (clean.length > len ? '…' : '');
    const start = Math.max(0, idx - 48);
    return (start > 0 ? '…' : '') + clean.slice(start, start + len) + (start + len < clean.length ? '…' : '');
  }

  function renderSearch() {
    const q = state.query.trim();
    const { items, feedback } = searchAll(q);
    $('#search-title').textContent = `搜索「${q}」`;
    $('#search-note').textContent = `${items.length} 条资讯 · ${feedback.length} 条反馈`;
    const root = $('#search-results');
    root.innerHTML = '';
    if (!items.length && !feedback.length) {
      root.innerHTML = '<div class="empty-state"><strong>没搜到相关内容</strong>换个关键词试试，比如“物流”“AI”“成都”。</div>';
      return;
    }
    if (items.length) {
      const byDay = new Map();
      for (const hit of items) {
        if (!byDay.has(hit.day.date)) byDay.set(hit.day.date, []);
        byDay.get(hit.day.date).push(hit);
      }
      for (const [date, hits] of byDay) {
        const day = state.payload.days.find(d => d.date === date);
        const group = document.createElement('section');
        group.innerHTML = `<h3 class="search-group-title">${esc(fmtDate(date))} <small>第 ${esc(day.issue)} 期 · ${esc(day.weekday || '')} · ${hits.length} 条</small></h3>`;
        const grid = document.createElement('div');
        grid.className = 'search-grid';
        hits.forEach(({ item }) => {
          grid.appendChild(renderCard(item, { day, query: q }));
        });
        group.appendChild(grid);
        root.appendChild(group);
      }
    }
    if (feedback.length) {
      const group = document.createElement('section');
      group.innerHTML = `<h3 class="search-group-title">反馈记录 <small>${feedback.length} 条命中</small></h3>`;
      const wrap = document.createElement('div');
      wrap.className = 'feedback-list';
      feedback.forEach(fb => {
        const card = document.createElement('article');
        card.className = 'feedback-card';
        card.innerHTML = `<div class="feedback-meta"><span class="feedback-date">${esc(fmtDate(fb.date))}</span><span class="feedback-title">${esc(fb.title || '')}</span></div>
          <p class="search-snippet">${highlight(extractSnippet(fb.markdown, q), q)}</p>
          <button class="expand-btn" type="button" style="margin-top:10px">查看完整反馈 →</button>`;
        $('button', card).addEventListener('click', () => openFeedback(fb.date));
        wrap.appendChild(card);
      });
      group.appendChild(wrap);
      root.appendChild(group);
    }
  }

  /* ---------- Navigation ---------- */
  function showView(view) {
    state.view = view;
    for (const id of ['today-view', 'archive-view', 'feedback-view', 'search-view']) {
      const el = $('#' + id);
      if (el) el.hidden = id !== `${view}-view`;
    }
    $$('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.view === view));
    if (view === 'today') renderToday();
    else if (view === 'archive') renderArchive();
    else if (view === 'feedback') renderFeedback();
    else if (view === 'search') renderSearch();
    renderSidebar();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function openFeedback(date) {
    state.query = '';
    $('#search').value = '';
    $('#clear-search').hidden = true;
    showView('feedback');
    const el = document.getElementById(`fb-${date}`);
    if (el) setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);
  }

  function renderAll() {
    renderSidebar();
    showView('today');
  }

  function closeDrawer() {
    $('#sidebar').classList.remove('open');
    $('#drawer-mask').classList.remove('show');
  }
  function openDrawer() {
    $('#sidebar').classList.add('open');
    $('#drawer-mask').classList.add('show');
  }

  /* ---------- Events ---------- */
  document.addEventListener('DOMContentLoaded', () => {
    $('#unlock-form').addEventListener('submit', e => {
      e.preventDefault();
      const code = $('#passcode').value.trim();
      if (!code) return;
      unlock(code, $('#remember').checked);
    });

    $$('.nav-item').forEach(btn => {
      btn.addEventListener('click', () => {
        const view = btn.dataset.view;
        if (view === 'today') {
          state.selectedDate = latestDay().date;
          state.category = 'all';
        }
        state.query = '';
        $('#search').value = '';
        $('#clear-search').hidden = true;
        showView(view);
        closeDrawer();
      });
    });

    $('#brand-link').addEventListener('click', e => {
      e.preventDefault();
      state.selectedDate = latestDay().date;
      state.category = 'all';
      state.query = '';
      $('#search').value = '';
      $('#clear-search').hidden = true;
      showView('today');
    });

    let timer = null;
    $('#search').addEventListener('input', e => {
      const q = e.target.value;
      state.query = q;
      $('#clear-search').hidden = !q;
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!q.trim()) {
          if (state.view === 'search') {
            state.selectedDate = state.selectedDate || latestDay().date;
            showView('today');
          }
          return;
        }
        state.category = 'all';
        showView('search');
      }, 160);
    });
    $('#clear-search').addEventListener('click', () => {
      $('#search').value = '';
      state.query = '';
      $('#clear-search').hidden = true;
      if (state.view === 'search') showView('today');
      $('#search').focus();
    });

    $('#lock-btn').addEventListener('click', lock);
    $('#mobile-lock-btn').addEventListener('click', lock);
    $('#mobile-menu-btn').addEventListener('click', openDrawer);
    $('#drawer-close').addEventListener('click', closeDrawer);
    $('#drawer-mask').addEventListener('click', closeDrawer);

    const saved = localStorage.getItem(KEY_STORAGE);
    if (saved) {
      unlock(saved, true);
    } else {
      $('#passcode').focus();
    }
  });
})();