"""Explicit provisioning of the multilingual local STT model from its official repository."""
from pathlib import Path
import os
# Use standard HTTP transport on Windows where the Xet cache may be unavailable.
os.environ.setdefault('HF_HUB_DISABLE_XET','1')
from huggingface_hub import snapshot_download
target=Path(__file__).resolve().parents[1]/'assets'/'stt-small'
snapshot_download(repo_id='Systran/faster-whisper-small',local_dir=str(target),
                  allow_patterns=['config.json','model.bin','tokenizer.json','vocabulary.*','preprocessor_config.json'])
from faster_whisper import WhisperModel
WhisperModel(str(target),device='cpu',compute_type='int8',local_files_only=True,cpu_threads=4)
print('Local multilingual speech model loaded:',target)
