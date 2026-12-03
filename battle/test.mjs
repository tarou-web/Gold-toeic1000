// 対戦サーバーの自動テスト（2人のアプリのふりをする）
// 使い方: battle フォルダで npx wrangler dev --var DEV:1 を動かし、別の窓で npm i ws && node test.mjs
//   本物のサーバーに: BASE=wss://meemory-battle.shuyegangtian.workers.dev/ws ORIGIN=https://tarou-web.github.io node test.mjs
//   （時間切れ・つなぎ直しも試すとき: --var T_TOTAL:8000 --var T_START:500 --var T_GRACE:1500 で起動し FAST=1 node test.mjs）
import WebSocket from 'ws';
const BASE = process.env.BASE || 'ws://localhost:8787/ws';
const FAST = process.env.FAST === '1';   // T_TOTAL=8000 T_START=500 T_GRACE=1500 で起動したとき
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0, passes = 0;
const ok = (c, m) => { if (c) { passes++; } else { fails++; console.log('  ✗', m); } };

function cl(params, name) {
  const u = BASE + '?' + new URLSearchParams({ dv: 'abc123', m: 'read', lv: '1', ...params });
  const ws = new WebSocket(u, process.env.ORIGIN ? { origin: process.env.ORIGIN } : undefined);
  const c = { ws, name, msgs: [], closed: false, waiters: [] };
  ws.on('message', d => { const m = JSON.parse(d.toString()); c.msgs.push(m); c.waiters = c.waiters.filter(w => !(w.f(m) && (w.r(m), true))); });
  ws.on('close', (code, r) => { c.closed = true; c.closeReason = r.toString(); });
  ws.on('error', e => { c.err = e.message; });
  c.send = o => ws.send(JSON.stringify(o));
  c.next = (t, ms = 8000) => new Promise((res, rej) => {
    const f = m => m.t === t, i = c.msgs.findIndex(f);
    if (i >= 0) { const m = c.msgs.splice(i, 1)[0]; return res(m); }
    const to = setTimeout(() => rej(new Error(`${name}: no '${t}' in ${ms}ms (got ${JSON.stringify(c.msgs.map(x => x.t))})`)), ms);
    c.waiters.push({ f, r: m => { clearTimeout(to); c.msgs.splice(c.msgs.indexOf(m), 1); res(m); } });
  });
  c.none = async (t, ms = 600) => { await sleep(ms); return !c.msgs.some(m => m.t === t); };
  c.open = () => new Promise(r => ws.readyState === 1 ? r() : ws.on('open', r));
  return c;
}
async function pair() {
  const h = cl({ as: 'host' }, 'host'); const w = await h.next('wait');
  ok(/^\d{4}$/.test(w.code) && w.tok && w.room === 'c' + w.code, 'host gets a 4-digit code, token, room');
  const j = cl({ as: 'join', code: w.code, m: 'listen', lv: '2' }, 'join'); const jw = await j.next('joined');
  ok(jw.tok && jw.room === w.room, 'joiner gets token and room');
  const fh = await h.next('found'), t0 = Date.now() + fh.start, fj = await j.next('found');
  ok(fh.seed === fj.seed && fh.m === 'read' && fj.m === 'read' && fj.lv === 1, 'same seed; joiner plays the host\'s mode and level');
  ok(fh.first !== fj.first, 'one of them starts');
  return { h, j, code: w.code, room: w.room, toks: { h: w.tok, j: jw.tok }, first: fh.first === 'me' ? h : j, second: fh.first === 'me' ? j : h, start: fh.start, t0 };
}
const T = async (name, f) => { console.log('▶', name); try { await f(); } catch (e) { fails++; console.log('  ✗', e.message); } };

await T('合言葉の部屋：基本の流れ（正解・まちがい・パス・ターン交代）', async () => {
  const g = await pair(); const A = g.first, B = g.second;
  // 始まる前は答えられない
  A.send({ t: 'ans', i: 0, k: 1, ok: true }); ok(await A.none('ans', 400), 'answer before the start is ignored');
  await sleep(g.start + 50);
  B.send({ t: 'ans', i: 0, k: 0, ok: true }); ok(await B.none('ans', 300), 'not your turn: ignored');
  await sleep(1000);   // A が1秒考えた
  const think = Date.now() - g.t0; A.send({ t: 'ans', i: 0, k: 2, ok: false });
  const a1 = await A.next('ans'), b1 = await B.next('ans');
  ok(a1.who === 'me' && b1.who === 'op' && b1.k === 2 && !a1.ok, 'wrong answer reaches both; the other sees the pick');
  ok(a1.turn === 'me' && b1.turn === 'op', 'after a mistake the same player goes on');
  ok(Math.abs(a1.left.me - (60000 - think - 2000)) < 400 && a1.left.op === 60000, `clock: 60s − think − 2s (got ${a1.left.me})`);
  ok(a1.left.me === b1.left.op, 'both see the same clock');
  A.send({ t: 'ans', i: 0, k: 1, ok: true }); ok(await A.none('ans', 300), 'stale question index ignored');
  const r1 = Date.now() + a1.pause; await sleep(a1.pause + 200);
  const th2 = Date.now() - r1; A.send({ t: 'pass', i: 1 }); const a2 = await A.next('pass'); await B.next('pass');
  ok(Math.abs(a2.left.me - (a1.left.me - th2 - 3000)) < 400, `pass costs 3s (got ${a2.left.me})`);
  await sleep(a2.pause + 100);
  A.send({ t: 'ans', i: 2, k: 0, ok: true }); const a3 = await A.next('ans'), b3 = await B.next('ans');
  ok(a3.turn === 'op' && b3.turn === 'me' && a3.score.me === 1 && b3.score.op === 1, 'right answer: score +1 and the turn passes');
  const r3 = Date.now() + a3.pause; await sleep(a3.pause + 300);
  const th4 = Date.now() - r3; B.send({ t: 'ans', i: 3, k: 3, ok: true }); const b4 = await B.next('ans');
  ok(b4.turn === 'op' && Math.abs(b4.left.me - (60000 - th4)) < 400, `B's clock only ran on B's turn (got ${b4.left.me})`);
  // スタンプ
  A.send({ t: 'emo', e: '🔥' }); const e1 = await B.next('emo'); ok(e1.e === '🔥', 'stamp relayed');
  A.send({ t: 'emo', e: '🔥' }); ok(await B.none('emo', 400), 'second stamp within 1 s dropped');
  await sleep(700); A.send({ t: 'emo', e: '💩' }); ok(await B.none('emo', 400), 'unknown stamp dropped');
  A.send({ t: 'emo', e: '👏' }); await B.next('emo');
  // やめる → 相手の勝ち
  A.send({ t: 'bye' }); const eb = await B.next('end'); ok(eb.win && eb.why === 'left', 'leaving mid-game: the other wins');
  g.h.ws.close(); g.j.ws.close();
});

await T('合言葉：まちがった番号・満員・データ違い', async () => {
  const n = cl({ as: 'join', code: '0000' }, 'x'); const e = await n.next('err'); ok(e.code === 'noroom', 'unknown code → noroom');
  const h = cl({ as: 'host' }, 'h'); const w = await h.next('wait');
  const v = cl({ as: 'join', code: w.code, dv: 'zzz' }, 'v'); const ev = await v.next('err'); ok(ev.code === 'version', 'different word data → version');
  const j = cl({ as: 'join', code: w.code }, 'j'); await j.next('found');
  const k = cl({ as: 'join', code: w.code }, 'k'); const ek = await k.next('err'); ok(ek.code === 'full', 'third player → full');
  h.send({ t: 'bye' }); await j.next('end'); h.ws.close(); j.ws.close();
  await sleep(300);
  const late = cl({ as: 'join', code: w.code }, 'late'); const el = await late.next('err'); ok(el.code === 'noroom' || el.code === 'full', `after both left the code is not joinable (${el.code})`);
});

await T('作った人が合言葉を送りに行っている間（通信が切れても部屋は残る）', async () => {
  const h = cl({ as: 'host' }, 'h'); const w = await h.next('wait'); h.ws.close(); await sleep(400);
  const j = cl({ as: 'join', code: w.code }, 'j'); const jw = await j.next('joined'); ok(jw.hostOff === true, 'friend can join while the host is away');
  ok(await j.none('found', 500), 'the game waits for the host');
  const h2 = cl({ as: 'back', room: w.room, tok: w.tok }, 'h2'); await h2.next('wait');
  const f1 = await h2.next('found'), f2 = await j.next('found'); ok(f1.seed === f2.seed, 'host back → the game starts');
  h2.send({ t: 'bye' }); await j.next('end'); h2.ws.close(); j.ws.close();
});

await T('マッチング（知らない人と）', async () => {
  const a = cl({ as: 'match', lv: '0' }, 'a'); await a.next('wait');
  const x = cl({ as: 'match', lv: '2' }, 'x'); await x.next('wait');
  ok(await a.none('match', 400), 'different level: no match');
  const b = cl({ as: 'match', lv: '0' }, 'b');
  const ma = await a.next('match'), mb = await b.next('match'); ok(ma.room === mb.room && /^m[0-9a-f]{24}$/.test(ma.room), 'same level: matched into one room');
  const pa = cl({ as: 'play', room: ma.room, lv: '0' }, 'pa'), pb = cl({ as: 'play', room: ma.room, lv: '0' }, 'pb');
  const fa = await pa.next('found'), fb = await pb.next('found'); ok(fa.seed === fb.seed && fa.first !== fb.first && fa.lv === 0, 'match room starts');
  const pc = cl({ as: 'play', room: ma.room, lv: '0' }, 'pc'); const ec = await pc.next('err'); ok(ec.code === 'full', 'nobody else can enter a match room');
  pa.send({ t: 'bye' }); await pb.next('end'); pa.ws.close(); pb.ws.close(); x.ws.close();
});

if (FAST) {
  await T('時間切れ（サーバーが判定）', async () => {
    const g = await pair(); const A = g.first, B = g.second;
    const ea = await A.next('end', 15000), eb = await B.next('end', 2000);
    ok(!ea.win && eb.win && ea.why === 'time' && ea.left.me === 0, 'whoever does nothing runs out and loses');
    // もう一度
    A.send({ t: 'again' }); await B.next('again'); B.send({ t: 'again' });
    const f1 = await A.next('found'), f2 = await B.next('found'); ok(f1.round === 2 && f1.seed === f2.seed, 'rematch in the same room');
    A.send({ t: 'bye' }); await B.next('end'); g.h.ws.close(); g.j.ws.close();
  });
  await T('まちがいで0秒になったら負け', async () => {
    const g = await pair(); const A = g.first, B = g.second; await sleep(g.start + 30);
    let i = 0, e = null;
    for (; i < 6; i++) { A.send({ t: 'ans', i, k: 0, ok: false }); const r = await A.next('ans'); if (r.left.me <= 0) break; await sleep(r.pause + 10); }
    e = await A.next('end'); const eb = await B.next('end'); ok(!e.win && eb.win && e.why === 'time', `penalty to 0 → loses (after ${i + 1} mistakes)`);
    g.h.ws.close(); g.j.ws.close();
  });
  await T('通信が切れた：つなぎ直せば続く／戻らなければ負け', async () => {
    const g = await pair(); const A = g.first, B = g.second, tokA = A === g.h ? g.toks.h : g.toks.j;
    await sleep(g.start + 30);
    A.ws.terminate(); const off = await B.next('off'); ok(!!off, 'the other is told the line dropped');
    const A2 = cl({ as: 'back', room: g.room, tok: tokA }, 'A2'); const sy = await A2.next('sync');
    ok(sy.phase === 'play' && sy.turn === 'me' && sy.left.me < 8000 && sy.seed, 'reconnect gets the whole state back');
    await B.next('back');
    A2.send({ t: 'ans', i: 0, k: 1, ok: true }); const r = await A2.next('ans'); ok(r.turn === 'op', 'and can keep playing');
    B.ws.terminate(); const e = await A2.next('end', 4000); ok(e.win && e.why === 'left', 'not back within the grace time → the other wins');
    const bad = cl({ as: 'back', room: g.room, tok: 'nope' }, 'bad'); const eb = await bad.next('err'); ok(eb.code === 'noroom', 'wrong token cannot take a seat');
    A2.ws.close(); g.h.ws.close(); g.j.ws.close();
  });
  await T('マッチしたのに相手が来ない → やり直し', async () => {
    const a = cl({ as: 'match', lv: '1' }, 'a'); await a.next('wait'); const b = cl({ as: 'match', lv: '1' }, 'b');
    const m = await a.next('match'); await b.next('match');
    const pa = cl({ as: 'play', room: m.room }, 'pa'); await pa.next('wait');
    // MATCH_WAIT は 15 秒なので FAST でも長い。ここでは届くことだけ確かめる
    const e = await pa.next('err', 17000); ok(e.code === 'nopeer', 'lonely match room tells the app to queue again');
  });
}
console.log(`\n${passes} ok, ${fails} failed`);
process.exit(fails ? 1 : 0);
