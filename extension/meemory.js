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
// Meemory と同じ比べ方（normEn）
const mmNorm = (t) => String(t || "").trim().toLowerCase().replace(/\s+/g, " ");
const MOVIE = { id: null, name: "映画の単語帳", movie: 1 };

// ---- 送り先（Meemory の単語帳）v3.11.0 ----
// Meemory がアカウントに保存している単語帳（users/{uid}/decks）を読む。拡張機能で作ったばかりで、まだ Meemory に無い単語帳は meemoryLocalDecks に置く
let mmDeckCache = null, mmDeckAt = 0;
async function mmRemoteDecks(force) {
  if (!force && mmDeckCache && Date.now() - mmDeckAt < 3000) return mmDeckCache;
  const a = await mmToken(); if (!a) return null;
  const [rd, ri] = await Promise.all([
    fetch(`${MEEMORY.DB}/users/${a.uid}/decks.json?auth=${a.idToken}`),
    fetch(`${MEEMORY.DB}/inbox/${a.uid}.json?auth=${a.idToken}`)
  ]);
  if (!rd.ok) throw new Error("Meemory の単語帳を読めませんでした（" + rd.status + "）");
  const raw = (await rd.json()) || [];
  const box = ri.ok ? ((await ri.json()) || {}) : {};
  const decks = (Array.isArray(raw) ? raw : Object.values(raw)).filter((d) => d && d.id && d.name)
    .map((d) => ({ id: String(d.id), name: String(d.name), movie: d.movie ? 1 : 0, words: new Set((d.cards || []).filter(Boolean).map((c) => mmNorm(c.en))) }));
  mmDeckCache = { decks, box, at: Date.now() }; mmDeckAt = Date.now();
  return mmDeckCache;
}
// 単語帳の一覧（Meemory の単語帳＋まだ Meemory に届いていない新しい単語帳）と、いまの送り先
async function mmDeckList(force) {
  const r = await mmRemoteDecks(force);
  const { meemoryLocalDecks = [], meemoryTarget = null } = await chrome.storage.local.get(["meemoryLocalDecks", "meemoryTarget"]);
  const decks = r ? r.decks.slice() : [];
  // Meemory に届いた新しい単語帳は、手元の控えから消す
  const local = meemoryLocalDecks.filter((d) => !decks.some((x) => x.id === d.id));
  if (r && local.length !== meemoryLocalDecks.length) await chrome.storage.local.set({ meemoryLocalDecks: local });
  for (const d of local) decks.push({ id: d.id, name: d.name, movie: 0, words: new Set(), pending: 1 });
  // 送り先：選んだ単語帳。なければ（まだ選んでいない・Meemory で消した）映画の単語帳
  let tgt = meemoryTarget && meemoryTarget.id && decks.find((d) => d.id === meemoryTarget.id);
  if (!tgt) tgt = decks.find((d) => d.movie) || { ...MOVIE, words: new Set() };
  return { decks, tgt, box: r ? r.box : {}, at: r ? r.at : 0 };
}
const mmTgtOut = (d) => (d ? { id: d.id || null, name: d.name, movie: d.movie ? 1 : 0, pending: d.pending ? 1 : 0 } : null);
// 受け取り箱のキー：同じ単語を別の単語帳に送っても上書きしないように、単語帳の id をつける
const mmBoxKey = (k, d) => mmKey(k) + (d && d.id ? "__" + mmKey(d.id) : "");

async function meemorySend(entries, deck) {
  const a = await mmToken();
  if (!a) return { skipped: true };
  const body = {};
  for (const [k, e] of entries) {
    const c = mmCard(k, e); if (!c.en || !c.jp) continue;
    const d = deck || null;
    if (d && d.id) { c.dk = d.id; c.dn = d.name; }  // 送り先の単語帳（無いときは今までどおり映画の単語帳）
    body[mmBoxKey(k, d)] = c;
  }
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
// 送る単語の列：{ k: 単語のキー, d: 送り先 }（v3.10.x までの文字だけの列は、送るときの送り先へ）
const mmQId = (q) => (typeof q === "string" ? q : q.k + "|" + ((q.d && q.d.id) || ""));
async function mmAddQueue(keys, deck) {
  let d = deck;
  if (d === undefined) { try { d = mmTgtOut((await mmDeckList()).tgt); } catch { const { meemoryTarget = null } = await chrome.storage.local.get("meemoryTarget"); d = meemoryTarget; } }
  const { meemoryQueue = [] } = await chrome.storage.local.get("meemoryQueue");
  const add = keys.map((k) => ({ k, d: d && d.id ? { id: d.id, name: d.name } : null }));
  const seen = new Set(meemoryQueue.map(mmQId));
  await chrome.storage.local.set({ meemoryQueue: [...meemoryQueue, ...add.filter((q) => !seen.has(mmQId(q)))] });
}
async function meemoryFlushNow() {
  const { meemoryQueue = [], wordbook = {}, meemoryTarget = null } = await chrome.storage.local.get(["meemoryQueue", "wordbook", "meemoryTarget"]);
  if (!meemoryQueue.length) return { sent: 0 };
  // 送り先ごとにまとめて送る
  const groups = new Map();
  for (const q of meemoryQueue) {
    const k = typeof q === "string" ? q : q.k; if (!wordbook[k]) continue;
    const d = typeof q === "string" ? (meemoryTarget && meemoryTarget.id ? meemoryTarget : null) : q.d;
    const gk = (d && d.id) || "";
    if (!groups.has(gk)) groups.set(gk, { d, list: [] });
    groups.get(gk).list.push([k, wordbook[k]]);
  }
  let sent = 0, skipped = false;
  const sentTo = {};
  for (const { d, list } of groups.values()) {
    const r = await meemorySend(list, d);
    if (r.skipped) { skipped = true; break; }
    sent += r.sent || 0;
    const id = (d && d.id) || "movie";
    sentTo[id] = (sentTo[id] || []).concat(list.map(([k]) => k));
  }
  if (!skipped) {
    // 送った単語を覚えておく（「まとめて送る」で同じ単語を何度も送らないように）
    const { meemorySent = [], meemorySentTo = {} } = await chrome.storage.local.get(["meemorySent", "meemorySentTo"]);
    // どの単語帳にいつ送ったか（単語帳の「受け取り待ち」に使う）
    const now = Date.now();
    for (const [id, ks] of Object.entries(sentTo)) { meemorySentTo[id] = meemorySentTo[id] || {}; for (const k of ks) meemorySentTo[id][k] = now; }
    // 送っているあいだに増えた単語は、次に送るため残す
    const { meemoryQueue: q2 = [] } = await chrome.storage.local.get("meemoryQueue");
    const done = new Set(meemoryQueue.map(mmQId));
    const all = [...groups.values()].flatMap((g) => g.list.map(([k]) => k));
    await chrome.storage.local.set({ meemoryQueue: q2.filter((q) => !done.has(mmQId(q))), meemoryLastSent: now, meemoryLastWords: all.slice(0, 5), meemoryError: "", meemorySent: [...new Set([...meemorySent, ...all])], meemorySentTo });
    mmDeckAt = 0; // 次に状態を聞かれたら読み直す
  }
  return skipped ? { skipped: true } : { sent };
}

// 単語帳の画面に出す状態：送り先に入っている（in）／送って Meemory の取り込み待ち（wait）／まだ（go）
async function mmState(force) {
  const { decks, tgt, box, at } = await mmDeckList(force);
  const { wordbook = {}, meemorySentTo = {} } = await chrome.storage.local.get(["wordbook", "meemorySentTo"]);
  const sid = tgt.id || "movie", sent = meemorySentTo[sid] || {};
  // 受け取り箱の中で、この送り先あての単語（送り先の印が無いものは映画の単語帳あて）
  const forTgt = (v) => (tgt.movie ? !v.dk || v.dk === tgt.id : v.dk === tgt.id);
  const inBox = new Set(Object.values(box || {}).filter((v) => v && v.en && forTgt(v)).map((v) => mmNorm(v.en)));
  const status = {}; let changed = false;
  for (const [k, e] of Object.entries(wordbook)) {
    const en = mmNorm(mmCard(k, e).en);
    if (tgt.words.has(en)) { status[k] = "in"; if (sent[k]) { delete sent[k]; changed = true; } continue; }
    // 受け取り箱にある、または送ってから2分以内（Meemory が取り込んでからアカウントに書くまでの間）なら受け取り待ち
    status[k] = inBox.has(en) || (sent[k] && Date.now() - sent[k] < 120000) ? "wait" : "go";
  }
  if (changed) { meemorySentTo[sid] = sent; await chrome.storage.local.set({ meemorySentTo }); }
  return { auth: true, decks: decks.map((d) => ({ id: d.id, name: d.name, count: d.words.size, movie: d.movie, pending: d.pending || 0 })), target: mmTgtOut(tgt), status, at };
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
    if (msg.type === "meemoryLogout") { await chrome.storage.local.remove(["meemoryAuth", "meemoryQueue", "meemoryError", "meemorySent", "meemorySentTo", "meemoryTarget", "meemoryLocalDecks"]); mmDeckCache = null; return { ok: true }; }
    if (msg.type === "meemorySendAll") {
      const { wordbook = {}, meemorySent = [] } = await chrome.storage.local.get(["wordbook", "meemorySent"]);
      const sent = new Set(meemorySent);
      const todo = Object.keys(wordbook).filter((k) => !sent.has(k));
      if (!todo.length) return { sent: 0, already: true };
      await chrome.storage.local.set({ meemoryQueue: todo });
      return await meemoryFlush();
    }
    if (msg.type === "meemoryRetry") return await meemoryFlush();
    if (msg.type === "meemoryState") {
      if (!(await mmAuth())) return { auth: false };
      return await mmState(!!msg.force);
    }
    if (msg.type === "meemorySetTarget") {
      // 送り先を選ぶ。name だけなら新しい単語帳を作る（Meemory には、単語を送ったときにできる）
      let d = msg.deck || null;
      if (d && !d.id && d.name) {
        const name = String(d.name).trim().slice(0, 40);
        if (!name) throw new Error("名前を入れてください");
        const { decks } = await mmDeckList();
        if (decks.some((x) => x.name === name)) throw new Error("同じ名前の単語帳があります");
        d = { id: "d" + Date.now().toString(36), name };
        const { meemoryLocalDecks = [] } = await chrome.storage.local.get("meemoryLocalDecks");
        await chrome.storage.local.set({ meemoryLocalDecks: [...meemoryLocalDecks, d] });
      }
      await chrome.storage.local.set({ meemoryTarget: d && d.id ? { id: d.id, name: d.name } : null });
      return await mmState();
    }
    if (msg.type === "meemorySendTo") {
      // 単語帳の → ボタン・「まとめて送る」：いまの送り先に送る（もう送った単語でも送り直す）
      if (!(await mmAuth())) return { noAuth: true };
      await mmAddQueue((msg.keys || []).filter(Boolean));
      try { await meemoryFlush(); } catch (e) { await chrome.storage.local.set({ meemoryError: String(e.message || e) }); return { error: String(e.message || e) }; }
      return await mmState();
    }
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
