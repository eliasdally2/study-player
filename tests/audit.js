// What a person would notice on the screen as it is now: controls cut off by the screen edge, covered by something
// else, overlapping each other or smaller than 44 px, and text under 11 px. Only the top layer is judged: controls
// under an open panel or card are meant to be out of reach. A link inside a sentence is exempt from the size rule.
const OVERLAYS = ['#sheet', '#setsheet', '#subsheet', '#pv', '#lib', // on a phone the video list (#pv) lies over the folder list
   '#libScrim', '#markPanel', '#standby', '#fitPanel', '#presets', '#resume', '#upnext', '#empty'];

function audit(page) {
  return page.evaluate(OVERLAYS => {
    const vw = innerWidth, vh = innerHeight, found = [];
    const label = el => { const a = el.getAttribute && el.getAttribute('aria-label'), t = (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40);
      return (el.id ? '#' + el.id + ' ' : '') + (a ? '"' + a + '"' : t ? '"' + t + '"' : '<' + el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className ? '.' + el.className.split(' ')[0] : '') + '>') };
    const seen = el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    const clip = el => { // the part of el inside every clipping ancestor and the screen
      const r = el.getBoundingClientRect(); let x1 = r.left, y1 = r.top, x2 = r.right, y2 = r.bottom;
      for (let p = el.parentElement; p; p = p.parentElement) { const s = getComputedStyle(p);
        if (s.overflowX !== 'visible' || s.overflowY !== 'visible') { const q = p.getBoundingClientRect(); x1 = Math.max(x1, q.left); y1 = Math.max(y1, q.top); x2 = Math.min(x2, q.right); y2 = Math.min(y2, q.bottom) } }
      return { x1: Math.max(x1, 0), y1: Math.max(y1, 0), x2: Math.min(x2, vw), y2: Math.min(y2, vh) } };
    const scrolls = el => { for (let p = el.parentElement; p; p = p.parentElement) { const s = getComputedStyle(p);
      if (/auto|scroll/.test(s.overflowY + ' ' + s.overflowX) && (p.scrollHeight > p.clientHeight + 1 || p.scrollWidth > p.clientWidth + 1)) return true } return false };
    const layer = el => { for (const s of OVERLAYS) { const o = document.querySelector(s); if (o && o.contains(el)) return o } return null };
    const docScrolls = document.scrollingElement.scrollHeight > vh + 1; // the whole page scrolls: below the fold is not cut off
    const top = [];
    for (const el of document.querySelectorAll('button,a[href],input:not([type=hidden]),select,textarea,summary,[role=button]')) {
      if (!seen(el) || getComputedStyle(el).pointerEvents === 'none') continue;
      const r = el.getBoundingClientRect(); if (r.width < 1 || r.height < 1) continue;
      const c = clip(el); if (c.x2 - c.x1 < 1 || c.y2 - c.y1 < 1) continue; // out of view: a closed drawer, or scrolled away
      const inline = el.matches('a,.lnk') && el.closest('p,li'); // a link in a sentence
      const hit = document.elementFromPoint((c.x1 + c.x2) / 2, (c.y1 + c.y2) / 2);
      if (hit && !el.contains(hit) && !(hit.tagName === 'LABEL' && hit.contains(el))) {
        const o = layer(hit); if (inline || (o && !o.contains(el))) continue; // under an open panel: out of reach on purpose
        found.push('covered by ' + label(hit) + ': ' + label(el)); continue;
      }
      top.push({ el, r });
      if (!scrolls(el) && (r.left < -0.5 || r.right > vw + 0.5 || (!docScrolls && (r.top < -0.5 || r.bottom > vh + 0.5)))) found.push('cut off by the screen edge: ' + label(el));
      if (!inline && (r.width < 43.5 || r.height < 43.5)) found.push(`smaller than 44 px (${Math.round(r.width)} × ${Math.round(r.height)}): ` + label(el));
    }
    for (let i = 0; i < top.length; i++) for (let j = i + 1; j < top.length; j++) {
      const a = top[i], b = top[j]; if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      if (w > 2 && h > 2) found.push('overlapping: ' + label(a.el) + ' and ' + label(b.el));
    }
    const small = new Set(), walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n; (n = walk.nextNode());) {
      const el = n.parentElement; if (!n.textContent.trim() || !el || small.has(el) || !seen(el)) continue;
      const c = clip(el); if (c.x2 - c.x1 < 1 || c.y2 - c.y1 < 1) continue;
      const px = parseFloat(getComputedStyle(el).fontSize); if (px < 11) { small.add(el); found.push(`text under 11 px (${px} px): ` + label(el)) }
    }
    return [...new Set(found)];
  }, OVERLAYS);
}

module.exports = { audit };
