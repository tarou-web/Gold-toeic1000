// ai.js — 「AIに聞く」の窓口（v3.12.0。background.js から importScripts で読む）
//
// 呼ぶ側（background.js）は SubdictAI.ask / suggest / status / checkKey だけを使う。
// いまは Gemini を拡張機能から直接呼ぶ（Google AI Studio のプロジェクト「Meemory Subtitle AI」・無料枠・支払い設定なし）。
// 将来キーを Workers に移して「サブスクの人だけ」にするときや、Claude に替えるときは、
// PROVIDERS に { stream, json, check } を足して、AI_PROVIDER を切り替えるだけにしてある。
//
// お金が絶対にかからないようにするしくみ
//  1. プロジェクトに支払い設定（請求先アカウント）が無いので、Google 側で上限を超えると 429 で止まるだけ（請求は起きない）
//  2. 有料になりうる機能（Google 検索のグラウンディング・画像・音声など）は使わない。答えの長さにも上限
//  3. 拡張機能の中にも 1 日の上限と 1 分の上限を持つ（Google の上限より先に止まる）
//  4. 429 が返ったら、回復する時刻まで呼ばない（1 日の上限 → 太平洋時間の 0 時、1 分の上限 → 約 1 分）

// v3.18.0: Claude（Haiku）も使えるようにした。ポップアップか AI の窓の「Gemini / Haiku」で切り替える（storage.local の aiProvider）。
//  Claude は前払いのクレジット（Claude Console）から引かれる。自動リロードをオフにしておけば、使い切ると 400（残高不足）で止まるだけ。
//  Claude のキーは storage.local の aiKeyClaude（Gemini の aiKey とは別）。

const SubdictAI = (() => {
  const CLAUDE_MODEL = "claude-haiku-5-5";       // Claude のときの答えと候補（両方 Haiku）
  const DEFAULT_MODEL = "gemini-3.6-flash";      // 答え
  const SUGGEST_MODEL = "gemini-3.5-flash-lite"; // 「このシーンで聞きたそうなこと」（回数の枠をモデルごとに分けるため、軽いモデル）
  const DAY_CAP_DEFAULT = 100; // 拡張機能の中の 1 日の上限（太平洋時間の 0 時に 0 に戻る）
  const MIN_CAP = 8;           // 拡張機能の中の 1 分の上限
  const MAX_OUT = 1200;        // 答えの長さの上限（トークン）

  // ---------- 時刻（太平洋時間） ----------
  const PT = "America/Los_Angeles";
  const ptDate = (t) => new Intl.DateTimeFormat("en-CA", { timeZone: PT, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(t));
  const ptHour = (t) => Number(new Intl.DateTimeFormat("en-US", { timeZone: PT, hour: "2-digit", hourCycle: "h23" }).format(new Date(t)));
  // 次の太平洋時間 0 時（日本時間の 17:00、夏時間のあいだは 16:00）
  function nextPtMidnight(now = Date.now()) {
    const [y, m, d] = ptDate(now).split("-").map(Number);
    for (const off of [8, 7]) { const t = Date.UTC(y, m - 1, d + 1, off, 0, 0); if (ptHour(t) === 0) return t; }
    return now + 24 * 3600e3;
  }

  // ---------- 保存しているもの（chrome.storage.local） ----------
  // aiKey: キー / aiModel: 答えのモデル / aiDayCap: 1日の上限
  // aiUse: { day: "YYYY-MM-DD"（太平洋時間）, n } / aiCap: { [model]: { until, at, kind: "day"|"minute"|"local" } }
  async function conf() {
    const s = await chrome.storage.local.get({ aiKey: "", aiKeyClaude: "", aiProvider: "gemini", aiModel: DEFAULT_MODEL, aiDayCap: DAY_CAP_DEFAULT, aiUse: null, aiCap: {} });
    const today = ptDate(Date.now());
    if (!s.aiUse || s.aiUse.day !== today) s.aiUse = { day: today, n: 0 };
    const now = Date.now(), cap = {};
    for (const [k, v] of Object.entries(s.aiCap || {})) if (v && v.until > now) cap[k] = v;
    s.aiCap = cap;
    if (s.aiProvider !== "claude") s.aiProvider = "gemini";
    // いま使う AI（答えのモデル・候補のモデル・キー）
    s.use = s.aiProvider === "claude"
      ? { provider: "claude", label: "Claude Haiku", model: CLAUDE_MODEL, suggest: CLAUDE_MODEL, key: s.aiKeyClaude }
      : { provider: "gemini", label: "Gemini", model: s.aiModel || DEFAULT_MODEL, suggest: SUGGEST_MODEL, key: s.aiKey };
    return s;
  }
  let recent = []; // この 1 分に呼んだ時刻（background が眠ると消えるが、そのときは 1 分以上たっている）

  async function setCap(model, kind, until) {
    const s = await conf();
    s.aiCap[model] = { kind, until, at: Date.now() };
    await chrome.storage.local.set({ aiCap: s.aiCap });
    return s.aiCap[model];
  }

  // 呼ぶ前の確認。だめなら { cap } か { error } を返す。良ければ回数を数える
  async function gate(model) {
    const s = await conf();
    if (!s.use.key) return { error: "nokey" };
    if (s.aiCap[model]) return { cap: s.aiCap[model] };
    const cap = Math.max(1, Number(s.aiDayCap) || DAY_CAP_DEFAULT);
    if (s.aiUse.n >= cap) return { cap: await setCap(model, "local", nextPtMidnight()) };
    const now = Date.now();
    recent = recent.filter((t) => now - t < 60e3);
    if (recent.length >= MIN_CAP) return { cap: await setCap(model, "minute", recent[0] + 60e3 + 500) };
    recent.push(now);
    s.aiUse.n++;
    await chrome.storage.local.set({ aiUse: s.aiUse });
    return { key: s.use.key, provider: s.use.provider };
  }

  // ---------- Gemini ----------
  const G_BASE = "https://generativelanguage.googleapis.com/v1beta/models/";
  const noThinking = new Set(); // thinkingConfig を受け付けなかったモデル

  // 429 の中身から、いつまで止めるかを決める
  function capFrom429(body) {
    const det = (body && body.error && body.error.details) || [];
    let perDay = false, delay = 0;
    for (const d of det) {
      const t = d["@type"] || "";
      if (/QuotaFailure/.test(t)) for (const v of d.violations || []) if (/PerDay|per_day|Daily/i.test((v.quotaId || "") + " " + (v.quotaMetric || ""))) perDay = true;
      if (/RetryInfo/.test(t) && d.retryDelay) delay = parseFloat(d.retryDelay) || 0;
    }
    const msg = (body && body.error && body.error.message) || "";
    if (!det.length && /per day|daily/i.test(msg)) perDay = true;
    if (perDay) return { kind: "day", until: nextPtMidnight() };
    return { kind: "minute", until: Date.now() + Math.max(15, Math.min(120, delay || 60)) * 1000 };
  }

  async function gFetch(model, key, body, stream, signal) {
    const url = G_BASE + encodeURIComponent(model) + (stream ? ":streamGenerateContent?alt=sse" : ":generateContent");
    const send = (b) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key }, body: JSON.stringify(b), signal });
    let b = noThinking.has(model) ? { ...body, generationConfig: { ...body.generationConfig, thinkingConfig: undefined } } : body;
    let r = await send(b);
    if (r.status === 400 && b.generationConfig && b.generationConfig.thinkingConfig) {
      const t = await r.clone().text();
      if (/thinking/i.test(t)) { noThinking.add(model); b = { ...body, generationConfig: { ...body.generationConfig, thinkingConfig: undefined } }; r = await send(b); }
    }
    if (r.ok) return r;
    let j = null; try { j = await r.json(); } catch {}
    if (r.status === 429) { const c = capFrom429(j); const e = new Error("cap"); e.cap = await setCap(model, c.kind, c.until); throw e; }
    const m = (j && j.error && j.error.message) || ("HTTP " + r.status);
    const e = new Error(
      /API key not valid|API_KEY_INVALID/i.test(m) ? "キーが正しくありません。ポップアップでキーを確かめてください" :
      r.status === 404 ? "モデル「" + model + "」が見つかりません。ポップアップでモデルを変えてください" :
      r.status === 403 ? "このキーでは使えません（" + m + "）" :
      r.status >= 500 ? "Gemini が混み合っています。少しあとでもう一度" : m);
    throw e;
  }
  const textOf = (j) => {
    const c = j && j.candidates && j.candidates[0];
    return ((c && c.content && c.content.parts) || []).filter((p) => !p.thought && typeof p.text === "string").map((p) => p.text).join("");
  };
  const gemini = {
    // onText(差分) を呼びながら、全文を返す
    async stream({ model, key, system, contents, signal, onText }) {
      const r = await gFetch(model, key, {
        systemInstruction: { parts: [{ text: system }] },
        contents,
        generationConfig: { maxOutputTokens: MAX_OUT, temperature: 0.6, thinkingConfig: { thinkingLevel: "low" } }
      }, true, signal);
      const rd = r.body.getReader(), dec = new TextDecoder();
      let buf = "", all = "", blocked = "";
      for (;;) {
        const { value, done } = await rd.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if (!line.startsWith("data:")) continue;
          let j; try { j = JSON.parse(line.slice(5)); } catch { continue; }
          if (j.promptFeedback && j.promptFeedback.blockReason) blocked = j.promptFeedback.blockReason;
          const t = textOf(j);
          if (t) { all += t; onText(t); }
        }
      }
      if (!all && blocked) throw new Error("この質問には答えられませんでした（" + blocked + "）");
      return all;
    },
    async json({ model, key, system, prompt, schema }) {
      const r = await gFetch(model, key, {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: 400, temperature: 0.9, responseMimeType: "application/json", responseSchema: schema, thinkingConfig: { thinkingLevel: "minimal" } }
      }, false);
      const t = textOf(await r.json());
      try { return JSON.parse(t); } catch { throw new Error("候補を読み取れませんでした"); }
    },
    // キーを確かめる（モデルの情報を読むだけ。答えを作らないので回数は使わない）
    async check({ model, key }) {
      const r = await fetch(G_BASE + encodeURIComponent(model), { headers: { "x-goog-api-key": key } });
      if (r.ok) return true;
      let m = "HTTP " + r.status; try { m = (await r.json()).error.message || m; } catch {}
      throw new Error(/API key not valid|API_KEY_INVALID/i.test(m) ? "キーが正しくありません" : r.status === 404 ? "モデル「" + model + "」が見つかりません" : m);
    }
  };
  // ---------- Claude（Messages API） ----------
  const C_BASE = "https://api.anthropic.com/v1/";
  const cHeaders = (key) => ({
    "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01",
    "anthropic-dangerous-direct-browser-access": "true" // 拡張機能（ブラウザ）から直接呼ぶための印
  });
  // Gemini の形（role: user/model, parts）の会話を、Claude の形（user/assistant が交互・最初は user）に直す
  function cMessages(contents) {
    const out = [];
    for (const c of contents) {
      const role = c.role === "model" ? "assistant" : "user";
      const text = (c.parts || []).map((p) => p.text || "").join("");
      if (!text) continue;
      if (out.length && out[out.length - 1].role === role) out[out.length - 1].content += "\n\n" + text;
      else out.push({ role, content: text });
    }
    while (out.length && out[0].role !== "user") out.shift();
    return out;
  }
  async function cFetch(path, key, body, signal) {
    const r = await fetch(C_BASE + path, { method: "POST", headers: cHeaders(key), body: JSON.stringify(body), signal });
    if (r.ok) return r;
    let j = null; try { j = await r.json(); } catch {}
    const m = (j && j.error && j.error.message) || ("HTTP " + r.status);
    if (r.status === 429) { // 1分あたりの上限：言われた秒数（なければ1分）休む
      const ra = parseFloat(r.headers.get("retry-after") || "") || 60;
      const e = new Error("cap"); e.cap = await setCap(body.model, "minute", Date.now() + Math.max(15, Math.min(120, ra)) * 1000); throw e;
    }
    throw new Error(
      r.status === 401 ? "Claude のキーが正しくありません。ポップアップでキーを確かめてください" :
      /credit balance|billing/i.test(m) ? "Claude の残高がありません（入れた分を使い切りました）。これ以上お金はかかりません。Gemini に切り替えると続けて聞けます" :
      r.status === 404 ? "モデル「" + body.model + "」が見つかりません" :
      r.status === 529 || r.status >= 500 ? "Claude が混み合っています。少しあとでもう一度" : m);
  }
  let noEffort = false;  // effort を受け付けなかったら、次からは付けない
  const C_MAX_OUT = 4000; // Claude の答えの上限（考えるぶんを含む）。答えの長さは指示（150〜350字）で抑える
  const C_MAX_OUT_DEEP = 8000; // v3.23.1: 考える量を medium にしたときの上限
  let noJsonFmt = false; // structured outputs を受け付けなかったら、次からは付けない
  // 候補の答えを読む：JSON（配列・{questions}）→ だめなら 1 行ずつ（番号・記号・かぎかっこを取る）
  function parseList(t) {
    const tryJ = (x) => { try { const v = JSON.parse(x); return Array.isArray(v) ? v : v && Array.isArray(v.questions) ? v.questions : null; } catch { return null; } };
    const clean = t.replace(/^```(?:json)?\s*|```\s*$/g, "").trim();
    let v = tryJ(clean);
    if (!v) { const o = clean.match(/\{[\s\S]*\}/); if (o) v = tryJ(o[0]); }
    if (!v) { const a = clean.match(/\[[\s\S]*\]/); if (a) v = tryJ(a[0]); }
    if (!v) v = clean.split(/\n+/).map((x) => x.replace(/^\s*(?:[-*・•]|\d+[.)．、]|Q\d*[:：.]?)\s*/, "").replace(/^["「『](.*)["」』],?$/, "$1").trim())
      .filter((x) => x && x.length <= 60 && /[ぁ-んァ-ヶ一-龠]/.test(x) && !/[:：]$/.test(x) && !/^[{\[\]}]/.test(x));
    if (!v || !v.length) throw new Error("候補を読み取れませんでした");
    return v;
  }
  // Haiku 5.5 は temperature を受け付けない（「deprecated」で 400 になる）ので送らない
  const claude = {
    async stream({ model, key, system, contents, signal, onText, effort = "low" }) {
      // Haiku 5.5 は答える前に考える（thinking）ぶんも max_tokens に入る。考えすぎて答えが途中で切れないよう、
      // 考える量を少なめ（effort: low）にして、上限も多めにする。effort を受け付けなければ付けずに聞き直す
      // v3.23.1: 前の作品などを思い出す必要がある質問では、考える量を medium にして、上限も増やす（ask の needRecall）
      const base = { model, system, messages: cMessages(contents), max_tokens: effort === "low" ? C_MAX_OUT : C_MAX_OUT_DEEP, stream: true };
      let r;
      if (noEffort) r = await cFetch("messages", key, base, signal);
      else {
        try { r = await cFetch("messages", key, { ...base, output_config: { effort } }, signal); }
        catch (e) { if (e.cap || signal.aborted || !/effort|output_config|Extra inputs/i.test(String(e.message))) throw e; noEffort = true; r = await cFetch("messages", key, base, signal); }
      }
      const rd = r.body.getReader(), dec = new TextDecoder();
      let buf = "", all = "", err = "", stop = "";
      for (;;) {
        const { value, done } = await rd.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if (!line.startsWith("data:")) continue;
          let j; try { j = JSON.parse(line.slice(5)); } catch { continue; }
          if (j.type === "content_block_delta" && j.delta && j.delta.type === "text_delta" && j.delta.text) { all += j.delta.text; onText(j.delta.text); }
          else if (j.type === "message_delta" && j.delta && j.delta.stop_reason) stop = j.delta.stop_reason;
          else if (j.type === "error") err = (j.error && j.error.type === "overloaded_error") ? "Claude が混み合っています。少しあとでもう一度" : ((j.error && j.error.message) || "エラー");
        }
      }
      if (!all && err) throw new Error(err);
      if (stop === "max_tokens") {
        if (!all) throw new Error("考えるのに時間を使いすぎて、答えを書けませんでした。もう一度聞いてください");
        const note = "\n\n（長くなったので、ここで切れました）";
        all += note; onText(note);
      }
      return all;
    },
    async json({ model, key, system, prompt }) {
      const base = {
        model, max_tokens: 2000, // 考える時間（thinking）に使われても足りるように多めに
        system: system + "\n答えは JSON（{\"questions\":[\"質問1\",\"質問2\"]}）だけを書く。前後に説明や ``` を付けない。",
        messages: [{ role: "user", content: prompt }]
      };
      // 返す形を仕組みで指定する（structured outputs）。受け付けられなければ、指定なしで聞き直す
      const fmt = { output_config: { ...(noEffort ? {} : { effort: "low" }), format: { type: "json_schema", schema: {
        type: "object", properties: { questions: { type: "array", items: { type: "string" } } }, required: ["questions"], additionalProperties: false } } } };
      let r;
      if (noJsonFmt) r = await cFetch("messages", key, base);
      else {
        try { r = await cFetch("messages", key, { ...base, ...fmt }); }
        catch (e) { if (e.cap || !/output_config|json_schema|format|Extra inputs/i.test(String(e.message))) throw e; noJsonFmt = true; r = await cFetch("messages", key, base); }
      }
      const j = await r.json();
      const t = ((j && j.content) || []).filter((c) => c.type === "text").map((c) => c.text).join("").trim();
      try { return parseList(t); }
      catch (e) { // 読めなかったときは、どんな答えだったかを出す（原因を調べるため）
        const kinds = ((j && j.content) || []).map((c) => c.type).join(",") || "なし";
        throw new Error(`候補を読み取れませんでした（終わり方: ${j && j.stop_reason}・中身: ${kinds}・先頭: 「${t.slice(0, 60)}」）`);
      }
    },
    // キーを確かめる（モデルの情報を読むだけ。答えを作らないのでお金はかからない）
    async check({ model, key }) {
      const r = await fetch(C_BASE + "models/" + encodeURIComponent(model), { headers: cHeaders(key) });
      if (r.ok) return true;
      let m = "HTTP " + r.status; try { m = (await r.json()).error.message || m; } catch {}
      throw new Error(r.status === 401 ? "キーが正しくありません" : r.status === 404 ? "モデル「" + model + "」が見つかりません" : m);
    }
  };

  const PROVIDERS = { gemini, claude };
  const P = (name) => PROVIDERS[name] || gemini;

  // ---------- 質問の組み立て ----------
  function sceneText(ctx) {
    const lines = (ctx.lines || []).map((l) => `[${l.at}] ${l.text}`).join("\n");
    return `作品：${ctx.title || "（不明）"}${ctx.ep ? "　" + ctx.ep : ""}\n` +
      `サービス：${ctx.service || "Disney+"}\n再生位置：${ctx.time || "不明"}\n` +
      `いま画面に出ている字幕：${ctx.now || "（なし）"}\n` +
      `直前の英語字幕（古い順。[分:秒] は再生位置）：\n${lines || "（取れませんでした）"}`;
  }
  const spoilRule = (spoil) => spoil
    ? "ネタバレあり：この先の展開や続編のことも書いてよい。"
    : "ネタバレなし：書いてはいけないのは「この作品で、いまの再生位置より後に起きる出来事・明かされる事実」と「続編で分かること」だけ（ほのめかしもしない）。" +
      "前の作品の出来事・設定、ここまでに見た内容、登場人物や世界のもともとの設定は、ネタバレではないので遠慮なく使って答える。" +
      "セリフの中の「5年後」「未来」などの言葉は、作品の中の時間の話であって、いまの再生位置より先の話とは限らないので、それだけを理由に答えを避けない。" +
      "どうしても、この先にならないと分からない部分だけを「そこはこの先で分かります」と一言で伝え、分かる部分はきちんと答える。";

  function askSystem(ctx, spoil) {
    return `あなたは、動画配信サービスで映画やドラマを英語字幕で見ている日本人の英語学習者の、物知りでやさしい相棒です。一時停止して聞いてきた質問に答えます。

# いまのシーン
${sceneText(ctx)}

# 答え方
- まず質問にまっすぐ答える（最初の 1〜2 文で答えの中心を言う）。そのあとに理由や背景を足す。
- 字幕だけでなく、この作品・前の作品・登場人物について自分が知っていることを使って答える（むしろ使う）。前の作品の出来事やシーンは、覚えている範囲で具体的に答える（誰が・何を・なぜ・その結果どうなったか）。
- 細かいところに自信がないときは「たしか」「〜だったはずです」と添えて答える。自信がないことを理由に、答えそのものを引っ込めない。
- 相手が前の作品の出来事を挙げて確かめてきたときは、合っているか・違うかをはっきり言い、知っていることを足す。
- 日本語で、短く分かりやすく（だいたい 150〜350 字）。段落は 1〜3 つ。見出しや箇条書きの記号は使わない。
- 人の名前・作品名・大事な英語の表現は **太字** にする（** で囲む）。英語のセリフの意味を聞かれたときだけ、言い回しのポイントを 1 つ添える（聞かれていないときは英語の解説を足さない）。
- ${spoilRule(spoil)}
- 字幕だけでは決まらないこと（いま誰が話しているか など）は「たぶん」と書く。まったく覚えのないことだけは、作らずに「覚えていません」と言う（作り話はしない）。
- 答えの最後に、本文とは別の行で、次の 2 行を必ずつける：
[[作品]] 答えの元にした作品名（公開年）を「|」で区切って最大 3 つ（このエピソードの中の話だけなら、この作品名とシーズン・話数）
[[続けて]] この答えのあとに聞きたくなりそうな短い質問（25 字以内）を「|」で区切って 2 つ`;
  }

  // ---------- 外から使うもの ----------
  async function status() {
    const s = await conf();
    return { provider: s.use.provider, label: s.use.label, hasKey: !!s.use.key, hasGemini: !!s.aiKey, hasClaude: !!s.aiKeyClaude,
      model: s.use.model, suggestModel: s.use.suggest, used: s.aiUse.n, dayCap: Number(s.aiDayCap) || DAY_CAP_DEFAULT, cap: s.aiCap, resetAt: nextPtMidnight() };
  }

  // 質問して、少しずつ返す。cb: { onText, onDone, onError }
  async function ask({ ctx, history, q, spoil }, signal, cb) {
    const s = await conf();
    const model = s.use.model;
    const g = await gate(model);
    if (g.error) return cb.onError({ code: g.error });
    if (g.cap) return cb.onError({ cap: g.cap });
    const contents = [];
    for (const h of (history || []).slice(-8)) contents.push({ role: h.role === "user" ? "user" : "model", parts: [{ text: String(h.text).slice(0, 2000) }] });
    contents.push({ role: "user", parts: [{ text: String(q).slice(0, 1000) }] });
    try {
      // v3.23.1: 前の作品・これまでの出来事・理由などを思い出す必要がありそうな質問は、Claude に少し多めに考えさせる（Gemini は使わない値）
      //   確かめる言い方（らしい・だっけ・よね）と、直前2つの質問も見る（同じ話題で続けて聞くことが多いため）
      const recallRe = /前の作品|前作|以前|過去|これまで|昔|もともと|元々|映画|シリーズ|シーズン|第\d+話|『|「.+」で|なんで|なぜ|どうして|理由|誰|何があった|覚えて|らしい|だっけ|よね|でしょ/;
      const recentQs = (history || []).filter((h) => h.role === "user").slice(-2).map((h) => String(h.text));
      const needRecall = [String(q), ...recentQs].some((t) => recallRe.test(t));
      const all = await P(g.provider).stream({ model, key: g.key, system: askSystem(ctx, spoil), contents, signal, onText: cb.onText, effort: needRecall ? "medium" : "low" });
      cb.onDone(all);
    } catch (e) {
      if (signal.aborted) return;
      if (e.cap) return cb.onError({ cap: e.cap });
      cb.onError({ msg: String(e && e.message || e) });
    }
  }

  async function suggest({ ctx, spoil, exclude }) {
    const sm = (await conf()).use.suggest;
    const g = await gate(sm);
    if (g.error) return { code: g.error };
    if (g.cap) return { cap: g.cap };
    try {
      const out = await P(g.provider).json({
        model: sm, key: g.key,
        system: "あなたは、映画やドラマを英語字幕で見ている日本人の英語学習者が、一時停止したときに AI に聞きたくなりそうな質問を考えます。" + spoilRule(spoil),
        prompt: sceneText(ctx) + "\n\nこのシーンを見ていて聞きたくなりそうな質問を、日本語で 4 つ。" +
          "それぞれ 30 字以内。字幕に出た言葉・人・出来事に具体的に触れる。英語の表現の質問を 1 つ入れる。答えにネタバレが要る質問は出さない。" +
          (exclude && exclude.length ? "\nこれまでに出した、次の質問とは別のものにする：\n" + exclude.slice(-12).map((x) => "- " + x).join("\n") : ""),
        schema: { type: "ARRAY", items: { type: "STRING" } }
      });
      const list = (Array.isArray(out) ? out : []).map((x) => String(x).trim()).filter(Boolean).slice(0, 4);
      if (!list.length) return { msg: "候補を作れませんでした" };
      return { list };
    } catch (e) {
      if (e.cap) return { cap: e.cap };
      return { msg: String(e && e.message || e) };
    }
  }

  async function checkKey(key, model, provider) {
    if (provider === "claude") await claude.check({ key, model: CLAUDE_MODEL });
    else await gemini.check({ key, model: model || DEFAULT_MODEL });
    return true;
  }

  return { status, ask, suggest, checkKey, nextPtMidnight, DEFAULT_MODEL, SUGGEST_MODEL, CLAUDE_MODEL, DAY_CAP_DEFAULT };
})();
