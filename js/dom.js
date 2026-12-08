// Tiny DOM helper: h('div', {class: 'x', onclick}, child, 'text', [more]).
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) {
      // spellcheck and aria-pressed need the string 'false' — the boolean false would be a no-op.
      if ((k === 'spellcheck' || k === 'aria-pressed') && v === false) el.setAttribute(k, 'false');
      continue;
    }
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v; // property, not attribute: textarea ignores the attribute
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export const SECTION_LABEL = {
  ascolto: 'Ascolto',
  lettura: 'Comprensione della lettura',
  strutture: 'Analisi delle strutture di comunicazione',
  scritta: 'Produzione scritta',
  orale: 'Produzione orale',
};

export const fmtPts = (n) => (n == null ? '–' : (Math.round(n * 100) / 100).toLocaleString('it-IT'));
