(() => {
  if (window.__lightbeamRecorderInstalled) {
    return;
  }
  window.__lightbeamRecorderInstalled = true;

  let isActive = false;
  let settings = {
    selectorMode: 'auto',
    customTestAttr: 'data-testid',
    captureKeys: true
  };
  const pendingInputs = new WeakMap();

  function isDynamicId(id) {
    if (!id) return true;
    if (/^:r[0-9a-z]+:$/i.test(id)) return true;
    if (/^(ember|react|mui|headlessui|radix)-/i.test(id)) return true;
    if (/[0-9a-f]{8,}|-\d{4,}$/i.test(id)) return true;
    return false;
  }

  function isUnique(selector, target) {
    try {
      const matches = document.querySelectorAll(selector);
      return matches.length === 1 && matches[0] === target;
    } catch {
      return false;
    }
  }

  function escapeAttr(val) {
    return String(val).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  }

  function isObfuscatedClass(c) {
    if (!c || c.length >= 32) return true;
    if (/^(active|focus|hover|open|selected|disabled|ng-|css-|sc-|emotion-|chakra-|jsx-)/.test(c)) {
      return true;
    }
    if (/^[a-z]{1,4}[A-Z][a-zA-Z0-9]{2,}$/.test(c)) return true;
    if (c.length >= 5 && !/[aeiou]/i.test(c)) return true;
    return false;
  }

  function tryTestAttrs(el) {
    const attrs = [settings.customTestAttr, 'data-testid', 'data-test', 'data-cy', 'data-qa']
      .filter(Boolean);
    for (const attr of new Set(attrs)) {
      const val = el.getAttribute(attr);
      if (val) {
        const sel = `[${attr}="${escapeAttr(val)}"]`;
        if (isUnique(sel, el)) return sel;
      }
    }
    return null;
  }

  function tryId(el) {
    if (el.id && !isDynamicId(el.id)) {
      const sel = `#${CSS.escape(el.id)}`;
      if (isUnique(sel, el)) return sel;
    }
    return null;
  }

  function trySemantic(el) {
    const tag = el.tagName.toLowerCase();
    for (const attr of ['name', 'aria-label', 'title', 'placeholder', 'alt']) {
      const val = el.getAttribute(attr);
      if (val && val.length <= 80) {
        const sel = `${tag}[${attr}="${escapeAttr(val)}"]`;
        if (isUnique(sel, el)) return sel;
      }
    }

    if (tag === 'input' && ['submit', 'button', 'reset'].includes((el.type || '').toLowerCase())) {
      const val = el.getAttribute('value');
      if (val && val.length <= 60) {
        const sel = `input[value="${escapeAttr(val)}"]`;
        if (isUnique(sel, el)) return sel;
      }
    }

    if (tag === 'a') {
      const href = el.getAttribute('href');
      if (href && href !== '#' && !href.startsWith('javascript:')) {
        const sel = `a[href="${escapeAttr(href)}"]`;
        if (isUnique(sel, el)) return sel;
      }
    }
    return null;
  }

  function buildSelector(el) {
    if (!el || el.nodeType !== 1) return 'body';
    const tag = el.tagName.toLowerCase();

    const strategies =
      settings.selectorMode === 'aria'
        ? [trySemantic, tryTestAttrs, tryId]
        : settings.selectorMode === 'id'
          ? [tryId, tryTestAttrs, trySemantic]
          : settings.selectorMode === 'css'
            ? [tryId]
            : [tryTestAttrs, tryId, trySemantic];

    for (const fn of strategies) {
      const hit = fn(el);
      if (hit) return hit;
    }

    // Minimal CSS path with nth-of-type fallback
    const segments = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && cur !== document.body && segments.length < 5) {
      const curTag = cur.tagName.toLowerCase();
      if (cur.id && !isDynamicId(cur.id)) {
        segments.unshift(`#${CSS.escape(cur.id)}`);
        const candidate = segments.join(' > ');
        if (isUnique(candidate, el)) return candidate;
      }

      const stableClasses = Array.from(cur.classList || [])
        .filter((c) => !isObfuscatedClass(c))
        .slice(0, 2);

      let part = curTag;
      if (stableClasses.length) {
        part += '.' + stableClasses.map((c) => CSS.escape(c)).join('.');
      }

      const parent = cur.parentElement;
      if (parent) {
        const sameTagSiblings = Array.from(parent.children).filter(
          (child) => child.tagName === cur.tagName
        );
        if (sameTagSiblings.length > 1) {
          const idx = sameTagSiblings.indexOf(cur) + 1;
          part += `:nth-of-type(${idx})`;
        }
      }

      segments.unshift(part);
      const candidate = segments.join(' > ');
      if (isUnique(candidate, el)) return candidate;
      cur = parent;
    }

    return segments.join(' > ') || tag;
  }

  function resolveInteractiveTarget(node) {
    if (!node || node.nodeType !== 1) return null;
    if (node.closest('[data-lightbeam-recorder-ui]')) return null;

    let candidate = node;
    if (candidate instanceof SVGElement) {
      const svgInteractive = candidate.closest(
        'a, button, [role="button"], [role="link"], [onclick], [tabindex]:not([tabindex="-1"])'
      );
      if (svgInteractive) return svgInteractive;
      candidate = candidate.closest('svg')?.parentElement || candidate;
    }

    const interactive = candidate.closest(
      'a, button, input, select, textarea, summary, label, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="combobox"], [role="option"], [role="checkbox"], [role="switch"], [contenteditable="true"], [tabindex]:not([tabindex="-1"])'
    );
    return interactive || candidate;
  }

  function flashElement(el, color = '#4f46e5') {
    if (!el || !el.getBoundingClientRect) return;
    const rect = el.getBoundingClientRect();
    if (!rect.width && !rect.height) return;
    const box = document.createElement('div');
    box.setAttribute('data-lightbeam-recorder-ui', '1');
    Object.assign(box.style, {
      position: 'fixed',
      left: `${rect.left - 2}px`,
      top: `${rect.top - 2}px`,
      width: `${rect.width + 4}px`,
      height: `${rect.height + 4}px`,
      border: `2px solid ${color}`,
      borderRadius: '4px',
      background: 'rgba(79, 70, 229, 0.12)',
      pointerEvents: 'none',
      zIndex: '2147483647',
      transition: 'opacity 320ms ease-out'
    });
    document.documentElement.appendChild(box);
    requestAnimationFrame(() => {
      box.style.opacity = '0';
    });
    setTimeout(() => box.remove(), 350);
  }

  function sendAction(action) {
    try {
      chrome.runtime.sendMessage({ type: 'RECORD_ACTION', action });
    } catch {
      // Extension context invalidated on reload
    }
  }

  function flushInput(el) {
    const state = pendingInputs.get(el);
    if (!state) return;
    clearTimeout(state.timer);
    pendingInputs.delete(el);
    sendAction({
      type: 'fill',
      selector: buildSelector(el),
      value: el.value
    });
  }

  document.addEventListener(
    'click',
    (e) => {
      if (!isActive || !e.isTrusted) return;
      const target = resolveInteractiveTarget(e.target);
      if (!target) return;

      // Skip recording a click on a text input just before typing
      const tag = target.tagName.toLowerCase();
      if (
        (tag === 'input' &&
          !['submit', 'button', 'checkbox', 'radio', 'reset'].includes(
            (target.type || 'text').toLowerCase()
          )) ||
        tag === 'textarea'
      ) {
        flashElement(target);
        return;
      }

      flashElement(target);
      sendAction({
        type: 'click',
        selector: buildSelector(target)
      });
    },
    true
  );

  document.addEventListener(
    'input',
    (e) => {
      if (!isActive || !e.isTrusted) return;
      const el = e.target;
      if (!el || !['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) return;

      if (el.tagName === 'SELECT') {
        flashElement(el);
        sendAction({
          type: 'fill',
          selector: buildSelector(el),
          value: el.value
        });
        return;
      }

      const prev = pendingInputs.get(el);
      if (prev) clearTimeout(prev.timer);
      const timer = setTimeout(() => flushInput(el), 450);
      pendingInputs.set(el, { timer });
    },
    true
  );

  document.addEventListener(
    'change',
    (e) => {
      if (!isActive || !e.isTrusted) return;
      const el = e.target;
      if (!el || !['INPUT', 'TEXTAREA'].includes(el.tagName)) return;
      flushInput(el);
    },
    true
  );

  document.addEventListener(
    'keydown',
    (e) => {
      if (!isActive || !e.isTrusted || !settings.captureKeys) return;
      if (!['Enter', 'Escape'].includes(e.key)) return;
      const el = e.target;
      if (el && ['INPUT', 'TEXTAREA'].includes(el.tagName)) {
        flushInput(el);
      }
      sendAction({
        type: 'press',
        key: e.key
      });
    },
    true
  );

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === 'SET_RECORDING_ACTIVE') {
      isActive = Boolean(msg.active);
      if (msg.settings) {
        settings = { ...settings, ...msg.settings };
      }
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'EXEC_REPLAY_ACTION') {
      (async () => {
        try {
          const act = msg.action;
          if (act.type === 'waitForTimeout') {
            await new Promise((r) => setTimeout(r, Number(act.ms) || 500));
            sendResponse({ ok: true });
            return;
          }
          if (act.type === 'press') {
            const target = document.activeElement || document.body;
            target.dispatchEvent(new KeyboardEvent('keydown', { key: act.key, bubbles: true }));
            target.dispatchEvent(new KeyboardEvent('keyup', { key: act.key, bubbles: true }));
            sendResponse({ ok: true });
            return;
          }
          const deadline = Date.now() + 3000;
          let el = document.querySelector(act.selector);
          while (!el && Date.now() < deadline) {
            await new Promise((r) => setTimeout(r, 100));
            el = document.querySelector(act.selector);
          }
          if (!el) {
            sendResponse({ ok: false, error: `Selector not found: ${act.selector}` });
            return;
          }
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          flashElement(el, '#10b981');
          if (act.type === 'click') {
            if (typeof el.focus === 'function') el.focus();
            if (typeof el.click === 'function') {
              el.click();
            } else {
              el.dispatchEvent(
                new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window })
              );
              el.dispatchEvent(
                new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window })
              );
              el.dispatchEvent(
                new MouseEvent('click', { bubbles: true, cancelable: true, view: window })
              );
            }
          } else if (act.type === 'fill') {
            if (typeof el.focus === 'function') el.focus();
            el.value = act.value ?? '';
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
          }
          sendResponse({ ok: true });
        } catch (err) {
          sendResponse({ ok: false, error: String(err) });
        }
      })();
      return true;
    }

    return false;
  });
})();
