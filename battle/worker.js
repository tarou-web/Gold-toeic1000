// Meemory 対戦サーバー（Cloudflare Workers + Durable Objects）
// 「友達と（合言葉）」と「オンライン（知らない人とマッチング）」の部屋を受け持ちます。
//
// しくみ
// - アプリとはつなぎっぱなしの通信（WebSocket）でやりとりします。
// - 部屋ひとつ = Durable Object（Room）ひとつ。合言葉の部屋は "c1234"、マッチングの部屋は "m<ランダム>" という名前です。
// - マッチングの待ち行列は Lobby がひとつだけ持ちます。2人そろうと部屋の名前を2人に渡し、2人はその部屋につなぎ直します。
// - 持ち時間・ターン・勝ち負けはサーバーが決めます（アプリの時計は表示用。ずれたらサーバーの値に合わせます）。
// - 問題はアプリ側で seed から作ります（両方のアプリが同じ単語データを持っていることを dv で確かめます）。
//
// 公開のしかた（Mac のターミナルで、このフォルダで）: npx wrangler login → npx wrangler deploy
// 手元で試す: npx wrangler dev（DEV=1 なのでどこからでもつなげます）

// このアプリ以外からは使えないようにする（ウェブ版と、iPhone アプリ版）
const ORIGINS = ["https://tarou-web.github.io", "capacitor://localhost"];

let TOTAL = 60000;          // 持ち時間（それぞれ）
const PEN_NG = 2000;        // まちがい
const PEN_PASS = 3000;      // パス
const PAUSE = { ok: 1000, ng: 1000, pass: 750 }; // 答えたあと、次の問題が出るまで時計が止まる時間
let START_MS = 5000;      // マッチしてから始まるまで（相手の登場 → コイントス → タイマーへ）
let GRACE = 8000;           // 通信が切れても、この間につなぎ直せば続けられる
const WAIT_MAX = 10 * 60 * 1000; // 合言葉の部屋で友達を待てる時間（作った人がLINEなどへ合言葉を送りに行っても、戻ってくれば続く）
const MATCH_WAIT = 15000;   // マッチングで組んだ相手が部屋に来なかったら、待ち行列からやり直す
const KEEP_END = 5 * 60 * 1000;  // 終わった部屋を「もう一度」のために残しておく時間
const CLAIM_HOLD = 20000;   // 合言葉を決めてから、作った人がつなぐまで押さえておく時間
const EMO = ["👍", "😆", "😱", "🔥", "👏", "🙏"];
const MAX_MSG = 600;

const now = () => Date.now();
const other = s => (s === "a" ? "b" : "a");
const rid = () => [...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(16).padStart(2, "0")).join("");
const okMode = m => m === "read" || m === "listen";
const okLv = v => v === "0" || v === "1" || v === "2";
const okDv = v => typeof v === "string" && /^[a-z0-9]{1,16}$/.test(v);
// 相手に見せる自分の情報（着せ替えなど）。中身はアプリが決める。小さい JSON だけ通す
function cleanFig(f) {
  if (!f || f.length > 400) return null;
  try { const o = JSON.parse(f); return o && typeof o === "object" && !Array.isArray(o) ? o : null; } catch (e) { return null; }
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === "/") return new Response("meemory battle ok");
    if (url.pathname !== "/ws") return new Response("not found", { status: 404 });
    if ((req.headers.get("Upgrade") || "").toLowerCase() !== "websocket") return new Response("websocket only", { status: 426 });
    const origin = req.headers.get("Origin") || "";
    if (env.DEV !== "1" && !ORIGINS.includes(origin)) return new Response("forbidden", { status: 403 });

    const q = url.searchParams, as = q.get("as");
    if (!okDv(q.get("dv"))) return new Response("bad dv", { status: 400 });
    const room = name => env.ROOM.get(env.ROOM.idFromName(name));
    const fwd = (stub, extra) => { const u = new URL(req.url); for (const [k, v] of Object.entries(extra || {})) u.searchParams.set(k, v); return stub.fetch(new Request(u, req)); };

    if (as === "host") {          // 合言葉の部屋を作る：空いている4けたを探して押さえる
      if (!okMode(q.get("m")) || !okLv(q.get("lv"))) return new Response("bad params", { status: 400 });
      for (let n = 0; n < 12; n++) {
        const code = String(1000 + Math.floor(Math.random() * 9000));
        const r = await room("c" + code).fetch("https://room/claim", { method: "POST" });
        if (r.ok) return fwd(room("c" + code), { code, rn: "c" + code });
      }
      return new Response("busy", { status: 503 });
    }
    if (as === "join") {          // 合言葉で入る
      const code = q.get("code") || "";
      if (!/^\d{4}$/.test(code)) return new Response("bad code", { status: 400 });
      return fwd(room("c" + code), { rn: "c" + code });
    }
    if (as === "match") {         // 知らない人と：まず待ち行列へ
      if (!okMode(q.get("m")) || !okLv(q.get("lv"))) return new Response("bad params", { status: 400 });
      return fwd(env.LOBBY.get(env.LOBBY.idFromName("lobby")));
    }
    if (as === "play" || as === "back") {   // マッチした部屋へ / 切れた部屋へつなぎ直す
      const r = q.get("room") || "";
      if (!/^(m[0-9a-f]{24}|c\d{4})$/.test(r)) return new Response("bad room", { status: 400 });
      return fwd(room(r), { rn: r });
    }
    return new Response("bad as", { status: 400 });
  },
};

// ---------- マッチングの待ち行列 ----------
export class Lobby {
  constructor(ctx, env) { this.ctx = ctx; this.env = env; }
  async fetch(req) {
    const q = new URL(req.url).searchParams, key = `${q.get("m")}.${q.get("lv")}.${q.get("dv")}`;
    const [client, server] = Object.values(new WebSocketPair());
    // 同じモード・レベル・単語データで待っている人がいれば、すぐ組む
    const peer = this.ctx.getWebSockets(key).find(w => w.readyState === 1);
    if (peer) {
      this.ctx.acceptWebSocket(server, ["x"]);
      const room = "m" + rid(), msg = JSON.stringify({ t: "match", room });
      peer.send(msg); server.send(msg);
      try { peer.close(1000, "matched"); } catch (e) {}
      try { server.close(1000, "matched"); } catch (e) {}
    } else {
      this.ctx.acceptWebSocket(server, [key]);
      server.send(JSON.stringify({ t: "wait" }));
    }
    return new Response(null, { status: 101, webSocket: client });
  }
  // 待っている間は何も送らなくてよい（やめるときは閉じるだけ）
  async webSocketMessage(ws, m) {}
  async webSocketClose(ws) { try { ws.close(); } catch (e) {} }
  async webSocketError(ws) {}
}

// ---------- 部屋（対戦ひとつ） ----------
// s = { kind:'code'|'match', name, code, m, lv, dv, phase:'open'|'wait'|'play'|'end'|'gone', at,
//       p:{a:{tok,fig,best,on,offAt}, b:{…}}, round, seed, first, turn, i, left:{a,b}, score:{a,b}, ng:{a,b}, runAt,
//       win, why, endAt, again:{a,b} }
export class Room {
  constructor(ctx, env) {
    this.ctx = ctx; this.env = env; this.s = undefined; this.emoAt = {};
    // 手元のテスト用：短い持ち時間で試せるようにする（公開版では DEV が無いので効かない）
    if (env.DEV === "1") { if (env.T_TOTAL) TOTAL = +env.T_TOTAL; if (env.T_START) START_MS = +env.T_START; if (env.T_GRACE) GRACE = +env.T_GRACE; }
    // アプリの ping には、部屋を起こさずに返事をする
    try { ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"t":"ping"}', '{"t":"pong"}')); } catch (e) {}
  }
  async load() { if (this.s === undefined) this.s = (await this.ctx.storage.get("s")) || null; return this.s; }
  async save() { await this.ctx.storage.put("s", this.s); await this.plan(); }
  // 次に起きる時刻：時間切れ・つなぎ直しの締め切り・待ちの期限・片付け
  async plan() {
    const s = this.s; if (!s) return;
    const t = [];
    if (s.phase === "open") t.push(s.at + CLAIM_HOLD);
    if (s.phase === "wait") t.push(s.at + (s.kind === "match" ? MATCH_WAIT : WAIT_MAX));
    if (s.phase === "play") t.push(s.runAt + Math.max(0, s.left[s.turn]));
    if (s.phase === "play" || s.phase === "end") for (const k of ["a", "b"]) if (s.p[k] && !s.p[k].on) t.push(s.p[k].offAt + GRACE);
    if (s.phase === "end") t.push(s.endAt + KEEP_END);
    if (s.phase === "gone") t.push(now() + 1000);
    if (t.length) await this.ctx.storage.setAlarm(Math.min(...t)); else await this.ctx.storage.deleteAlarm();
  }
  socks(side) { return this.ctx.getWebSockets().filter(w => { try { return w.deserializeAttachment()?.side === side; } catch (e) { return false; } }); }
  send(side, o) { const j = JSON.stringify(o); for (const w of this.socks(side)) { try { w.send(j); } catch (e) {} } }
  // 片方から見た持ち時間・点数
  view(side, o) { const op = other(side); return { me: o[side], op: o[op] }; }
  leftNow(side) { const s = this.s; return side === s.turn ? s.left[side] - Math.max(0, now() - s.runAt) : s.left[side]; }
  state(side) {
    const s = this.s, op = other(side);
    return { t: "sync", phase: s.phase, m: s.m, lv: +s.lv, seed: s.seed, round: s.round, i: s.i, turn: s.turn === side ? "me" : "op",
      left: { me: this.leftNow(side), op: this.leftNow(op) }, score: this.view(side, s.score), ng: this.view(side, s.ng),
      runIn: Math.max(0, s.runAt - now()), op: { fig: s.p[op]?.fig || null, best: s.p[op]?.best || 0 },
      ...(s.phase === "end" ? { win: s.win === side, why: s.why } : {}) };
  }

  async fetch(req) {
    const url = new URL(req.url), q = url.searchParams;
    await this.load();
    const name = q.get("rn") || "";
    if (url.pathname === "/claim") {   // 合言葉を押さえる（使われていなければ）
      const s = this.s, busy = s && ((s.phase === "open" && now() - s.at < CLAIM_HOLD) || s.phase === "wait" || s.phase === "play" ||
        (s.phase === "end" && (s.p.a?.on || s.p.b?.on)));
      if (busy) return new Response("taken", { status: 409 });
      await this.ctx.storage.deleteAll();
      this.s = { kind: "code", phase: "open", at: now() }; await this.save();
      return new Response("ok");
    }

    const [client, server] = Object.values(new WebSocketPair());
    const as = q.get("as"), dv = q.get("dv"), fig = cleanFig(q.get("f")), best = Math.max(0, Math.min(999, parseInt(q.get("best")) || 0));
    const fail = code => { this.ctx.acceptWebSocket(server); server.send(JSON.stringify({ t: "err", code })); server.close(1000, code); return new Response(null, { status: 101, webSocket: client }); };
    const join = side => {
      const tok = rid();
      this.ctx.acceptWebSocket(server); server.serializeAttachment({ side });
      this.s.p[side] = { tok, fig, best, on: true, offAt: 0 };
      return tok;
    };
    let s = this.s;

    if (as === "host") {
      if (!s || s.phase !== "open") return fail("busy");
      Object.assign(s, { name, code: q.get("code"), m: q.get("m"), lv: q.get("lv"), dv, phase: "wait", at: now(), p: {}, round: 0 });
      const tok = join("a");
      server.send(JSON.stringify({ t: "wait", code: s.code, room: name, tok }));
      await this.save();
      return new Response(null, { status: 101, webSocket: client });
    }
    if (as === "join") {
      if (!s || s.kind !== "code" || s.phase === "open" || s.phase === "gone" || (s.phase === "end" && !s.p.a?.on)) return fail("noroom");
      if (s.phase !== "wait" || s.p.b) return fail("full");
      if (s.dv !== dv) return fail("version");
      const tok = join("b");
      server.send(JSON.stringify({ t: "joined", room: name, tok, hostOff: !s.p.a?.on }));
      if (s.p.a?.on) await this.start(); else { this.send("a", { t: "joined" }); await this.save(); }
      return new Response(null, { status: 101, webSocket: client });
    }
    if (as === "play") {   // Lobby が組んだ2人：先に来たほうが a
      if (!s) { this.s = s = { kind: "match", name, m: q.get("m"), lv: q.get("lv"), dv, phase: "wait", at: now(), p: {}, round: 0 }; }
      if (s.kind !== "match" || s.phase !== "wait" || s.p.b) return fail("full");
      if (s.dv !== dv || s.m !== q.get("m") || s.lv !== q.get("lv")) return fail("version");
      const side = s.p.a ? "b" : "a", tok = join(side);
      server.send(JSON.stringify({ t: side === "a" ? "wait" : "joined", room: name, tok }));
      if (side === "b") await this.start(); else await this.save();
      return new Response(null, { status: 101, webSocket: client });
    }
    if (as === "back") {   // つなぎ直し：前のつながりを閉じて、今の様子をまとめて送る
      const side = s && s.p ? ["a", "b"].find(k => s.p[k] && s.p[k].tok === q.get("tok")) : null;
      if (!side || s.phase === "gone") return fail("noroom");
      for (const w of this.socks(side)) { try { w.close(1000, "replaced"); } catch (e) {} }
      this.ctx.acceptWebSocket(server); server.serializeAttachment({ side });
      s.p[side].on = true; s.p[side].offAt = 0;
      if (s.phase === "wait") {
        server.send(JSON.stringify({ t: "wait", code: s.code, room: name, tok: s.p[side].tok }));
        if (s.p.a?.on && s.p.b?.on) { await this.start(); return new Response(null, { status: 101, webSocket: client }); }
      } else server.send(JSON.stringify(this.state(side)));
      this.send(other(side), { t: "back" });
      await this.save();
      return new Response(null, { status: 101, webSocket: client });
    }
    return fail("bad");
  }

  // 2人そろった（または「もう一度」）：seed と先攻を決めて始める
  async start() {
    const s = this.s;
    s.round = (s.round || 0) + 1;
    Object.assign(s, { phase: "play", seed: Math.floor(Math.random() * 1e9), i: 0, left: { a: TOTAL, b: TOTAL }, score: { a: 0, b: 0 }, ng: { a: 0, b: 0 },
      runAt: now() + START_MS, win: null, why: null, again: { a: false, b: false } });
    s.first = s.turn = Math.random() < 0.5 ? "a" : "b";
    for (const side of ["a", "b"]) {
      const op = other(side);
      this.send(side, { t: "found", m: s.m, lv: +s.lv, seed: s.seed, round: s.round, first: s.first === side ? "me" : "op", start: START_MS,
        op: { fig: s.p[op]?.fig || null, best: s.p[op]?.best || 0 } });
    }
    await this.save();
  }
  async end(win, why) {
    const s = this.s; if (s.phase !== "play") return;
    if (s.turn) s.left[s.turn] = Math.max(0, this.leftNow(s.turn));
    Object.assign(s, { phase: "end", win, why, endAt: now(), again: { a: false, b: false } });
    for (const side of ["a", "b"]) this.send(side, { t: "end", win: win === side, why, left: this.view(side, { a: Math.max(0, s.left.a), b: Math.max(0, s.left.b) }), score: this.view(side, s.score), ng: this.view(side, s.ng) });
    await this.save();
  }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== "string" || raw.length > MAX_MSG) return;
    let msg; try { msg = JSON.parse(raw); } catch (e) { return; }
    const side = ws.deserializeAttachment()?.side; if (!side) return;
    const s = await this.load(); if (!s) return;
    const op = other(side), t = msg.t;

    if (t === "emo") {     // スタンプ：決まったものだけ・1秒に1回まで
      if (!EMO.includes(msg.e) || (s.phase !== "play" && s.phase !== "end")) return;
      if (now() - (this.emoAt[side] || 0) < 900) return; this.emoAt[side] = now();
      this.send(op, { t: "emo", e: msg.e });
      return;
    }
    if (t === "ans" || t === "pass") {
      if (s.phase !== "play" || s.turn !== side || msg.i !== s.i) return;   // 自分の番の、今の問題だけ
      const at = now();
      if (at < s.runAt - 300) return;                                      // まだ問題が出ていない
      s.left[side] -= Math.max(0, at - s.runAt);
      if (s.left[side] <= 0) { s.left[side] = 0; await this.end(op, "time"); return; }   // 答えが届いた時にはもう0秒
      const i = s.i, k = t === "ans" ? Math.max(0, Math.min(3, msg.k | 0)) : -1, ok = t === "ans" && msg.ok === true;
      let pause;
      if (ok) { s.score[side]++; s.turn = op; pause = PAUSE.ok; }
      else if (t === "ans") { s.left[side] -= PEN_NG; s.ng[side]++; pause = PAUSE.ng; }
      else { s.left[side] -= PEN_PASS; pause = PAUSE.pass; }
      s.i++;
      s.runAt = at + pause;
      for (const w of ["a", "b"]) this.send(w, { t, who: w === side ? "me" : "op", i, k, ok, pen: ok ? 0 : t === "ans" ? PEN_NG : PEN_PASS,
        left: this.view(w, { a: Math.max(0, s.left.a), b: Math.max(0, s.left.b) }), score: this.view(w, s.score), turn: s.turn === w ? "me" : "op", pause });
      if (s.left[side] <= 0) { s.left[side] = 0; s.turn = side; await this.end(op, "time"); return; }
      await this.save();
      return;
    }
    if (t === "again") {   // 終わったあとの「もう一度」：2人とも押したら始まる
      if (s.phase !== "end" || !s.p[op]?.on) return;
      s.again[side] = true;
      if (s.again.a && s.again.b) { await this.start(); return; }
      this.send(op, { t: "again" });
      await this.save();
      return;
    }
    if (t === "bye") { await this.leave(side); try { ws.close(1000, "bye"); } catch (e) {} return; }
    if (t === "sync") { ws.send(JSON.stringify(s.phase === "wait" ? { t: "wait", code: s.code } : this.state(side))); return; }
  }
  // 自分からやめた：対戦中なら相手の勝ち。待ち中なら部屋を閉じる
  async leave(side) {
    const s = this.s; if (!s || !s.p || !s.p[side]) return;
    s.p[side].on = false; s.p[side].offAt = now(); s.p[side].tok = null;
    if (s.phase === "play") { await this.end(other(side), "left"); }
    else if (s.phase === "wait") { if (side === "a") s.phase = "gone"; else delete s.p.b; await this.save(); }
    else if (s.phase === "end") { this.send(other(side), { t: "gone" }); if (!s.p[other(side)]?.on) s.phase = "gone"; await this.save(); }
  }
  async webSocketClose(ws, code, reason) {
    const side = ws.deserializeAttachment()?.side; try { ws.close(); } catch (e) {}
    if (!side || reason === "replaced" || reason === "bye") return;
    const s = await this.load(); if (!s || !s.p || !s.p[side] || this.socks(side).some(w => w !== ws && w.readyState === 1)) return;
    s.p[side].on = false; s.p[side].offAt = now();
    // 合言葉の部屋の待ち中：作った人は合言葉を送りに行っているかもしれないので、部屋は残す（WAIT_MAX まで）
    if (s.phase === "wait" && s.kind === "code" && side === "b") delete s.p.b;
    else if (s.phase === "wait" && s.kind === "match") s.phase = "gone";
    else if (s.phase === "play" || s.phase === "end") this.send(other(side), { t: "off" }); // 相手の通信が切れた（GRACE 秒は待つ）
    await this.save();
  }
  async webSocketError(ws) { await this.webSocketClose(ws, 1006, "error"); }

  async alarm() {
    const s = await this.load(); if (!s) return;
    const t = now();
    if (s.phase === "open" && t >= s.at + CLAIM_HOLD) { await this.ctx.storage.deleteAll(); this.s = null; return; }
    if (s.phase === "wait" && t >= s.at + (s.kind === "match" ? MATCH_WAIT : WAIT_MAX)) {
      const code = s.kind === "match" ? "nopeer" : "expired";
      for (const w of this.ctx.getWebSockets()) { try { w.send(JSON.stringify({ t: "err", code })); w.close(1000, code); } catch (e) {} }
      await this.ctx.storage.deleteAll(); this.s = null; return;
    }
    if (s.phase === "play") {
      for (const k of ["a", "b"]) if (s.p[k] && !s.p[k].on && t >= s.p[k].offAt + GRACE) { await this.end(other(k), "left"); return; }
      if (this.leftNow(s.turn) <= 0) { await this.end(other(s.turn), "time"); return; }
    }
    if (s.phase === "end") {
      for (const k of ["a", "b"]) if (s.p[k] && !s.p[k].on && s.p[k].tok && t >= s.p[k].offAt + GRACE) { s.p[k].tok = null; this.send(other(k), { t: "gone" }); }
      if (t >= s.endAt + KEEP_END || (!s.p.a?.on && !s.p.b?.on)) s.phase = "gone";
    }
    if (s.phase === "gone") {
      for (const w of this.ctx.getWebSockets()) { try { w.close(1000, "gone"); } catch (e) {} }
      await this.ctx.storage.deleteAll(); this.s = null; return;
    }
    await this.save();
  }
}
