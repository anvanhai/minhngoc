'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT_DIR = path.resolve(__dirname, '..');

function readProjectFile(relPath) {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

// ============================================================================
// Minimal zero-dependency DOM + Browser VM Harness for UI/Component Tests
// ============================================================================
function decodeHtmlEntities(str) {
  if (!str) return '';
  return String(str)
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&times;/g, '×')
    .replace(/&nbsp;/g, ' ');
}

function escapeHtmlBasic(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr'
]);

function createDomEnvironment() {
  class MiniEvent {
    constructor(type, opts = {}) {
      this.type = type;
      this.bubbles = opts.bubbles !== false;
      this.cancelable = Boolean(opts.cancelable);
      this.defaultPrevented = false;
      this.target = null;
      this.currentTarget = null;
      this.key = opts.key || '';
      this.code = opts.code || '';
      this.dataTransfer = opts.dataTransfer || { getData: () => '', setData: () => {} };
      this._stopped = false;
    }
    preventDefault() { this.defaultPrevented = true; }
    stopPropagation() { this._stopped = true; }
  }

  class MiniClassList {
    constructor(el) {
      this._el = el;
    }
    _getSet() {
      const raw = this._el._attrs.get('class') || '';
      return new Set(raw.split(/\s+/).filter(Boolean));
    }
    _saveSet(set) {
      if (set.size === 0) this._el._attrs.delete('class');
      else this._el._attrs.set('class', Array.from(set).join(' '));
    }
    add(...cls) {
      const set = this._getSet();
      cls.filter(Boolean).forEach(c => set.add(c));
      this._saveSet(set);
    }
    remove(...cls) {
      const set = this._getSet();
      cls.forEach(c => set.delete(c));
      this._saveSet(set);
    }
    toggle(c, force) {
      const set = this._getSet();
      const shouldAdd = force === undefined ? !set.has(c) : Boolean(force);
      if (shouldAdd) set.add(c);
      else set.delete(c);
      this._saveSet(set);
      return shouldAdd;
    }
    contains(c) {
      return this._getSet().has(c);
    }
    toString() {
      return this._el._attrs.get('class') || '';
    }
  }

  function toKebabCase(prop) {
    return String(prop).replace(/[A-Z]/g, m => '-' + m.toLowerCase());
  }

  function toCamelCase(attr) {
    return String(attr).replace(/-([a-z0-9])/g, (_, ch) => ch.toUpperCase());
  }

  class MiniNode {
    constructor(nodeType, ownerDocument) {
      this.nodeType = nodeType;
      this.ownerDocument = ownerDocument;
      this.parentNode = null;
      this.childNodes = [];
    }
    get parentElement() {
      return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
    }
    appendChild(child) {
      if (!child) return child;
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    }
    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx >= 0) {
        this.childNodes.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    }
    replaceChild(newChild, oldChild) {
      const idx = this.childNodes.indexOf(oldChild);
      if (idx < 0) return oldChild;
      if (newChild.parentNode) newChild.parentNode.removeChild(newChild);
      oldChild.parentNode = null;
      newChild.parentNode = this;
      this.childNodes[idx] = newChild;
      return oldChild;
    }
    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
    }
    contains(node) {
      if (node === this) return true;
      for (const ch of this.childNodes) {
        if (ch.contains(node)) return true;
      }
      return false;
    }
  }

  class MiniTextNode extends MiniNode {
    constructor(text, ownerDocument) {
      super(3, ownerDocument);
      this.nodeValue = String(text ?? '');
    }
    get textContent() { return this.nodeValue; }
    set textContent(v) { this.nodeValue = String(v ?? ''); }
  }

  class MiniElement extends MiniNode {
    constructor(tagName, ownerDocument) {
      super(1, ownerDocument);
      this.tagName = String(tagName || 'div').toUpperCase();
      this._attrs = new Map();
      this._listeners = new Map();
      this._value = '';
      this._hasExplicitValue = false;
      this._checked = false;
      this._hasExplicitChecked = false;
      this._disabled = false;
      this._hidden = false;
      this.scrollTop = 0;
      this.scrollLeft = 0;
      this.scrollHeight = 100;
      this.clientHeight = 100;
      this.clientWidth = 500;
      this.offsetHeight = 40;
      this.offsetWidth = 80;
      this.offsetLeft = 0;
      this.selectionStart = 0;
      this.selectionEnd = 0;
      this.classList = new MiniClassList(this);
      this.style = {
        setProperty: (k, v) => { this.style[k] = v; },
        removeProperty: (k) => { delete this.style[k]; }
      };
      this.dataset = new Proxy({}, {
        get: (_, prop) => {
          if (typeof prop !== 'string') return undefined;
          const attrName = 'data-' + toKebabCase(prop);
          return this._attrs.has(attrName) ? this._attrs.get(attrName) : undefined;
        },
        set: (_, prop, val) => {
          if (typeof prop !== 'string') return true;
          this._attrs.set('data-' + toKebabCase(prop), String(val ?? ''));
          return true;
        },
        deleteProperty: (_, prop) => {
          if (typeof prop === 'string') this._attrs.delete('data-' + toKebabCase(prop));
          return true;
        },
        ownKeys: () => {
          const keys = [];
          for (const k of this._attrs.keys()) {
            if (k.startsWith('data-')) keys.push(toCamelCase(k.slice(5)));
          }
          return keys;
        },
        getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true })
      });
    }

    get children() {
      return this.childNodes.filter(n => n.nodeType === 1);
    }
    get firstElementChild() {
      return this.children[0] || null;
    }
    get id() { return this._attrs.get('id') || ''; }
    set id(v) { this._attrs.set('id', String(v ?? '')); }
    get className() { return this._attrs.get('class') || ''; }
    set className(v) { this._attrs.set('class', String(v ?? '')); }
    get type() { return (this._attrs.get('type') || '').toLowerCase(); }
    set type(v) { this._attrs.set('type', String(v ?? '')); }

    get disabled() { return this._disabled || this._attrs.has('disabled'); }
    set disabled(v) {
      this._disabled = Boolean(v);
      if (this._disabled) this._attrs.set('disabled', '');
      else this._attrs.delete('disabled');
    }

    get hidden() { return this._hidden || this._attrs.has('hidden'); }
    set hidden(v) {
      this._hidden = Boolean(v);
      if (this._hidden) this._attrs.set('hidden', '');
      else this._attrs.delete('hidden');
    }

    get checked() {
      if (this._hasExplicitChecked) return this._checked;
      return this._attrs.has('checked');
    }
    set checked(v) {
      this._hasExplicitChecked = true;
      this._checked = Boolean(v);
      if (this._checked) this._attrs.set('checked', '');
      else this._attrs.delete('checked');
    }

    get value() {
      if (this.tagName === 'TEXTAREA') {
        if (this._hasExplicitValue) return this._value;
        return this.textContent;
      }
      if (this.tagName === 'SELECT') {
        if (this._hasExplicitValue) return this._value;
        const opts = this.querySelectorAll('option');
        const sel = opts.find(o => o._attrs.has('selected')) || opts[0];
        return sel ? sel.value : '';
      }
      if (this.tagName === 'OPTION') {
        if (this._hasExplicitValue) return this._value;
        if (this._attrs.has('value')) return this._attrs.get('value');
        return this.textContent;
      }
      if (this._hasExplicitValue) return this._value;
      return this._attrs.has('value') ? this._attrs.get('value') : '';
    }
    set value(v) {
      this._hasExplicitValue = true;
      this._value = String(v ?? '');
      if (this.tagName === 'TEXTAREA') {
        this.textContent = this._value;
      } else if (this.tagName !== 'SELECT') {
        this._attrs.set('value', this._value);
      }
    }

    get textContent() {
      return this.childNodes.map(n => n.textContent).join('');
    }
    set textContent(v) {
      this.childNodes = [];
      const s = String(v ?? '');
      if (s !== '') {
        this.appendChild(new MiniTextNode(s, this.ownerDocument));
      }
    }

    get innerHTML() {
      return this.childNodes.map(serializeNode).join('');
    }
    set innerHTML(html) {
      this.childNodes = [];
      const parsed = parseHtmlFragment(String(html ?? ''), this.ownerDocument);
      parsed.forEach(n => this.appendChild(n));
    }

    setAttribute(name, val) {
      const k = String(name).toLowerCase();
      const s = String(val ?? '');
      this._attrs.set(k, s);
      if (k === 'disabled') this._disabled = true;
      if (k === 'hidden') this._hidden = true;
      if (k === 'checked') { this._hasExplicitChecked = true; this._checked = true; }
      if (k === 'value') { this._hasExplicitValue = true; this._value = s; }
    }
    getAttribute(name) {
      const k = String(name).toLowerCase();
      return this._attrs.has(k) ? this._attrs.get(k) : null;
    }
    hasAttribute(name) {
      return this._attrs.has(String(name).toLowerCase());
    }
    removeAttribute(name) {
      const k = String(name).toLowerCase();
      this._attrs.delete(k);
      if (k === 'disabled') this._disabled = false;
      if (k === 'hidden') this._hidden = false;
      if (k === 'checked') { this._hasExplicitChecked = true; this._checked = false; }
    }

    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, []);
      this._listeners.get(type).push(fn);
    }
    removeEventListener(type, fn) {
      const arr = this._listeners.get(type);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    }
    dispatchEvent(evt) {
      if (!evt.target) evt.target = this;
      let cur = this;
      while (cur && cur.nodeType === 1) {
        evt.currentTarget = cur;
        const list = cur._listeners.get(evt.type) || [];
        for (const fn of list.slice()) {
          fn.call(cur, evt);
        }
        if (!evt.bubbles || evt._stopped) break;
        cur = cur.parentNode;
      }
      return !evt.defaultPrevented;
    }

    click() {
      if (this.disabled) return;
      if (this.tagName === 'INPUT' && this.type === 'checkbox') {
        this.checked = !this.checked;
        this.dispatchEvent(new MiniEvent('change'));
      }
      this.dispatchEvent(new MiniEvent('click'));
    }

    focus() {
      this.ownerDocument.activeElement = this;
    }
    setSelectionRange(start, end) {
      this.selectionStart = start;
      this.selectionEnd = end;
    }
    scrollIntoView() {}
    scrollTo(optsOrX, y) {
      if (typeof optsOrX === 'object' && optsOrX) {
        if (typeof optsOrX.top === 'number') this.scrollTop = optsOrX.top;
        if (typeof optsOrX.left === 'number') this.scrollLeft = optsOrX.left;
      } else {
        this.scrollLeft = optsOrX || 0;
        this.scrollTop = y || 0;
      }
    }
    getBoundingClientRect() {
      return { top: 100, bottom: 140, left: 0, right: 200, width: 200, height: 40 };
    }
    getClientRects() {
      return [{ top: 100, bottom: 140, left: 0, right: 200, width: 200, height: 40 }];
    }

    matches(selector) {
      return matchesSelectorList(this, selector);
    }
    closest(selector) {
      let cur = this;
      while (cur && cur.nodeType === 1) {
        if (matchesSelectorList(cur, selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    }
    querySelectorAll(selector) {
      const results = [];
      const walk = (node) => {
        for (const ch of node.childNodes) {
          if (ch.nodeType === 1) {
            if (matchesSelectorList(ch, selector)) results.push(ch);
            walk(ch);
          }
        }
      };
      walk(this);
      return results;
    }
  }

  function serializeNode(node) {
    if (node.nodeType === 3) return escapeHtmlBasic(node.nodeValue);
    if (node.nodeType !== 1) return '';
    const tag = node.tagName.toLowerCase();
    const attrs = [];
    for (const [k, v] of node._attrs.entries()) {
      if (v === '') attrs.push(k);
      else attrs.push(`${k}="${escapeHtmlBasic(v)}"`);
    }
    const attrStr = attrs.length > 0 ? ' ' + attrs.join(' ') : '';
    if (VOID_TAGS.has(tag)) return `<${tag}${attrStr}>`;
    return `<${tag}${attrStr}>${node.childNodes.map(serializeNode).join('')}</${tag}>`;
  }

  function parseAttributes(rawAttrStr) {
    const attrs = [];
    const re = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    let m;
    while ((m = re.exec(rawAttrStr)) !== null) {
      const name = m[1].toLowerCase();
      const val = m[2] !== undefined ? m[2] : (m[3] !== undefined ? m[3] : (m[4] !== undefined ? m[4] : ''));
      attrs.push([name, decodeHtmlEntities(val)]);
    }
    return attrs;
  }

  function parseHtmlFragment(html, doc) {
    const rootChildren = [];
    const stack = [{ childNodes: rootChildren, tagName: null }];
    let pos = 0;
    const len = html.length;

    while (pos < len) {
      const lt = html.indexOf('<', pos);
      if (lt === -1) {
        const text = decodeHtmlEntities(html.slice(pos));
        if (text) stack[stack.length - 1].childNodes.push(new MiniTextNode(text, doc));
        break;
      }
      if (lt > pos) {
        const text = decodeHtmlEntities(html.slice(pos, lt));
        if (text) stack[stack.length - 1].childNodes.push(new MiniTextNode(text, doc));
      }
      if (html.startsWith('<!--', lt)) {
        const endCmt = html.indexOf('-->', lt + 4);
        pos = endCmt === -1 ? len : endCmt + 3;
        continue;
      }
      const gt = findTagEnd(html, lt + 1);
      if (gt === -1) {
        const text = decodeHtmlEntities(html.slice(lt));
        if (text) stack[stack.length - 1].childNodes.push(new MiniTextNode(text, doc));
        break;
      }
      const inside = html.slice(lt + 1, gt).trim();
      pos = gt + 1;
      if (!inside) continue;

      if (inside.startsWith('/')) {
        const closeTag = inside.slice(1).trim().toUpperCase();
        for (let s = stack.length - 1; s >= 1; s--) {
          if (stack[s].tagName === closeTag) {
            stack.length = s;
            break;
          }
        }
        continue;
      }

      const selfClosing = inside.endsWith('/');
      const cleanInside = selfClosing ? inside.slice(0, -1).trim() : inside;
      const spIdx = cleanInside.search(/\s/);
      const tagName = (spIdx === -1 ? cleanInside : cleanInside.slice(0, spIdx)).toLowerCase();
      const attrStr = spIdx === -1 ? '' : cleanInside.slice(spIdx + 1);

      const el = new MiniElement(tagName, doc);
      for (const [k, v] of parseAttributes(attrStr)) {
        el._attrs.set(k, v);
        if (k === 'disabled') el._disabled = true;
        if (k === 'hidden') el._hidden = true;
        if (k === 'checked') { el._hasExplicitChecked = true; el._checked = true; }
      }

      const parent = stack[stack.length - 1];
      if (parent.tagName) {
        el.parentNode = parent;
      }
      parent.childNodes.push(el);

      if (!selfClosing && !VOID_TAGS.has(tagName)) {
        stack.push(el);
      }
    }

    // Re-link top-level nodes cleanly
    return rootChildren;
  }

  function findTagEnd(html, start) {
    let quote = null;
    for (let i = start; i < html.length; i++) {
      const ch = html[i];
      if (quote) {
        if (ch === quote) quote = null;
      } else {
        if (ch === '"' || ch === "'") quote = ch;
        else if (ch === '>') return i;
      }
    }
    return -1;
  }

  // Selector matcher supporting tag, #id, .class, [attr], [attr="v"], :not(...), :checked, >, descendant, comma
  function splitSelectorByComma(selector) {
    const parts = [];
    let cur = '';
    let paren = 0;
    let bracket = 0;
    let quote = null;
    for (let i = 0; i < selector.length; i++) {
      const ch = selector[i];
      if (quote) {
        cur += ch;
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
      if (ch === '(') paren++;
      else if (ch === ')') paren = Math.max(0, paren - 1);
      else if (ch === '[') bracket++;
      else if (ch === ']') bracket = Math.max(0, bracket - 1);
      if (ch === ',' && paren === 0 && bracket === 0) {
        if (cur.trim()) parts.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    if (cur.trim()) parts.push(cur.trim());
    return parts;
  }

  function tokenizeComplexSelector(sel) {
    const tokens = [];
    let cur = '';
    let paren = 0;
    let bracket = 0;
    let quote = null;
    for (let i = 0; i < sel.length; i++) {
      const ch = sel[i];
      if (quote) {
        cur += ch;
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
      if (ch === '(') { paren++; cur += ch; continue; }
      if (ch === ')') { paren = Math.max(0, paren - 1); cur += ch; continue; }
      if (ch === '[') { bracket++; cur += ch; continue; }
      if (ch === ']') { bracket = Math.max(0, bracket - 1); cur += ch; continue; }

      if (paren === 0 && bracket === 0 && (ch === '>' || /\s/.test(ch))) {
        if (cur) { tokens.push(cur); cur = ''; }
        if (ch === '>') tokens.push('>');
      } else {
        cur += ch;
      }
    }
    if (cur) tokens.push(cur);
    return tokens;
  }

  function matchCompound(el, compound) {
    if (!el || el.nodeType !== 1) return false;
    let i = 0;
    const len = compound.length;
    while (i < len) {
      const ch = compound[i];
      if (ch === '#') {
        let j = i + 1;
        while (j < len && !'.#:['.includes(compound[j])) j++;
        const id = compound.slice(i + 1, j);
        if (el.id !== id) return false;
        i = j;
      } else if (ch === '.') {
        let j = i + 1;
        while (j < len && !'.#:['.includes(compound[j])) j++;
        const cls = compound.slice(i + 1, j);
        if (!el.classList.contains(cls)) return false;
        i = j;
      } else if (ch === '[') {
        let j = i + 1;
        let q = null;
        while (j < len) {
          if (q) { if (compound[j] === q) q = null; }
          else if (compound[j] === '"' || compound[j] === "'") q = compound[j];
          else if (compound[j] === ']') break;
          j++;
        }
        const inside = compound.slice(i + 1, j);
        const eqIdx = inside.indexOf('=');
        if (eqIdx === -1) {
          if (!el.hasAttribute(inside.trim())) return false;
        } else {
          const attrName = inside.slice(0, eqIdx).trim();
          let attrVal = inside.slice(eqIdx + 1).trim();
          if ((attrVal.startsWith('"') && attrVal.endsWith('"')) || (attrVal.startsWith("'") && attrVal.endsWith("'"))) {
            attrVal = attrVal.slice(1, -1);
          }
          if (el.getAttribute(attrName) !== attrVal) return false;
        }
        i = j + 1;
      } else if (ch === ':') {
        if (compound.startsWith(':not(', i)) {
          let depth = 0;
          let j = i + 4;
          while (j < len) {
            if (compound[j] === '(') depth++;
            else if (compound[j] === ')') {
              depth--;
              if (depth === 0) break;
            }
            j++;
          }
          const inner = compound.slice(i + 5, j);
          if (matchesSelectorList(el, inner)) return false;
          i = j + 1;
        } else if (compound.startsWith(':checked', i)) {
          if (!el.checked) return false;
          i += 8;
        } else if (compound.startsWith(':disabled', i)) {
          if (!el.disabled) return false;
          i += 9;
        } else {
          let j = i + 1;
          while (j < len && !'.#:['.includes(compound[j])) j++;
          i = j;
        }
      } else {
        let j = i;
        while (j < len && !'.#:['.includes(compound[j])) j++;
        const tag = compound.slice(i, j).toUpperCase();
        if (tag !== '*' && el.tagName !== tag) return false;
        i = j;
      }
    }
    return true;
  }

  function matchComplex(el, complexSel) {
    const tokens = tokenizeComplexSelector(complexSel);
    if (tokens.length === 0) return false;
    function matchAt(node, idx) {
      if (!node || node.nodeType !== 1) return false;
      if (!matchCompound(node, tokens[idx])) return false;
      if (idx === 0) return true;
      const prev = tokens[idx - 1];
      if (prev === '>') {
        return matchAt(node.parentElement, idx - 2);
      }
      let anc = node.parentElement;
      while (anc) {
        if (matchAt(anc, idx - 1)) return true;
        anc = anc.parentElement;
      }
      return false;
    }
    return matchAt(el, tokens.length - 1);
  }

  function matchesSelectorList(el, selector) {
    return splitSelectorByComma(selector).some(sel => matchComplex(el, sel));
  }

  class MiniDocument {
    constructor() {
      this.documentElement = new MiniElement('html', this);
      this.body = new MiniElement('body', this);
      this.documentElement.appendChild(this.body);
      this.activeElement = this.body;
      this._listeners = new Map();
    }
    createElement(tag) {
      return new MiniElement(tag, this);
    }
    createTextNode(txt) {
      return new MiniTextNode(txt, this);
    }
    getElementById(id) {
      const walk = (node) => {
        for (const ch of node.childNodes) {
          if (ch.nodeType === 1) {
            if (ch.id === id) return ch;
            const hit = walk(ch);
            if (hit) return hit;
          }
        }
        return null;
      };
      return walk(this.documentElement);
    }
    querySelector(sel) {
      return this.documentElement.querySelector(sel);
    }
    querySelectorAll(sel) {
      return this.documentElement.querySelectorAll(sel);
    }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, []);
      this._listeners.get(type).push(fn);
    }
    removeEventListener(type, fn) {
      const arr = this._listeners.get(type);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    }
  }

  const document = new MiniDocument();
  const window = {
    document,
    navigator: { onLine: true },
    confirm: () => true,
    alert: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    requestAnimationFrame: (cb) => setTimeout(cb, 0),
    cancelAnimationFrame: (id) => clearTimeout(id),
    CSS: { escape: (s) => String(s) },
    DateTimeVN: {
      formatDateTime: (iso) => String(iso || '--'),
      formatTime: () => '10:00:00',
      formatDeadlineSummary: (iso) => String(iso || '--'),
      toServerIso: (iso) => String(iso || new Date().toISOString())
    },
    StudyTimer: {
      pushActivity: () => {},
      popActivity: async () => {}
    },
    XP: {
      showXpToast: () => {},
      speakChinese: () => {}
    }
  };
  window.window = window;
  window.self = window;
  window.globalThis = window;

  const context = {
    window,
    document,
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    requestAnimationFrame: window.requestAnimationFrame,
    cancelAnimationFrame: window.cancelAnimationFrame,
    navigator: window.navigator,
    confirm: window.confirm,
    alert: window.alert,
    CSS: window.CSS,
    Intl,
    URL,
    Blob,
    crypto: globalThis.crypto,
    Date,
    Math,
    JSON,
    Map,
    Set,
    WeakSet,
    WeakMap,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    Promise,
    Int32Array,
    Uint8Array
  };
  context.globalThis = context;
  vm.createContext(context);

  function loadScript(relPath) {
    const code = readProjectFile(relPath);
    vm.runInContext(code, context, { filename: relPath });
  }

  function triggerInput(el, newValue) {
    el.value = newValue;
    el.dispatchEvent(new MiniEvent('input'));
  }

  return {
    window,
    document,
    context,
    MiniEvent,
    loadScript,
    triggerInput
  };
}

function makeWordOrderCustomFixture() {
  const tokens = [
    { id: 't_1', text: '我' },
    { id: 't_2', text: '今天' },
    { id: 't_3', text: '去' },
    { id: 't_4', text: '学校' }
  ];
  const distractors = [{ id: 'd_1', text: '明天' }];
  return {
    id: 'q-wo-multi-1',
    question_order: 1,
    question_type: 'word_order',
    prompt_text: 'Sắp xếp thành câu đúng:',
    points: 2,
    explanation: 'Cả "我今天去学校" và "今天我去学校" đều đúng ngữ pháp.',
    question_payload: {
      shuffled_tokens: [...tokens, ...distractors],
      target_count: 4,
      distractor_count: 1
    },
    answer_payload: {
      correct_sentence: '我 今天 去 学校',
      tokens,
      distractor_tokens: distractors,
      correct_token_ids: ['t_1', 't_2', 't_3', 't_4'],
      accepted_sentences: ['今天 | 我 | 去 | 学校', '今天我去学校']
    }
  };
}

function makeWordOrderLessonReviewFixture() {
  const tokens = [
    { id: 'T1', text: '我' },
    { id: 'T2', text: '今天' },
    { id: 'T3', text: '去' },
    { id: 'T4', text: '学校' }
  ];
  const distractors = [{ id: 'D1', text: '明天' }];
  return {
    id: 'lr-wo-multi-1',
    question_order: 1,
    question_type: 'word_order',
    prompt_text: 'Sắp xếp các từ sau thành câu hoàn chỉnh:',
    reward_xp: 10,
    explanation: 'Có 2 trật tự trạng ngữ thời gian hợp lệ.',
    question_payload: {
      shuffled_tokens: [...tokens, ...distractors],
      target_count: 4,
      distractor_count: 1
    },
    answer_payload: {
      correct_sentence: '我今天去学校',
      tokens,
      distractor_tokens: distractors,
      correct_token_ids: ['T1', 'T2', 'T3', 'T4'],
      accepted_sentences: ['今天 | 我 | 去 | 学校', '今天我去学校']
    }
  };
}

// ============================================================================
// 1. MULTI-ANSWER GRADING & INVALID REJECTION (CUSTOM ASSIGNMENT & LESSON REVIEW)
// ============================================================================
test('Multi-answer grading & invalid rejection: CustomAssignmentShared & LessonReviewShared', () => {
  const CA = require('../js/custom-assignment-shared.js');
  const LR = require('../js/lesson-review-shared.js');

  const caPrepared = CA.prepareQuestionForSave(makeWordOrderCustomFixture());
  const lrPrepared = LR.prepareQuestionsForSave([makeWordOrderLessonReviewFixture()])[0];
  lrPrepared.question_payload.shuffled_tokens = [
    ...lrPrepared.answer_payload.tokens,
    ...lrPrepared.answer_payload.distractor_tokens
  ];

  assert.equal(caPrepared.answer_payload.accepted_arrangements.length, 1);
  assert.equal(caPrepared.answer_payload.accepted_arrangements[0].sentence, '今天我去学校');
  assert.deepEqual(caPrepared.answer_payload.accepted_arrangements[0].token_ids, ['t_2', 't_1', 't_3', 't_4']);

  assert.equal(lrPrepared.answer_payload.accepted_arrangements.length, 1);
  assert.equal(lrPrepared.answer_payload.accepted_arrangements[0].sentence, '今天我去学校');
  assert.deepEqual(lrPrepared.answer_payload.accepted_arrangements[0].token_ids, ['T2', 'T1', 'T3', 'T4']);

  const caCases = [
    { name: 'primary arrangement', ids: ['t_1', 't_2', 't_3', 't_4'], ok: true, pts: 2 },
    { name: 'alternative arrangement (今天我去学校)', ids: ['t_2', 't_1', 't_3', 't_4'], ok: true, pts: 2 },
    { name: 'invalid order (我去今天学校)', ids: ['t_1', 't_3', 't_2', 't_4'], ok: false, pts: 0 },
    { name: 'missing tokens', ids: ['t_1', 't_2', 't_3'], ok: false, pts: 0 },
    { name: 'empty submission', ids: [], ok: false, pts: 0 },
    { name: 'duplicate token ID reuse', ids: ['t_1', 't_1', 't_3', 't_4'], ok: false, pts: 0 },
    { name: 'unknown token ID', ids: ['t_1', 't_2', 't_3', 'unknown_99'], ok: false, pts: 0 }
  ];

  for (const tc of caCases) {
    const res = CA.gradeQuestionClientPreview(caPrepared, { ordered_token_ids: tc.ids });
    assert.equal(res.is_correct, tc.ok, `CA ${tc.name}: expected is_correct=${tc.ok}`);
    assert.equal(res.points_earned, tc.pts, `CA ${tc.name}: expected points=${tc.pts}`);
  }

  // Also test raw accepted_sentences without pre-compiled accepted_arrangements
  const caRawAltOnly = makeWordOrderCustomFixture();
  const resContiguousRaw = CA.gradeQuestionClientPreview(caRawAltOnly, { ordered_token_ids: ['t_2', 't_1', 't_3', 't_4'] });
  assert.equal(resContiguousRaw.is_correct, true);
  assert.equal(resContiguousRaw.points_earned, 2);

  const lrCases = [
    { name: 'primary arrangement', ids: ['T1', 'T2', 'T3', 'T4'], ok: true, xp: 10 },
    { name: 'alternative arrangement', ids: ['T2', 'T1', 'T3', 'T4'], ok: true, xp: 10 },
    { name: 'invalid order', ids: ['T1', 'T3', 'T2', 'T4'], ok: false, xp: 0 },
    { name: 'missing tokens', ids: ['T2', 'T1'], ok: false, xp: 0 },
    { name: 'empty submission', ids: [], ok: false, xp: 0 },
    { name: 'duplicate token ID reuse', ids: ['T2', 'T2', 'T3', 'T4'], ok: false, xp: 0 },
    { name: 'unknown token ID', ids: ['T2', 'T1', 'T3', 'T_BAD'], ok: false, xp: 0 }
  ];

  for (const tc of lrCases) {
    const res = LR.gradeQuestionPreview(lrPrepared, { ordered_token_ids: tc.ids });
    assert.equal(res.is_correct, tc.ok, `LR ${tc.name}: expected is_correct=${tc.ok}`);
    assert.equal(res.xp_earned, tc.xp, `LR ${tc.name}: expected xp=${tc.xp}`);
  }
});

test('Duplicate-text tokens (two "的" chips) work cleanly across valid alternatives', () => {
  const CA = require('../js/custom-assignment-shared.js');
  const LR = require('../js/lesson-review-shared.js');

  // e.g. 我 的 朋友 的 书  and alternative  朋友 的 我 的 书 (swapping around two distinct 的 IDs)
  const qCa = CA.prepareQuestionForSave({
    id: 'q-dup-de',
    question_type: 'word_order',
    prompt_text: 'Sắp xếp:',
    points: 1,
    question_payload: {
      shuffled_tokens: [
        { id: 't_1', text: '我' },
        { id: 't_2', text: '的' },
        { id: 't_3', text: '朋友' },
        { id: 't_4', text: '的' },
        { id: 't_5', text: '书' }
      ]
    },
    answer_payload: {
      correct_sentence: '我 的 朋友 的 书',
      tokens: [
        { id: 't_1', text: '我' },
        { id: 't_2', text: '的' },
        { id: 't_3', text: '朋友' },
        { id: 't_4', text: '的' },
        { id: 't_5', text: '书' }
      ],
      distractor_tokens: [],
      accepted_sentences: ['朋友 的 我 的 书']
    }
  });

  // Using t_4 as first 的 and t_2 as second 的 should still match primary & alternative because token texts match!
  assert.equal(CA.gradeQuestionClientPreview(qCa, { ordered_token_ids: ['t_1', 't_4', 't_3', 't_2', 't_5'] }).is_correct, true);
  assert.equal(CA.gradeQuestionClientPreview(qCa, { ordered_token_ids: ['t_3', 't_4', 't_1', 't_2', 't_5'] }).is_correct, true);
  // Trying to use the exact same token ID t_2 twice must still be rejected
  assert.equal(CA.gradeQuestionClientPreview(qCa, { ordered_token_ids: ['t_1', 't_2', 't_3', 't_2', 't_5'] }).is_correct, false);

  const qLr = LR.prepareQuestionsForSave([{
    id: 'lr-dup-de',
    question_type: 'word_order',
    prompt_text: 'Sắp xếp:',
    reward_xp: 5,
    answer_payload: {
      correct_sentence: '我的朋友的书',
      tokens: [
        { id: 'T1', text: '我' },
        { id: 'T2', text: '的' },
        { id: 'T3', text: '朋友' },
        { id: 'T4', text: '的' },
        { id: 'T5', text: '书' }
      ],
      distractor_tokens: [],
      accepted_sentences: ['朋友的我 的书']
    }
  }])[0];
  qLr.question_payload.shuffled_tokens = [...qLr.answer_payload.tokens];

  assert.equal(LR.gradeQuestionPreview(qLr, { ordered_token_ids: ['T3', 'T4', 'T1', 'T2', 'T5'] }).is_correct, true);
  assert.equal(LR.gradeQuestionPreview(qLr, { ordered_token_ids: ['T3', 'T2', 'T1', 'T2', 'T5'] }).is_correct, false);
});

// ============================================================================
// 2. BACKWARD COMPATIBILITY (SINGLE-ANSWER & LESSON REVIEW `ordering`)
// ============================================================================
test('Backward compatibility: legacy single-answer word_order payloads & Lesson Review ordering type', () => {
  const CA = require('../js/custom-assignment-shared.js');
  const LR = require('../js/lesson-review-shared.js');

  const legacyCa = {
    id: 'legacy-ca-1',
    question_type: 'word_order',
    prompt_text: 'Sắp xếp câu cũ:',
    points: 1,
    question_payload: {
      shuffled_tokens: [
        { id: 't_2', text: '喜欢' },
        { id: 't_1', text: '我' },
        { id: 't_3', text: '汉语' }
      ],
      target_count: 3,
      distractor_count: 0
    },
    answer_payload: {
      correct_sentence: '我 喜欢 汉语',
      tokens: [
        { id: 't_1', text: '我' },
        { id: 't_2', text: '喜欢' },
        { id: 't_3', text: '汉语' }
      ],
      distractor_tokens: [],
      correct_token_ids: ['t_1', 't_2', 't_3']
    }
  };

  assert.deepEqual(CA.validateQuestion(legacyCa, 0), []);
  assert.deepEqual(CA.getWordOrderAnswerDisplayList(legacyCa), ['我喜欢汉语']);
  assert.equal(CA.formatWordOrderAnswersText(legacyCa), '我喜欢汉语');
  assert.equal(CA.renderWordOrderAnswersHtml(legacyCa), '<strong>我喜欢汉语</strong>');
  assert.equal(CA.gradeQuestionClientPreview(legacyCa, { ordered_token_ids: ['t_1', 't_2', 't_3'] }).is_correct, true);
  assert.equal(CA.gradeQuestionClientPreview(legacyCa, { ordered_token_ids: ['t_2', 't_1', 't_3'] }).is_correct, false);

  const legacyLr = {
    id: 'legacy-lr-1',
    question_type: 'word_order',
    prompt_text: 'Ghép câu cũ:',
    reward_xp: 5,
    question_payload: {
      shuffled_tokens: [
        { id: 'T3', text: '北京' },
        { id: 'T1', text: '我' },
        { id: 'T2', text: '去' }
      ]
    },
    answer_payload: {
      correct_sentence: '我去北京',
      tokens: [
        { id: 'T1', text: '我' },
        { id: 'T2', text: '去' },
        { id: 'T3', text: '北京' }
      ],
      distractor_tokens: [],
      correct_token_ids: ['T1', 'T2', 'T3']
    }
  };

  assert.equal(LR.validateReviewBeforeSave({ title: 'Bài ôn', passScorePercent: 60, isPublished: true, questions: [legacyLr] }).valid, true);
  assert.equal(LR.formatCorrectSummary(legacyLr, legacyLr.answer_payload), '我去北京');
  assert.equal(LR.gradeQuestionPreview(legacyLr, { ordered_token_ids: ['T1', 'T2', 'T3'] }).is_correct, true);
  assert.equal(LR.gradeQuestionPreview(legacyLr, { ordered_token_ids: ['T3', 'T2', 'T1'] }).is_correct, false);

  // Existing `ordering` question type in Lesson Review continues working untouched
  const orderingPrepared = LR.prepareQuestionsForSave([{
    id: 'ord-1',
    question_type: 'ordering',
    prompt_text: 'Sắp xếp hội thoại:',
    reward_xp: 8,
    answer_payload: {
      items: [
        { id: 'O1', text: 'A: 你好！' },
        { id: 'O2', text: 'B: 你好，请问你去哪儿？' },
        { id: 'O3', text: 'A: 我去图书馆。' }
      ]
    }
  }]);
  const orderingPreview = LR.buildPreviewQuestions(orderingPrepared)[0];
  assert.equal(orderingPreview.question_type, 'ordering');
  assert.equal(orderingPreview.question_payload.item_count, 3);
  assert.equal(LR.formatCorrectSummary(orderingPreview, orderingPreview.answer_payload), '1) A: 你好！ → 2) B: 你好，请问你去哪儿？ → 3) A: 我去图书馆。');
  assert.equal(LR.gradeQuestionPreview(orderingPreview, { ordered_item_ids: ['O1', 'O2', 'O3'] }).is_correct, true);
  assert.equal(LR.gradeQuestionPreview(orderingPreview, { ordered_item_ids: ['O2', 'O1', 'O3'] }).is_correct, false);
});

// ============================================================================
// 3. VALIDATION, TOKEN RESOLUTION & SAVE-PREPARATION
// ============================================================================
test('Validation & token resolution: delimiters, contiguous segmentation, distractors & unresolvable errors', () => {
  const CA = require('../js/custom-assignment-shared.js');
  const LR = require('../js/lesson-review-shared.js');

  const primary = [
    { id: 't_1', text: '我' },
    { id: 't_2', text: '今天' },
    { id: 't_3', text: '去' },
    { id: 't_4', text: '学校' }
  ];
  const distractors = [{ id: 'd_1', text: '明天' }];

  const resolutionInputs = [
    { raw: '今天 | 我 | 去 | 学校', expectedIds: ['t_2', 't_1', 't_3', 't_4'] },
    { raw: '今天 / 我 / 去 / 学校', expectedIds: ['t_2', 't_1', 't_3', 't_4'] },
    { raw: '今天 我 去 学校', expectedIds: ['t_2', 't_1', 't_3', 't_4'] },
    { raw: '今天我去学校', expectedIds: ['t_2', 't_1', 't_3', 't_4'] },
    { raw: '明天我去学校', expectedIds: ['d_1', 't_1', 't_3', 't_4'] }
  ];

  for (const tc of resolutionInputs) {
    const rCa = CA.resolveWordOrderArrangementTokens(tc.raw, primary, distractors);
    const rLr = LR.resolveWordOrderArrangementTokens(tc.raw, primary, distractors);
    assert.ok(rCa, `CA should resolve "${tc.raw}"`);
    assert.ok(rLr, `LR should resolve "${tc.raw}"`);
    assert.deepEqual(rCa.map(x => x.id), tc.expectedIds);
    assert.deepEqual(rLr.map(x => x.id), tc.expectedIds);
  }

  // Impossible alternative (uses token "昨天" not in pool)
  assert.equal(CA.resolveWordOrderArrangementTokens('昨天我去学校', primary, distractors), null);
  assert.equal(LR.resolveWordOrderArrangementTokens('昨天我去学校', primary, distractors), null);

  // prepareQuestionsForSave must NOT strip unresolvable alternatives before validation runs
  const badCa = CA.prepareQuestionForSave({
    question_type: 'word_order',
    prompt_text: 'Sắp xếp:',
    points: 1,
    answer_payload: {
      correct_sentence: '我 今天 去 学校',
      tokens: primary,
      distractor_tokens: distractors,
      accepted_sentences: ['今天我去学校', '昨天我去学校']
    }
  });
  assert.deepEqual(badCa.answer_payload.accepted_sentences, ['今天我去学校', '昨天我去学校']);
  const caErrs = CA.validateQuestion(badCa, 0);
  assert.ok(caErrs.some(e => e.includes('昨天我去学校')), `Expected CA validation error naming bad alt, got: ${caErrs.join('; ')}`);

  const badLrPrepared = LR.prepareQuestionsForSave([{
    question_type: 'word_order',
    prompt_text: 'Sắp xếp:',
    reward_xp: 5,
    answer_payload: {
      correct_sentence: '我 今天 去 学校',
      tokens: primary,
      distractor_tokens: distractors,
      accepted_sentences: ['今天我去学校', '昨天我去学校']
    }
  }]);
  assert.deepEqual(badLrPrepared[0].answer_payload.accepted_sentences, ['今天我去学校', '昨天我去学校']);
  const lrVal = LR.validateReviewBeforeSave({
    title: 'Bài ôn kiểm tra',
    passScorePercent: 60,
    isPublished: true,
    questions: badLrPrepared
  });
  assert.equal(lrVal.valid, false);
  assert.ok(lrVal.message.includes('昨天我去学校'), `Expected LR validation error naming bad alt, got: ${lrVal.message}`);
});

// ============================================================================
// 4. UI / COMPONENT TESTS (via node:vm DOM harness + real public entrypoints)
// ============================================================================
test('UI: StudentCustomAssignment.renderPreviewInContainer displays all valid arrangements on immediate feedback & result screen', async () => {
  const env = createDomEnvironment();
  env.loadScript('js/custom-assignment-shared.js');
  env.loadScript('js/student-custom-assignment.js');

  const host = env.document.createElement('div');
  env.document.body.appendChild(host);

  const q = makeWordOrderCustomFixture();
  env.window.StudentCustomAssignment.renderPreviewInContainer(host, {
    title: 'Bài tập sắp xếp nhiều đáp án',
    settings: {
      answer_reveal_mode: 'immediate',
      pass_score_percent: 60
    },
    questions: [q]
  });

  // Pick alternative order: 今天 -> 我 -> 去 -> 学校
  for (const tid of ['t_2', 't_1', 't_3', 't_4']) {
    const chip = host.querySelector(`.ca-word-chip[data-tid="${tid}"]`);
    assert.ok(chip, `Chip ${tid} should exist`);
    chip.click();
  }

  // Click immediate check button
  const checkBtn = host.querySelector('.ca-btn-check-now');
  assert.ok(checkBtn, 'Check button should exist in immediate mode');
  checkBtn.click();
  await new Promise(r => setTimeout(r, 0));

  const fbBox = host.querySelector('#ca-immediate-feedback-box');
  assert.ok(fbBox, 'Immediate feedback box should exist');
  assert.ok(fbBox.textContent.includes('Chính xác!'), 'Alternative arrangement must be marked correct in preview');
  assert.ok(fbBox.textContent.includes('我今天去学校'), 'Primary arrangement must be displayed in immediate feedback');
  assert.ok(fbBox.textContent.includes('今天我去学校'), 'Alternative arrangement must be displayed in immediate feedback');

  // Submit preview to view result screen
  const submitBtn = host.querySelector('.ca-btn-submit-all');
  assert.ok(submitBtn, 'Submit preview button should exist');
  submitBtn.click();

  const resCard = host.querySelector('.ca-result-item-card');
  assert.ok(resCard, 'Preview result item card should render');
  assert.ok(resCard.textContent.includes('100%') || host.textContent.includes('100%'), 'Preview score should be 100%');
  assert.ok(resCard.textContent.includes('我今天去学校'), 'Primary arrangement shown on preview result screen');
  assert.ok(resCard.textContent.includes('今天我去学校'), 'Alternative arrangement shown on preview result screen');
});

test('UI: StudentCustomAssignment.openAssignmentModal respects can_reveal_answers true vs false', async () => {
  const env = createDomEnvironment();
  env.loadScript('js/custom-assignment-shared.js');
  env.loadScript('js/student-custom-assignment.js');

  // Build required modal DOM from dashboard.html / lesson.html
  env.document.body.innerHTML = `
    <div id="modal-custom-assignment-player" class="modal-overlay">
      <div id="ca-player-modal-title"></div>
      <div id="ca-player-modal-sub"></div>
      <div id="ca-player-stage-root"></div>
    </div>
  `;

  const q = makeWordOrderCustomFixture();
  const qPrepared = env.window.CustomAssignmentShared.prepareQuestionForSave(q);
  const baseSession = {
    assignment: {
      id: 'assign-1',
      title: 'Bài tập Sắp xếp',
      description: 'Mô tả bài tập',
      custom_settings: { pass_score_percent: 60 }
    }
  };

  // Case 1: can_reveal_answers: true -> all valid arrangements + explanation shown
  env.window.Student = {
    getCustomAssignmentSession: async () => baseSession,
    getCustomAttemptResult: async () => ({
      attempt: { id: 'att-1', attempt_number: 1, total_score: 2, max_score: 2, score_percent: 100, is_passed: true },
      assignment_title: 'Bài tập Sắp xếp',
      pass_score_percent: 60,
      can_reveal_answers: true,
      can_retry: false,
      items: [{
        question_id: qPrepared.id,
        question_order: 1,
        question_type: 'word_order',
        prompt_text: qPrepared.prompt_text,
        points: 2,
        points_earned: 2,
        is_correct: true,
        question_payload: qPrepared.question_payload,
        response_payload: { ordered_token_ids: ['t_2', 't_1', 't_3', 't_4'] },
        answer_payload: qPrepared.answer_payload,
        explanation: qPrepared.explanation
      }]
    })
  };

  await env.window.StudentCustomAssignment.openAssignmentModal('assign-1', { attemptId: 'att-1' });
  const stage = env.document.getElementById('ca-player-stage-root');
  assert.ok(stage.textContent.includes('我今天去学校'), 'When can_reveal_answers=true, primary arrangement is shown');
  assert.ok(stage.textContent.includes('今天我去学校'), 'When can_reveal_answers=true, alternative arrangement is shown');
  assert.ok(stage.textContent.includes('đều đúng ngữ pháp'), 'When can_reveal_answers=true, explanation is shown');

  // Case 2: can_reveal_answers: false -> NO valid arrangements and NO explanation shown
  env.window.Student.getCustomAttemptResult = async () => ({
    attempt: { id: 'att-2', attempt_number: 1, total_score: 0, max_score: 2, score_percent: 0, is_passed: false },
    assignment_title: 'Bài tập Sắp xếp',
    pass_score_percent: 60,
    can_reveal_answers: false,
    reveal_notice: 'Chưa đến thời điểm xem đáp án.',
    can_retry: false,
    items: [{
      question_id: qPrepared.id,
      question_order: 1,
      question_type: 'word_order',
      prompt_text: qPrepared.prompt_text,
      points: 2,
      points_earned: 0,
      is_correct: false,
      question_payload: qPrepared.question_payload,
      response_payload: { ordered_token_ids: ['t_1', 't_3', 't_2', 't_4'] },
      answer_payload: null,
      explanation: null
    }]
  });

  await env.window.StudentCustomAssignment.openAssignmentModal('assign-1', { attemptId: 'att-2' });
  assert.equal(stage.textContent.includes('我今天去学校'), false, 'When can_reveal_answers=false, primary arrangement must be hidden');
  assert.equal(stage.textContent.includes('今天我去学校'), false, 'When can_reveal_answers=false, alternative arrangement must be hidden');
  assert.equal(stage.textContent.includes('đều đúng ngữ pháp'), false, 'When can_reveal_answers=false, explanation must be hidden');
  assert.equal(stage.querySelectorAll('.ca-wo-multi-answers').length, 0);
});

test('UI: LessonReviewShared.mountLessonReviewPlayer shows all valid arrangements on right/wrong immediate check & summary screen', async () => {
  const env = createDomEnvironment();
  env.loadScript('js/lesson-review-shared.js');

  const LR = env.window.LessonReviewShared;
  const rootEl = env.document.createElement('div');
  env.document.body.appendChild(rootEl);

  const qPrepared = LR.prepareQuestionsForSave([makeWordOrderLessonReviewFixture()])[0];
  const previewQs = LR.buildPreviewQuestions([qPrepared]);

  LR.mountLessonReviewPlayer(rootEl, {
    mode: 'preview',
    review: { title: 'Ôn bài 1', pass_score_percent: 60, total_questions: 1, total_reward_xp: 10 },
    questions: previewQs
  });

  // 1) Pick valid alternative arrangement: 今天 我 去 学校
  for (const tid of ['T2', 'T1', 'T3', 'T4']) {
    const chip = rootEl.querySelector(`.lr-wo-pick[data-tid="${tid}"]`);
    assert.ok(chip, `LR chip ${tid} should exist`);
    chip.click();
  }
  rootEl.querySelector('.lr-btn-check-q').click();
  await new Promise(r => setTimeout(r, 0));

  let fb = rootEl.querySelector('.lr-feedback-card');
  assert.ok(fb && fb.classList.contains('is-right'), 'LR immediate check should mark alternative arrangement right');
  assert.ok(fb.textContent.includes('我今天去学校'), 'LR feedback on right answer (>=2 valid) shows primary arrangement');
  assert.ok(fb.textContent.includes('今天我去学校'), 'LR feedback on right answer (>=2 valid) shows alternative arrangement');

  // 2) Reset and pick wrong arrangement: 我 去 今天 学校
  rootEl.querySelector('.lr-wo-reset').click();
  for (const tid of ['T1', 'T3', 'T2', 'T4']) {
    rootEl.querySelector(`.lr-wo-pick[data-tid="${tid}"]`).click();
  }
  rootEl.querySelector('.lr-btn-check-q').click();
  await new Promise(r => setTimeout(r, 0));

  fb = rootEl.querySelector('.lr-feedback-card');
  assert.ok(fb && fb.classList.contains('is-wrong'), 'LR immediate check should mark invalid arrangement wrong');
  assert.ok(fb.textContent.includes('我今天去学校'), 'LR feedback on wrong answer shows primary arrangement');
  assert.ok(fb.textContent.includes('今天我去学校'), 'LR feedback on wrong answer shows alternative arrangement');

  // 3) Submit all to render summary screen breakdown
  rootEl.querySelector('.lr-btn-submit-all').click();
  await new Promise(r => setTimeout(r, 0));

  const breakdown = rootEl.querySelector('#lr-summary-breakdown-section');
  assert.ok(breakdown, 'LR summary breakdown section should render');
  assert.ok(breakdown.textContent.includes('我今天去学校'), 'LR summary shows primary arrangement');
  assert.ok(breakdown.textContent.includes('今天我去学校'), 'LR summary shows alternative arrangement');
});

test('UI: AdminCustomAssignment.openEditCustomAssignment & openCustomResultsModal', async () => {
  const env = createDomEnvironment();
  env.loadScript('js/custom-assignment-shared.js');
  env.loadScript('js/admin-custom-assignment.js');

  // Build required modal DOM from admin/class-detail.html
  env.document.body.innerHTML = `
    <div id="class-detail-name">Lớp HSK 2</div>
    <div id="modal-create-assignment" class="modal-overlay">
      <div id="modal-create-assignment-card">
        <div id="assign-modal-title"></div>
        <div id="assign-modal-alert" class="alert"></div>
        <div id="custom-locked-banner" style="display:none"></div>
        <div id="custom-wizard-stepper" style="display:none">
          <button type="button" class="ca-step-btn" data-step="1">1</button>
          <button type="button" class="ca-step-btn" data-step="2">2</button>
          <button type="button" class="ca-step-btn" data-step="3">3</button>
          <button type="button" class="ca-step-btn" data-step="4">4</button>
        </div>
        <div id="ca-modal-body">
          <div id="ca-step1-general-wrap">
            <select id="assign-type"><option value="custom">custom</option></select>
            <input id="assign-title" type="text">
            <select id="assign-lesson"><option value="">None</option></select>
            <input id="assign-due-date" type="hidden">
            <input id="assign-xp" type="number" value="30">
            <textarea id="assign-desc"></textarea>
            <div id="custom-step1-next-bar"></div>
          </div>
          <div id="custom-wizard-step-2" style="display:none">
            <div id="ca-step2-toolbar">
              <span id="ca-total-q">0</span>
              <span id="ca-total-pts">0</span>
              <button type="button" id="btn-ca-collapse-all"></button>
              <button type="button" id="btn-ca-expand-all"></button>
              <div id="ca-builder-nav-strip"><div id="ca-builder-nav-pills"></div></div>
            </div>
            <div id="ca-questions-list"></div>
          </div>
          <div id="custom-wizard-step-3" style="display:none">
            <input type="checkbox" id="ca-set-shuffle-q">
            <input type="checkbox" id="ca-set-shuffle-opt">
            <input type="number" id="ca-set-time-limit">
            <input type="number" id="ca-set-max-attempts">
            <input type="number" id="ca-set-pass-score">
            <select id="ca-set-reveal-mode">
              <option value="after_submit">after_submit</option>
              <option value="immediate">immediate</option>
            </select>
          </div>
          <div id="custom-wizard-step-4" style="display:none">
            <div id="ca-validation-summary"></div>
            <div id="ca-overview-card"></div>
            <div id="ca-preview-inline-host"></div>
          </div>
        </div>
        <div id="assign-old-footer-actions"></div>
        <div id="ca-footer-actions" style="display:none">
          <button type="button" id="btn-ca-prev-step"></button>
          <button type="button" id="btn-ca-next-step"></button>
          <button type="button" id="btn-ca-save-draft"></button>
          <button type="button" id="btn-ca-publish"></button>
        </div>
      </div>
    </div>
    <div id="modal-view-submissions" class="modal-overlay">
      <div id="view-submissions-title"></div>
      <div id="view-submissions-subtitle"></div>
      <div id="submissions-list-container"></div>
      <div id="view-submissions-footer-hint"></div>
    </div>
  `;

  env.window.AdminCustomAssignment.initOnce();

  const qPrepared = JSON.parse(JSON.stringify(
    env.window.CustomAssignmentShared.prepareQuestionForSave(makeWordOrderCustomFixture())
  ));
  const qTeacherAttempt = JSON.parse(JSON.stringify(qPrepared));
  let capturedUpsertPayload = null;

  env.window.Admin = {
    getCustomAssignmentEditor: async () => ({
      assignment: {
        id: 'assign-edit-1',
        title: 'Bài tập Sắp xếp',
        lesson_id: '',
        due_date: '2026-12-31T10:00:00Z',
        reward_xp: 30,
        description: '',
        is_published: false,
        custom_settings: { pass_score_percent: 60, answer_reveal_mode: 'after_submit' }
      },
      questions_locked: false,
      attempt_count: 0,
      questions: [qPrepared]
    }),
    upsertCustomAssignment: async (payload) => {
      capturedUpsertPayload = payload;
      return { success: true, assignment_id: 'assign-edit-1' };
    },
    getCustomAssignmentResultsAndStats: async () => ({
      assignment: { pass_score_percent: 60 },
      students: [{
        display_name: 'Nguyễn Văn A',
        username: 'nva',
        attempts_used: 1,
        status: 'passed',
        best_score_percent: 100,
        best_total_score: 2,
        best_max_score: 2,
        best_attempt_id: 'att-teacher-1',
        needs_manual_grading: false
      }],
      question_stats: []
    }),
    getTeacherAttemptDetail: async () => ({
      student: { display_name: 'Nguyễn Văn A', username: 'nva' },
      attempt: { id: 'att-teacher-1', attempt_number: 1, score_percent: 100, total_score: 2, max_score: 2 },
      student_attempts: [],
      items: [{
        question_id: qTeacherAttempt.id,
        question_order: 1,
        question_type: 'word_order',
        prompt_text: qTeacherAttempt.prompt_text,
        points: 2,
        points_earned: 2,
        is_correct: true,
        needs_manual_grading: false,
        question_payload: qTeacherAttempt.question_payload,
        response_payload: { ordered_token_ids: ['t_2', 't_1', 't_3', 't_4'] },
        answer_payload: qTeacherAttempt.answer_payload
      }]
    })
  };

  // 1) Open editor, go to Step 2, verify .ca-wo-alt-sentences rendered
  await env.window.AdminCustomAssignment.openEditCustomAssignment('assign-edit-1', { classId: 'cls-1', lessons: [] });
  env.document.querySelector('.ca-step-btn[data-step="2"]').click();

  const altTa = env.document.querySelector('.ca-wo-alt-sentences');
  assert.ok(altTa, '.ca-wo-alt-sentences textarea should render in AdminCustomAssignment');
  assert.ok(altTa.value.includes('今天 | 我 | 去 | 学校'));

  // Edit .ca-wo-alt-sentences -> must recompute via prepareQuestionsForSave and reject impossible input
  env.triggerInput(altTa, '昨天我去学校');
  env.document.getElementById('btn-ca-save-draft').click();
  await new Promise(r => setTimeout(r, 0));
  assert.equal(capturedUpsertPayload, null, 'Save must be blocked when .ca-wo-alt-sentences contains unresolvable arrangement');
  const alertBox = env.document.getElementById('assign-modal-alert');
  assert.ok(alertBox.textContent.includes('昨天我去学校'), 'Alert should report invalid alternative sentence');

  // Now set a valid alternative using distractor "明天" -> save succeeds with recomputed accepted_arrangements
  env.triggerInput(altTa, '明天 | 我 | 去 | 学校');
  env.document.getElementById('btn-ca-save-draft').click();
  await new Promise(r => setTimeout(r, 0));
  assert.ok(capturedUpsertPayload, 'Save should succeed for valid alternative');
  const savedWo = JSON.parse(JSON.stringify(capturedUpsertPayload.questions[0].answer_payload));
  assert.deepEqual(savedWo.accepted_sentences, ['明天 | 我 | 去 | 学校']);
  assert.equal(savedWo.accepted_arrangements.length, 1);
  assert.equal(savedWo.accepted_arrangements[0].sentence, '明天我去学校');
  assert.deepEqual(savedWo.accepted_arrangements[0].token_ids, ['d_1', 't_1', 't_3', 't_4']);

  // 2) Open teacher results modal -> click student attempt -> verify all valid arrangements displayed
  await env.window.AdminCustomAssignment.openCustomResultsModal('assign-edit-1', 'Bài tập Sắp xếp');
  const openBtn = env.document.querySelector('.ca-btn-open-attempt');
  assert.ok(openBtn, 'Teacher attempt detail button should render');
  openBtn.click();
  await new Promise(r => setTimeout(r, 0));

  const subContainer = env.document.getElementById('submissions-list-container');
  assert.ok(subContainer.textContent.includes('我今天去学校'), 'Teacher item review shows primary arrangement');
  assert.ok(subContainer.textContent.includes('今天我去学校'), 'Teacher item review shows alternative arrangement');
});

test('UI: AdminLessonReview.openEditor renders .lr-ed-wo-alt-sentences and clears stale accepted_arrangements on input', async () => {
  const env = createDomEnvironment();
  env.loadScript('js/lesson-review-shared.js');
  env.loadScript('js/admin-lesson-review.js');

  env.document.body.innerHTML = `
    <div id="modal-lesson-review-editor" class="modal-overlay">
      <div id="lr-modal-header-title"></div>
      <div id="lr-modal-header-meta"></div>
      <div id="lr-editor-alert" class="alert"></div>
      <input id="lr-ed-title" type="text">
      <textarea id="lr-ed-desc"></textarea>
      <input id="lr-ed-pass" type="number" value="60">
      <input id="lr-ed-published" type="checkbox">
      <span id="lr-publish-status-pill"></span>
      <span id="lr-stat-q-count">0</span>
      <span id="lr-stat-total-xp">0</span>
      <span id="lr-editor-quick-hint"></span>
      <div id="lr-quick-add-bar"></div>
      <button type="button" id="lr-btn-quick-vocab"></button>
      <button type="button" id="lr-btn-preview"></button>
      <button type="button" id="lr-btn-save"></button>
      <div id="lr-editor-questions-list"></div>
    </div>
    <div id="modal-lesson-review-preview" class="modal-overlay">
      <div id="lr-preview-modal-title"></div>
      <div id="lr-preview-stage-root"></div>
    </div>
  `;

  const LR = env.window.LessonReviewShared;
  const qPrepared = LR.prepareQuestionsForSave([makeWordOrderLessonReviewFixture()])[0];
  let savedPayload = null;

  env.window.Admin = {
    adminGetLessonReview: async () => ({
      lesson: { id: 'les-1', order_index: 1, title_zh: '你好', title_vi: 'Xin chào' },
      review: { title: 'Bài ôn 1', description: '', is_published: true, pass_score_percent: 60 },
      questions: [qPrepared]
    }),
    adminUpsertLessonReview: async (payload) => {
      savedPayload = payload;
      return { success: true, is_published: true, total_questions: payload.questions.length, total_reward_xp: 10 };
    }
  };

  await env.window.AdminLessonReview.openEditor('les-1', {
    lesson: { id: 'les-1', order_index: 1, title_zh: '你好', title_vi: 'Xin chào' }
  });

  const altTa = env.document.querySelector('.lr-ed-wo-alt-sentences');
  assert.ok(altTa, '.lr-ed-wo-alt-sentences textarea should render in AdminLessonReview');
  assert.ok(altTa.value.includes('今天 | 我 | 去 | 学校'));

  // Edit with invalid alternative -> save fails validation
  env.triggerInput(altTa, '不存在的词');
  env.document.getElementById('lr-btn-save').click();
  await new Promise(r => setTimeout(r, 0));
  assert.equal(savedPayload, null, 'LR save must reject unresolvable alternative');
  assert.ok(env.document.getElementById('lr-editor-alert').textContent.includes('不存在的词'));

  // Edit with valid alternative using distractor -> save succeeds with fresh accepted_arrangements
  env.triggerInput(altTa, '明天 / 我 / 去 / 学校');
  env.document.getElementById('lr-btn-save').click();
  await new Promise(r => setTimeout(r, 0));
  assert.ok(savedPayload, 'LR save should succeed with valid alternative');
  const savedAp = JSON.parse(JSON.stringify(savedPayload.questions[0].answer_payload));
  assert.deepEqual(savedAp.accepted_sentences, ['明天 / 我 / 去 / 学校']);
  assert.equal(savedAp.accepted_arrangements.length, 1);
  assert.equal(savedAp.accepted_arrangements[0].sentence, '明天我去学校');
  assert.deepEqual(savedAp.accepted_arrangements[0].token_ids, ['D1', 'T1', 'T3', 'T4']);
});

// ============================================================================
// 4B. REGRESSION TESTS (GATE 2 FINDINGS)
// ============================================================================
test('Regression: Case-distinct valid arrangements ("A a" vs "a A") preserve both in grading & answer display', () => {
  const CA = require('../js/custom-assignment-shared.js');
  const LR = require('../js/lesson-review-shared.js');

  const tokens = [
    { id: 't1', text: 'A' },
    { id: 't2', text: 'a' }
  ];

  const caQ = CA.prepareQuestionForSave({
    id: 'q-case-distinct-ca',
    question_type: 'word_order',
    prompt_text: 'Arrange A and a:',
    points: 2,
    question_payload: { shuffled_tokens: tokens },
    answer_payload: {
      correct_sentence: 'A a',
      tokens,
      distractor_tokens: [],
      correct_token_ids: ['t1', 't2'],
      accepted_sentences: ['a | A']
    }
  });

  assert.equal(CA.gradeQuestionClientPreview(caQ, { ordered_token_ids: ['t1', 't2'] }).is_correct, true);
  assert.equal(CA.gradeQuestionClientPreview(caQ, { ordered_token_ids: ['t2', 't1'] }).is_correct, true);
  assert.deepEqual(CA.getWordOrderAnswerDisplayList(caQ), ['A a', 'a A']);
  const caHtml = CA.renderWordOrderAnswersHtml(caQ);
  assert.ok(caHtml.includes('A a'), `Expected "A a" in ${caHtml}`);
  assert.ok(caHtml.includes('a A'), `Expected "a A" in ${caHtml}`);

  const lrQ = LR.prepareQuestionsForSave([{
    id: 'q-case-distinct-lr',
    question_type: 'word_order',
    prompt_text: 'Arrange A and a:',
    reward_xp: 5,
    answer_payload: {
      correct_sentence: 'A a',
      tokens,
      distractor_tokens: [],
      correct_token_ids: ['t1', 't2'],
      accepted_sentences: ['a | A']
    }
  }])[0];
  lrQ.question_payload.shuffled_tokens = tokens;

  assert.equal(LR.gradeQuestionPreview(lrQ, { ordered_token_ids: ['t1', 't2'] }).is_correct, true);
  assert.equal(LR.gradeQuestionPreview(lrQ, { ordered_token_ids: ['t2', 't1'] }).is_correct, true);
  assert.deepEqual(LR.getWordOrderAnswerDisplayList(lrQ), ['A a', 'a A']);
  const lrSummary = LR.formatCorrectSummary(lrQ, lrQ.answer_payload);
  assert.ok(lrSummary.includes('A a') && lrSummary.includes('a A'), `Expected both "A a" and "a A" in "${lrSummary}"`);
});

test('Regression: StudentCustomAssignment.renderPreviewInContainer handles omitted question_payload without TypeError', async () => {
  const env = createDomEnvironment();
  env.loadScript('js/custom-assignment-shared.js');
  env.loadScript('js/student-custom-assignment.js');

  const host = env.document.createElement('div');
  env.document.body.appendChild(host);

  const qWithoutQp = {
    id: 'q-no-qp',
    question_type: 'word_order',
    prompt_text: 'Sắp xếp câu khi thiếu question_payload:',
    points: 1,
    answer_payload: {
      correct_sentence: '我 今天 去 学校',
      tokens: [
        { id: 't_1', text: '我' },
        { id: 't_2', text: '今天' },
        { id: 't_3', text: '去' },
        { id: 't_4', text: '学校' }
      ],
      distractor_tokens: [],
      accepted_sentences: ['今天 | 我 | 去 | 学校']
    }
  };

  assert.doesNotThrow(() => {
    env.window.StudentCustomAssignment.renderPreviewInContainer(host, {
      title: 'Preview without question_payload',
      settings: { answer_reveal_mode: 'immediate', pass_score_percent: 60 },
      questions: [qWithoutQp]
    });
  });

  for (const tid of ['t_2', 't_1', 't_3', 't_4']) {
    const chip = host.querySelector(`.ca-word-chip[data-tid="${tid}"]`);
    assert.ok(chip, `Chip ${tid} should render even when question_payload was omitted`);
    chip.click();
  }

  host.querySelector('.ca-btn-check-now').click();
  await new Promise(r => setTimeout(r, 0));

  const fbBox = host.querySelector('#ca-immediate-feedback-box');
  assert.ok(fbBox && fbBox.textContent.includes('Chính xác!'), 'Should grade alternative answer correctly');
  assert.ok(fbBox.textContent.includes('我今天去学校') && fbBox.textContent.includes('今天我去学校'));
});

// ============================================================================
// 5. SQL MIGRATION STRUCTURAL VERIFICATION
// ============================================================================
test('SQL migration supabase/52_word_order_multiple_answers.sql contains all required functions, signatures & schema reload', () => {
  const sql = readProjectFile('supabase/52_word_order_multiple_answers.sql');

  // Helper functions
  assert.match(sql, /create or replace function public\._wo_norm_token_text\s*\(\s*p_val text\s*\)/i);
  assert.match(sql, /create or replace function public\._wo_format_tokens_sentence\s*\(\s*p_tokens text\[\]\s*\)/i);
  assert.match(sql, /create or replace function public\._wo_match_contiguous\s*\(/i);
  assert.match(sql, /create or replace function public\._wo_resolve_arrangement\s*\(/i);

  // Grading & upsert RPCs
  assert.match(sql, /create or replace function public\._ca_grade_single_question\s*\(/i);
  assert.match(sql, /create or replace function public\.upsert_custom_assignment\s*\(/i);
  assert.match(sql, /create or replace function public\._lr_grade_single_question\s*\(/i);
  assert.match(sql, /create or replace function public\.admin_upsert_lesson_review\s*\(/i);

  // 12-parameter upsert_custom_assignment signature & dictation preservation
  assert.match(sql, /p_metadata_only boolean default false/i);
  assert.match(sql, /p_client_assignment_id uuid default null/i);
  assert.match(sql, /grant execute on function public\.upsert_custom_assignment\s*\(\s*uuid,\s*uuid,\s*uuid,\s*text,\s*text,\s*timestamptz,\s*integer,\s*boolean,\s*jsonb,\s*jsonb,\s*boolean,\s*uuid\s*\)\s+to authenticated/i);
  assert.match(sql, /elsif v_q_type = 'dictation' then/i);

  // Multi-answer word_order logic in both subsystems
  assert.match(sql, /accepted_arrangements/i);
  assert.match(sql, /accepted_sentences/i);
  assert.match(sql, /notify pgrst,\s*'reload schema'\s*;/i);

  // Gate 2 SQL regression guards:
  // 1) Null-token guards in grading and upsert RPCs
  assert.match(sql, /if v_tok_id is null or not \(v_pool_map \? v_tok_id\) then/i);
  assert.match(sql, /if v_wo_tid is null or not \(v_wo_pool_id_map \? v_wo_tid\) then/i);

  // 2) jsonb_typeof(...) = 'array' guards for shuffled_tokens / tokens / distractor_tokens
  assert.match(sql, /jsonb_typeof\(p_q_payload->'shuffled_tokens'\)\s*=\s*'array'/i);
  assert.match(sql, /jsonb_typeof\(v_q_payload->'shuffled_tokens'\)\s*=\s*'array'/i);
  assert.match(sql, /jsonb_typeof\(v_a_payload->'tokens'\)\s*=\s*'array'/i);
  assert.match(sql, /jsonb_typeof\(v_a_payload->'distractor_tokens'\)\s*=\s*'array'/i);

  // 3) _lr_grade_single_question matching empty-pairs branch returns 'xp_earned' (not 'points_earned')
  const lrGradeSection = sql.slice(
    sql.search(/create or replace function public\._lr_grade_single_question/i),
    sql.search(/create or replace function public\.admin_upsert_lesson_review/i)
  );
  const lrMatchingSection = lrGradeSection.slice(lrGradeSection.search(/elsif v_q_type = 'matching' then/i));
  assert.match(
    lrMatchingSection,
    /if v_total_pairs <= 0 then\s*return jsonb_build_object\('is_correct', false, 'xp_earned', 0, 'score_ratio', 0\);/i
  );
  assert.equal(lrMatchingSection.includes("'points_earned'"), false, '_lr_grade_single_question matching must not return points_earned');

  // 4) Step 3 fallback in _ca_grade_single_question & _lr_grade_single_question checks tokens before shuffled_tokens
  const caGradeSection = sql.slice(
    sql.search(/create or replace function public\._ca_grade_single_question/i),
    sql.search(/create or replace function public\.upsert_custom_assignment/i)
  );
  assert.match(
    caGradeSection,
    /when jsonb_typeof\(p_a_payload->'tokens'\) = 'array' and jsonb_array_length\(p_a_payload->'tokens'\) > 0\s+then p_a_payload->'tokens'\s+when jsonb_typeof\(p_q_payload->'shuffled_tokens'\) = 'array'\s+then p_q_payload->'shuffled_tokens'/i
  );
  assert.match(
    lrGradeSection,
    /when jsonb_typeof\(v_a_payload->'tokens'\) = 'array' and jsonb_array_length\(v_a_payload->'tokens'\) > 0\s+then v_a_payload->'tokens'\s+when jsonb_typeof\(v_q_payload->'shuffled_tokens'\) = 'array'\s+then v_q_payload->'shuffled_tokens'/i
  );
});
