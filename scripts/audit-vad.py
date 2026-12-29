import numpy as np,sys,pathlib,math,json
from scipy.io.wavfile import read
from scipy.signal import resample_poly
from faster_whisper.vad import get_speech_timestamps,VadOptions
opts=VadOptions(threshold=.35,min_speech_duration_ms=110,min_silence_duration_ms=180,speech_pad_ms=100)
def detect(x):
    x=np.pad(x,(3200,8000))
    frames=[]
    gain=1
    for i in range(0,len(x)-1599,1600):
        s=x[i:i+1600]
        s=s-s.mean()
        rms=np.sqrt(np.mean(s*s))
        gain=.65*gain+.35*min(12,max(1,.045/max(rms,.0005)))
        frames.append(np.clip(s*gain,-.98,.98))
        if len(frames)>=4 and len(frames)%3==0 and get_speech_timestamps(np.concatenate(frames[-10:]),opts):return True
    return False
failed=[]
files=list(pathlib.Path(sys.argv[1]).glob('*.wav'))
for f in files:
    rate,data=read(f)
    data=data.astype('float32')/32768
    if data.ndim>1:data=data.mean(axis=1)
    d=math.gcd(rate,16000)
    if not detect(resample_poly(data,16000//d,rate//d)):failed.append(f.stem)
print(json.dumps(dict(audio=len(files),missed=failed,noiseFalsePositives=sum(detect(np.random.default_rng(i).normal(0,.005,24000).astype('float32')) for i in range(10)))))
