// v3.43.0: 入れた直後の案内ページ。Chrome の決まりで、ダウンロードはボタンを押したときにしか始められない
const $ = (id) => document.getElementById(id);
const show = (id) => { for (const s of ["intro", "loading", "done", "none"]) $(s).hidden = s !== id; };
const close = () => chrome.tabs.getCurrent((t) => (t ? chrome.tabs.remove(t.id) : window.close()));

async function download() {
  $("err").textContent = "";
  show("loading");
  try {
    const s = await LanguageModel.create({
      ...TR_OPTS,
      monitor(m) {
        m.addEventListener("downloadprogress", (e) => {
          const p = Math.round(e.loaded * 100);
          $("fill").style.width = p + "%"; $("pct").textContent = p + "%";
        });
      }
    });
    s.destroy();
    show("done");
  } catch (e) {
    show("intro");
    $("err").textContent = "ダウンロードできませんでした。通信と空き容量を確かめて、もう一度押してください（" + ((e && e.message) || e) + "）";
  }
}

$("go").addEventListener("click", download);
$("later").addEventListener("click", close);
for (const b of document.querySelectorAll(".close")) b.addEventListener("click", close);
trAvailability().then((a) => {
  if (a === "available") show("done");
  else if (a === "downloading") download(); // 別の画面で始めたものの続き
  else show(a === "downloadable" ? "intro" : "none");
});
