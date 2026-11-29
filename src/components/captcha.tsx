"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { BrandMark, Icon, type IconName } from "./icons";

type Purpose = "signup" | "login" | "admin";
type Mode = "invisible" | "interactive";

type Challenge = {
  token: string;
  mode: Mode;
  difficulty: number;
  salt: string;
  expiresInMs: number;
  tiles?: string[];
  target?: string;
};

type Phase = "loading" | "solving" | "interactive" | "verifying" | "done" | "error" | "blocked";

/**
 * Solve the proof-of-work without freezing the page: hashes a few thousand
 * candidates per tick, yielding to the event loop in between.
 */
function solvePow(salt: string, difficulty: number): Promise<string> {
  return new Promise((resolve) => {
    const prefix = "0".repeat(difficulty);
    let counter = 0;
    const step = () => {
      const end = counter + 4000;
      for (; counter < end; counter++) {
        const hex = bytesToHex(sha256(utf8ToBytes(`${salt}:${counter}`)));
        if (hex.startsWith(prefix)) {
          resolve(String(counter));
          return;
        }
      }
      setTimeout(step, 0);
    };
    step();
  });
}

function phaseLabel(phase: Phase, message: string): string {
  switch (phase) {
    case "loading":
      return "Loading verification…";
    case "solving":
      return "Verifying you are human…";
    case "verifying":
      return "Verifying…";
    case "done":
      return "Verification complete";
    case "interactive":
      return message || "Confirm you are human";
    case "error":
      return message || "Verification failed";
    case "blocked":
      return message;
    default:
      return "";
  }
}

/**
 * Self-hosted CAPTCHA widget ("Secured by IgnisPayments").
 *
 * It fetches a challenge on mount, then either auto-solves the invisible
 * proof-of-work or, when the server deems the request risky, shows a 3×3 icon
 * grid the visitor must click. `onVerify` receives a one-time token on success
 * and `null` whenever verification is (re)started or fails.
 *
 * Bump `refreshKey` to force a fresh challenge (e.g. after a failed submit).
 */
export function Captcha({
  purpose,
  onVerify,
  refreshKey = 0,
}: {
  purpose: Purpose;
  onVerify: (token: string | null) => void;
  refreshKey?: number;
}) {
  const [phase, setPhase] = useState<Phase>("loading");
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [message, setMessage] = useState("");

  // Keep the latest callback in a ref so a fresh inline function from the
  // parent never restarts the challenge (which would loop forever).
  const onVerifyRef = useRef(onVerify);
  onVerifyRef.current = onVerify;

  const attemptRef = useRef(0);
  const counterRef = useRef<string | null>(null);
  const counterPromiseRef = useRef<Promise<string> | null>(null);

  const complete = useCallback(
    async (ch: Challenge, counter: string, attempt: number, picks?: number[]) => {
      try {
        const res = await fetch("/api/captcha/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token: ch.token, counter, picks }),
        });
        const data = await res.json().catch(() => ({}));
        if (attempt !== attemptRef.current) return;

        if (data?.ok && typeof data.token === "string") {
          setPhase("done");
          onVerifyRef.current(data.token);
          return;
        }

        setMessage(data?.error ?? "Verification failed. Please try again.");
        setPhase("error");
        onVerifyRef.current(null);
      } catch {
        if (attempt !== attemptRef.current) return;
        setMessage("Network error. Please try again.");
        setPhase("error");
        onVerifyRef.current(null);
      }
    },
    [],
  );

  const run = useCallback(async () => {
    const attempt = ++attemptRef.current;
    counterRef.current = null;
    counterPromiseRef.current = null;

    setPhase("loading");
    setMessage("");
    setChallenge(null);
    onVerifyRef.current(null);

    try {
      const res = await fetch("/api/captcha/challenge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ purpose }),
      });
      const data = await res.json().catch(() => ({}));
      if (attempt !== attemptRef.current) return;

      if (res.status === 429 || data?.code === "BLOCKED") {
        setPhase("blocked");
        setMessage(data?.error ?? "Too many attempts on this network. Please try again later.");
        return;
      }
      if (!res.ok || typeof data?.token !== "string") {
        setPhase("error");
        setMessage("Could not start verification. Please retry.");
        return;
      }

      const ch = data as Challenge;
      setChallenge(ch);

      if (ch.mode === "interactive") {
        // The proof-of-work runs in the background while the visitor picks.
        counterPromiseRef.current = solvePow(ch.salt, ch.difficulty).then((c) => {
          counterRef.current = c;
          return c;
        });
        // Mark an early rejection as handled so it cannot surface as an
        // unhandled promise rejection before the visitor clicks; the click
        // handler still awaits this promise and surfaces the error to the user.
        counterPromiseRef.current.catch(() => {});
        setPhase("interactive");
        return;
      }

      setPhase("solving");
      const counter = await solvePow(ch.salt, ch.difficulty);
      if (attempt !== attemptRef.current) return;
      setPhase("verifying");
      await complete(ch, counter, attempt);
    } catch {
      if (attempt !== attemptRef.current) return;
      setPhase("error");
      setMessage("Network error. Please try again.");
    }
  }, [purpose, complete]);

  useEffect(() => {
    run();
    return () => {
      attemptRef.current++;
    };
  }, [run, refreshKey]);

  const choose = useCallback(
    async (index: number) => {
      const ch = challenge;
      if (!ch) return;
      const attempt = attemptRef.current;
      setPhase("verifying");
      const counter =
        counterRef.current ??
        (counterPromiseRef.current
          ? await counterPromiseRef.current
          : await solvePow(ch.salt, ch.difficulty));
      if (attempt !== attemptRef.current) return;
      await complete(ch, counter, attempt, [index]);
    },
    [challenge, complete],
  );

  const showGrid =
    phase === "interactive" && challenge !== null && challenge.mode === "interactive" && Boolean(challenge.tiles);

  return (
    <div className="cp-captcha" data-phase={phase}>
      <div className="cp-captcha-body">
        <div className="cp-captcha-status">
          <span className="cp-captcha-ind">
            {phase === "done" ? (
              <Icon name="check" size={16} />
            ) : phase === "error" || phase === "blocked" ? (
              <Icon name="shield" size={16} />
            ) : (
              <span className="cp-captcha-spin" />
            )}
          </span>
          <span className="cp-captcha-text">{phaseLabel(phase, message)}</span>
        </div>

        {showGrid && challenge && challenge.tiles && (
          <div className="cp-captcha-challenge">
            <div className="cp-captcha-prompt">
              Select the
              <Icon name={(challenge.target ?? "key") as IconName} size={16} />
              matching icon
            </div>
            <div className="cp-captcha-grid">
              {challenge.tiles.map((name, i) => (
                <button
                  key={`${name}-${i}`}
                  type="button"
                  className="cp-captcha-tile"
                  aria-label={`Icon ${i + 1}`}
                  onClick={() => choose(i)}
                >
                  <Icon name={name as IconName} size={22} />
                </button>
              ))}
            </div>
          </div>
        )}

        {phase === "error" && (
          <button type="button" className="cp-captcha-retry" onClick={run}>
            Try again
          </button>
        )}
      </div>

      <div className="cp-captcha-brand">
        <BrandMark size={18} />
        <span>Secured by IgnisPayments</span>
      </div>
    </div>
  );
}