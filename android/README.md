# Android 版 1.1

Claude Duet で作った最初の版に、PC 版（ひとつ上のフォルダー）との同期を足したものです。
Claude アプリに頼む文を渡し、返事をコピーして戻ると画面ができます。PC とつなげば、PC で作った画面もそのまま入ります。

PC がなくても使え、記録はスマホの中に持ちます。通信する相手は、つないだ PC だけです（家の中か Tailscale の番地だけ）。つなぎ方は、ひとつ上の README の「Android アプリとの同期」にあります。
「バックアップを書き出す」で作ったファイルも、PC 版とのあいだで行き来できます。

- `app/www` … 画面。`sync.js` が同期の段取り。記録の合わせ方は PC 版の `web/merge.js` を、作る時に入れます
- `app/src` … Android 側（保存、Claude アプリとの受け渡し、ファイルの読み書き）。`Pc.java` が PC との通信
- `python build_apk.py` で `out/houfu-1.1.apk` を作ります。要るものは `build_apk.py` の先頭にあります
- 署名の鍵は入れていません。はじめて作るときだけ `--new-key` で作ります。パッケージ名も公開用に `io.github.ksan260307.houfu` へ変えたので、ここから作った APK は、Claude Duet で配った版とは別のアプリとして入ります
