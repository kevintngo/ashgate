#!/bin/zsh
set -e
HERE=${0:A:h}
ROOT=${HERE:h:h}
GT=$HERE/node_modules/.bin/gltf-transform
OUT=$ROOT/public/assets/models
WORK=$ROOT/art-src/chars/packed
mkdir -p $OUT $WORK
for id in "$@"; do
  case $id in
    neri|warden) size=2048 ;;
    *) size=1024 ;;
  esac
  src=$ROOT/art-src/chars/build/$id.glb
  t=$WORK/$id
  $GT dedup    $src      $t.1.glb >/dev/null
  $GT prune    $t.1.glb  $t.2.glb >/dev/null
  $GT resample $t.2.glb  $t.3.glb >/dev/null
  $GT resize   $t.3.glb  $t.4.glb --width $size --height $size >/dev/null
  $GT webp     $t.4.glb  $t.5.glb --quality 88 >/dev/null
  $GT meshopt  $t.5.glb  $t.glb --level medium >/dev/null
  rm -f $t.[1-5].glb
  $GT validate $t.glb 2>&1 | grep -E "Errors|errors" | head -2 || true
  mv -f $t.glb $OUT/$id.glb
  echo "$id: $(stat -f %z $OUT/$id.glb) bytes (textures <= $size px)"
done
