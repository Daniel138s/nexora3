"use client";

/**
 * Browser-native dictation (Web Speech API) — zero cost, no server round trip.
 *
 * The transcript is delivered to the composer as text; nothing is sent automatically,
 * so the user still reviews and submits the message themselves. Unsupported browsers
 * get `supported: false` and no button, never a broken control.
 */
import { useCallback, useEffect, useRef, useState } from "react";

type SpeechAlternative = { transcript: string };
type SpeechResult = { isFinal: boolean; 0: SpeechAlternative; length: number };
type SpeechResultList = { length: number; [index: number]: SpeechResult };
type SpeechEvent = { resultIndex: number; results: SpeechResultList };
type SpeechErrorEvent = { error?: string };

type SpeechRecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((event: SpeechEvent) => void) | null;
  onerror: ((event: SpeechErrorEvent) => void) | null;
  onend: (() => void) | null;
};

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function recognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const scope = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

export type Dictation = {
  supported: boolean;
  listening: boolean;
  /** 0..1 microphone loudness while listening; 0 when unavailable. */
  level: number;
  error: string | null;
  toggle: () => void;
  stop: () => void;
};

export function useSpeechRecognition(options: {
  lang: string;
  onText: (text: string) => void;
}): Dictation {
  const { lang, onText } = options;
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [level, setLevel] = useState(0);
  const meterRef = useRef<{ stream: MediaStream; context: AudioContext; frame: number } | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const onTextRef = useRef(onText);
  onTextRef.current = onText;
  const stopMeterRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    setSupported(recognitionCtor() !== null);
    return () => {
      recognitionRef.current?.onresult && (recognitionRef.current.onresult = null);
      try { recognitionRef.current?.abort(); } catch { /* already stopped */ }
      stopMeterRef.current?.();
      recognitionRef.current = null;
    };
  }, []);

  const stopMeter = useCallback(() => {
    const meter = meterRef.current;
    meterRef.current = null;
    if (!meter) return;
    cancelAnimationFrame(meter.frame);
    for (const track of meter.stream.getTracks()) track.stop();
    void meter.context.close().catch(() => undefined);
    setLevel(0);
  }, []);

  /** Best-effort loudness meter; a denied or unsupported microphone never blocks dictation. */
  const startMeter = useCallback(async () => {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const Context = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Context) { for (const track of stream.getTracks()) track.stop(); return; }
      const context = new Context();
      const source = context.createMediaStreamSource(stream);
      const analyser = context.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        if (!meterRef.current) return;
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (const value of data) sum += value * value;
        setLevel(Math.min(1, Math.sqrt(sum / data.length) / 90));
        meterRef.current.frame = requestAnimationFrame(tick);
      };
      meterRef.current = { stream, context, frame: 0 };
      meterRef.current.frame = requestAnimationFrame(tick);
    } catch {
      setLevel(0);
    }
  }, []);

  const stop = useCallback(() => {
    try { recognitionRef.current?.stop(); } catch { /* not running */ }
    stopMeter();
    setListening(false);
  }, [stopMeter]);

  const toggle = useCallback(() => {
    if (listening) {
      stop();
      return;
    }
    const Ctor = recognitionCtor();
    if (!Ctor) return;
    const recognition = new Ctor();
    recognition.lang = lang;
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.onresult = (event) => {
      let text = "";
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        if (result?.isFinal) text += result[0]?.transcript ?? "";
      }
      const trimmed = text.trim();
      if (trimmed) onTextRef.current(trimmed);
    };
    recognition.onerror = (event) => {
      setError(event.error ?? "speech_error");
      setListening(false);
    };
    recognition.onend = () => { setListening(false); stopMeter(); };
    recognitionRef.current = recognition;
    setError(null);
    try {
      recognition.start();
      setListening(true);
      void startMeter();
    } catch {
      setError("speech_start_failed");
      setListening(false);
    }
  }, [lang, listening, startMeter, stop, stopMeter]);

  stopMeterRef.current = stopMeter;

  return { supported, listening, level, error, toggle, stop };
}
