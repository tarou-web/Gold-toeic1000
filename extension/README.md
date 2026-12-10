# 字幕ホバー辞書（Chrome拡張機能）— Meemory 連携版

Disney+ の英語字幕で英単語を調べて保存し、Meemory の「映画の単語帳」に自動で送る Chrome 拡張機能です。
Meemory（このリポジトリ本体）とは別に動くが、受け取り箱（Firebase）でつながっている。

- 置き場所：このリポジトリの `extension/` フォルダ（Meemory 本体のファイルとは独立。mksite.py・sw.js とは無関係）
- Mac 側：`~/subtitle-dict` フォルダを Chrome の「パッケージ化されていない拡張機能を読み込む」で読み込んでいる
- 現在のバージョン：manifest.json の `version`（この文書を書いた時点で 3.2.4）
- 対象：Mac の Chrome（Disney+ のみ。YouTube 対応は作ったが外した）

## できること
- 字幕の英単語にマウスを乗せると、日本語訳・英英の意味・「この字幕での使われ方」を出す（AIは使わない。Google翻訳の gtx と Free Dictionary API）
- 字幕にマウスがある間は動画を一時停止、離すとすぐ再生
- 単語をクリックで単語帳に保存（☆/★）。保存した単語は字幕で黄色の文字になる。単語帳ページ（wordbook.html）あり
- ←/→ キーで前／次の字幕の頭へ移動（Disney+ 本来の10秒移動の代わり）
- マウスを止めるとカーソルを隠す
- Disney+ の日本語字幕を英語字幕の下に出す（画面の英語と同じ文を字幕データから探して、その時間の日本語を出す）。機械翻訳の併記もできる
- デュアル字幕拡張機能の二重字幕・前の作品の字幕を隠す
- 話す速さに合わせて単語を白くする（最初は薄く出して、話した単語から白くする）
  - Option+Shift+S（Windows は Alt+Shift+S）でタブの音声を使い始める。ショートカットは chrome://extensions/shortcuts で手動設定が必要なことがある
  - 音声の大きさ（声の山）＋音声認識モデル wav2vec2（初回約95MB、Hugging Face の Xenova/wav2vec2-base-960h、パソコンの中で動かす）で単語の位置を合わせる
  - v3.2：左右の音の共通部分（中央＝セリフ）だけを取り出してから使う（vad-worklet.js の subdict-center）。BGM・効果音に強くなる。モノラルのときはそのまま
  - v3.2.1：モデルが動いているときは planModel で決める。確かめた単語はその時刻で、まだの単語は「モデルが聞き終わった位置」から話す速さで先回り（0.3秒先まで）。最初の結果が来るまでは、声が出たら最初の単語だけ。モデルは0.25秒ごと。結果が来ない・1.2秒止まったら今までの推測に戻る
  - v3.2.2：1語ずつ0.09秒以上あけて白くする（paceReveal。まとめて白くしない）。字幕が消える時刻から逆算し、残りを7音節/秒で言い切れるぎりぎりになったら出す（最後に一気に白くならない）
  - v3.2.3：字幕の文字が変わったら、画面に描かれる前（MutationObserver）に薄くする（切り替わりで一瞬白くならない）
  - v3.2.4：締め切りを「字幕が消える0.1秒前・9音節/秒」に変更（0.25秒前・7音節/秒では、字幕の最後まで話すせりふで、話す前に白くなっていた）
  - ずれたと思ったら **Z キー**：その字幕と直前の字幕の、単語ごとの「モデルが聞き取った時刻（said）」「白くした時刻（shown）」を記録する。診断ログの `wordSync.zure` に入る
- 🩺 診断ログをコピー（不具合の報告用）

## ファイルの役割
| ファイル | 役割 |
|---|---|
| manifest.json | MV3。content scripts、権限、ショートカット（start-audio） |
| hook.js | ページ側（MAIN world）。字幕データ（WebVTT）を読み取って渡す |
| nav.js | 字幕データの保存、時刻合わせ、←/→キー、日本語字幕の選び方（`__subdictJaNow`）、診断ログ |
| content.js | ホバー辞書、一時停止、単語帳の保存と黄色表示、日本語字幕の表示、話す速さに合わせる表示 |
| lookup.js | 辞書・翻訳の取得 |
| background.js | 辞書・翻訳の中継、音声の取り込み開始、ショートカット |
| meemory.js | Meemory 連携（ログイン、受け取り箱への送信） |
| offscreen.html / offscreen.js / vad-worklet.js / align.js | 音声の取り込みと解析、音声認識モデル（ort/ の onnxruntime-web） |
| popup.html / popup.js | 設定画面 |
| wordbook.html / wordbook.js | 単語帳ページ |

## Meemory との連携（大事）
- 拡張機能のポップアップで Meemory と同じメールアドレス・パスワードでログイン（Firebase Auth の REST。パスワードは保存しない）
- 単語を保存すると、すぐ Firebase Realtime Database の `inbox/{uid}` に書き込む
  - キー：単語（小文字。`. # $ [ ] /` は `_` に置きかえ）
  - 中身：`{ en: 単語, jp: "意味、意味", memo: "英語のセリフ 『作品名』"（120文字まで）, at: 保存した時刻 }`
- 送った単語は `meemorySent` に記録。「まだ送っていない単語を送る」は未送信のものだけ送る
- Meemory 側（src/template.html の `pullInbox` / `inboxWatch` / `resumeSync`）
  - 開いている間は `inbox/{uid}` を EventSource で見張り、届いたらすぐ取り込む（起動画面を流してから「映画の単語を○個追加しました」）
  - アプリに戻ったとき・起動時・1分ごとにも確認
  - `movie:1` の単語帳「映画の単語帳」に追加（同じ英語は重ねない）、取り込んだキーは PATCH で null にして消す
- Firebase のルール（設定済み）：`inbox/$uid` は本人だけ読み書きできる
- 削除は連動していない（拡張機能で消しても Meemory には残る。逆も同じ）。どうするかは検討中

## 変更するときの注意
- 拡張機能だけを変えるときは、Meemory の mksite.py・sw.js のバージョン・Mac の www/ へのコピーは不要
- 受け取り箱の形（キーや中身）を変えるときは、Meemory の `pullInbox` も同時に直す
- 渡し方：extension/ の中身を zip にしてユーザーに渡す（zip の名前は必ず `subtitle-dict.zip`。バージョンを付けない。Mac で開くと subtitle-dict フォルダになる） → ユーザーが ~/subtitle-dict を置き換えて chrome://extensions で再読み込み → Disney+ を ⌘R
- 音声認識モデル（model/）はリポジトリに入れない（拡張機能が初回に Hugging Face から取得してキャッシュする）
