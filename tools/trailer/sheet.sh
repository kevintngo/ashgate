#!/bin/sh
take=$1; from=$2; to=$3; step=$4; cols=${5:-4}; out=${6:-sheet}
dir=/Users/kevin/Documents/games/held-sea/trailer
mkdir -p $dir/sheets
ffmpeg -loglevel error -y -ss $from -to $to -i $dir/takes/$take.mp4 -vf "fps=1/$step,scale=640:360,drawtext=fontfile=/System/Library/Fonts/Helvetica.ttc:text='%{eif\:(t+$from)*100\:d}':x=8:y=8:fontsize=28:fontcolor=yellow:box=1:boxcolor=black@0.6,tile=${cols}x6" -q:v 4 $dir/sheets/${take}_${out}_%02d.jpg
ls $dir/sheets | grep "${take}_${out}"
