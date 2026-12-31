import base64, io, itertools, json, math, os, queue, re, sys, threading, time, wave
from collections import deque

REPEAT_LOOP_RE = re.compile(r"(.{1,4})\1{4,}", re.UNICODE)
BENGALI_SCRIPT_RE = re.compile(r"[\u0980-\u09FF]")
NON_BN_INDIC_SCRIPT_RE = re.compile(r"[\u0900-\u097F\u0A00-\u0D7F]")


def emit(**data):
    print(json.dumps(data, ensure_ascii=True), flush=True)


def devices():
    import sounddevice as sd
    all_devices = sd.query_devices()
    apis = sd.query_hostapis()
    wasapi = next((i for i, x in enumerate(apis) if "WASAPI" in x["name"].upper()), None)
    candidates = [(i, x) for i, x in enumerate(all_devices) if x["max_input_channels"] > 0]
    preferred = [(i, x) for i, x in candidates if x["hostapi"] == wasapi]
    chosen = preferred or candidates
    default = apis[wasapi]["default_input_device"] if preferred else sd.default.device[0]
    return [
        {
            "id": i,
            "name": x["name"],
            "api": apis[x["hostapi"]]["name"],
            "default": i == default,
            "channels": int(x["max_input_channels"]),
            "rate": int(x["default_samplerate"]),
        }
        for i, x in chosen
    ]


def _resample_f32(np, s, src_rate, dst_rate):
    """Zero-scipy fast anti-aliased numpy resampler (<0.1ms per 100ms frame; eliminates 5.1s scipy cold import)."""
    if src_rate == dst_rate or s.size == 0:
        return s
    if src_rate == 48000 and dst_rate == 16000 and s.size >= 3:
        pad = np.pad(s, (1, 1), mode="edge")
        filtered = 0.25 * pad[:-2] + 0.50 * pad[1:-1] + 0.25 * pad[2:]
        return filtered[::3].astype(np.float32)
    out_len = max(1, int(round(s.size * float(dst_rate) / float(src_rate))))
    if dst_rate < src_rate:
        ratio = max(2, int(round(float(src_rate) / float(dst_rate))))
        kernel = np.ones(ratio, dtype=np.float32) / float(ratio)
        s = np.convolve(s, kernel, mode="same").astype(np.float32)
    x_old = np.linspace(0.0, 1.0, num=s.size, endpoint=False, dtype=np.float32)
    x_new = np.linspace(0.0, 1.0, num=out_len, endpoint=False, dtype=np.float32)
    return np.interp(x_new, x_old, s).astype(np.float32)


def _resolve_device_rate(sd, d):
    dev_id = d["id"]
    native_rate = int(d.get("rate") or 48000)
    for candidate_sr in (native_rate, 16000, 48000, 44100):
        try:
            sd.check_input_settings(device=dev_id, samplerate=candidate_sr, channels=1, dtype="int16")
            return candidate_sr
        except Exception:
            continue
    return native_rate


def _probe_device(sd, np, d, duration_s=0.10):
    try:
        rate = _resolve_device_rate(sd, d)
        with sd.RawInputStream(device=d["id"], samplerate=rate, channels=1, dtype="int16") as probe:
            raw, _ = probe.read(int(rate * duration_s))
            data = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
            rms = float(np.sqrt(np.mean(data * data))) if data.size else 0.0
            peak = float(np.max(np.abs(data))) if data.size else 0.0
            clip_pct = float(np.mean(np.abs(data) >= 0.985) * 100.0) if data.size else 0.0
            return {"rms": rms, "peak": peak, "clippingPct": clip_pct, "samplerate": rate}
    except Exception:
        return {"rms": 0.0, "peak": 0.0, "clippingPct": 0.0, "samplerate": int(d.get("rate") or 48000)}


def _warm_vad():
    import numpy as np
    from faster_whisper.vad import get_speech_timestamps, VadOptions
    opts = VadOptions(threshold=0.34, min_speech_duration_ms=110, min_silence_duration_ms=180, speech_pad_ms=120)
    get_speech_timestamps(np.zeros(16000, dtype=np.float32), opts)
    return get_speech_timestamps, opts


def _select_and_cache_auto_device(sd, np, available):
    """Pre-probes WASAPI endpoints ONCE at daemon boot so start_capture opens in <10ms without cold re-probing."""
    if not available:
        return None
    default_dev = next((d for d in available if d["default"]), None) or available[0]
    st_def = _probe_device(sd, np, default_dev, duration_s=0.10)
    if st_def["rms"] >= 0.00035 or len(available) == 1:
        return {
            "device": default_dev,
            "requestedName": default_dev["name"],
            "samplerate": st_def["samplerate"],
            "fallbackUsed": False,
        }
    best = None
    best_st = None
    for other in available:
        if other["id"] == default_dev["id"]:
            continue
        st = _probe_device(sd, np, other, duration_s=0.10)
        if st["rms"] >= max(0.00005, st_def["rms"] * 2.5):
            if best is None or st["rms"] > best_st["rms"]:
                best = other
                best_st = st
    if best is not None:
        return {
            "device": best,
            "requestedName": default_dev["name"],
            "samplerate": best_st["samplerate"],
            "fallbackUsed": True,
        }
    return {
        "device": default_dev,
        "requestedName": default_dev["name"],
        "samplerate": st_def["samplerate"],
        "fallbackUsed": False,
    }


def _create_standby_stream(sd, target_dev, sr):
    """Creates a stopped WASAPI RawInputStream (0% CPU, 0 recording while stopped) so st.start() resumes in <2ms!"""
    dev_id = target_dev["id"]
    blk = int(sr * 0.08)
    q_blocks = queue.Queue(maxsize=240)
    drop_cnt = [0]
    active_gate = [False]

    def cb(indata, frames, timing, status):
        if not active_gate[0]:
            return
        if status and status.input_overflow:
            drop_cnt[0] += 1
        try:
            q_blocks.put_nowait(bytes(indata))
        except queue.Full:
            drop_cnt[0] += 1

    st = sd.RawInputStream(device=dev_id, samplerate=sr, channels=1, dtype="int16", blocksize=blk, callback=cb)
    st.start()
    st.stop()
    return {
        "stream": st,
        "device": target_dev,
        "deviceId": dev_id,
        "samplerate": sr,
        "blocks": q_blocks,
        "dropped": drop_cnt,
        "gate": active_gate,
    }


def _run_capture_session(
    requested="auto",
    stream_rate=16000,
    control_queue=None,
    prewarmed_vad=None,
    device_cache=None,
):
    import numpy as np
    import sounddevice as sd

    get_speech_timestamps, opts = prewarmed_vad if prewarmed_vad is not None else _warm_vad()

    cached_available = device_cache.get("devices") if isinstance(device_cache, dict) else None
    cached_auto = device_cache.get("auto") if isinstance(device_cache, dict) else None
    cached_rates = device_cache.setdefault("rates", {}) if isinstance(device_cache, dict) else {}

    fallback_used = False
    tried_hotswap = False
    preset_sr = None

    if str(requested) == "auto" and cached_auto and cached_auto.get("device"):
        available = cached_available or [cached_auto["device"]]
        selected = cached_auto["device"]
        requested_name = cached_auto.get("requestedName") or selected["name"]
        fallback_used = bool(cached_auto.get("fallbackUsed"))
        tried_hotswap = fallback_used
        preset_sr = int(cached_auto.get("samplerate") or selected["rate"])
    else:
        available = cached_available if (cached_available and str(requested) != "auto") else devices()
        if isinstance(device_cache, dict):
            device_cache["devices"] = available
        selected = next((d for d in available if str(d["id"]) == str(requested)), None)
        if selected is None and str(requested) != "auto":
            # Refresh once in case a USB/Bluetooth headset was just plugged in
            available = devices()
            if isinstance(device_cache, dict):
                device_cache["devices"] = available
            selected = next((d for d in available if str(d["id"]) == str(requested)), None)
            if selected is None:
                raise ValueError("Selected microphone no longer exists")
        selected = selected or next((d for d in available if d["default"]), None) or next(iter(available), None)
        if not selected:
            raise RuntimeError("No microphone input device found")
        requested_name = selected["name"]
        preset_sr = cached_rates.get(selected["id"])

    standby_holder = device_cache.get("standby") if isinstance(device_cache, dict) else None
    using_standby = False

    def close_standby():
        if isinstance(device_cache, dict) and device_cache.get("standby"):
            old_sb = device_cache.pop("standby", None)
            try:
                old_sb["gate"][0] = False
                old_sb["stream"].stop()
                old_sb["stream"].close()
            except Exception:
                pass

    def open_stream_for(target_dev, fast_sr=None):
        nonlocal using_standby, standby_holder
        dev_id = target_dev["id"]
        if standby_holder and standby_holder.get("deviceId") == dev_id:
            while not standby_holder["blocks"].empty():
                try:
                    standby_holder["blocks"].get_nowait()
                except queue.Empty:
                    break
            standby_holder["dropped"][0] = 0
            standby_holder["gate"][0] = True
            standby_holder["stream"].start()
            using_standby = True
            return (
                standby_holder["stream"],
                standby_holder["samplerate"],
                standby_holder["blocks"],
                standby_holder["dropped"],
            )

        close_standby()
        sr = int(fast_sr) if fast_sr else (cached_rates.get(dev_id) or _resolve_device_rate(sd, target_dev))
        cached_rates[dev_id] = sr
        if isinstance(device_cache, dict):
            sb = _create_standby_stream(sd, target_dev, sr)
            device_cache["standby"] = sb
            standby_holder = sb
            sb["gate"][0] = True
            sb["stream"].start()
            using_standby = True
            return sb["stream"], sr, sb["blocks"], sb["dropped"]

        blk = int(sr * 0.08)
        q_blocks = queue.Queue(maxsize=240)
        drop_cnt = [0]

        def cb(indata, frames, timing, status):
            if status and status.input_overflow:
                drop_cnt[0] += 1
            try:
                q_blocks.put_nowait(bytes(indata))
            except queue.Full:
                drop_cnt[0] += 1

        st = sd.RawInputStream(device=dev_id, samplerate=sr, channels=1, dtype="int16", blocksize=blk, callback=cb)
        st.start()
        using_standby = False
        return st, sr, q_blocks, drop_cnt

    finish_flag = False
    cancel_flag = False

    def check_control():
        nonlocal finish_flag, cancel_flag
        if control_queue is None:
            return
        while True:
            try:
                msg = control_queue.get_nowait()
            except queue.Empty:
                break
            cmd = msg.get("cmd") if isinstance(msg, dict) else str(msg).strip()
            if cmd == "finish":
                finish_flag = True
            elif cmd == "cancel":
                cancel_flag = True

    pre = deque(maxlen=8)          # 800ms pre-roll preserves initial Bengali syllables
    recent_vad = deque(maxlen=4)   # 320ms sliding un-amplified VAD window (~4 blocks of 80ms)
    audio = []
    manual_audio = []
    onset = False
    last_voice = 0.0
    speech_start = 0.0
    start = time.monotonic()
    count = 0
    raw_peak = 0.0
    noise_floor = 0.002
    noise_samples = []
    gain = 1.5
    last_speech_prob = 0.0
    stream_rate = 24000 if int(stream_rate) == 24000 else 16000

    def chunk_event(pcm):
        if stream_rate == 24000:
            samples = np.frombuffer(pcm, dtype="<i2").astype(np.float32) / 32768.0
            up = _resample_f32(np, samples, 16000, 24000)
            pcm = (np.clip(up, -0.99, 0.99) * 32767.0).astype("<i2").tobytes()
        emit(type="audio_chunk", audioBase64=base64.b64encode(pcm).decode())

    try:
        stream, rate, blocks, dropped = open_stream_for(selected, fast_sr=preset_sr)
    except Exception:
        # Cached device invalidated (hot-unplugged): re-probe live devices once!
        available = devices()
        if isinstance(device_cache, dict):
            device_cache["devices"] = available
            device_cache["auto"] = _select_and_cache_auto_device(sd, np, available)
        selected = (
            next((d for d in available if str(d["id"]) == str(requested)), None)
            if str(requested) != "auto"
            else (device_cache["auto"]["device"] if isinstance(device_cache, dict) and device_cache.get("auto") else next((d for d in available if d["default"]), None))
        ) or next(iter(available), None)
        if not selected:
            raise RuntimeError("No working microphone input device found")
        stream, rate, blocks, dropped = open_stream_for(selected, fast_sr=None)

    try:
        # Emit listening IMMEDIATELY (<25ms on warm daemon) so zero initial words are lost!
        emit(
            type="listening",
            device=selected["name"],
            selectedDevice=requested_name,
            actualDevice=selected["name"],
            fallbackUsed=fallback_used,
            api=selected["api"],
            sampleRate=rate,
            deviceId=selected["id"],
        )

        while time.monotonic() - start < 90:
            check_control()
            if cancel_flag:
                emit(type="cancelled", message="Voice capture cancelled")
                return
            if finish_flag:
                break
            try:
                raw = blocks.get(timeout=0.08)
            except queue.Empty:
                if not onset and time.monotonic() - start > 20:
                    break
                continue

            now = time.monotonic()
            count += 1
            s = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
            if rate != 16000:
                s = _resample_f32(np, s, rate, 16000)
            raw_abs_max = float(np.max(np.abs(s))) if s.size else 0.0
            s = (s - (float(np.mean(s)) if s.size else 0.0)).astype(np.float32)
            rms = float(np.sqrt(np.mean(s * s))) if s.size else 0.0
            clip_pct = float(np.mean(np.abs(s) >= 0.985) * 100.0) if s.size else 0.0
            raw_peak = max(raw_peak, raw_abs_max)

            # Runtime zero-signal hot-swap if default mic went mute mid-session
            if str(requested) == "auto" and not tried_hotswap and count == 3 and raw_peak < 0.000015:
                tried_hotswap = True
                if len(available) <= 1:
                    available = devices()
                best = None
                best_stats = None
                for other in available:
                    if other["id"] == selected["id"]:
                        continue
                    st = _probe_device(sd, np, other, duration_s=0.10)
                    if st["rms"] >= 0.000015:
                        if best is None or (st["clippingPct"] < best_stats["clippingPct"]):
                            best = other
                            best_stats = st
                if best is not None:
                    try:
                        stream.stop()
                        stream.close()
                    except Exception:
                        pass
                    selected = best
                    fallback_used = True
                    if isinstance(device_cache, dict):
                        device_cache["auto"] = {
                            "device": selected,
                            "requestedName": requested_name,
                            "samplerate": best_stats["samplerate"],
                            "fallbackUsed": True,
                        }
                    stream, rate, blocks, dropped = open_stream_for(selected, fast_sr=best_stats["samplerate"])
                    emit(type="notice", message="Default microphone had zero signal; switched to " + selected["name"])
                    emit(
                        type="listening",
                        device=selected["name"],
                        selectedDevice=requested_name,
                        actualDevice=selected["name"],
                        fallbackUsed=True,
                        api=selected["api"],
                        sampleRate=rate,
                        deviceId=selected["id"],
                    )
                    continue

            if not onset and count <= 4:
                if rms < 0.018:
                    noise_samples.append(rms)
                    noise_floor = min(0.018, max(0.00015, float(sum(noise_samples) / len(noise_samples))))
            elif not onset and rms < noise_floor * 1.35:
                noise_floor = max(0.00015, noise_floor * 0.85 + rms * 0.15)
            elif onset and rms < noise_floor:
                noise_floor = max(0.00015, noise_floor * 0.90 + rms * 0.10)

            # Output AGC capped <= 4.5x; only adapts upward above noise floor and decays gently toward 1.5x in silence
            agc_gate = max(noise_floor * 1.6, 0.0012)
            if rms > agc_gate:
                target = min(4.5, max(1.0, 0.055 / max(rms, 0.0012)))
                gain = min(4.5, max(1.0, 0.65 * gain + 0.35 * target))
            elif gain > 1.5:
                gain = max(1.5, 0.85 * gain + 0.15 * 1.5)
            s_norm = np.clip(s * gain, -0.98, 0.98).astype(np.float32)
            pcm = (s_norm * 32767).astype("<i2").tobytes()
            recent_vad.append(s)
            pre.append(pcm)
            if not onset:
                manual_audio.append(pcm)

            if count % 2 == 0:
                speech = False
                if len(recent_vad) >= 2:
                    vad_buf = np.concatenate(recent_vad)
                    ambient_gate = max(noise_floor * 1.55, 0.0009)
                    tail_buf = np.concatenate(list(recent_vad)[-2:])
                    tail_rms = float(np.sqrt(np.mean(tail_buf * tail_buf))) if tail_buf.size else 0.0
                    speech_segs = get_speech_timestamps(vad_buf, opts)
                    has_vad = bool(speech_segs)
                    if onset and rms < ambient_gate:
                        # Background silence on current block: never re-trigger last_voice unless
                        # Silero VAD sees clear speech above noise floor in the newly arrived 160ms tail.
                        if has_vad and tail_rms >= max(noise_floor * 2.2, 0.0016):
                            speech = bool(get_speech_timestamps(tail_buf, opts))
                        else:
                            speech = False
                    else:
                        speech = has_vad and (rms >= ambient_gate or tail_rms >= ambient_gate)
                    last_speech_prob = 0.92 if speech else 0.05
                    if speech:
                        last_voice = now
                        if not onset:
                            onset = True
                            speech_start = now
                            emit(type="speech", speechProb=last_speech_prob)
                            audio.extend(pre)
                            for part in pre:
                                chunk_event(part)
                emit(
                    type="level",
                    rms=round(rms, 6),
                    db=round(20 * math.log10(max(rms, 1e-8)), 1),
                    peak=round(raw_peak, 6),
                    noiseFloor=round(noise_floor, 6),
                    clippingPct=round(clip_pct, 2),
                    speechProb=round(last_speech_prob, 2),
                    frames=count,
                    dropped=dropped[0],
                    gain=round(gain, 1),
                )
                if dropped[0]:
                    emit(type="notice", message="Audio input overflow; try a different microphone")

            if onset:
                if not audio or audio[-1] is not pcm:
                    audio.append(pcm)
                    chunk_event(pcm)
                # Adaptive endpointing: 0.90s short commands (<2.0s), 1.25s longer compound utterances (>=2.0s)
                adaptive_silence = 1.25 if (last_voice - speech_start) >= 2.0 else 0.90
                if now - last_voice > adaptive_silence:
                    break
            elif now - start > 20:
                break
    finally:
        try:
            if using_standby and standby_holder:
                standby_holder["gate"][0] = False
                standby_holder["stream"].stop()
            else:
                stream.stop()
                stream.close()
        except Exception:
            close_standby()

    final_silence_need = 1.25 if (last_voice - speech_start) >= 2.0 else 0.90
    if dropped[0] or (onset and not finish_flag and time.monotonic() - start >= 90 and time.monotonic() - last_voice < final_silence_need):
        emit(type="incomplete_audio", device=selected["name"], frames=count, dropped=dropped[0], message="Audio overflow or maximum recording time reached. No incomplete command executed.")
        return

    if not onset:
        if not finish_flag or raw_peak < 0.00015 or count < 3:
            emit(type="no_speech", peak=round(raw_peak, 6), frames=count, dropped=dropped[0], device=selected["name"], fallbackUsed=fallback_used)
            return
        audio = manual_audio
        emit(type="speech", manual=True)
        for part in audio:
            chunk_event(part)

    pcm_all = b"".join(audio)
    out = io.BytesIO()
    with wave.open(out, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(16000)
        wav.writeframes(pcm_all)
    emit(
        type="audio",
        audioBase64=base64.b64encode(out.getvalue()).decode(),
        mimeType="audio/wav",
        peak=round(raw_peak, 6),
        noiseFloor=round(noise_floor, 6),
        frames=count,
        dropped=dropped[0],
        device=selected["name"],
        fallbackUsed=fallback_used,
    )


def capture():
    requested = sys.argv[2] if len(sys.argv) > 2 else "auto"
    sr = 24000 if len(sys.argv) > 3 and sys.argv[3] == "24000" else 16000
    ctrl_q = queue.Queue()

    def listen_stdin():
        for line in sys.stdin:
            s = line.strip()
            if s in ("finish", "cancel"):
                ctrl_q.put(s)
                break

    threading.Thread(target=listen_stdin, daemon=True).start()
    _run_capture_session(requested=requested, stream_rate=sr, control_queue=ctrl_q, prewarmed_vad=None)


def capture_worker_loop():
    """Persistent hot WASAPI + Silero VAD daemon: keeps sounddevice, numpy, Silero VAD, and cached working WASAPI device ID warm in RAM with mic CLOSED while idle (<30ms start_capture)."""
    import numpy as np
    import sounddevice as sd
    vad_pair = _warm_vad()
    cmd_q = queue.Queue()

    def reader():
        for raw_line in sys.stdin:
            s = raw_line.strip()
            if not s:
                continue
            try:
                cmd_q.put(json.loads(s))
            except Exception:
                cmd_q.put({"cmd": s})
        cmd_q.put({"cmd": "eof"})

    threading.Thread(target=reader, daemon=True).start()
    try:
        init_devs = devices()
        auto_pick = _select_and_cache_auto_device(sd, np, init_devs)
    except Exception:
        init_devs = []
        auto_pick = None

    device_cache = {
        "devices": init_devs,
        "auto": auto_pick,
        "rates": {auto_pick["device"]["id"]: auto_pick["samplerate"]} if auto_pick and auto_pick.get("device") else {},
        "standby": None,
    }
    if auto_pick and auto_pick.get("device"):
        try:
            device_cache["standby"] = _create_standby_stream(sd, auto_pick["device"], int(auto_pick["samplerate"]))
        except Exception:
            device_cache["standby"] = None

    emit(
        type="capture_worker_ready",
        devices=init_devs,
        cachedDevice=auto_pick["device"]["name"] if auto_pick and auto_pick.get("device") else None,
        cachedDeviceId=auto_pick["device"]["id"] if auto_pick and auto_pick.get("device") else None,
        cachedSampleRate=auto_pick["samplerate"] if auto_pick else None,
    )

    while True:
        msg = cmd_q.get()
        cmd = msg.get("cmd") if isinstance(msg, dict) else str(msg)
        if cmd in ("eof", "quit"):
            if device_cache.get("standby"):
                try:
                    device_cache["standby"]["gate"][0] = False
                    device_cache["standby"]["stream"].stop()
                    device_cache["standby"]["stream"].close()
                except Exception:
                    pass
            break
        if cmd in ("finish", "cancel"):
            continue
        if cmd == "devices":
            try:
                refresh = bool(msg.get("refresh")) if isinstance(msg, dict) else False
                if refresh or not device_cache.get("devices"):
                    fresh = devices()
                    device_cache["devices"] = fresh
                    if refresh:
                        device_cache["auto"] = _select_and_cache_auto_device(sd, np, fresh)
                emit(type="devices", devices=device_cache["devices"])
            except Exception as exc:
                emit(type="error", message=str(exc))
        elif cmd in ("capture", "start_capture"):
            req_dev = msg.get("device", "auto") if isinstance(msg, dict) else "auto"
            sr = msg.get("streamRate", 16000) if isinstance(msg, dict) else 16000
            try:
                _run_capture_session(
                    requested=req_dev,
                    stream_rate=sr,
                    control_queue=cmd_q,
                    prewarmed_vad=vad_pair,
                    device_cache=device_cache,
                )
            except Exception as exc:
                emit(type="error", message=str(exc))


def decode_voice(source):
    import av
    import numpy as np

    samples = []
    count = 0
    with av.open(source, mode="r") as container:
        resampler = av.AudioResampler(format="s16", layout="mono", rate=16000)
        for frame in itertools.chain(container.decode(audio=0), [None]):
            if frame is not None:
                frame.pts = None
            for block in resampler.resample(frame):
                count += block.samples
                if count > 16000 * 100:
                    raise ValueError("Voice clip exceeds limit")
                samples.append(block.to_ndarray().reshape(-1))
    if not samples:
        raise ValueError("No audio was decoded")
    return np.concatenate(samples).astype(np.float32) / 32768.0


def load_model():
    from faster_whisper import WhisperModel
    threads = min(8, max(2, os.cpu_count() or 4))
    return WhisperModel(sys.argv[2], device="cpu", compute_type="int8", local_files_only=True, cpu_threads=threads)


def _check_transcript_quality(parts, info, language_hint):
    """Rejects Whisper repetition loops, non-speech noise, wrong-script Indic hallucinations on Bengali, and low-confidence foreign drift."""
    text = " ".join(s.text.strip() for s in parts).strip()
    if not text:
        return {"lowQuality": False, "reason": ""}
    if REPEAT_LOOP_RE.search(text):
        return {"lowQuality": True, "reason": "repetition_loop_detected"}
    detected_lang = str(getattr(info, "language", "") or "").lower()
    lang_prob = float(getattr(info, "language_probability", 1.0) or 0.0)
    hint_norm = str(language_hint or "auto").strip().lower()
    if (detected_lang == "bn" or hint_norm.startswith("bn")) and NON_BN_INDIC_SCRIPT_RE.search(text) and not BENGALI_SCRIPT_RE.search(text):
        return {"lowQuality": True, "reason": f"script_mismatch_for_bn:{detected_lang or hint_norm}"}
    if hint_norm == "auto" and detected_lang and detected_lang not in ("en", "bn") and lang_prob < 0.65:
        return {"lowQuality": True, "reason": f"low_lang_confidence:{detected_lang}:{lang_prob:.2f}"}
    max_cr = max((float(s.compression_ratio) for s in parts), default=0.0)
    min_lp = min((float(s.avg_logprob) for s in parts), default=0.0)
    max_ns = max((float(s.no_speech_prob) for s in parts), default=0.0)
    if max_cr > 2.6:
        return {"lowQuality": True, "reason": f"high_compression_ratio:{max_cr:.2f}"}
    if max_ns > 0.88 and min_lp < -0.95:
        return {"lowQuality": True, "reason": f"likely_non_speech:{max_ns:.2f}"}
    if min_lp < -1.35:
        return {"lowQuality": True, "reason": f"low_logprob:{min_lp:.2f}"}
    return {"lowQuality": False, "reason": ""}


def transcribe(model, line):
    data = json.loads(line)
    raw = io.BytesIO(base64.b64decode(data["audioBase64"]))
    pcm = decode_voice(raw)
    hint = str(data.get("languageHint") or "auto").strip().lower()
    lang_arg = "bn" if hint.startswith("bn") else ("en" if hint.startswith("en") else None)
    # Never feed Bengali or mixed-script initial_prompt into whisper-small: it induces 20s+ token repetition loops.
    prompt = (
        "DI Dive, Antigravity, Claude, Codex, DeepSeek, Gmail, WhatsApp, Chrome, Calculator, Notepad"
        if lang_arg == "en"
        else None
    )
    # Keep multilingual=False + repetition_penalty + no_repeat_ngram_size to eliminate small-model Bengali loops and French drift.
    segs, info = model.transcribe(
        pcm,
        language=lang_arg,
        multilingual=False,
        beam_size=1,
        temperature=0.0,
        vad_filter=True,
        condition_on_previous_text=False,
        repetition_penalty=1.15,
        no_repeat_ngram_size=3,
        initial_prompt=prompt,
    )
    parts = list(segs)
    quality = _check_transcript_quality(parts, info, hint if lang_arg is None else lang_arg)
    raw_text = " ".join(s.text.strip() for s in parts).strip()
    if quality["lowQuality"]:
        emit(
            type="transcript",
            transcript="",
            rawCandidate=raw_text[:180],
            lowQuality=True,
            reason=quality["reason"],
            detectedLang=info.language,
            languageProbability=round(float(info.language_probability), 3),
            bcp47={"bn": "bn-BD", "en": "en-US", "hi": "hi-IN"}.get(info.language, info.language),
        )
        return
    emit(
        type="transcript",
        transcript=raw_text,
        lowQuality=False,
        detectedLang=info.language,
        languageProbability=round(float(info.language_probability), 3),
        bcp47={"bn": "bn-BD", "en": "en-US", "hi": "hi-IN"}.get(info.language, info.language),
    )


if __name__ == "__main__":
    try:
        op = sys.argv[1] if len(sys.argv) > 1 else ""
        if op == "capture":
            capture()
        elif op in ("daemon", "capture_worker"):
            capture_worker_loop()
        elif op == "devices":
            emit(type="devices", devices=devices())
        elif op == "transcribe":
            transcribe(load_model(), sys.stdin.readline())
        elif op == "worker":
            model = load_model()
            emit(type="worker_ready")
            while True:
                line = sys.stdin.readline()
                if not line:
                    break
                if not line.strip():
                    continue
                try:
                    transcribe(model, line)
                except Exception as exc:
                    emit(type="error", message=str(exc))
                del line
        else:
            raise ValueError("Unknown voice operation")
    except Exception as exc:
        emit(type="error", message=str(exc))
        sys.exit(1)
