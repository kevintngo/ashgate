import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { OUT } from './rig.mjs';

const FPS = 60;
const SW = 2560;
const SH = 1440;
const W = 1920;
const H = 1080;

const flags = process.argv.slice(2).filter((a) => a.startsWith('--'));
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const edlFile = path.resolve(args[0] ?? path.join(OUT, '..', 'tools', 'trailer', 'edl.mjs'));
const { EDL } = await import(edlFile + '?t=' + Date.now());
const outName = args[1] ?? 'ashgate-trailer';
const draft = flags.includes('--draft');
const takes = path.join(OUT, 'takes');
const musicDir = path.join(OUT, '..', 'art-src', 'audio', 'music');
const outDir = path.join(OUT, 'out');
const clipDir = path.join(outDir, 'clips');
fs.mkdirSync(clipDir, { recursive: true });

const run = (cmd, a, opts = {}) => {
  const r = spawnSync(cmd, a, { encoding: 'utf8', maxBuffer: 1 << 28, ...opts });
  if (r.status !== 0) {
    console.error((r.stderr ?? '').split('\n').slice(-12).join('\n'));
    throw new Error(`${cmd} failed`);
  }
  return r;
};

const even = (n) => Math.round(n / 2) * 2;
const cropOf = (rect = [0, 0, 1]) => {
  const [x0, y0, w] = rect;
  const cw = Math.min(SW, even(w * SW));
  const ch = Math.min(SH, even((cw * SH) / SW));
  const cx = Math.max(0, Math.min(SW - cw, even(x0 * SW)));
  const cy = Math.max(0, Math.min(SH - ch, even(y0 * SH)));
  return `crop=${cw}:${ch}:${cx}:${cy}`;
};

let T = 0;
const plan = EDL.clips.map((c, i) => {
  const len = c.len ?? c.out - c.in;
  const startF = Math.round(T * FPS);
  const endF = Math.round((T + len) * FPS);
  T += len;
  const inF = Math.round(c.in * FPS);
  return { ...c, i, startF, n: endF - startF, inF, at: startF / FPS, dur: (endF - startF) / FPS, src: inF / FPS };
});
const total = plan[plan.length - 1].startF / FPS + plan[plan.length - 1].dur;

const report = plan.map((c) => `${String(c.i).padStart(2)}  ${c.at.toFixed(3).padStart(7)}  ${c.dur.toFixed(3)}  ${c.take} ${c.src.toFixed(3)}-${(c.src + c.dur).toFixed(3)}  ${c.note ?? ''}`);
console.log(report.join('\n'));
console.log(`total ${total.toFixed(3)}s`);
fs.writeFileSync(path.join(outDir, `${outName}.timeline.txt`), report.join('\n') + `\ntotal ${total.toFixed(3)}\n`);

if (flags.includes('--stills')) {
  const dir = path.join(outDir, 'stills');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  let k = 0;
  for (const c of plan) {
    const picks = c.picks ?? [0.04, 0.5, 0.96];
    for (const p of picks) {
      const ts = c.src + Math.min(c.dur - 1 / FPS, Math.max(0, p * c.dur));
      const label = `${c.i} ${c.at.toFixed(2)} ${c.take}${ts.toFixed(2)}`;
      run('ffmpeg', ['-loglevel', 'error', '-y', '-ss', String(ts - 0.004), '-i', path.join(takes, `${c.take}.mp4`), '-frames:v', '1', '-vf', `${cropOf(c.rect)},scale=640:360,drawtext=fontfile=/System/Library/Fonts/Helvetica.ttc:text='${label}':x=6:y=6:fontsize=22:fontcolor=yellow:box=1:boxcolor=black@0.6`, '-q:v', '4', path.join(dir, `s_${String(k++).padStart(3, '0')}.jpg`)]);
    }
  }
  run('ffmpeg', ['-loglevel', 'error', '-y', '-framerate', '1', '-i', path.join(dir, 's_%03d.jpg'), '-vf', 'tile=6x5', '-q:v', '4', path.join(dir, 'sheet_%02d.jpg')]);
  console.log(fs.readdirSync(dir).filter((f) => f.startsWith('sheet')).join(' '));
  process.exit(0);
}

const list = [];
for (const c of plan) {
  const src = path.join(takes, `${c.take}.mp4`);
  let vf = `${cropOf(c.rect)},scale=${W}:${H}:flags=lanczos,setsar=1`;
  if (c.fadeIn) vf += `,fade=t=in:st=0:d=${c.fadeIn}`;
  if (c.fadeOut) vf += `,fade=t=out:st=${(c.dur - c.fadeOut - (c.fadeHold ?? 0)).toFixed(4)}:d=${c.fadeOut}`;
  const q = draft ? ['-preset', 'veryfast', '-crf', '20'] : ['-preset', 'fast', '-crf', '11'];
  const key = crypto.createHash('sha1').update(JSON.stringify([c.take, c.inF, c.n, vf, q, fs.statSync(src).mtimeMs])).digest('hex').slice(0, 12);
  const file = path.join(clipDir, `${key}.mp4`);
  if (!fs.existsSync(file)) {
    const tmp = file.replace(/\.mp4$/, '.tmp.mp4');
    run('ffmpeg', ['-loglevel', 'error', '-y', '-ss', ((c.inF - 0.25) / FPS).toFixed(5), '-i', src, '-frames:v', String(c.n), '-vf', vf, '-an', '-c:v', 'libx264', ...q, '-pix_fmt', 'yuv420p', '-r', String(FPS), '-g', '30', '-video_track_timescale', '15360', tmp]);
    fs.renameSync(tmp, file);
  }
  list.push(`file '${file}'`);
  process.stdout.write(`clip ${c.i} `);
}
console.log('');
const listFile = path.join(outDir, `${outName}.concat.txt`);
fs.writeFileSync(listFile, list.join('\n') + '\n');

const buildAudio = (want) => {
  const inputs = [];
  const parts = [];
  const sfx = [];
  for (const c of plan) {
    const wav = path.join(takes, `${c.take}.wav`);
    if (!fs.existsSync(wav) || c.sound === false) continue;
    const lead = Math.min(c.lead ?? 0, c.src, c.at);
    const tail = c.tail ?? 0.3;
    const d = c.dur + lead + tail;
    const k = inputs.length;
    inputs.push(['-ss', (c.src - lead).toFixed(5), '-t', d.toFixed(5), '-i', wav]);
    const fi = c.aIn ?? Math.max(0.012, lead);
    const fo = Math.max(0.03, c.aOut ?? tail);
    parts.push(`[${k}:a]aresample=48000,afade=t=in:st=0:d=${fi},afade=t=out:st=${(d - fo).toFixed(4)}:d=${fo},volume=${c.gain ?? 1},adelay=${Math.round((c.at - lead) * 1000)}:all=1[s${k}]`);
    sfx.push(`[s${k}]`);
  }
  const sfxChain = `${sfx.join('')}amix=inputs=${sfx.length}:normalize=0:duration=longest,volume=${EDL.sfxGain ?? 1},acompressor=threshold=${EDL.sfxComp?.threshold ?? 0.22}:ratio=${EDL.sfxComp?.ratio ?? 3}:attack=3:release=110:makeup=1,apad=whole_dur=${total},atrim=end=${total}`;
  if (want === 'sfx') {
    parts.push(`${sfxChain}[out]`);
    return { inputs, parts };
  }
  parts.push(`${sfxChain},asplit=2[sfx][key]`);
  const mus = [];
  (EDL.music ?? []).forEach((m) => {
    const k = inputs.length;
    const d = m.end - m.at;
    inputs.push(['-ss', m.from.toFixed(5), '-t', d.toFixed(5), '-i', path.join(musicDir, m.file)]);
    const fi = m.fadeIn ?? 0.02;
    const fo = m.fadeOut ?? 0.3;
    parts.push(`[${k}:a]aresample=48000,aformat=channel_layouts=stereo,afade=t=in:st=0:d=${fi},afade=t=out:st=${Math.max(0, d - fo).toFixed(4)}:d=${fo},volume=${m.gain ?? 0.5},adelay=${Math.round(m.at * 1000)}:all=1[m${k}]`);
    mus.push(`[m${k}]`);
  });
  parts.push(`${mus.join('')}amix=inputs=${mus.length}:normalize=0:duration=longest,apad=whole_dur=${total},atrim=end=${total}[mus0]`);
  const duck = `[mus0][key]sidechaincompress=threshold=${EDL.duck?.threshold ?? 0.06}:ratio=${EDL.duck?.ratio ?? 3}:attack=6:release=${EDL.duck?.release ?? 240}:makeup=1`;
  if (want === 'mus') {
    parts.push(`${duck},apad=whole_dur=${total},atrim=end=${total}[out]`);
    parts.push('[sfx]anullsink');
    return { inputs, parts };
  }
  const endFade = EDL.endFade ?? 0.5;
  parts.push(`${duck}[mus]`);
  parts.push(`[sfx][mus]amix=inputs=2:normalize=0:duration=longest,apad=whole_dur=${total},atrim=end=${total},afade=t=out:st=${(total - endFade).toFixed(4)}:d=${endFade}[out]`);
  return { inputs, parts };
};

const wavSeconds = (file) => (fs.statSync(file).size - 100) / (48000 * 8);
const renderAudio = (want) => {
  const { inputs, parts } = buildAudio(want);
  const graph = path.join(outDir, `${outName}.${want}.graph.txt`);
  fs.writeFileSync(graph, parts.join(';\n'));
  const file = path.join(outDir, `${outName}.${want}.wav`);
  for (let attempt = 1; attempt <= 3; attempt++) {
    run('ffmpeg', ['-loglevel', 'error', '-y', ...inputs.flat(), '-filter_complex_script', graph, '-map', '[out]', '-c:a', 'pcm_f32le', '-ar', '48000', file]);
    const got = wavSeconds(file);
    if (Math.abs(got - total) < 0.05) return file;
    console.log(`${want} came out ${got.toFixed(2)}s, expected ${total.toFixed(2)}s (attempt ${attempt})`);
  }
  throw new Error(`${want} audio has the wrong length`);
};

const loud = (file) => {
  const text = spawnSync('ffmpeg', ['-hide_banner', '-i', file, '-af', 'ebur128=peak=true', '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 1 << 28 }).stderr;
  const sum = text.slice(text.lastIndexOf('Summary:'));
  return { I: parseFloat(/I:\s+(-?[\d.]+) LUFS/.exec(sum)[1]), peak: parseFloat(/Peak:\s+(-?[\d.]+) dBFS/.exec(sum)[1]) };
};

const mixWav = renderAudio('mix');
if (flags.includes('--stems')) {
  renderAudio('sfx');
  renderAudio('mus');
}
const before = loud(mixWav);
const target = EDL.loudness ?? -14;
const gainDb = target - before.I;
console.log(`mix ${wavSeconds(mixWav).toFixed(2)}s, ${before.I} LUFS, true peak ${before.peak} dBFS, applying ${gainDb.toFixed(2)} dB`);

const outFile = path.join(outDir, `${outName}${draft ? '-draft' : ''}.mp4`);
const enc = draft ? ['-preset', 'veryfast', '-crf', '23'] : ['-preset', 'slow', '-crf', '19', '-maxrate', '14M', '-bufsize', '28M'];
run('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', listFile, '-i', mixWav, '-map', '0:v', '-map', '1:a', '-af', `volume=${gainDb.toFixed(2)}dB,alimiter=limit=0.84:attack=2:release=50:level=disabled`, '-c:v', 'libx264', ...enc, '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-r', String(FPS), '-g', '120', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-c:a', 'aac', '-b:a', '256k', '-ar', '48000', '-movflags', '+faststart', '-t', total.toFixed(4), outFile], { stdio: ['ignore', 'inherit', 'inherit'], encoding: undefined });

const info = spawnSync('afinfo', [outFile], { encoding: 'utf8' }).stdout;
const macDur = parseFloat(/estimated duration: ([\d.]+) sec/.exec(info)?.[1] ?? '0');
const check = path.join(outDir, `${outName}.check.wav`);
run('afconvert', ['-f', 'WAVE', '-d', 'LEF32@48000', outFile, check]);
const mac = loud(check);
const lastTen = spawnSync('ffmpeg', ['-hide_banner', '-ss', String(Math.max(0, total - 10)), '-i', check, '-af', 'astats=measure_perchannel=none:measure_overall=RMS_level', '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 1 << 28 }).stderr;
const lastRms = /RMS level dB: (-?[\d.]+)/.exec(lastTen)?.[1];
console.log(`macOS decoder: audio ${macDur.toFixed(2)}s of ${total.toFixed(2)}s, ${mac.I} LUFS, peak ${mac.peak} dBFS, last 10 s RMS ${lastRms} dB`);
fs.rmSync(check, { force: true });
if (Math.abs(macDur - total) > 0.15) throw new Error('the audio track in the finished file is the wrong length');
console.log(`${(fs.statSync(outFile).size / 1e6).toFixed(1)} MB -> ${outFile}`);
