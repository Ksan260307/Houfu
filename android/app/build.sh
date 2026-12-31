#!/bin/bash
# 抱負アプリの APK を作る。使い方: ./build.sh [出力先.apk]
# 必要なもの（Ubuntu 24.04）: apt install aapt apksigner zipalign dalvik-exchange libandroid-23-java openjdk-21-jdk-headless
# 署名の鍵（houfu.p12 と password.txt）はリポジトリに入れていない。置き場所は HOUFU_KEY で渡す（既定は ../key）
set -euo pipefail
cd "$(dirname "$0")"
JAR=/usr/lib/android-sdk/platforms/android-23/android.jar
KEY="${HOUFU_KEY:-../key}"
OUT="$(realpath -m "${1:-../抱負.apk}")"
T="$(mktemp -d /tmp/houfu-build.XXXXXX)"
mkdir "$T/classes" "$T/assets"
cp -r www "$T/assets/www"
javac --release 8 -Xlint:-options -encoding UTF-8 -cp "$JAR" -d "$T/classes" $(find src -name '*.java')
dalvik-exchange --dex --min-sdk-version=26 --output="$T/classes.dex" "$T/classes"
aapt package -f -M AndroidManifest.xml -S res -A "$T/assets" -I "$JAR" -F "$T/a.apk"
(cd "$T" && aapt add a.apk classes.dex >/dev/null)
zipalign -f -p 4 "$T/a.apk" "$T/b.apk"
apksigner sign --ks "$KEY/houfu.p12" --ks-type PKCS12 --ks-key-alias houfu --ks-pass "file:$KEY/password.txt" \
  --min-sdk-version 26 --v2-signing-enabled true --v3-signing-enabled true --out "$T/c.apk" "$T/b.apk"
apksigner verify --min-sdk-version 26 "$T/c.apk"
cp "$T/c.apk" "$OUT"
echo "できました: $OUT"
