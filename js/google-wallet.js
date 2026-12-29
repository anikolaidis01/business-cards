// Optional one-tap saving, for people who have their own Google Wallet issuer account.
// The service account key is stored as a non-extractable key: this app can sign with it but nothing can read it back.
import { b64url, colors, contactLinks, displayName, qrText } from './card.js';

const ALG = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };

export async function readKeyFile(text, issuerId) {
  if (!/^\d{10,25}$/.test(issuerId)) throw new Error('The issuer ID is a long number. Copy it from the Google Pay & Wallet Console.');
  let json;
  try { json = JSON.parse(text); } catch { throw new Error('That file is not a service account key. It should be the .json file from Google Cloud.'); }
  if (!json.client_email || !json.private_key) throw new Error('That .json file has no service account key in it.');
  try {
    const der = Uint8Array.from(atob(json.private_key.replace(/-----[^-]+-----|\s/g, '')), c => c.charCodeAt(0));
    return { issuerId, email: json.client_email, key: await crypto.subtle.importKey('pkcs8', der, ALG, false, ['sign']) };
  } catch { throw new Error('The key in that file could not be read. Create a new key in Google Cloud and try again.'); }
}

const localized = value => ({ defaultValue: { language: 'en', value } });

export async function saveUrl(card, cfg) {
  const classId = `${cfg.issuerId}.pocket_cards`;
  const object = {
    // A saved pass can't be changed from a link, so each edit gets its own id.
    id: `${cfg.issuerId}.${card.id}_${card.updatedAt.toString(36)}`,
    classId,
    state: 'ACTIVE',
    cardTitle: localized(card.business || card.niche || 'Business card'),
    header: localized(displayName(card)),
    ...(card.title && { subheader: localized(card.title) }),
    hexBackgroundColor: colors(card).bg,
    ...(card.qr !== 'none' && { barcode: { type: 'QR_CODE', value: qrText(card) } }),
  };
  const uris = contactLinks(card).filter(l => l[0] !== 'Map').slice(0, 4)
    .map(([description, , uri], i) => ({ uri, description, id: 'l' + i }));
  const sign = async obj => {
    const enc = o => b64url(new TextEncoder().encode(JSON.stringify(o)));
    const body = enc({ alg: 'RS256', typ: 'JWT' }) + '.' + enc({
      iss: cfg.email, aud: 'google', typ: 'savetowallet', iat: Math.floor(Date.now() / 1000), origins: [location.origin],
      payload: { genericClasses: [{ id: classId }], genericObjects: [obj] },
    });
    return body + '.' + b64url(await crypto.subtle.sign(ALG, cfg.key, new TextEncoder().encode(body)));
  };
  let token = await sign(uris.length ? { ...object, linksModuleData: { uris } } : object);
  if (token.length > 1800) token = await sign(object); // keep the link short enough for every browser
  return 'https://pay.google.com/gp/v/save/' + token;
}
