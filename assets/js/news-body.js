function appendInline(parent, text) {
  for (const part of text.split(/(\*\*[^*\n]+\*\*)/g)) {
    if (part.length > 4 && part.startsWith('**') && part.endsWith('**')) {
      const strong = document.createElement('strong');
      strong.textContent = part.slice(2, -2);
      parent.append(strong);
    } else {
      parent.append(part);
    }
  }
}

// HTML 본문(허용 목록)
const BLOCK = { p: 'p', div: 'p', h1: 'h3', h2: 'h3', h3: 'h3', h4: 'h3', h5: 'h3', h6: 'h3', ul: 'ul', ol: 'ol', li: 'li', blockquote: 'blockquote' };
const INLINE = { strong: 'strong', b: 'strong', em: 'em', i: 'em', u: 'u', s: 's', strike: 's', del: 's' };
const DROP = new Set(['script', 'style', 'template', 'iframe', 'object', 'embed', 'noscript', 'svg', 'math', 'head', 'title', 'meta', 'link', 'button', 'input', 'select', 'textarea', 'form']);

function safeHref(value) {
  try {
    const url = new URL(value, location.href);
    return ['https:', 'http:', 'mailto:', 'tel:'].includes(url.protocol) ? url.href : '';
  } catch { return ''; }
}
function safeSrc(value) {
  try {
    const url = new URL(value, location.href);
    return url.protocol === 'https:' || (url.protocol === 'http:' && location.protocol === 'http:') ? url.href : '';
  } catch { return ''; }
}
function cleanChildren(source, target) {
  for (const child of source.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      const text = child.data.replace(/[\t\r\n]+/g, ' ').replace(/\u00a0/g, ' ');
      if (text) target.append(text);
      continue;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) continue;
    const tag = child.localName;
    if (DROP.has(tag)) continue;
    let element = null;
    if (tag === 'br') { target.append(document.createElement('br')); continue; }
    if (tag === 'img') {
      const src = safeSrc(child.getAttribute('src') || '');
      if (!src) continue;
      element = document.createElement('img');
      element.src = src;
      element.alt = child.getAttribute('alt') || '';
      element.loading = 'lazy';
      target.append(element);
      continue;
    }
    if (tag === 'a') {
      const href = safeHref(child.getAttribute('href') || '');
      if (href) {
        element = document.createElement('a');
        element.href = href;
        element.target = '_blank';
        element.rel = 'noopener noreferrer';
      }
    } else if (BLOCK[tag]) element = document.createElement(BLOCK[tag]);
    else if (INLINE[tag]) element = document.createElement(INLINE[tag]);
    if (!element) { cleanChildren(child, target); continue; }
    cleanChildren(child, element);
    // 빈 서식 제거
    if (!element.childNodes.length && !['p', 'li'].includes(element.localName)) continue;
    target.append(element);
  }
  return target;
}
// 정리된 Fragment
export function cleanNewsHtml(html) {
  const parsed = new DOMParser().parseFromString(String(html || ''), 'text/html');
  return cleanChildren(parsed.body, document.createDocumentFragment());
}
// 정리된 HTML
export function sanitizeNewsHtml(html) {
  const box = document.createElement('div');
  box.append(cleanNewsHtml(html));
  // 끝 빈 문단 제거
  while (box.lastChild && box.lastChild.localName === 'p' && !box.lastChild.textContent.trim() && !box.lastChild.querySelector('img')) box.lastChild.remove();
  return box.innerHTML;
}
// 옛 형식 → HTML
export function legacyNewsHtml(text, format) {
  const box = document.createElement('div');
  renderNewsBody(box, text, format);
  const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  const texts = [];
  while (walker.nextNode()) if (walker.currentNode.data.includes('\n')) texts.push(walker.currentNode);
  for (const node of texts) {
    const parts = node.data.split('\n');
    node.replaceWith(...parts.flatMap((part, i) => (i ? [document.createElement('br'), part] : [part])));
  }
  return box.innerHTML;
}

export function renderNewsBody(parent, text, format) {
  if (format === 'html') {
    parent.append(cleanNewsHtml(text));
    return;
  }
  const paragraphs = String(text || '').split(/\n{2,}/).filter(Boolean);
  for (const paragraph of paragraphs) {
    if (format !== 'markdown-basic') {
      const p = document.createElement('p');
      p.textContent = paragraph;
      parent.append(p);
      continue;
    }
    let block;
    for (const line of paragraph.split('\n')) {
      const heading = line.startsWith('## ');
      const bullet = line.startsWith('- ');
      const tag = heading ? 'h3' : bullet ? 'ul' : 'p';
      if (heading || block?.localName !== tag) {
        block = document.createElement(tag);
        parent.append(block);
      } else if (!bullet) {
        block.append(document.createElement('br'));
      }
      const item = bullet ? document.createElement('li') : block;
      if (bullet) block.append(item);
      appendInline(item, line.slice(heading ? 3 : bullet ? 2 : 0));
    }
  }
}
