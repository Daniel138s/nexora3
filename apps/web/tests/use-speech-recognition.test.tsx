/**
 * Browser dictation is a zero-cost, client-only feature: it must expose support only when
 * the API exists, deliver the final transcript to the composer, and always stop cleanly.
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeDictation, useSpeechRecognition } from "@/features/assistant/use-speech-recognition";

type FakeRecognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  started: boolean;
  stop: () => void;
  abort: () => void;
  onresult: ((event: unknown) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
};

let last: FakeRecognition | null = null;

function installFake(available: boolean) {
  Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });
  class Recognition implements FakeRecognition {
    lang = "";
    continuous = false;
    interimResults = false;
    onresult: ((event: unknown) => void) | null = null;
    onerror: ((event: { error?: string }) => void) | null = null;
    onend: (() => void) | null = null;
    started = false;
    start() { this.started = true; last = this; }
    stop() { this.started = false; this.onend?.(); }
    abort() { this.started = false; }
  }
  if (available) (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition = Recognition;
  else delete (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition;
}

afterEach(() => {
  installFake(false);
  last = null;
});

describe("useSpeechRecognition", () => {
  it("reports unsupported browsers without offering a broken control", () => {
    installFake(false);
    const { result } = renderHook(() => useSpeechRecognition({ lang: "fa-IR", onText: vi.fn() }));
    expect(result.current.supported).toBe(false);
    act(() => result.current.toggle());
    expect(result.current.listening).toBe(false);
  });

  it("starts in Persian and appends the final transcript to the draft", () => {
    installFake(true);
    const onText = vi.fn();
    const { result } = renderHook(() => useSpeechRecognition({ lang: "fa-IR", onText }));
    expect(result.current.supported).toBe(true);

    act(() => result.current.toggle());
    expect(result.current.listening).toBe(true);
    expect(last?.lang).toBe("fa-IR");
    // Round v16 contract: continuous dictation with interim feedback.
    expect(last?.continuous).toBe(true);
    expect(last?.interimResults).toBe(true);

    act(() => {
      last?.onresult?.({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: "فردا جلسه دارم" }, length: 1 }] });
    });
    expect(onText).toHaveBeenCalledWith("فردا جلسه دارم");

    act(() => result.current.toggle());
    expect(result.current.listening).toBe(false);
  });

  it("surfaces a microphone error and stops listening", () => {
    installFake(true);
    const { result } = renderHook(() => useSpeechRecognition({ lang: "en-US", onText: vi.fn() }));
    act(() => result.current.toggle());
    act(() => { last?.onerror?.({ error: "not-allowed" }); });
    expect(result.current.listening).toBe(false);
    expect(result.current.error).toBe("not-allowed");
  });
});

describe("dictation transcript handling", () => {
  it("shows an interim transcript without releasing the turn", () => {
    installFake(true);
    const onText = vi.fn();
    const { result } = renderHook(() => useSpeechRecognition({ lang: "fa-IR", onText }));
    act(() => result.current.toggle());
    act(() => {
      last?.onresult?.({ resultIndex: 0, results: [{ isFinal: false, 0: { transcript: "فردا جلسه" }, length: 1 }] });
    });
    expect(result.current.interim).toBe("فردا جلسه");
    expect(onText).not.toHaveBeenCalled();
  });

  it("normalises Persian letters, digits and spacing", () => {
    expect(normalizeDictation("  سلام\u064A  \u0643ار ١٢٣  ")).toBe("سلامی کار ۱۲۳");
  });
});
