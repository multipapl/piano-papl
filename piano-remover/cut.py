"""Cut instruments out of a video or audio file with BS-Roformer SW, locally.

cut.py song.mp4                    everything except piano
cut.py song.mp4 --remove piano bass
cut.py song.mp4 --keep vocals      only the voice
cut.py song.mp4 --mixes            six ready versions at once, into mixes/ next to the file
"""
import argparse, logging, subprocess, tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np, soundfile as sf

STEMS = ['vocals', 'piano', 'guitar', 'bass', 'drums', 'other']
REST = ['guitar', 'bass', 'drums', 'other']
# Every combination of voice, piano and the rest, except all three together (that is the original).
MIXES = {'voice': ['vocals'], 'piano': ['piano'], 'rest': REST, 'voice-piano': ['vocals', 'piano'],
         'voice-rest': ['vocals', *REST], 'piano-rest': ['piano', *REST]}
HERE = Path(__file__).resolve().parent

def ffmpeg(*args):
    subprocess.run(['ffmpeg', '-v', 'error', '-y', *map(str, args)], check=True)

def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('file', type=Path)
    g = p.add_mutually_exclusive_group()
    g.add_argument('--remove', nargs='+', choices=STEMS, default=['piano'])
    g.add_argument('--keep', nargs='+', choices=STEMS)
    g.add_argument('--mixes', action='store_true')
    a = p.parse_args()
    src = a.file.resolve(strict=True)
    if a.mixes:
        jobs = {src.parent / 'mixes' / k: v for k, v in MIXES.items()}
        (src.parent / 'mixes').mkdir(exist_ok=True)
    elif a.keep:
        jobs = {src.with_name(f'{src.stem}.only-{"-".join(a.keep)}'): a.keep}
    else:
        jobs = {src.with_name(f'{src.stem}.no-{"-".join(a.remove)}'): [s for s in STEMS if s not in a.remove]}

    from audio_separator.separator import Separator
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        # Half volume: the library rescales any stem that peaks near 1.0, which would break the balance.
        # first_pts=0 keeps the sound in sync when the audio track starts later than the picture.
        ffmpeg('-i', src, '-vn', '-ac', 2, '-af', 'aresample=44100:async=1:first_pts=0,volume=0.5', '-c:a', 'pcm_f32le', tmp / 'in.wav')
        sep = Separator(log_level=logging.WARNING, model_file_dir=str(HERE / 'models'), output_dir=str(tmp),
                        output_format='WAV', use_autocast=True)
        sep.load_model('BS-Roformer-SW.ckpt')
        sep.separate(str(tmp / 'in.wav'), {s: s for s in STEMS})
        stems = {s: sf.read(tmp / f'{s}.wav', dtype='float32') for s in STEMS}
        rate = stems['vocals'][1]
        mix = sf.read(tmp / 'in.wav', dtype='float32')[0]
        lost = mix - sum(x for x, _ in stems.values())
        # The model leaves faint sounds in no stem. More than that means a stem came back with a wrong volume.
        assert np.sqrt((lost ** 2).mean()) < 0.06 * np.sqrt((mix ** 2).mean()), 'stems do not add up to the original'
        stems['other'] = stems['other'][0] + lost, rate
        video = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'V', '-show_entries', 'stream=index', '-of', 'csv=p=0', str(src)],
                               check=True, capture_output=True, text=True).stdout.strip()

        def write(job):
            dst, keep = job
            out = 2 * sum(stems[s][0] for s in keep)
            out /= max(1, abs(out).max())
            wav = tmp / f'{dst.name}.out.wav'
            sf.write(wav, out, rate, subtype='FLOAT')
            dst = dst.with_name(dst.name + (src.suffix if video else '.m4a'))
            ffmpeg('-i', src, '-i', wav, *(['-map', '0:V:0', '-c:v', 'copy'] if video else []),
                   '-map', '1:a', '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart', dst)
            return dst

        with ThreadPoolExecutor() as pool:
            print(*pool.map(write, jobs.items()), sep='\n')

if __name__ == '__main__':
    main()
