/* 기록(Blog) — 게시 목록(posts/index.json)에 적힌 Markdown을 가져와 렌더링합니다.
   본문과 이미지는 한 폴더에 둘 수 있습니다: posts/<slug>/index.md (+ posts/<slug>/photo.png).
   목록은 `node tools/build-posts.mjs`가 폴더를 훑어 갱신합니다.
   외부 라이브러리 없이 frontmatter와 마크다운 부분집합을 HTML로 바꿉니다. */
(() => {
  'use strict';

  const INDEX = 'posts/index.json';
  const BUNDLE = 'posts/posts.js';
  const DIR = 'posts/';

  /* 블로그 필터 카테고리. 여기에 값을 넣으면 단추가 생기고, 포스트 frontmatter의
     tags와 연결되어 해당 태그만 목록에 남깁니다. (예: const CATEGORIES = ['llm', 'gpu'];) */
  const CATEGORIES = [];
  const grid = document.getElementById('blog-view');
  const status = document.getElementById('blog-status');
  const tagControl = document.querySelector('.tag-control');
  const postShell = document.getElementById('post-view');
  const postTitle = document.getElementById('post-title');
  const postMeta = document.getElementById('post-meta');
  const postTags = document.getElementById('post-tags');
  const postBody = document.getElementById('post-body');
  const postSource = document.getElementById('post-source');
  const postNav = document.getElementById('post-nav');
  const titlebar = document.getElementById('post-titlebar');
  const titlebarDate = document.getElementById('post-titlebar-date');
  const titlebarTitle = document.getElementById('post-titlebar-title');
  const postHeader = postShell.querySelector('.post-header');
  const tabsBar = document.querySelector('.tabs');
  const body = document.body;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

  const TAG_COLORS = {
    llm: ['#e6e0fa', '#5a32d1'],
    inference: ['#d7edec', '#2f7d7a'],
    gpu: ['#f9ddd1', '#be5435'],
    benchmark: ['#dae5ff', '#3f5fa8'],
    web: ['#dfebcd', '#4f7a3f'],
    agent: ['#e4eee6', '#287757'],
    hardware: ['#e5ddd4', '#80756c'],
    devlog: ['#fad9e6', '#b74878']
  };
  const FALLBACK_COLORS = [['#dcdffa', '#666dc3'], ['#fae7bc', '#ac771d'], ['#d9e9d6', '#467955']];
  const FLASK = '<path d="M9 3h6M10 3v7l-6 9a1.3 1.3 0 0 0 1 2h14a1.3 1.3 0 0 0 1-2l-6-9V3M7 15h10"/>';

  let posts = null;
  let tag = readPreference('tag') || 'all';
  if (!CATEGORIES.includes(tag)) tag = 'all';
  let openedByClick = false;
  let loadFailed = false;

  function readPreference(key) {
    try { return localStorage.getItem('projects-portal-' + key); } catch { return null; }
  }
  function writePreference(key, value) {
    try { localStorage.setItem('projects-portal-' + key, value); } catch {}
  }
  const portal = () => window.portal || { section: 'projects', sort: 'newest' };

  /* ---- Markdown ------------------------------------------------------- */

  const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };
  const escapeHtml = text => String(text).replace(/[&<>]/g, ch => ESCAPES[ch]);

  // 렌더링 중인 포스트가 들어 있는 폴더. 본문 안의 상대 이미지·링크를 여기 기준으로 푼니다.
  let postBase = '';
  const DEMO_MARK = /^ {0,3}\[\[demo\]\][ \t]*\r?\n?/m;
  const DEMO_SANDBOX = 'allow-scripts allow-forms allow-modals allow-popups allow-pointer-lock';
  // file:// 미리보기에서는 중섭 iframe이 로컬 파일을 못 불러오므로 같은 출처를 열어 둡니다.
  const LOCAL_PREVIEW = location.protocol === 'file:';

  /* 본문 안의 [[demo]] 자리(또는 맨 위)에 격리된 iframe 데모를 끼웁니다. */
  function renderBody(post) {
    postBase = post.base;
    const frame = demoFrame(post);
    const body = post.content;
    if (DEMO_MARK.test(body)) {
      // 마커가 여러 개면 첫 자리에만 끼우고 나머지는 지웁니다.
      const pieces = body.split(DEMO_MARK);
      return pieces.map(part => renderMarkdown(part, post.base)).join(frame);
    }
    // 마커가 없으면 본문 맨 위에 데모를 올립니다.
    return (frame ? frame + renderMarkdown(body, post.base) : renderMarkdown(body, post.base));
  }

  function demoNotice(src) {
    return `<p class="post-demo-missing">데모를 열 수 없습니다. <code>${escapeHtml(src)}</code> 은(는) 이 포스트 폴더에 있는 .html 파일이어야 합니다.</p>`;
  }

  function demoFrame(post) {
    if (!post.demo) return '';
    const src = safeUrl(post.demo.src);
    // 데모는 사이트 안의 HTML 파일만 iframe으로 실행합니다. 나머지는 안내만 남깁니다.
    if (!src || src === '#' || /^https?:/i.test(src) || !/\.html?$/i.test(src)) return demoNotice(post.demo.src);
    const height = post.demo.height >= 160 && post.demo.height <= 1600 ? post.demo.height : 460;
    const sandbox = LOCAL_PREVIEW ? DEMO_SANDBOX + ' allow-same-origin' : DEMO_SANDBOX;
    const note = LOCAL_PREVIEW ? '실행 중 · 로컬 미리보기(같은 출처)' : '실행 중 · 격리된 창';
    return `<figure class="post-demo" data-demo-src="${src}">
  <iframe class="post-demo-frame" src="${src}" title="${escapeHtml(post.demo.label)} — 실행 중인 데모" loading="lazy" style="--demo-height:${height}px" sandbox="${sandbox}"></iframe>
  <figcaption class="post-demo-bar"><span class="post-demo-label">${note}</span><a class="post-demo-open" href="${src}" target="_blank" rel="noopener">새 창에서 열기</a></figcaption>
</figure>`;
  }

  /* 데모 파일이 실제로 있는지 확인해, 없는 경우 프레임 대신 안내로 바꿉니다(file://은 fetch가 막혀 건너뜁니다). */
  function verifyDemo(post) {
    if (location.protocol === 'file:') return;
    const figure = postBody.querySelector('.post-demo[data-demo-src]');
    if (!figure) return;
    fetch(figure.getAttribute('data-demo-src'), { method: 'HEAD', cache: 'no-store' })
      .then(response => {
        if (response.ok || !postBody.contains(figure)) return;
        figure.outerHTML = demoNotice(post.demo.src);
      })
      .catch(() => {});
  }
  const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
  const SAFE_SCHEME = /^(?:https?:|mailto:|file:|data:image\/)/i;
  // index.html이 놓인 위치가 사이트 기준점입니다. GitHub Pages처럼 /저장소명/ 아래에 배포돼도 경로가 맞습니다.
  const SITE_BASE = (() => {
    try { return new URL('.', location.href).pathname.replace(/\/$/, ''); } catch { return ''; }
  })();

  function safeUrl(url) {
    const value = String(url).trim().replace(/"/g, '&quot;');
    if (!value) return '#';
    if (value.startsWith('#')) return value;
    if (SCHEME.test(value)) return SAFE_SCHEME.test(value) ? value : '#';
    if (value.startsWith('//')) return value;
    // 사이트 루트 기준 경로(/assets/…)는 index.html 위치 기준으로 고쳐 붙이고, file://에서는 상대 경로로 바꿉니다.
    if (value.startsWith('/')) return location.protocol === 'file:' ? value.slice(1) : SITE_BASE + value;
    if (!postBase) return value;
    // 상대 경로는 포스트 폴더에서 푼 뒤, 사이트 루트 기준 상대 경로로 되돌립니다.
    try {
      const root = new URL('.', location.href);
      const resolved = new URL(value, new URL(postBase, location.href));
      return resolved.href.startsWith(root.href) ? resolved.href.slice(root.href.length) : resolved.href;
    } catch { return postBase + value; }
  }
  const isExternal = url => /^(?:https?:|mailto:)/i.test(url);

  function inline(text) {
    const codeSpans = [];
    let out = escapeHtml(text);
    // 코드 스팬은 다른 인라인 규칙으로부터 보호합니다.
    out = out.replace(/`([^`\n]+)`/g, (_m, code) => {
      codeSpans.push(code);
      return '\u0000' + (codeSpans.length - 1) + '\u0000';
    });
    out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_m, alt, src) =>
      `<img src="${safeUrl(src)}" alt="${alt}" loading="lazy">`);
    out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label, href) =>
      `<a href="${safeUrl(href)}"${isExternal(href) ? ' target="_blank" rel="noopener noreferrer"' : ''}>${label}</a>`);
    out = out
      .replace(/\*\*\*([^*\n]+)\*\*\*/g, '<strong><em>$1</em></strong>')
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*\w])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>')
      .replace(/(^|[^\w_])__([^_\n]+)__(?!\w)/g, '$1<strong>$2</strong>')
      .replace(/(^|[^\w_])_([^_\n]+)_(?!\w)/g, '$1<em>$2</em>')
      .replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
    // 표 안에서 쓴 <br>와마크다운 하드 개행(두 칸 + 줄바꿈)만 통과시킵니다.
    out = out.replace(/&lt;br\s*\/?&gt;/gi, '<br>').replace(/ {2,}\n/g, '<br>\n');
    return out.replace(/\u0000(\d+)\u0000/g, (_m, index) => `<code>${codeSpans[+index]}</code>`);
  }

  const isBlank = line => !line.trim();
  const FENCE = /^ {0,3}(```|~~~)(.*)$/;
  const HEADING = /^ {0,3}(#{1,6})\s+(.*)$/;
  const RULE = /^ {0,3}(?:[-*_]\s*){3,}$/;
  const QUOTE = /^ {0,3}>/;
  const ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
  const TABLE_SEP = /^ {0,3}\|?[ :\-|]*-[ :\-|]*\|[ :\-|]*$/;

  function startsBlock(line) {
    return FENCE.test(line) || HEADING.test(line) || RULE.test(line) ||
      QUOTE.test(line) || ITEM.test(line);
  }

  function startsTable(lines, index) {
    return lines[index].includes('|') && index + 1 < lines.length && TABLE_SEP.test(lines[index + 1]);
  }

  function splitRow(row) {
    const source = row.trim().replace(/^\|/, '').replace(/\|$/, '');
    const cells = [];
    let cell = '';
    for (let i = 0; i < source.length; i += 1) {
      const ch = source[i];
      if (ch === '\\' && source[i + 1] === '|') { cell += '|'; i += 1; continue; }
      if (ch === '|') { cells.push(cell); cell = ''; continue; }
      cell += ch;
    }
    cells.push(cell);
    return cells;
  }

  function renderTable(lines, start) {
    const header = splitRow(lines[start]);
    const align = splitRow(lines[start + 1]).map(cell => {
      const value = cell.trim();
      const left = value.startsWith(':');
      const right = value.endsWith(':');
      return left && right ? 'center' : right ? 'right' : left ? 'left' : '';
    });
    const cellAttr = index => align[index] ? ` class="align-${align[index]}"` : '';
    const pad = cells => {
      const row = cells.slice(0, header.length);
      while (row.length < header.length) row.push('');
      return row;
    };
    let i = start + 2;
    const rows = [];
    while (i < lines.length && lines[i].includes('|') && !isBlank(lines[i])) { rows.push(pad(splitRow(lines[i]))); i += 1; }
    const head = `<thead><tr>${pad(header).map((cell, c) => `<th${cellAttr(c)}>${inline(cell.trim())}</th>`).join('')}</tr></thead>`;
    const tbody = `<tbody>${rows.map(cells => `<tr>${cells.map((cell, c) => `<td${cellAttr(c)}>${inline(cell.trim())}</td>`).join('')}</tr>`).join('')}</tbody>`;
    return { html: `<div class="table-scroll"><table>${head}${tbody}</table></div>`, next: i };
  }

  function collectList(items, pos, indent) {
    const type = items[pos].type;
    const nodes = [];
    while (pos < items.length) {
      const item = items[pos];
      if (item.indent < indent) break;
      if (item.indent > indent) {
        const nested = collectList(items, pos, item.indent);
        if (nodes.length) nodes[nodes.length - 1].children.push(nested.html);
        else nodes.push({ text: '', children: [nested.html] });
        pos = nested.next;
        continue;
      }
      if (item.type !== type) break;
      nodes.push({ text: item.text, children: [] });
      pos += 1;
    }
    const html = `<${type}>${nodes.map(node =>
      `<li>${inline(node.text)}${node.children.join('')}</li>`).join('')}</${type}>`;
    return { html, next: pos };
  }

  function renderListBlock(lines, start) {
    const items = [];
    let i = start;
    while (i < lines.length) {
      const match = ITEM.exec(lines[i]);
      if (!match) {
        // 들여쓴 후속 줄은 직전 항목의 내용으로 이어붙입니다.
        if (items.length && !isBlank(lines[i]) && /^\s+\S/.test(lines[i]) && !startsBlock(lines[i])) {
          items[items.length - 1].text += ' ' + lines[i].trim();
          i += 1;
          continue;
        }
        break;
      }
      items.push({
        indent: match[1].replace(/\t/g, '  ').length,
        type: /^[-*+]$/.test(match[2]) ? 'ul' : 'ol',
        text: match[3]
      });
      i += 1;
    }
    let html = '';
    let pos = 0;
    while (pos < items.length) {
      const block = collectList(items, pos, items[pos].indent);
      html += block.html;
      pos = block.next > pos ? block.next : pos + 1;
    }
    return { html, next: i };
  }

  function renderMarkdown(source, base = postBase) {
    postBase = base;
    const lines = String(source).replace(/\r\n?/g, '\n').split('\n');
    const html = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (isBlank(line)) { i += 1; continue; }

      const fence = FENCE.exec(line);
      if (fence) {
        const lang = (fence[2] || '').trim().split(/\s+/)[0] || '';
        const buffer = [];
        i += 1;
        while (i < lines.length && !/^ {0,3}(?:```|~~~)\s*$/.test(lines[i])) { buffer.push(lines[i]); i += 1; }
        i += 1; // 닫는 펜스
        const label = lang ? ` data-lang="${escapeHtml(lang)}"` : '';
        html.push(`<pre class="code-block"${label}><code>${escapeHtml(buffer.join('\n'))}</code></pre>`);
        continue;
      }

      const heading = HEADING.exec(line);
      if (heading) {
        const level = heading[1].length;
        html.push(`<h${level}>${inline(heading[2].replace(/\s+#+$/, '').trim())}</h${level}>`);
        i += 1;
        continue;
      }

      if (RULE.test(line)) { html.push('<hr>'); i += 1; continue; }

      if (QUOTE.test(line)) {
        const buffer = [];
        while (i < lines.length && QUOTE.test(lines[i])) { buffer.push(lines[i].replace(/^ {0,3}>\s?/, '')); i += 1; }
        html.push(`<blockquote>${renderMarkdown(buffer.join('\n'))}</blockquote>`);
        continue;
      }

      if (startsTable(lines, i)) {
        const table = renderTable(lines, i);
        html.push(table.html);
        i = table.next;
        continue;
      }

      if (ITEM.test(line)) {
        const list = renderListBlock(lines, i);
        html.push(list.html);
        i = list.next;
        continue;
      }

      const paragraph = [line];
      i += 1;
      while (i < lines.length && !isBlank(lines[i]) && !startsBlock(lines[i]) && !startsTable(lines, i)) {
        paragraph.push(lines[i]);
        i += 1;
      }
      html.push(`<p>${inline(paragraph.join('\n'))}</p>`);
    }
    return html.join('\n');
  }

  function parseFrontMatter(text) {
    const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
    if (!match) return { meta: {}, body: text };
    const meta = {};
    match[1].split(/\r?\n/).forEach(line => {
      const entry = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line.trim());
      if (!entry) return;
      let value = entry[2].trim();
      if (value.startsWith('[') && value.endsWith(']')) {
        value = value.slice(1, -1).split(',')
          .map(item => item.trim().replace(/^['"]|['"]$/g, ''))
          .filter(Boolean);
      } else {
        value = value.replace(/^['"]|['"]$/g, '');
      }
      meta[entry[1].toLowerCase()] = value;
    });
    return { meta, body: text.slice(match[0].length) };
  }

  /* ---- Posts ---------------------------------------------------------- */

  async function loadPost(file) {
    const response = await fetch(DIR + file, { cache: 'no-store' });
    if (!response.ok) throw new Error(file + ' → ' + response.status);
    return buildPost(file, await response.text());
  }

  function buildPost(file, raw) {
    const { meta, body: text } = parseFrontMatter(raw);
    const noMd = file.replace(/\.md$/i, '');
    const parts = noMd.split('/');
    // posts/<slug>/index.md 면 폴더 이름이 slug, posts/<slug>.md 면 파일 이름이 slug.
    const slug = parts.length > 1 && parts[parts.length - 1] === 'index' ? parts.slice(0, -1).join('/') : noMd;
    const firstHeading = /^ {0,3}#\s+(.+)$/m.exec(text);
    const title = meta.title || (firstHeading && firstHeading[1].trim()) || slug;
    let content = text.trim();
    // frontmatter에 제목이 있으면 본문 첫 H1은 헤더에서 이미 그립니다.
    if (meta.title) content = content.replace(/^ {0,3}#\s+.+\r?\n?/, '');
    const tags = Array.isArray(meta.tags) ? meta.tags : (meta.tags ? String(meta.tags).split(/[,\s]+/).filter(Boolean) : []);
    const date = meta.date || meta.updated || '';
    const height = Number.parseInt(meta.demo_height, 10);
    return {
      file,
      slug,
      base: DIR + noMd.replace(/[^/]*$/, ''),
      title,
      date,
      tags,
      summary: meta.summary || '',
      // 데모는 포스트 폴더 안의 HTML 파일. iframe으로 격리해 실행합니다.
      demo: meta.demo ? { src: String(meta.demo), height: Number.isFinite(height) ? height : 0, label: meta.demo_title || title } : null,
      draft: /^(?:1|true|yes)$/i.test(String(meta.draft || '')),
      content
    };
  }

  const byDate = (order) => (a, b) => {
    const cmp = order === 'oldest' ? a.date.localeCompare(b.date) : b.date.localeCompare(a.date);
    if (cmp !== 0) return cmp;
    return order === 'oldest' ? (b.order ?? 0) - (a.order ?? 0) : (a.order ?? 0) - (b.order ?? 0);
  };

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error(src + ' 로드 실패'));
      document.head.appendChild(script);
    });
  }

  async function loadPosts() {
    // file:// 로 여는 미리보기에서는 fetch가 차단되므로 생성된 사본(posts/posts.js)을 씁니다.
    if (location.protocol === 'file:') {
      await loadScript(BUNDLE);
      return (window.portalPosts || [])
        .map(entry => buildPost(entry.file, entry.content))
        .filter(post => !post.draft)
        .map((post, index) => ({ ...post, order: index }));
    }
    const files = await (await fetch(INDEX, { cache: 'no-store' })).json();
    const loaded = await Promise.all(files.map(file => loadPost(file).catch(error => {
      console.warn('포스트를 읽을 수 없습니다:', error);
      return null;
    })));
    return loaded
      .filter(Boolean)
      .filter(post => !post.draft)
      .map((post, index) => ({ ...post, order: index }));
  }

  const colorsFor = post => {
    for (const tag of post.tags) if (TAG_COLORS[tag]) return TAG_COLORS[tag];
    let hash = 0;
    for (const ch of post.slug) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
    return FALLBACK_COLORS[hash % FALLBACK_COLORS.length];
  };

  const formatDate = value => value ? value.replace(/-/g, '.') : '날짜 미정';

  function visiblePosts() {
    const list = (posts || []).filter(post => tag === 'all' || post.tags.includes(tag));
    return list.sort(byDate(portal().sort || 'newest'));
  }

  function showStatus(message) {
    // Blog 목록이 아닐 때는 상태 메시지를 감추어 다른 탭에 남지 않게 합니다.
    const visible = !!message && portal().section === 'blog' && body.dataset.view !== 'post';
    status.textContent = message || '';
    status.hidden = !visible;
  }

  function renderCard(post) {
    const [background, accent] = colorsFor(post);
    const card = document.createElement('a');
    card.className = 'card post-card';
    card.href = '#/blog/' + post.slug;
    card.dataset.date = post.date;

    const art = document.createElement('div');
    art.className = 'project-art post-art';
    art.setAttribute('aria-hidden', 'true');
    art.style.setProperty('--art-bg', background);
    art.style.setProperty('--art-color', accent);
    art.innerHTML = `<svg class="post-art-glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${FLASK}</svg>`;

    const meta = document.createElement('div');
    meta.className = 'project-meta';
    meta.setAttribute('aria-hidden', 'true');
    meta.innerHTML = `<span class="project-category post-category">${escapeHtml(post.tags.join(' · ') || 'note')}</span>` +
      `<span class="post-date">${formatDate(post.date)}</span>`;

    const title = document.createElement('h2');
    title.textContent = post.title;

    const desc = document.createElement('p');
    desc.className = 'desc';
    desc.textContent = post.summary;

    const links = document.createElement('div');
    links.className = 'links';
    links.innerHTML = '<span class="post-read">기록 읽기<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14m-7-7 7 7-7 7"/></svg></span>';

    card.append(art, meta, title, desc, links);
    return card;
  }

  function renderList() {
    grid.textContent = '';
    const list = visiblePosts();
    const fragment = document.createDocumentFragment();
    list.forEach(post => fragment.appendChild(renderCard(post)));
    grid.appendChild(fragment);
    if (!posts) showStatus('기록을 불러오는 중…');
    else if (loadFailed) showStatus('기록을 불러오지 못했습니다. 게시 목록(posts/index.json)과 Markdown 파일을 확인하세요.');
    else if (!list.length) showStatus(posts.length ? '이 태그의 기록이 없습니다.' : '아직 게시된 기록이 없습니다.');
    else showStatus('');
  }

  function renderTagButtons() {
    const values = ['all', ...CATEGORIES];
    if (!values.includes(tag)) tag = 'all';
    tagControl.querySelectorAll('.tab-btn').forEach(button => button.remove());
    values.forEach(value => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'tab-btn' + (value === tag ? ' active' : '');
      button.dataset.tag = value;
      button.setAttribute('aria-pressed', String(value === tag));
      button.textContent = value === 'all' ? 'All' : value;
      tagControl.appendChild(button);
    });
  }

  function renderPost(post) {
    const [background, accent] = colorsFor(post);
    postShell.style.setProperty('--art-bg', background);
    postShell.style.setProperty('--art-color', accent);
    // 제목 고정 바는 탭 바 안쪽에 있으므로 포스트 색을 따로 물려받습니다.
    titlebar.style.setProperty('--art-color', accent);
    postTitle.textContent = post.title;
    postMeta.textContent = formatDate(post.date);
    titlebarTitle.textContent = post.title;
    titlebarDate.textContent = formatDate(post.date);
    postSource.href = DIR + post.file;
    postTags.textContent = '';
    post.tags.forEach(value => {
      const item = document.createElement('li');
      // 카테고리로 등록되지 않은 태그는 필터로 동작하지 않으므로 plain 텍스트로 둡니다.
      if (CATEGORIES.includes(value)) {
        item.innerHTML = `<a href="#/blog?tag=${encodeURIComponent(value)}">${escapeHtml(value)}</a>`;
      } else {
        const plain = document.createElement('span');
        plain.className = 'post-tag-plain';
        plain.textContent = value;
        item.appendChild(plain);
      }
      postTags.appendChild(item);
    });
    closeLightbox(false);
    postBody.innerHTML = renderBody(post);
    enhancePostImages();
    verifyDemo(post);
    renderPostNav(post);
    document.title = post.title + ' · Blog';
  }

  function renderPostNav(post) {
    const list = visiblePosts();
    const index = list.findIndex(item => item.slug === post.slug);
    postNav.textContent = '';
    if (index === -1) return;
    [['prev', list[index + 1], '이전 기록'], ['next', list[index - 1], '다음 기록']].forEach(([direction, target, label]) => {
      if (!target) return;
      const link = document.createElement('a');
      link.className = 'post-nav-link ' + direction;
      link.href = '#/blog/' + target.slug;
      link.innerHTML = `<span class="post-nav-label">${label}</span><span class="post-nav-title">${escapeHtml(target.title)}</span>`;
      postNav.appendChild(link);
    });
  }

  /* ---- 이미지 확대 라이트박스 ---------------------------------------- */
  const LIGHTBOX_MAX_ZOOM = 4;
  let lightboxImages = [];
  let lightboxIndex = -1;
  let lightboxOpen = false;
  let lightboxScale = null;
  let lightboxDrag = null;
  let lightboxSuppressClick = false;
  let lightboxReturnFocus = null;

  const lightbox = document.createElement('div');
  lightbox.id = 'post-lightbox';
  lightbox.className = 'post-lightbox';
  lightbox.hidden = true;
  lightbox.setAttribute('role', 'dialog');
  lightbox.setAttribute('aria-modal', 'true');
  lightbox.setAttribute('aria-label', '이미지 확대 보기');
  lightbox.innerHTML =
    '<div class="post-lightbox-topbar">' +
      '<span class="post-lightbox-counter" id="post-lightbox-counter" hidden></span>' +
      '<div class="post-lightbox-actions">' +
        '<button type="button" class="post-lightbox-btn" id="post-lightbox-zoom" aria-pressed="false">원본 크기</button>' +
        '<button type="button" class="post-lightbox-btn post-lightbox-close" id="post-lightbox-close" aria-label="확대 창 닫기">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>' +
        '</button>' +
      '</div>' +
    '</div>' +
    '<div class="post-lightbox-stage" id="post-lightbox-stage">' +
      '<img class="post-lightbox-img" id="post-lightbox-img" alt="" draggable="false">' +
    '</div>' +
    '<p class="post-lightbox-caption" id="post-lightbox-caption" hidden></p>' +
    '<button type="button" class="post-lightbox-btn post-lightbox-nav prev" id="post-lightbox-prev" aria-label="이전 이미지" hidden>' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>' +
    '</button>' +
    '<button type="button" class="post-lightbox-btn post-lightbox-nav next" id="post-lightbox-next" aria-label="다음 이미지" hidden>' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>' +
    '</button>';
  document.body.appendChild(lightbox);

  const lightboxCounter = lightbox.querySelector('#post-lightbox-counter');
  const lightboxZoomBtn = lightbox.querySelector('#post-lightbox-zoom');
  const lightboxCloseBtn = lightbox.querySelector('#post-lightbox-close');
  const lightboxStage = lightbox.querySelector('#post-lightbox-stage');
  const lightboxImg = lightbox.querySelector('#post-lightbox-img');
  const lightboxCaption = lightbox.querySelector('#post-lightbox-caption');
  const lightboxPrevBtn = lightbox.querySelector('#post-lightbox-prev');
  const lightboxNextBtn = lightbox.querySelector('#post-lightbox-next');

  function enhancePostImages() {
    lightboxImages = Array.from(postBody.querySelectorAll('img')).filter(img => !img.closest('a'));
    lightboxImages.forEach(img => {
      img.classList.add('post-zoomable');
      img.tabIndex = 0;
      img.setAttribute('role', 'button');
      img.setAttribute('aria-label', (img.alt ? img.alt + ' — ' : '') + '이미지 확대 보기');
    });
  }

  function getFitScale() {
    const nw = lightboxImg.naturalWidth;
    const nh = lightboxImg.naturalHeight;
    if (!nw || !nh) return 1;
    const cs = getComputedStyle(lightboxStage);
    const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
    const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
    const availW = Math.max(1, lightboxStage.clientWidth - padX);
    const availH = Math.max(1, lightboxStage.clientHeight - padY);
    return Math.min(1, availW / nw, availH / nh);
  }

  function setLightboxScale(scale, anchor = null) {
    if (scale === null) {
      lightboxScale = null;
      lightbox.classList.remove('is-zoomed');
      lightboxImg.style.width = '';
      lightboxImg.style.height = '';
      lightboxZoomBtn.setAttribute('aria-pressed', 'false');
      lightboxZoomBtn.textContent = '원본 크기';
      lightboxStage.scrollTop = 0;
      lightboxStage.scrollLeft = 0;
      return;
    }
    const nw = lightboxImg.naturalWidth;
    const nh = lightboxImg.naturalHeight;
    if (!nw || !nh) return;
    const fitScale = getFitScale();
    if (scale <= fitScale + 0.005) {
      setLightboxScale(null);
      return;
    }
    const nextScale = Math.min(LIGHTBOX_MAX_ZOOM, Math.max(fitScale, scale));
    let relX = 0;
    let relY = 0;
    let hasAnchor = false;
    if (anchor) {
      const prevRect = lightboxImg.getBoundingClientRect();
      if (prevRect.width > 0 && prevRect.height > 0) {
        relX = (anchor.clientX - prevRect.left) / prevRect.width;
        relY = (anchor.clientY - prevRect.top) / prevRect.height;
        hasAnchor = true;
      }
    }
    lightboxScale = nextScale;
    lightbox.classList.add('is-zoomed');
    lightboxImg.style.width = Math.round(nw * nextScale) + 'px';
    lightboxImg.style.height = Math.round(nh * nextScale) + 'px';
    lightboxZoomBtn.setAttribute('aria-pressed', 'true');
    lightboxZoomBtn.textContent = '화면 맞춤 (' + Math.round(nextScale * 100) + '%)';
    if (hasAnchor) {
      const nextRect = lightboxImg.getBoundingClientRect();
      lightboxStage.scrollLeft += (nextRect.left + relX * nextRect.width) - anchor.clientX;
      lightboxStage.scrollTop += (nextRect.top + relY * nextRect.height) - anchor.clientY;
    }
  }

  function toggleLightboxZoom() {
    if (lightboxScale !== null) {
      setLightboxScale(null);
      return;
    }
    const fit = getFitScale();
    setLightboxScale(fit >= 0.99 ? 2 : 1);
  }

  function zoomLightboxBy(factor, anchor = null) {
    const nw = lightboxImg.naturalWidth;
    if (!nw) return;
    const current = lightboxScale ?? ((lightboxImg.getBoundingClientRect().width / nw) || getFitScale());
    setLightboxScale(current * factor, anchor);
  }

  function endLightboxDrag() {
    if (!lightboxDrag) return;
    if (lightboxDrag.moved) {
      lightboxSuppressClick = true;
      setTimeout(() => { lightboxSuppressClick = false; }, 0);
    }
    lightboxDrag = null;
    lightbox.classList.remove('is-dragging');
  }

  function showLightboxAt(index) {
    if (!lightboxImages.length) return;
    endLightboxDrag();
    lightboxIndex = ((index % lightboxImages.length) + lightboxImages.length) % lightboxImages.length;
    const source = lightboxImages[lightboxIndex];
    lightboxImg.src = source.currentSrc || source.src;
    lightboxImg.alt = source.alt || '';
    const captionText = (source.alt || '').trim();
    lightboxCaption.textContent = captionText;
    lightboxCaption.hidden = !captionText;
    const multiple = lightboxImages.length > 1;
    lightboxCounter.textContent = (lightboxIndex + 1) + ' / ' + lightboxImages.length;
    lightboxCounter.hidden = !multiple;
    lightboxPrevBtn.hidden = !multiple;
    lightboxNextBtn.hidden = !multiple;
    setLightboxScale(null);
  }

  function openLightbox(targetImg) {
    const index = lightboxImages.indexOf(targetImg);
    if (index === -1) return;
    lightboxReturnFocus = document.activeElement;
    lightboxOpen = true;
    lightbox.hidden = false;
    body.classList.add('lightbox-open');
    if (reducedMotion.matches || body.dataset.liquidMotion === 'reduced') {
      lightbox.classList.add('is-open');
    } else {
      requestAnimationFrame(() => {
        if (lightboxOpen) lightbox.classList.add('is-open');
      });
    }
    showLightboxAt(index);
    lightboxCloseBtn.focus();
  }

  function closeLightbox(restoreFocus = true) {
    if (!lightboxOpen) return;
    endLightboxDrag();
    lightboxOpen = false;
    lightbox.classList.remove('is-open');
    lightbox.hidden = true;
    body.classList.remove('lightbox-open');
    setLightboxScale(null);
    lightboxImg.removeAttribute('src');
    if (restoreFocus && lightboxReturnFocus && lightboxReturnFocus.isConnected && body.dataset.view === 'post') {
      lightboxReturnFocus.focus();
    }
    lightboxReturnFocus = null;
  }

  function stepLightbox(delta) {
    if (lightboxOpen && lightboxImages.length > 1) showLightboxAt(lightboxIndex + delta);
  }

  postBody.addEventListener('click', event => {
    const img = event.target.closest('img.post-zoomable');
    if (img) openLightbox(img);
  });
  postBody.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const img = event.target.closest('img.post-zoomable');
    if (!img) return;
    event.preventDefault();
    openLightbox(img);
  });
  lightbox.addEventListener('wheel', event => {
    if (!lightboxOpen) return;
    event.preventDefault();
    let delta = event.deltaY;
    if (event.deltaMode === 1) delta *= 16;
    else if (event.deltaMode === 2) delta *= 120;
    const clamped = Math.max(-120, Math.min(120, delta));
    const factor = Math.pow(1.0018, -clamped);
    zoomLightboxBy(factor, { clientX: event.clientX, clientY: event.clientY });
  }, { passive: false });
  lightboxImg.addEventListener('mousedown', event => {
    if (!lightboxOpen || lightboxScale === null || event.button !== 0) return;
    event.preventDefault();
    lightboxDrag = {
      startX: event.clientX,
      startY: event.clientY,
      scrollLeft: lightboxStage.scrollLeft,
      scrollTop: lightboxStage.scrollTop,
      moved: false
    };
    lightbox.classList.add('is-dragging');
  });
  window.addEventListener('mousemove', event => {
    if (!lightboxDrag) return;
    const dx = event.clientX - lightboxDrag.startX;
    const dy = event.clientY - lightboxDrag.startY;
    if (!lightboxDrag.moved && (Math.abs(dx) > 4 || Math.abs(dy) > 4)) {
      lightboxDrag.moved = true;
    }
    if (lightboxDrag.moved) {
      lightboxStage.scrollLeft = lightboxDrag.scrollLeft - dx;
      lightboxStage.scrollTop = lightboxDrag.scrollTop - dy;
    }
  });
  window.addEventListener('mouseup', endLightboxDrag);
  window.addEventListener('blur', endLightboxDrag);
  lightbox.addEventListener('click', event => {
    if (lightboxSuppressClick) {
      lightboxSuppressClick = false;
      return;
    }
    if (event.target === lightbox || event.target === lightboxStage) closeLightbox();
  });
  lightboxImg.addEventListener('click', () => {
    if (lightboxSuppressClick) {
      lightboxSuppressClick = false;
      return;
    }
    toggleLightboxZoom();
  });
  lightboxZoomBtn.addEventListener('click', () => toggleLightboxZoom());
  lightboxCloseBtn.addEventListener('click', () => closeLightbox());
  lightboxPrevBtn.addEventListener('click', () => stepLightbox(-1));
  lightboxNextBtn.addEventListener('click', () => stepLightbox(1));

  /* ---- 고정 제목 바 --------------------------------------------------
     본문 머릿글이 화면 밖으로 나가면 제목을 탭 바 한가운데에 얹습니다.
     얹을 폭은 좌우 단추 가장자리에서 재고, 탭 바가 줄어들거나 창 폭이 좁으면
     단추 아래로 내립니다. */
  let titlebarFrame = 0;
  let titlebarTimer = 0;
  function syncTitlebar() {
    titlebarFrame = 0;
    if (!tabsBar) return;
    /* 알약은 화면에 고정되므로 좌우 칸을 재지 않습니다.
       포스트 머리글이 스크롤로 탭 바 위로 올라간 뒤에 나타난니다. */
    if (body.dataset.view !== 'post') { titlebar.classList.remove('is-shown'); return; }
    titlebar.classList.toggle('is-shown', postHeader.getBoundingClientRect().bottom <= tabsBar.getBoundingClientRect().bottom);
  }
  // 탭 바가 줄어드는 애니메이션이 끝난 뒤에 한 번 더 재야 정확히 붙습니다.
  function requestTitlebar() {
    if (!titlebarFrame) titlebarFrame = requestAnimationFrame(syncTitlebar);
    clearTimeout(titlebarTimer);
    titlebarTimer = setTimeout(syncTitlebar, 420);
  }

  function setView(view) {
    if (view !== 'post') closeLightbox(false);
    body.dataset.view = view;
    if (view === 'list' && portal().section === 'blog') document.title = 'Blog · sonic-blog';
    requestTitlebar();
  }

  function openPost(slug) {
    const setSection = name => { try { window.portal.setSection(name); } catch {} };
    const post = (posts || []).find(item => item.slug === slug);
    if (!post) {
      try { history.replaceState(null, '', '#/blog'); } catch {}
      setView('list');
      setSection('blog');
      renderList();
      showStatus('요청한 기록을 찾을 수 없습니다: ' + slug);
      return;
    }
    setView('post');
    renderList();
    setSection('blog');
    renderPost(post);
    const smooth = !reducedMotion.matches && body.dataset.liquidMotion !== 'reduced';
    window.scrollTo({ top: 0, behavior: smooth ? 'smooth' : 'auto' });
  }

  function applyTagFromHash() {
    const hash = location.hash || '';
    const match = /[?&]tag=([^&]+)/.exec(hash);
    if (!match) return;
    const wanted = decodeURIComponent(match[1]);
    if (CATEGORIES.includes(wanted)) {
      tag = wanted;
      writePreference('tag', tag);
    } else {
      tag = 'all';
    }
    const cleaned = hash.replace(/[?&]tag=[^&]*/, '').replace(/\?+$/, '');
    try { history.replaceState(null, '', cleaned || '#/blog'); } catch {}
    renderTagButtons();
  }

  let syncing = false;
  function sync() {
    if (syncing) return;
    syncing = true;
    try {
      applyTagFromHash();
      const route = /^#\/blog(?:\/([^/?#]+))?$/.exec(location.hash || '');
      if (!route) {
        if (portal().section !== 'blog') return;
        setView('list');
        renderTagButtons();
        renderList();
        return;
      }
      const slug = route[1] ? decodeURIComponent(route[1]) : '';
      if (!posts) { setView('list'); showStatus('기록을 불러오는 중…'); return; }
      if (slug) openPost(slug);
      else {
        setView('list');
        renderTagButtons();
        renderList();
        try { window.portal.setSection('blog'); } catch {}
      }
    } finally {
      syncing = false;
    }
  }

  /* ---- Wiring --------------------------------------------------------- */

  tagControl.addEventListener('click', event => {
    const button = event.target.closest('.tab-btn');
    if (!button) return;
    tag = button.dataset.tag;
    writePreference('tag', tag);
    tagControl.querySelectorAll('.tab-btn').forEach(other => {
      const on = other === button;
      other.classList.toggle('active', on);
      other.setAttribute('aria-pressed', String(on));
    });
    if (body.dataset.view === 'post') {
      setView('list');
      portal().setSection('blog');
    }
    renderList();
  });

  document.addEventListener('portal:section', event => {
    if (event.detail.section !== 'blog') { setView('list'); return; }
    sync();
  });
  document.addEventListener('portal:sort', () => {
    if (posts) posts.sort(byDate(portal().sort || 'newest'));
    if (portal().section === 'blog' && body.dataset.view !== 'post') renderList();
  });

  window.addEventListener('hashchange', () => sync());
  window.addEventListener('scroll', requestTitlebar, { passive: true });
  window.addEventListener('resize', requestTitlebar);
  /* 스크롤로 탭 바가 줄어드는 애니메이션이 끝난 뒤에 한 번 더 재야
     제목 알약이 좌우 단추 사이 가운데에 정확히 앉습니다. */
  window.addEventListener('transitionend', function(event) {
    const t = event.target;
    if (t && t.closest && t.closest('.tabs, .tab-btn, .post-titlebar')) requestTitlebar();
  });

  function backToList() {
    const stepBack = openedByClick && history.length > 1;
    openedByClick = false;
    setView('list');
    try { window.portal.setSection('blog'); } catch {}
    // 해시를 바꾸는 순간 hashchange가 목록을 다시 그립니다.
    if (stepBack) history.back();
    else if (location.hash !== '#/blog') location.hash = '#/blog';
    else sync();
  }

  document.getElementById('post-back').addEventListener('click', backToList);
  document.addEventListener('keydown', event => {
    if (lightboxOpen) {
      const noMod = !event.ctrlKey && !event.metaKey && !event.altKey;
      const isPrev = event.key === 'ArrowLeft' || (noMod && (event.code === 'KeyA' || event.key === 'a' || event.key === 'A'));
      const isNext = event.key === 'ArrowRight' || (noMod && (event.code === 'KeyD' || event.key === 'd' || event.key === 'D'));
      if (event.key === 'Escape') {
        event.preventDefault();
        closeLightbox();
      } else if (isPrev) {
        event.preventDefault();
        stepLightbox(-1);
      } else if (isNext) {
        event.preventDefault();
        stepLightbox(1);
      } else if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        zoomLightboxBy(1.25);
      } else if (event.key === '-') {
        event.preventDefault();
        zoomLightboxBy(0.8);
      } else if (event.key === '0') {
        event.preventDefault();
        setLightboxScale(null);
      }
      return;
    }
    if (event.key === 'Escape' && body.dataset.view === 'post') backToList();
  });

  const markOpen = event => {
    if (event.target.closest('.post-card, .post-nav-link')) openedByClick = true;
  };
  grid.addEventListener('click', markOpen, true);
  postNav.addEventListener('click', markOpen, true);

  (async function init() {
    setView('list');
    try {
      posts = await loadPosts();
    } catch (error) {
      console.warn('기록을 불러오지 못했습니다:', error);
      posts = [];
      loadFailed = true;
    }
    posts.sort(byDate(portal().sort || 'newest'));
    renderTagButtons();
    if (portal().section === 'blog' || /^#\/blog/.test(location.hash || '')) {
      // setSection이 portal:section을 뿌리므로 sync가 한 번 더 실행되지 않게 합니다.
      let handedOff = false;
      try { window.portal.setSection('blog'); handedOff = true; } catch {}
      if (!handedOff) sync();
    } else {
      renderList();
      showStatus('');
    }
  })();
})();
