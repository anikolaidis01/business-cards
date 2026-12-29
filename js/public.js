import { contactLinks, decodeCard, displayName, drawCard, vcardFile } from './card.js';

const root = document.getElementById('card');
const el = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };

function show() {
  let card;
  try { card = decodeCard(location.hash.slice(1)); } catch {
    root.replaceChildren(el('h1', {}, 'This card link is incomplete'), el('p', {}, 'Ask for the link again, or scan the code once more.'));
    return;
  }
  document.title = displayName(card);
  const face = el('canvas', { className: 'face' });
  drawCard(face, card, 1050);
  const file = vcardFile(card);
  const save = el('a', { className: 'btn primary wide', href: URL.createObjectURL(file), download: file.name }, 'Save contact');
  root.replaceChildren(face, el('h1', {}, displayName(card)),
    el('p', { className: 'role' }, [card.title, card.name && card.business].filter(Boolean).join(', ')), save,
    el('ul', { className: 'links' }, ...contactLinks(card).map(([label, text, href]) =>
      el('li', {}, el('a', { href, rel: 'noopener nofollow', target: /^http/.test(href) ? '_blank' : '' }, el('span', {}, label), el('b', {}, text))))));
  if (card.note) root.append(el('p', { className: 'card-note' }, card.note));
}
addEventListener('hashchange', show);
show();
