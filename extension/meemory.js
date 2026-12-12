// ---- Meemory（単語アプリ）との連携 ----
// 拡張機能で保存した単語を、Meemory のアカウントの「受け取り箱」(inbox/{uid}) に送る。
// Meemory を開くと、受け取り箱の単語が「映画の単語帳」に入る。
// パスワードは保存しない（ログインで受け取った「更新用の鍵」だけを保存する）。
const MEEMORY = {
  API_KEY: "AIzaSyCYQD5PqB84jlq2ssY7ZUK6JEXunHNtCGk",
  DB: "https://phrase1000-default-rtdb.asia-southeast1.firebasedatabase.app"
};

async function mmAuth() { return (await chrome.storage.local.get("meemoryAuth")).meemoryAuth || null; }

async function meemoryLogin(email, password) {
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${MEEMORY.API_KEY}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, returnSecureToken: true })
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    const c = ((d.error && d.error.message) || "").split(" ")[0];
    const msg = {
      EMAIL_NOT_FOUND: "このメールアドレスは Meemory に登録されていません。",
      INVALID_PASSWORD: "パスワードがちがいます。",
      INVALID_LOGIN_CREDENTIALS: "メールアドレスかパスワードがちがいます。",
      INVALID_EMAIL: "メールアドレスの形がちがいます。",
      TOO_MANY_ATTEMPTS_TRY_LATER: "何度もまちがえたので、しばらく待ってから試してください。"
    }[c];
    throw new Error(msg || "ログインできませんでした（" + (c || r.status) + "）");
  }
  const auth = { uid: d.localId, email: d.email, idToken: d.idToken, refreshToken: d.refreshToken, exp: Date.now() + (+d.expiresIn || 3600) * 1000 };
  await chrome.storage.local.set({ meemoryAuth: auth });
  return auth;
}

async function mmToken() {
  const a = await mmAuth();
  if (!a) return null;
  if (a.exp > Date.now() + 60000) return a;
  const r = await fetch(`https://securetoken.googleapis.com/v1/token?key=${MEEMORY.API_KEY}`, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=refresh_token&refresh_token=" + encodeURIComponent(a.refreshToken)
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { if (r.status === 400) await chrome.storage.local.remove("meemoryAuth"); throw new Error("Meemory のログインの期限が切れました。もう一度連携してください。"); }
  const n = { ...a, idToken: d.id_token, refreshToken: d.refresh_token, exp: Date.now() + (+d.expires_in || 3600) * 1000 };
  await chrome.storage.local.set({ meemoryAuth: n });
  return n;
}

// 単語帳の1語を、Meemory のカードの形にする
function mmCard(key, e) {
  const en = (e.base || e.word || key || "").trim();
  const ja = [];
  const push = (t) => { t = (t || "").trim(); if (t && !ja.includes(t)) ja.push(t); };
  push(e.ja);
  for (const g of e.terms || []) for (const t of (g.terms || []).slice(0, 2)) push(t);
  const memo = [e.sentence ? e.sentence.trim() : "", e.title ? "『" + e.title + "』" : ""].filter(Boolean).join(" ");
  return { en, jp: ja.slice(0, 3).join("、"), memo: memo.slice(0, 120), at: e.savedAt || Date.now() };
}
// Firebase のキーに使えない文字を置きかえる
const mmKey = (k) => String(k).toLowerCase().replace(/[.#$\[\]\/]/g, "_").slice(0, 200) || "_";

async function meemorySend(entries) {
  const a = await mmToken();
  if (!a) return { skipped: true };
  const body = {};
  for (const [k, e] of entries) { const c = mmCard(k, e); if (c.en && c.jp) body[mmKey(k)] = c; }
  if (!Object.keys(body).length) return { sent: 0 };
  const r = await fetch(`${MEEMORY.DB}/inbox/${a.uid}.json?auth=${a.idToken}`, {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
  });
  if (!r.ok) {
    const t = await r.text().catch(() => "");
    throw new Error(r.status === 401 || /Permission denied/i.test(t)
      ? "Meemory の受け取り箱に書き込めませんでした（Firebase のルールの設定が必要です）"
      : "Meemory に送れませんでした（" + r.status + "）");
  }
  return { sent: Object.keys(body).length };
}

// 送れなかった単語は、次の機会にまとめて送る（同時に2つ動かないよう、順番に行う）
let mmChain = Promise.resolve();
function meemoryFlush() { const p = mmChain.then(meemoryFlushNow); mmChain = p.catch(() => {}); return p; }
async function mmAddQueue(keys) {
  const { meemoryQueue = [] } = await chrome.storage.local.get("meemoryQueue");
  await chrome.storage.local.set({ meemoryQueue: [...new Set([...meemoryQueue, ...keys])] });
}
async function meemoryFlushNow() {
  const { meemoryQueue = [], wordbook = {} } = await chrome.storage.local.get(["meemoryQueue", "wordbook"]);
  if (!meemoryQueue.length) return { sent: 0 };
  const entries = meemoryQueue.filter((k) => wordbook[k]).map((k) => [k, wordbook[k]]);
  const r = await meemorySend(entries);
  if (!r.skipped) {
    // 送った単語を覚えておく（「まとめて送る」で同じ単語を何度も送らないように）
    const { meemorySent = [] } = await chrome.storage.local.get("meemorySent");
    // 送っているあいだに増えた単語は、次に送るため残す
    const { meemoryQueue: q2 = [] } = await chrome.storage.local.get("meemoryQueue");
    const done = new Set(meemoryQueue);
    await chrome.storage.local.set({ meemoryQueue: q2.filter((k) => !done.has(k)), meemoryLastSent: Date.now(), meemoryLastWords: entries.map(([k]) => k).slice(0, 5), meemoryError: "", meemorySent: [...new Set([...meemorySent, ...entries.map(([k]) => k)])] });
  }
  return r;
}

// 単語帳に単語が増えたら送る
chrome.storage.onChanged.addListener(async (ch, area) => {
  if (area !== "local" || !ch.wordbook) return;
  const before = ch.wordbook.oldValue || {}, after = ch.wordbook.newValue || {};
  const added = Object.keys(after).filter((k) => !before[k]);
  if (!added.length || !(await mmAuth())) return;
  await mmAddQueue(added);
  try { await meemoryFlush(); } catch (e) { await chrome.storage.local.set({ meemoryError: String(e.message || e) }); }
});
// 拡張機能が動き出したとき（Chrome の起動・再読み込み・休みから戻ったとき）に、送れていない単語があれば送る
(async () => { try { const { meemoryQueue = [] } = await chrome.storage.local.get("meemoryQueue"); if (meemoryQueue.length && (await mmAuth())) await meemoryFlush(); } catch (e) { try { await chrome.storage.local.set({ meemoryError: String(e.message || e) }); } catch {} } })();

chrome.runtime.onMessage.addListener((msg, _s, send) => {
  if (!msg || !/^meemory/.test(msg.type || "")) return;
  (async () => {
    if (msg.type === "meemoryLogin") { const a = await meemoryLogin(msg.email, msg.password); return { email: a.email }; }
    if (msg.type === "meemoryLogout") { await chrome.storage.local.remove(["meemoryAuth", "meemoryQueue", "meemoryError", "meemorySent"]); return { ok: true }; }
    if (msg.type === "meemorySendAll") {
      const { wordbook = {}, meemorySent = [] } = await chrome.storage.local.get(["wordbook", "meemorySent"]);
      const sent = new Set(meemorySent);
      const todo = Object.keys(wordbook).filter((k) => !sent.has(k));
      if (!todo.length) return { sent: 0, already: true };
      await chrome.storage.local.set({ meemoryQueue: todo });
      return await meemoryFlush();
    }
    if (msg.type === "meemoryRetry") return await meemoryFlush();
    if (msg.type === "meemoryNow") {
      // 字幕で単語を保存した直後に content.js から届く
      if (!(await mmAuth())) return { noAuth: true };
      await mmAddQueue((msg.keys || []).filter(Boolean));
      try { return await meemoryFlush(); } catch (e) { await chrome.storage.local.set({ meemoryError: String(e.message || e) }); return { error: String(e.message || e) }; }
    }
    if (msg.type === "meemoryCheck") {
      // 受け取り箱に、Meemory がまだ取り込んでいない単語がいくつ残っているか
      const a = await mmToken();
      if (!a) return { error: "連携していません" };
      const r = await fetch(`${MEEMORY.DB}/inbox/${a.uid}.json?auth=${a.idToken}`);
      if (!r.ok) throw new Error("受け取り箱を読めませんでした（" + r.status + "）");
      const box = (await r.json()) || {};
      return { waiting: Object.keys(box).length, sample: Object.values(box).slice(0, 3).map((x) => x.en) };
    }
  })().then(send, async (e) => { await chrome.storage.local.set({ meemoryError: String(e.message || e) }); send({ error: String(e.message || e) }); });
  return true;
});
