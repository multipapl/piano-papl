"""Find the piano notes of a prepared lesson: two models, three passes, a vote and an octave check.

transcribe.py lessons/my-song      writes notes.json into the lesson folder
transcribe.py --test               checks the vote and the octave check without the models

Passes: t = Transkun on the isolated piano, b = ByteDance on the isolated piano, m = Transkun on the original.
notes.json: notes and doubtful are lists of [seconds, midi, velocity, passes that heard it],
pedal is a list of [seconds down, seconds up].
"""
import argparse, json, subprocess, sys, tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np, soundfile as sf

MODELS = Path(__file__).resolve().parent / 'models'
RATE, SAME = 44100, .08  # attacks of one key closer than SAME seconds are one attack

def vote(passes):
    """passes: {name: [(seconds, midi, velocity)]} -> one row per attack with the passes that heard it."""
    rows, used = [], set()  # one attack of one pass confirms only one row
    for t, p, v, name in sorted((*n, k) for k, x in passes.items() for n in x):
        if (name, (t, p, v)) in used or any(r[1] == p and abs(r[0] - t) < SAME for r in rows[-60:]):
            continue
        heard = {k: min((n for n in x if n[1] == p and abs(n[0] - t) < SAME and (k, n) not in used), key=lambda n: abs(n[0] - t), default=None)
                 for k, x in passes.items()}
        heard = {k: n for k, n in heard.items() if n}
        used.update(heard.items())
        rows.append([round(float(np.median([n[0] for n in heard.values()])), 3), p, max(n[2] for n in heard.values()), ''.join(heard)])
    return sorted(rows)

def vote_pedal(passes):
    """passes: {name: [(down, up)]} -> the pedal is down while at least two passes hear it down."""
    out, n = [], 0
    for t, step in sorted((t, s) for x in passes.values() for down, up in x for t, s in ((down, 1), (up, -1))):
        n += step
        if step == 1 and n == 2:
            out.append([out.pop()[0] if out and t - out[-1][1] < .03 else round(t, 2), None])
        elif step == -1 and n == 1:
            out[-1][1] = round(t, 2)
    return [p for p in out if p[1] - p[0] >= .05]

def read_pedal(midi):
    out, down = [], None
    for c in sorted((c for i in midi.instruments for c in i.control_changes if c.number == 64), key=lambda c: c.time):
        if c.value >= 64 and down is None:
            down = float(c.time)
        elif c.value < 64 and down is not None:
            out.append((down, float(c.time)))
            down = None
    return out

def level(x, t, p, n=16384):
    s = x[int((t + .02) * RATE):][:n]
    spec = np.abs(np.fft.rfft(s * np.hanning(len(s)), 1 << 17))
    f = 440 * 2 ** ((p - 69) / 12) * (1 << 17) / RATE
    return 20 * np.log10(spec[int(f * .98):int(f * 1.02) + 1].max() + 1e-9)

def judge(rows, x):
    """Keep what two passes heard. An octave heard by two passes may be an overtone, so compare its level
    with sure octaves and sure single notes of nearby pitch in the same recording."""
    at = lambda t, p: next((r for r in rows if r[1] == p and abs(r[0] - t) < SAME), None)
    ratio = lambda t, p: level(x, t, p) - level(x, t, p - 12)
    sure = [r for r in rows if len(r[3]) == 3]
    octaves = [(r[1], ratio(r[0], r[1])) for r in sure if (o := at(r[0], r[1] - 12)) and len(o[3]) == 3]
    singles = [(r[1] + 12, ratio(r[0], r[1] + 12)) for r in sure if not at(r[0], r[1] + 12)]
    notes, doubtful = [], []
    for r in rows:
        t, p, _, w = r
        ok = len(w) >= 2
        if len(w) == 2 and (low := at(t, p - 12)) and len(low[3]) >= 2:
            yes, no = ([v for q, v in ref if abs(q - p) <= 2] for ref in (octaves, singles))
            clear = len(yes) >= 3 and len(no) >= 3 and np.median(yes) - np.median(no) >= 3
            ok = ratio(t, p) > (np.median(yes) + np.median(no)) / 2 if clear else False
        (notes if ok else doubtful).append(r)
    return notes, doubtful

def test():
    row = vote({'t': [(1.0, 60, 80), (2, 50, 40)], 'b': [(1.03, 60, 70)], 'm': [(1.01, 60, 60), (1.5, 60, 9)]})
    assert [r[1:] for r in row] == [[60, 80, 'tbm'], [60, 9, 'm'], [50, 40, 't']], row
    row = vote({'t': [(1.0, 60, 80)], 'b': [(1.07, 60, 70)], 'm': [(1.14, 60, 60)]})
    assert [r[3] for r in row] == ['tb', 'm'], row  # b must not confirm two notes
    pedal = vote_pedal({'t': [(1, 3), (3.2, 5)], 'b': [(1.1, 2), (2.2, 3.05), (3.3, 5), (6.98, 8)], 'm': [(1.2, 3.02), (4.99, 5.01), (6, 7)]})
    assert pedal == [[1.1, 3.02], [3.3, 5]], pedal  # one pass alone neither lifts nor presses the pedal
    x, rows = np.zeros(RATE * 13), []
    tone = lambda t, p, a: x.__setitem__(slice(t * RATE, t * RATE + RATE // 2), x[t * RATE:t * RATE + RATE // 2]
                                         + a * np.sin(2 * np.pi * 440 * 2 ** ((p - 69) / 12) * np.arange(RATE // 2) / RATE))
    for t in range(12):  # 0-3 sure octaves, 4-7 single notes with a weak overtone, 8-9 doubted octaves, 10-11 doubted overtones
        real = t < 4 or t in (8, 9)
        tone(t, 41, 1); tone(t, 53, 1 if real else .1)
        rows.append([t, 41, 80, 'tbm'])
        if t < 4 or t > 7: rows.append([t, 53, 80, 'tbm' if t < 4 else 'tb'])
    rows += [[12, 41, 80, 'm'], [12, 53, 80, 'tb']]  # the lower octave is not confirmed, so the upper one is no overtone of it
    notes, doubtful = judge(rows, x)
    assert [r[0] for r in notes if r[1] == 53] == [0, 1, 2, 3, 8, 9, 12] and [r[0] for r in doubtful] == [10, 11, 12]
    print('ok')

def main():
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument('lesson', type=Path, nargs='?'); a.add_argument('--test', action='store_true')
    a = a.parse_args()
    if a.test:
        return test()
    if not a.lesson:
        sys.exit('Give a lesson folder, for example lessons/my-song')
    dir = a.lesson.resolve(strict=True)
    media = dir / json.loads((dir / 'lesson.json').read_text(encoding='utf8'))['media']
    piano = next((dir / 'mixes').glob('piano.*'), None)
    if not piano:
        sys.exit(f'No isolated piano in {dir / "mixes"}. Let the server separate the recording first.')
    for f in ('transkun-2.0.pt', 'transkun-2.0.conf', 'bytedance-piano.pth'):
        if not (MODELS / f).exists():
            sys.exit(f'Missing model file {MODELS / f}. See README.md.')
    import pretty_midi
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        for name, src in (('piano', piano), ('mix', media)):
            # Same timing filter as in cut.py, so both files share the clock of the original.
            subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', src, '-vn', '-ac', '2', '-af',
                            f'aresample={RATE}:async=1:first_pts=0', '-c:a', 'pcm_s16le', tmp / f'{name}.wav'], check=True)

        def transkun(name, out):
            subprocess.run([sys.executable, '-W', 'ignore', '-m', 'transkun.transcribe', tmp / f'{name}.wav', tmp / out, '--device', 'cuda',
                            '--weight', MODELS / 'transkun-2.0.pt', '--conf', MODELS / 'transkun-2.0.conf'], check=True)

        def bytedance():
            import librosa
            from piano_transcription_inference import PianoTranscription
            x = librosa.load(tmp / 'piano.wav', sr=16000, mono=True)[0]
            PianoTranscription(device='cuda', checkpoint_path=str(MODELS / 'bytedance-piano.pth')).transcribe(x, str(tmp / 'b.mid'))

        with ThreadPoolExecutor() as pool:
            for job in [pool.submit(transkun, 'piano', 't.mid'), pool.submit(transkun, 'mix', 'm.mid'), pool.submit(bytedance)]:
                job.result()
        midi = {k: pretty_midi.PrettyMIDI(str(tmp / f'{k}.mid')) for k in 'tbm'}
        passes = {k: [(float(n.start), n.pitch, n.velocity) for i in x.instruments for n in i.notes] for k, x in midi.items()}
        pedal = vote_pedal({k: read_pedal(x) for k, x in midi.items()})
        notes, doubtful = judge(vote(passes), sf.read(tmp / 'piano.wav')[0].mean(1))
    line = lambda rows: '[\n' + ',\n'.join(json.dumps(r) for r in rows) + '\n]'
    (dir / 'notes.json').write_text(f'{{"notes": {line(notes)},\n"doubtful": {line(doubtful)},\n"pedal": {line(pedal)}}}\n', encoding='utf8')
    print(f'{len(notes)} notes, {len(doubtful)} doubtful, {len(pedal)} pedal presses ->', dir / 'notes.json')

if __name__ == '__main__':
    main()
