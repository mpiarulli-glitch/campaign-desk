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
    voices.find((voice) => /en-GB/i.test(voice.lang) && /male|daniel|george|ryan/i.test(voice.name)) ||
    voices.find((voice) => /en-GB/i.test(voice.lang)) ||
    voices.find((voice) => /^en/i.test(voice.lang)) ||
    null
  );
}

export function JarvisConsole({ snapshot }: { snapshot: SalesBriefInput | null }) {
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<"idle" | "boot" | "speak" | "listen">("idle");
  const [caption, setCaption] = useState("Say wake up, or tap JARVIS.");
  const [heard, setHeard] = useState("");
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const speakToken = useRef(0);
  const openRef = useRef(false);
  openRef.current = open;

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
        setCaption("How can I help with the sales desk?");
        return;
      }
      light(beat.panel);
      setCaption(beat.line);
      const started = Date.now();
      const minMs = Math.min(7000, Math.max(1800, beat.line.split(/\s+/).length * 280));
      let finished = false;
      const finish = () => {
        if (finished || token !== speakToken.current) return;
        finished = true;
        const wait = Math.max(0, minMs - (Date.now() - started));
        window.setTimeout(() => {
          index += 1;
          next();
        }, wait);
      };
      const voice = window.speechSynthesis ? pickVoice() : null;
      if (!window.speechSynthesis || !voice) {
        window.setTimeout(finish, minMs);
        return;
      }
      const utterance = new SpeechSynthesisUtterance(beat.line);
      utterance.rate = 1.02;
      utterance.pitch = 0.92;
      utterance.voice = voice;
      utterance.onend = finish;
      utterance.onerror = finish;
      window.speechSynthesis.speak(utterance);
      window.setTimeout(finish, minMs + 5000);
    };
    next();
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
    setOpen(true);
    setPhase("boot");
    setCaption("Bringing the sales desk online.");
    window.setTimeout(() => {
      if (openRef.current) runBriefing();
    }, 1400);
  }

  function standDown() {
    speakToken.current += 1;
    window.speechSynthesis?.cancel();
    light(null);
    setOpen(false);
    setPhase("idle");
    setCaption("Say wake up, or tap JARVIS.");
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
      if (phase === "listen") setCaption((line) => (line === "Listening." ? "How can I help with the sales desk?" : line));
    };
    rec.start();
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
            <button type="button" onClick={standDown}>
              Stand down
            </button>
          </form>
        </section>
      )}
    </div>
  );
}
