from pathlib import Path
import time,sys,os
from faster_whisper import WhisperModel
root=Path(__file__).resolve().parents[1]
import runpy
decode_voice=runpy.run_path(str(root/'native'/'voice-engine.py'))['decode_voice']
start=time.monotonic()
model=WhisperModel(str(root/'assets'/'stt-small'),device='cpu',compute_type='int8',local_files_only=True,cpu_threads=4)
print('load seconds',round(time.monotonic()-start,2),flush=True)
for f in sorted(Path(sys.argv[1]).glob('*.wav')):
    start=time.monotonic()
    segs,info=model.transcribe(decode_voice(str(f)),language=None,multilingual=True,beam_size=3,vad_filter=True,condition_on_previous_text=False,initial_prompt='DI Dive, Antigravity, Gmail, WhatsApp, Telegram, Sharmin, ZoomBangla, Notepad, Playwright')
    print(f.name,repr(' '.join(s.text.strip() for s in segs)),round(time.monotonic()-start,2),flush=True)
