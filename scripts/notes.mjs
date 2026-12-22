// Private notes on the papers of the reading list.
//
// library.json is in a public repository, so a note never goes there as written. Without a
// notes password it stays on the device. With one, it is encrypted on the device (AES-GCM,
// key derived from the password with PBKDF2) and only the encrypted text (noteEnc) is
// published, for your other devices to open with the same password.
//
// On the device an item can have:
//   note       the text
//   noteAt     when it was last written here
//   noteDirty  written here and not yet encrypted for the other devices
//   noteEnc    { s: salt, iv, d: data }, what library.json holds
//
// Pure functions with no page or Node APIs, so they can be tested (Web Crypto is in both).

export const ROUNDS = 600000, MIN_PASSWORD = 12;
const enc64 = u => { let s = ""; for (const b of new Uint8Array(u)) s += String.fromCharCode(b); return btoa(s) };
const dec64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

const keys = new Map(); // deriving a key takes a moment: do it once per password and salt
function keyOf(password, salt) {
  const id = salt + "\n" + password;
  if (!keys.has(id)) keys.set(id, (async () => {
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: dec64(salt), iterations: ROUNDS }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  })());
  return keys.get(id);
}
export async function encryptNote(text, at, password, salt) {
  salt ||= enc64(crypto.getRandomValues(new Uint8Array(16)));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const d = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await keyOf(password, salt), new TextEncoder().encode(JSON.stringify({ text, at })));
  return { s: salt, iv: enc64(iv), d: enc64(d) };
}
// throws when the password is not the one the note was encrypted with
export async function decryptNote(e, password) {
  const p = await crypto.subtle.decrypt({ name: "AES-GCM", iv: dec64(e.iv) }, await keyOf(password, e.s), dec64(e.d));
  return JSON.parse(new TextDecoder().decode(p));
}

// what may be published: everything but the note as written
export function publicItem({ note, noteAt, noteDirty, ...rest }) { return rest }

// encrypts the notes written since the last time; changes the items
export async function sealNotes(items, password) {
  if (!password) return;
  let salt = (items.find(x => x.noteEnc) || {}).noteEnc?.s;
  for (const x of items) {
    if (!x.noteDirty) continue;
    const text = x.note || "", at = x.noteAt || 0;
    // an empty note is encrypted too, so that deleting a note reaches the other devices
    const e = await encryptNote(text, at, password, salt);
    salt = e.s; x.noteEnc = e;
    if ((x.note || "") === text) delete x.noteDirty; // still what was written meanwhile?
  }
}

// brings the notes of this device into the list read from the repository; returns true if
// the published list holds a note as written (saved by an old version) and must be redone
export async function openNotes(remote, local, password) {
  const here = new Map(local.map(x => [x.id, x]));
  let exposed = false;
  for (const y of remote) {
    const x = here.get(y.id) || {}, published = y.note;
    delete y.note; delete y.noteAt; delete y.noteDirty;
    if (x.note !== undefined) Object.assign(y, { note: x.note, noteAt: x.noteAt }, x.noteDirty && { noteDirty: true });
    if (published !== undefined) {
      exposed = true;
      if (published && !y.note) Object.assign(y, { note: published, noteAt: Date.now(), noteDirty: true });
    }
    if (y.noteEnc && password && (y.note === undefined || !x.noteEnc || x.noteEnc.d !== y.noteEnc.d)) {
      try {
        const n = await decryptNote(y.noteEnc, password);
        if (!y.noteDirty || n.at > (y.noteAt || 0)) { y.note = n.text; y.noteAt = n.at; delete y.noteDirty }
      } catch { /* another password: the app says that the note is locked */ }
    }
  }
  return exposed;
}
