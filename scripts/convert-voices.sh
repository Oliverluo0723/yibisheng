#!/bin/bash
# CC0 人聲素材（BigSoundBank、Karoryfer 272 Merry Orks）→ public/sounds/voice-*.mp3
# 用法：scripts/convert-voices.sh <下載資料夾>
#   <下載資料夾>/bsb/<頁名>.wav            BigSoundBank 的 WAV（頁名與網址見 public/sounds/README.md）
#   <下載資料夾>/orks/272_Merry_Orks/...   Karoryfer 272 Merry Orks v1.001 的 zip 解開
# 需要 ffmpeg。可重跑。檔名開頭的數字＝試聽頁錄音區的第幾格。
set -euo pipefail
SRC=$1
B=$SRC/bsb
K=$SRC/orks/272_Merry_Orks/samples
DEST=$(cd "$(dirname "$0")/.." && pwd)/public/sounds
OUT=$(mktemp -d)
TMP=$(mktemp -d)
trap 'rm -rf "$OUT" "$TMP"' EXIT

conv() { # in out [ffmpeg 參數...]
  local in=$1 out=$2
  shift 2
  ffmpeg -v error -y -i "$in" "$@" -ac 1 -ar 44100 -c:a pcm_s16le "$out"
}
# 幾個短檔接成一個，每個後面墊 gap 秒的靜音（錄音區靠起音偵測切回一片一片）
cat_gap() { # out gap file...
  local out=$1 gap=$2 n=0
  shift 2
  : >"$TMP/list.txt"
  for f in "$@"; do
    n=$((n + 1))
    conv "$f" "$TMP/p$n.wav" -af "apad=pad_dur=$gap"
    echo "file '$TMP/p$n.wav'" >>"$TMP/list.txt"
  done
  ffmpeg -v error -y -f concat -safe 0 -i "$TMP/list.txt" -c copy "$out"
}

# 1 長音哼：泛音唱法，去掉開頭 1.5 秒、取 8 秒
for n in c d e g a; do
  conv "$(ls "$B"/overtone-singing-$n-*.wav)" "$OUT/1-overtone-$n.wav" -ss 1.5 -t 8
done
# 2 喉音：Orks 吼的長母音（四個接起來）、泛音唱法 C 降八度（取樣率減半＝降 12 半音、變慢一倍）
cat_gap "$OUT/2-orks-vowels.wav" 0.25 \
  "$K"/vowels/a_from_car_rr1.wav "$K"/vowels/o_from_pot_rr1.wav \
  "$K"/vowels/oo_from_door_rr1.wav "$K"/vowels/u_from_luck_rr1.wav
conv "$(ls "$B"/overtone-singing-c-*.wav)" "$OUT/2-overtone-c-down12.wav" -ss 1.5 -t 5 \
  -af "asetrate=24000,aresample=48000"
# 3 氣聲
conv "$B"/sigh-by-the-mouth-s1405.wav "$OUT/3-sigh-mouth.wav"
conv "$B"/sigh-by-the-nose-s1404.wav "$OUT/3-sigh-nose.wav"
conv "$B"/man-breathing-s2195.wav "$OUT/3-man-breathing.wav" -t 10
cat_gap "$OUT/3-orks-inhales.wav" 0.4 "$K"/misc/inhale_rr{1,2,3,4,5,6}.wav
# 4 嘴巴的聲音
conv "$B"/tongue-clicks-s1038.wav "$OUT/4-tongue-clicks.wav" -t 10
conv "$B"/mouth-noises-1-s0352.wav "$OUT/4-mouth-noises-1.wav"
conv "$B"/mouth-noises-3-s0354.wav "$OUT/4-mouth-noises-3.wav"
# 5 音節：Orks 吼的單音節，兩組（每個字第一、第二次錄的）；要在 10 秒內（錄音區載入最多取 10 秒）
for r in 1 2; do
  cat_gap "$OUT/5-orks-shouts-$r.wav" 0.3 \
    $(for w in argh ugh oh hey ay ey go; do echo "$K/misc/${w}_rr$r.wav"; done)
done

for f in "$OUT"/*.wav; do
  ffmpeg -v error -y -i "$f" -ac 1 -ar 44100 -c:a libmp3lame -q:a 4 "$DEST/voice-$(basename "$f" .wav).mp3"
done
echo "轉好 $(ls "$OUT"/*.wav | wc -l | tr -d ' ') 個 → $DEST/voice-*.mp3"
