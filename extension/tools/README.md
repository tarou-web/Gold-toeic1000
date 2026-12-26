# 再現テスト（白くするタイミングを、記録を再生して調べる）

拡張機能の動作には使わない（Chrome は読み込むが何もしない）。作業用。

1. 記録を用意する：ポップアップ「🎞 再現用の記録をコピー」の中身を `replay.txt` に保存、または「📦 学習用の記録をファイルに保存」の JSON（v3.15.0 以降。各字幕に答え `ref` と、フレームごとの点数 `pp` が入っている）
2. `python3 gen.py ../content.js sim_core.js`（content.js の analyze・planReveal〜paceReveal と SYNC_ 定数を取り出す）
3. `RECS=記録.json node -e 'global.self=global; require("../timing-model.js"); const {evaluate}=require("./sim.js"); console.log(evaluate({}))'`
   - 記録が複数なら `RECS=a.json,b.json`
   - `evaluate(P, { part: 0 })` で偶数番目の字幕だけ（調べる用と確かめる用に分けて、当てはめすぎを防ぐ）

再生の正しさ：v3.13.2 の記録（151字幕・506語）で、再生した白くなる時刻と実際の時刻の差は真ん中 0.017秒、0.05秒以内が90%。成績も同じ（±0.15秒以内 43%）。

## 判定器（timing-model.js）を作り直す（v3.19.0 の手順）
1. `python3 gen.py ../content.js sim_core.js`（学習用のデータを取り出すしかけ FEAT も自動で入る。FEAT は、判定器が調べる次の1語について content.js の mlFeat と同じ23個の値を渡す。正解は「その時刻に、答え ref の話し始めをもう過ぎているか」）
2. 学習用のデータを2通り書き出す（1列目は作品名）
   - `CTH=1.01 OUT=f101.csv RECS=学習用の記録.json node collect.js`（判定器では白くしない動き方。データが途中で切れない）
   - `CTH=0.7 OUT=f070.csv RECS=学習用の記録.json node collect.js`（今の判定器・しきい値0.7の動き方。本番に近い）
   - 片方だけだと悪い（0.7だけ：判定器が先に出した単語の続きが抜けて偏る。1.01だけ：本番の動き方とずれる）。合わせると一番よかった
   - `MODEL=xxx.json` で、別のモデルの動き方のもとで書き出せる（試したが、よくならなかった）
3. `FEATS=f101.csv,f070.csv OUTP=gbm_ python3 train.py`（GradientBoosting・120本・深さ3。`python3 train.py 200 4` で本数と深さを変えられる。作品を1つずつ抜いて学習 → gbm_wo_EG/WV/SM.json、全部で学習 → gbm_all.json）
   - 作品の分け方は train.py・cross.js の grp（EG＝アベンジャーズ、WV＝ワンダヴィジョン、SM＝スパイダーマン、T1/T2/T3＝TEN VAD 入りのワンダヴィジョン、FW＝ファルコン v3.22、F2＝ファルコン v3.23 以降（collect.js で #F2）、LK＝ロキ）。新しい作品が増えたら両方に足す
   - 2026-12-17 の例：`FEATS=f101.csv,f070.csv NFEAT=28 FOLDS=LK,F2,FW,T3 OUTP=L_ python3 train.py` → `PFX=L_wo_ WORKS=LK node cross.js`
4. 作品をまたいだ再生：`RECS=学習用の記録.json PFX=gbm_wo_ FIRST=0.05 THS=0.65,0.7,0.75 node cross.js`（各作品を、その作品を抜いたモデルで再生。`PFX=old` で今の timing-model.js。`WORKS=WV` で作品をしぼる）
5. よければ gbm_all.json を timing-model.js の M に入れ、`RECS=学習用の記録.json THS=0.6,0.7,0.8 node final.js`（timing-model.js と content.js そのものを読んで再生）で確かめる。しきい値は content.js の SYNC_ML_TH、文の始めの上乗せは SYNC_ML_FIRST
   - `node nomodel.js`：判定器なしの成績（くらべる用）

## TEN VAD の手がかり（v3.22.0〜）
- 判定器の手がかりは28個（23個＋TEN VAD の5つ：t_has t_cur t_max t_min t_rise）。記録に TEN VAD がない字幕は [0, -1, -1, -1, -1]
- 学習・確かめ：`FEATS=f101.csv,f070.csv NFEAT=28 FOLDS=EG,WV,SM,T1,T2 OUTP=B_ python3 train.py`（NFEAT=23 にすると前と同じ手がかりだけ）。`PFX=B_wo_ WORKS=T1,T2 node cross.js`
- 再生での TEN VAD の遅れ：記録の `tvLag`（v3.22.0 から）があればそれ＋5ミリ秒、なければ 0.08秒。`TV_LAT=0` などで決め打ち
- `python3 tenonly.py`：TEN VAD 入りの記録（#T1・#T2）だけで、23個と28個の見分ける力をくらべる

## 1本見るごとの流れ（v3.26.0〜）：その作品から直して、どの作品でも良くする
目的は「見た作品だけが合う」ではなく「まだ見ていない作品でも合う」こと。採用するのは、作品を1つ抜いて学習・その作品で再生したときに、**どの作品でも悪くならず、平均が上がる**直しだけ。
1. 記録：ポップアップ「📦 学習用の記録をファイルに保存」（v3.26.0 から最大5000字幕＝約3本。送ったら「消す」）。~/Downloads の subtitle-train-*.json
2. 原因別の分析：`python3 gen.py ../content.js sim_core.js` のあと、1ファイルずつ `RECS=記録.json JSON=rows_xxx.json QUIET=1 node report.js`、まとめて `ROWS=rows_a.json,rows_b.json node report.js`（記録どうしの重なりは1つにする）
   - 作品ごとの ok・早い・遅い、決まり（by）ごとの早い・遅い、声の大きさ・背景の音・話す速さ・前の単語からの間・モデルが見つけるまでの時間・文の始め・2人のせりふ ごとの成績
   - `python3 lat.py 記録.json`：モデルの遅れ（結果が届く遅れ・結果の間隔・単語の後ろに要った音）
3. 設定を変えたときの作品ごとの成績：`RECS=1ファイル SETS='いま={};0.65={"SYNC_ML_TH":{"normal":0.65}}' node grid.js > g_xxx.json` を記録ごとに → `python3 agg.py g_*.json`
4. 判定器の作り直し：collect.js（CTH=1.01 と 0.7）→ train.py（NFEAT=32、FOLDS に作品）→ `PFXS=新_wo_,前_wo_ THS=0.6,0.65,0.7 WORKS=… node cross2.js`（作品を抜いた再生。同じ「早い」でくらべる）
   - 1回の実行は3分以内に（Mac の作業場所の上限）。report.js・grid.js は1ファイルずつ、train.py は時間がかかるので Claude の作業場所（scikit-learn）で動かした

### 2026-12-19 の分析（7本・約4万4千語、今の決まり・しきい値0.7）
- どの作品でも「遅い」（30〜42%）が「早い」（5〜10%）よりずっと多い。ロキだけの問題ではなかった（ロキ ok 57.2%、ワンダヴィジョン 58.7%、エンドゲーム 53.6%）
- 遅れのいちばんの原因は、モデルが単語を確かめるのに後ろの音が要ること（話し始めから真ん中 0.17秒、10語に1語は 0.4秒以上）。計算や受け渡しの待ちは小さい（届く遅れ 真ん中 0.04秒・結果の間隔 0.13秒）。モデルが 0.3秒以上あとで見つけた単語は 50〜88% が遅い
- ほかに遅れやすい場面：前の単語から 0.15秒以内に続く単語（遅い約50%）、字幕の途中の文の始め（約50%）、背景がうるさい（静かなところが -60dB より大きい：遅い 45〜60%）、声が小さい
- 設定の数値（SYNC_PRED_SIL・SYNC_LEAD_FRESH_MS）は変えてもほぼ変わらない。しきい値を下げると、6作品すべてで ok が上がり、早いも同じように上がる（0.7 → 0.6：ok 58.4→63.9%、早い 6.6→9.8%）。「0.6＋文の始めだけ 0.15 上乗せ」なら字幕の最初の語の早いは今と同じ 7.3% のまま ok 62.4%
- 手がかりを4つ足した（背景の音・いまの音の大きさ・いまの話す速さ・その速さでの予想との差）：作品を抜いた AUC が4作品すべてで +0.002〜0.008、再生で同じしきい値のまま ok +0.5ポイント・早い −0.1ポイント → v3.26.0 で採用（6ファイル全部で学習）
