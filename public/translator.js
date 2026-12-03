(function () {
  const scriptTag = document.currentScript;
  const API_URL = scriptTag.getAttribute('data-api-url');
  const SITE_ID = scriptTag.getAttribute('data-site-id');
  const SOURCE_LANG = scriptTag.getAttribute('data-source-lang') || 'en';
  const TARGET_LANGS = (scriptTag.getAttribute('data-langs') || 'en,tr,de,fr,es').split(',');

  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'CODE', 'PRE', 'TEXTAREA']);
  const originalTextMap = new WeakMap();
  let currentLang = localStorage.getItem(`tr_lang_${SITE_ID}`) || SOURCE_LANG;

  function collectTextNodes(root = document.body) {
    const nodes = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = node.parentElement;
        if (!parent || SKIP_TAGS.has(parent.tagName)) return NodeFilter.FILTER_REJECT;
        if (parent.closest('[data-no-translate]')) return NodeFilter.FILTER_REJECT;
        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });

    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!originalTextMap.has(node)) originalTextMap.set(node, node.nodeValue);
      nodes.push(node);
    }
    return nodes;
  }

  async function translatePage(targetLang, root = document.body) {
    currentLang = targetLang;
    localStorage.setItem(`tr_lang_${SITE_ID}`, targetLang);

    const nodes = collectTextNodes(root);

    if (targetLang === SOURCE_LANG) {
      nodes.forEach(node => {
        if (originalTextMap.has(node)) node.nodeValue = originalTextMap.get(node);
      });
      return;
    }

    const textsToTranslate = nodes.map(node => originalTextMap.get(node).trim());
    if (!textsToTranslate.length) return;

    try {
      const res = await fetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ siteId: SITE_ID, targetLang, texts: textsToTranslate })
      });

      const data = await res.json();
      if (!data.translations) return;

      nodes.forEach(node => {
        const original = originalTextMap.get(node);
        const trimmed = original.trim();
        if (data.translations[trimmed]) {
          node.nodeValue = original.replace(trimmed, data.translations[trimmed]);
        }
      });
    } catch (err) {
      console.error('Translator error:', err);
    }
  }

  function mountSwitcher() {
    const select = document.createElement('select');
    select.setAttribute('data-no-translate', 'true');
    Object.assign(select.style, {
      position: 'fixed', bottom: '20px', right: '20px', zIndex: '99999',
      padding: '8px 12px', borderRadius: '6px', border: '1px solid #ccc',
      background: '#fff', fontSize: '14px', cursor: 'pointer', boxShadow: '0 2px 8px rgba(0,0,0,0.15)'
    });

    TARGET_LANGS.forEach(lang => {
      const opt = document.createElement('option');
      opt.value = lang;
      opt.textContent = lang.toUpperCase();
      if (lang === currentLang) opt.selected = true;
      select.appendChild(opt);
    });

    select.addEventListener('change', (e) => translatePage(e.target.value));
    document.body.appendChild(select);
  }

  let observerTimer;
  const observer = new MutationObserver(() => {
    if (currentLang === SOURCE_LANG) return;
    clearTimeout(observerTimer);
    observerTimer = setTimeout(() => translatePage(currentLang), 250);
  });

  document.addEventListener('DOMContentLoaded', () => {
    mountSwitcher();
    if (currentLang !== SOURCE_LANG) translatePage(currentLang);
    observer.observe(document.body, { childList: true, subtree: true });
  });
})();
