# 字幕ホバー辞書の再現テスト

拡張機能のポップアップ「🎞 再現用の記録をコピー」で取り出した記録（字幕ごとの音の大きさ・モデルの結果・白くした時刻）を使い、
content.js の白くする処理（planReveal・planModel・paceReveal・analyze）を 1/30 秒ずつ再現して、版ごとの精度を比べる。

```
python3 -I tools/subdict-replay/compare.py 記録.txt                # 記録の実際 と 作業中の content.js
python3 -I tools/subdict-replay/compare.py 記録.txt HEAD~1 "(作業中)"  # 前のコミットと作業中
REPLAY_OPTS=-v python3 -I tools/subdict-replay/compare.py 記録.txt   # 単語ごとに表示
VP_LAG=0.03 python3 -I tools/subdict-replay/compare.py 記録.txt   # 声らしさ（VAD）が届くまでの遅れ（秒。既定0.05）
SIM_SET="SYNC_VAD_TH=0.3,SYNC_VAD_WIN=0.2" python3 -I tools/subdict-replay/compare.py 記録.txt "(作業中)"   # 作業中の値を試しに変える
```

- 「声」は said（モデルが最後に聞き取った話し始め）。said がない単語・said がマイナス（字幕が出る前の音に当てた＝前のせりふと取り違えた可能性が高い）の単語は数えない
- 数字：ずれ（白くした時刻 − 声）の絶対値の中央値、±0.15秒以内の数、0.15秒以上早い数、0.25秒以上遅い数、白くならない数
- 決まりを変えたら、必ずこれで前の版より悪くなっていないか確かめてから渡す
- v3.9.1 からの記録には、音の質の変化（`replay.sf`、db と同じ並び）とモデルの途中の結果（`model[].s`）も入っている。再現では env の `sf`、`c.al.soft`（`{wi, e:[確率0.1/0.3/0.5を超えた時刻], pm, pr}`）として渡す
- 再現はモデルの結果が届いた時刻と音の大きさを記録どおりに流すだけなので、字幕データの時刻（ct）や字幕の出方の違いまでは再現しない
