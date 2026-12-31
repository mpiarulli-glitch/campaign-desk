"use client";

import { useEffect, useRef, useState } from "react";
import {
  answerSalesQuestion,
  buildSalesBriefing,
  type JarvisBeat,
  type SalesBriefInput,
} from "@/lib/sales/jarvis-brief";

type SpeechRec = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start: () => void;
  stop: () => void;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
};

function recognition(): SpeechRec | null {
  const host = window as Window & {
    SpeechRecognition?: new () => SpeechRec;
    webkitSpeechRecognition?: new () => SpeechRec;
  };
  const Ctor = host.SpeechRecognition || host.webkitSpeechRecognition;
  return Ctor ? new Ctor() : null;
}

function pickVoice() {
  const voices = window.speechSynthesis?.getVoices() || [];
  return (
    voices.find((voice) => /UK English Male|Daniel|Google UK English Male/i.test(voice.name)) ||
    voices.find((voice) => /en-GB/i.test(voice.lang) && /male|daniel|george|ryan|arthur/i.test(voice.name)) ||
    null
  );
}

function loadVoices() {
  const synth = window.speechSynthesis;
  if (!synth) return Promise.resolve([] as SpeechSynthesisVoice[]);
  const ready = synth.getVoices();
  if (ready.length) return Promise.resolve(ready);
  return new Promise<SpeechSynthesisVoice[]>((resolve) => {
    const done = () => {
      synth.removeEventListener("voiceschanged", done);
      resolve(synth.getVoices());
    };
    synth.addEventListener("voiceschanged", done);
    window.setTimeout(done, 700);
  });
}

export function JarvisConsole({
  snapshot,
  shareToken,
  callout,
}: {
  snapshot: SalesBriefInput | null;
  shareToken?: string;
  callout?: { id: string; line: string } | null;
}) {
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<"idle" | "boot" | "speak" | "listen">("idle");
  const [caption, setCaption] = useState("Tap JARVIS for a spoken sales briefing.");
  const [heard, setHeard] = useState("");
  const [voiceName, setVoiceName] = useState("");
  const [muted, setMuted] = useState(false);
  const mutedRef = useRef(false);
  mutedRef.current = muted;
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const speakToken = useRef(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const lineFinish = useRef<(() => void) | null>(null);
  const clipCache = useRef(new Map<string, Promise<Blob | null>>());
  const shareRef = useRef(shareToken);
  shareRef.current = shareToken;
  const openRef = useRef(false);
  openRef.current = open;
  const spokenCallout = useRef<string | null>(null);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  useEffect(() => {
    void loadVoices().then(() => {
      const voice = pickVoice();
      if (voice) setVoiceName(voice.name);
    });
  }, []);

  useEffect(() => {
    const mark = (panel: string | null) => {
      document.querySelectorAll("[data-jarvis-panel]").forEach((node) => {
        node.classList.toggle("is-jarvis-lit", panel !== null && node.getAttribute("data-jarvis-panel") === panel);
      });
    };
    if (!open) mark(null);
    return () => mark(null);
  }, [open]);

  function light(panel: string | null) {
    document.querySelectorAll("[data-jarvis-panel]").forEach((node) => {
      node.classList.toggle("is-jarvis-lit", panel !== null && node.getAttribute("data-jarvis-panel") === panel);
    });
  }

  function speakBeats(beats: JarvisBeat[]) {
    const token = ++speakToken.current;
    window.speechSynthesis?.cancel();
    setPhase("speak");
    let index = 0;
    const next = () => {
      if (token !== speakToken.current) return;
      const beat = beats[index];
      if (!beat) {
        light(null);
        setPhase("listen");
        return;
      }
      light(beat.panel);
      setCaption(beat.line);
      const upcoming = beats[index + 1];
      if (upcoming && !mutedRef.current) void loadClip(upcoming.line);
      const started = Date.now();
      const minMs = Math.min(7000, Math.max(1800, beat.line.split(/\s+/).length * 280));
      let finished = false;
      const finish = () => {
        if (finished || token !== speakToken.current) return;
        finished = true;
        if (lineFinish.current === finish) lineFinish.current = null;
        const wait = Math.max(0, minMs - (Date.now() - started));
        window.setTimeout(() => {
          index += 1;
          next();
        }, wait);
      };
      lineFinish.current = finish;
      if (mutedRef.current) {
        window.setTimeout(finish, minMs);
        return;
      }
      void playLine(beat.line, finish);
    };
    next();
  }

  function stopAudio() {
    window.speechSynthesis?.cancel();
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
  }

  function loadClip(line: string) {
    const cached = clipCache.current.get(line);
    if (cached) return cached;
    const pending = fetch("/api/sales/voice", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: line, shareToken: shareRef.current }),
    })
      .then(async (res) => {
        if (!res.ok) return null;
        const voice = res.headers.get("X-Jarvis-Voice");
        if (voice) setVoiceName(voice);
        const blob = await res.blob();
        return blob.size ? blob : null;
      })
      .catch(() => null);
    clipCache.current.set(line, pending);
    return pending;
  }

  async function playLine(line: string, finish: () => void) {
    const played = await playServerVoice(line, finish);
    if (played) return;
    await loadVoices();
    const voice = pickVoice();
    if (voice && window.speechSynthesis) {
      setVoiceName(voice.name);
      const utterance = new SpeechSynthesisUtterance(line);
      utterance.lang = "en-GB";
      utterance.rate = 0.98;
      utterance.pitch = 1;
      utterance.volume = 1;
      utterance.voice = voice;
      utterance.onstart = () => setPhase("speak");
      utterance.onend = finish;
      utterance.onerror = finish;
      window.speechSynthesis.speak(utterance);
      return;
    }
    finish();
  }

  async function playServerVoice(line: string, finish: () => void) {
    try {
      const blob = await loadClip(line);
      if (!blob) return false;
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audioRef.current = audio;
      setVoiceName((name) => name || "JARVIS");
      setPhase("speak");
      audio.onended = () => {
        URL.revokeObjectURL(url);
        finish();
      };
      audio.onerror = () => {
        URL.revokeObjectURL(url);
        finish();
      };
      await audio.play();
      return true;
    } catch {
      return false;
    }
  }

  function runBriefing() {
    const current = snapshotRef.current;
    if (!current) {
      setCaption("Sales figures are still loading.");
      setPhase("listen");
      return;
    }
    speakBeats(buildSalesBriefing(current));
  }

  function wake() {
    if (window.speechSynthesis) {
      const unlock = new SpeechSynthesisUtterance(" ");
      unlock.volume = 0;
      window.speechSynthesis.speak(unlock);
    }
    const silent = new Audio(
      "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=",
    );
    void silent.play().catch(() => undefined);
    setOpen(true);
    setPhase("boot");
    setCaption("Bringing the sales desk online.");
    const current = snapshotRef.current;
    if (current) {
      const first = buildSalesBriefing(current)[0];
      if (first) void loadClip(first.line);
    }
    window.setTimeout(() => {
      if (openRef.current) runBriefing();
    }, 1400);
  }

  useEffect(() => {
    if (!callout || spokenCallout.current === callout.id) return;
    spokenCallout.current = callout.id;
    setOpen(true);
    setHeard("");
    speakBeats([{ panel: "won", line: callout.line }]);
    // speakBeats is recreated each render; the callout id is the signal that matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [callout]);

  function standDown() {
    speakToken.current += 1;
    stopAudio();
    light(null);
    setOpen(false);
    setPhase("idle");
    setCaption("Tap JARVIS for a spoken sales briefing.");
  }

  function ask(text: string) {
    const current = snapshotRef.current;
    setHeard(text);
    if (!current) {
      setCaption("Sales figures are still loading.");
      return;
    }
    speakBeats(answerSalesQuestion(text, current));
  }

  function listenOnce() {
    const rec = recognition();
    if (!rec) {
      setCaption("Voice input is not available in this browser. Type a question instead.");
      return;
    }
    speakToken.current += 1;
    stopAudio();
    lineFinish.current = null;
    light(null);
    setPhase("listen");
    setCaption("Listening.");
    rec.lang = "en-US";
    rec.continuous = false;
    rec.interimResults = false;
    rec.onresult = (event) => {
      const said = event.results[0]?.[0]?.transcript || "";
      ask(said);
    };
    rec.onerror = () => setCaption("I missed that. Try again, or type the question.");
    rec.onend = () => {
      if (phaseRef.current === "listen") {
        setCaption((line) => (line === "Listening." ? "How can I help with the sales desk?" : line));
      }
    };
    rec.start();
    window.setTimeout(() => {
      if (phaseRef.current !== "listen") return;
      try {
        rec.stop();
      } catch {
        // The browser may already have ended the listen session.
      }
      setCaption((line) => (line === "Listening." ? "I missed that. Try again, or type the question." : line));
      setPhase("listen");
    }, 8000);
  }

  return (
    <div className={`jarvis ${open ? "is-open" : ""}`}>
      {!open ? (
        <button type="button" className="jarvis-orb" onClick={wake} aria-label="Wake JARVIS for a sales briefing">
          <span />
          JARVIS
        </button>
      ) : (
        <section className="jarvis-stage" aria-live="polite">
          <div className={`jarvis-core ${phase === "boot" ? "is-booting" : ""}`} aria-hidden="true" />
          <p className="jarvis-kicker">MEG sales desk</p>
          <h2>JARVIS</h2>
          <p className="jarvis-caption">{caption}</p>
          <p className="jarvis-voice">
            {muted ? "Voice off" : phase === "speak" ? "Speaking" : "Voice on"}
            {voiceName && !muted ? ` · ${voiceName}` : ""}
          </p>
          {heard ? <p className="jarvis-heard">Heard: {heard}</p> : null}
          <form
            className="jarvis-ask"
            onSubmit={(event) => {
              event.preventDefault();
              const form = event.currentTarget;
              const field = form.elements.namedItem("question") as HTMLInputElement;
              if (field.value.trim()) ask(field.value.trim());
              field.value = "";
            }}
          >
            <label className="sr-only" htmlFor="jarvis-question">
              Ask JARVIS about sales
            </label>
            <input id="jarvis-question" name="question" placeholder="Ask about pipeline, dials, or a rep" />
            <button type="submit">Ask</button>
            <button type="button" onClick={listenOnce}>
              Listen
            </button>
            <button type="button" onClick={runBriefing}>
              Brief me
            </button>
            <button
              type="button"
              aria-pressed={muted}
              onClick={() => {
                setMuted((value) => {
                  const next = !value;
                  if (next) {
                    stopAudio();
                    lineFinish.current?.();
                  }
                  return next;
                });
              }}
            >
              {muted ? "Unmute" : "Mute"}
            </button>
            <button type="button" onClick={standDown}>
              Stand down
            </button>
          </form>
        </section>
      )}
    </div>
  );
}
