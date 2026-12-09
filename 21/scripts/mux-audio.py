"""Master a soundtrack rendered by render-audio.js and mux it into a capture.

As days 18 to 20: one constant gain brings it to the target loudness, so each
turn and knock is as loud against the others as it was rendered; where that would take
a peak over the true-peak ceiling, a limiter holds those moments down, and
only those. The video is copied as it is.

    python3 scripts/mux-audio.py exports/bolt.mp4 exports/bolt-sound.wav exports/bolt-twitter.mp4 --target -20

(Bolt's sound is knocks over a soft rumble, far more peak than loudness: at
-16 LUFS the limiter took 13 dB off the hardest knocks; at -20, up to 10 off
the two hardest and about 5 off four more.)
"""
import argparse
import json
from pathlib import Path
import subprocess

TARGET, CEILING = -16.0, -1.5  # LUFS, dBTP (the target can be given)


def probe(path):
    return json.loads(subprocess.check_output([
        'ffprobe', '-v', 'error', '-count_frames', '-show_streams', '-show_format', '-of', 'json', str(path)]))


def loudness(path, gain=0.0):
    result = subprocess.run([
        'ffmpeg', '-hide_banner', '-nostdin', '-i', str(path), '-vn',
        '-af', f'volume={gain}dB,loudnorm=I=-16:TP={CEILING}:print_format=json', '-f', 'null', '-',
    ], capture_output=True, text=True, check=True)
    measured = json.loads(result.stderr[result.stderr.rfind('{'):])
    return float(measured['input_i']), float(measured['input_tp'])


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('video', type=Path)
    parser.add_argument('soundtrack', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--target', type=float, default=TARGET, help='Integrated loudness, LUFS')
    args = parser.parse_args()
    if args.output.exists():
        parser.error('Output already exists; choose another filename')
    video, sound = probe(args.video), probe(args.soundtrack)
    seconds = float(video['format']['duration'])
    if abs(float(sound['format']['duration']) - seconds) > .001:
        parser.error(f"Soundtrack lasts {sound['format']['duration']} s, the video {seconds} s")
    integrated, peak = loudness(args.soundtrack)
    gain = args.target - integrated
    # (Sample peaks a little under the ceiling, for the peaks between samples and
    # what the AAC encoding adds: half a decibel under, as at first, came out at
    # -1.1 dBTP.)
    limit = f',alimiter=limit={10 ** ((CEILING - 1.2) / 20):.4f}:attack=5:release=80:level=false' if peak + gain > CEILING else ''
    subprocess.run([
        'ffmpeg', '-hide_banner', '-loglevel', 'error', '-nostdin', '-n',
        '-i', str(args.video), '-i', str(args.soundtrack), '-map', '0:v:0', '-map', '1:a:0',
        '-c:v', 'copy', '-af', f'volume={gain:.3f}dB{limit}', '-c:a', 'aac', '-b:a', '256k', '-ar', '48000',
        '-movflags', '+faststart', str(args.output),
    ], check=True)
    final = probe(args.output)
    durations = {s['codec_type']: float(s['duration']) for s in final['streams']}
    after = loudness(args.output)
    report = {'video': str(args.video), 'soundtrack': str(args.soundtrack), 'output': str(args.output),
              'source': {'integrated': integrated, 'truePeak': peak}, 'gain': gain, 'limited': bool(limit),
              'final': {'integrated': after[0], 'truePeak': after[1]}, 'durations': durations}
    args.output.with_suffix('.json').write_text(json.dumps(report, indent=2) + '\n')
    print(json.dumps(report, indent=2))


if __name__ == '__main__':
    main()
