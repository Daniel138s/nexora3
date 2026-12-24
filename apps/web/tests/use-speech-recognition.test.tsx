/**
 * Browser dictation is a zero-cost, client-only feature: it must expose support only when
 * the API exists, deliver the final transcript to the composer, and always stop cleanly.
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useSpeechRecognition } from "@/features/assistant/use-speech-recognition";

type FakeRecognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((event: unknown) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
};

let last: FakeRecognition | null = null;

function installFake(available: boolean) {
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
    expect(last?.interimResults).toBe(false);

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
