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

/** Normalises common Persian/Arabic artefacts the engines emit. */
export function normalizeDictation(text: string): string {
  return text
    .replace(/\u064A/g, "\u06CC") // arabic yeh -> persian yeh
    .replace(/\u0643/g, "\u06A9") // arabic kaf -> persian kaf
    .replace(/[\u0660-\u0669]/g, (digit) => String.fromCharCode(digit.charCodeAt(0) - 0x0660 + 0x06F0))
    .replace(/\s*\u200C\s*/g, "\u200C")
    .replace(/\s+/g, " ")
    .trim();
}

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
  /** Live, not-yet-final transcript while the user is still speaking. */
  interim: string;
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
  const [interim, setInterim] = useState("");
  const meterRef = useRef<{ stream: MediaStream; context: AudioContext; frame: number } | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const onTextRef = useRef(onText);
  onTextRef.current = onText;
  const stopMeterRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const secure = window.isSecureContext !== false;
    setSupported(recognitionCtor() !== null && secure);
    return () => {
      recognitionRef.current?.onresult && (recognitionRef.current.onresult = null);
      try { recognitionRef.current?.abort(); } catch { /* already stopped */ }
      stopMeterRef.current?.();
      if (silenceTimer.current) clearTimeout(silenceTimer.current);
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

  const silenceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearSilenceTimer = useCallback(() => {
    if (silenceTimer.current) clearTimeout(silenceTimer.current);
    silenceTimer.current = null;
  }, []);

  const stop = useCallback(() => {
    clearSilenceTimer();
    try { recognitionRef.current?.stop(); } catch { /* not running */ }
    stopMeter();
    setInterim("");
    setListening(false);
  }, [clearSilenceTimer, stopMeter]);

  const toggle = useCallback(() => {
    if (listening) {
      stop();
      return;
    }
    const Ctor = recognitionCtor();
    if (!Ctor) return;
    const recognition = new Ctor();
    recognition.lang = lang;
    // Continuous dictation with interim feedback: the user sees the words while speaking
    // and the turn is released when the browser marks it final or after a short silence.
    recognition.continuous = true;
    recognition.interimResults = true;
    const armSilence = () => {
      clearSilenceTimer();
      silenceTimer.current = setTimeout(() => {
        try { recognition.stop(); } catch { /* already stopped */ }
        setListening(false);
      }, 2500);
    };
    recognition.onresult = (event) => {
      let finalText = "";
      let interimText = "";
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        const transcript = result?.[0]?.transcript ?? "";
        if (result?.isFinal) finalText += transcript;
        else interimText += transcript;
      }
      const finalTrimmed = normalizeDictation(finalText);
      if (finalTrimmed) {
        setInterim("");
        onTextRef.current(finalTrimmed);
      } else {
        setInterim(normalizeDictation(interimText));
      }
      armSilence();
    };
    recognition.onerror = (event) => {
      // A normal stop reports "aborted"; it is not a failure and must not alarm the user.
      if (event.error === "aborted") return;
      setError(event.error ?? "speech_error");
      clearSilenceTimer();
      setInterim("");
      setListening(false);
    };
    recognition.onend = () => { clearSilenceTimer(); setInterim(""); setListening(false); stopMeter(); };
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
  }, [clearSilenceTimer, lang, listening, startMeter, stop, stopMeter]);

  stopMeterRef.current = stopMeter;

  return { supported, listening, interim, level, error, toggle, stop };
}
