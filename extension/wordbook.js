let book = {};
const PF = { disney: "Disney+", netflix: "Netflix", youtube: "YouTube", prime: "Prime Video" }; // 保存したサービス（これまでの単語は Disney+）
const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function load() {
  chrome.storage.local.get({ wordbook: {} }, (r) => { book = r.wordbook || {}; draw(); });
}
chrome.storage.onChanged.addListener((ch, area) => {
  if (area === "local" && ch.wordbook) { book = ch.wordbook.newValue || {}; draw(); }
});

function entries() {
  const q = $("q").value.trim().toLowerCase();
  let list = Object.entries(book).map(([key, v]) => ({ key, ...v }));
  if (q) {
    list = list.filter((v) =>
      [v.word, v.base, v.ja, v.sentence, v.sentenceJa, v.title, ...(v.terms || []).flatMap((t) => t.terms)]
        .join(" ").toLowerCase().includes(q));
  }
  const sort = $("sort").value;
  if (sort === "new") list.sort((a, b) => b.savedAt - a.savedAt);
  else if (sort === "old") list.sort((a, b) => a.savedAt - b.savedAt);
  else list.sort((a, b) => (a.base || a.word).localeCompare(b.base || b.word));
  return list;
}

function sentenceHtml(v) {
  const s = v.sentence || "";
  const w = v.word || "";
  let i = typeof v.offset === "number" && s.substr(v.offset, w.length) === w ? v.offset : s.indexOf(w);
  if (i < 0) return esc(s);
  return esc(s.slice(0, i)) + `<span class="hl">${esc(s.slice(i, i + w.length))}</span>` + esc(s.slice(i + w.length));
}

const fmtDate = (t) => {
  const d = new Date(t);
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
};

function draw() {
  const all = Object.keys(book).length;
  const list = entries();
  $("count").textContent = $("q").value ? `${list.length} / ${all} 語` : `${all} 語`;
  if (!all) {
    $("list").innerHTML = `<div class="empty">まだ単語がありません。<br>ディズニープラスの字幕で、気になる英単語をクリックすると保存されます。</div>`;
    return;
  }
  if (!list.length) { $("list").innerHTML = `<div class="empty">見つかりませんでした</div>`; return; }
  $("list").innerHTML = list.map((v) => `
    <div class="card" data-key="${esc(v.key)}">
      <div class="top">
        <span class="w">${esc(v.word)}</span>
        ${v.phonetic ? `<span class="ph">${esc(v.phonetic)}</span>` : ""}
        ${v.base && v.base.toLowerCase() !== (v.word || "").toLowerCase() ? `<span class="base">原形: ${esc(v.base)}</span>` : ""}
        <span class="actions">
          <button class="spk" title="発音"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9zM16.5 8.5a5 5 0 0 1 0 7"/></svg></button>
          <button class="del" title="単語帳から削除">削除</button>
        </span>
      </div>
      ${v.ja ? `<div class="ja">${esc(v.ja)}</div>` : ""}
      ${(v.terms || []).map((t) => `<div class="terms"><span class="tag">${esc(t.pos)}</span>${esc(t.terms.join("、"))}</div>`).join("")}
      ${v.sentence ? `<div class="ctx"><div class="en">${sentenceHtml(v)}</div>${v.sentenceJa ? `<div class="sja">${esc(v.sentenceJa)}</div>` : ""}</div>` : ""}
      <div class="meta"><span class="pf ${esc(v.platform || "disney")}">${esc(PF[v.platform || "disney"] || v.platform)}</span>${v.title ? esc(v.title) + "　・　" : ""}${fmtDate(v.savedAt)}</div>
    </div>`).join("");
}

$("list").addEventListener("click", (e) => {
  const card = e.target.closest(".card");
  if (!card) return;
  const key = card.dataset.key;
  const v = book[key];
  if (!v) return;
  if (e.target.closest(".spk")) {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(v.base || v.word);
    u.lang = "en-US";
    speechSynthesis.speak(u);
  } else if (e.target.closest(".del")) {
    if (!confirm(`「${v.word}」を単語帳から削除しますか？`)) return;
    delete book[key];
    chrome.storage.local.set({ wordbook: book });
  }
});

$("q").addEventListener("input", draw);
$("sort").addEventListener("change", draw);

$("csv").addEventListener("click", () => {
  const rows = [["単語", "原形", "意味", "品詞別の訳", "字幕の文", "文の訳", "作品", "サービス", "保存日"]];
  for (const v of entries()) {
    rows.push([
      v.word, v.base, v.ja,
      (v.terms || []).map((t) => `${t.pos}: ${t.terms.join("、")}`).join(" / "),
      v.sentence, v.sentenceJa, v.title, PF[v.platform || "disney"] || v.platform, fmtDate(v.savedAt)
    ]);
  }
  const csv = rows.map((r) => r.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\r\n");
  const blob = new Blob(["﻿" + csv], { type: "text/csv" }); // Excelで文字化けしないようBOM付き
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `単語帳_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

load();
