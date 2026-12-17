"use client";

import { forwardRef, useCallback, useEffect, useId, useRef, useState } from "react";
import { X } from "lucide-react";

import { cn } from "@/lib/utils";
import {
    GREETING_AUTO_HIDE_MS,
    LAUNCHER_GREETING,
    findLauncherSpot,
    greetingVisible,
    markGreetingSeen,
    shouldAutoGreet,
    type LauncherSpot,
    type Rect,
} from "./copilot-logic";
import styles from "./copilot-launcher.module.css";

/**
 * Floating launcher for the Prism AI Copilot: a small animated robot with a
 * greeting bubble. Purely presentational — the widget owns the open state and
 * everything the chat does.
 *
 * - Closed: the robot floats, blinks and waves; the greeting pops up by itself
 *   once per tab session for 6 s, and again on hover or keyboard focus.
 *   Clicking the robot or the bubble opens the chat.
 * - Open: a compact close button replaces the robot; the bubble stays hidden.
 * - Phones: the launcher never rests on top of a clickable control. When a
 *   button, link or field sits under its corner it glides to the nearest clear
 *   spot on the right edge (or the left edge), keeping its full 52px target,
 *   and returns to the corner once that is clear; it steps aside while a page
 *   form field has focus or when no clear spot exists at all (keyboard focus
 *   still reveals it); and the greeting only shows where it covers nothing
 *   clickable.
 */

const SMALL_SCREEN = 640;
/** Robot footprint on phones (styles: right/bottom 1rem, 3.25rem square). */
const PHONE_ROBOT = { inset: 16, size: 52 };
/** Fixed headers (site navbar, CRM topbar) are about 64px tall. */
const TOP_RESERVE = 72;
const INTERACTIVE = 'a[href], button, input, select, textarea, label, summary, [role="button"], [role="link"], [role="tab"], [contenteditable="true"], [tabindex]:not([tabindex="-1"])';

/**
 * Visible, clickable controls that could sit under the launcher on a phone:
 * only those crossing the left or right edge column are measured in detail.
 */
function pageControls(ignore: Element | null, edgeOnly = true): Rect[] {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const { inset, size } = PHONE_ROBOT;
    const reach = inset + size + 12;
    const out: Rect[] = [];
    document.querySelectorAll(INTERACTIVE).forEach((el) => {
        if (ignore?.contains(el)) return;
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height || r.bottom <= 0 || r.top >= vh || r.right <= 0 || r.left >= vw) return;
        if (edgeOnly && r.left > reach && r.right < vw - reach) return; // far from both edge columns
        if (r.width * r.height > vw * vh * 0.4) return; // a scroll container, not a control
        const style = window.getComputedStyle(el);
        // Disabled controls (often pointer-events: none) still count: they are part of the page's UI.
        if (style.visibility === "hidden" || style.opacity === "0") return;
        out.push({ left: r.left, top: r.top, width: r.width, height: r.height });
    });
    return out;
}

function isTextField(el: EventTarget | null): boolean {
    if (!(el instanceof HTMLElement)) return false;
    if (el.isContentEditable || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return true;
    return el instanceof HTMLInputElement && !["button", "checkbox", "radio", "submit", "reset", "range", "color", "file", "image"].includes(el.type);
}

export const CopilotLauncher = forwardRef<HTMLButtonElement, { open: boolean; onToggle: () => void }>(function CopilotLauncher(
    { open, onToggle },
    ref
) {
    const greetingId = useId();
    const rootRef = useRef<HTMLDivElement>(null);
    const bubbleRef = useRef<HTMLDivElement>(null);
    const [autoShowing, setAutoShowing] = useState(false);
    const [hovered, setHovered] = useState(false);
    const [focused, setFocused] = useState(false);
    const [spot, setSpot] = useState<LauncherSpot | null>(null);
    const [noRoom, setNoRoom] = useState(false);
    const [typing, setTyping] = useState(false);
    const [bubbleBlocked, setBubbleBlocked] = useState(false);
    const spotRef = useRef<LauncherSpot | null>(null);
    const bubbleBlockedRef = useRef(false);
    bubbleBlockedRef.current = bubbleBlocked;

    /** Phones only: where the robot may rest without covering a control (null = its home corner). */
    const placeLauncher = useCallback(() => {
        if (typeof window === "undefined" || window.innerWidth >= SMALL_SCREEN) {
            spotRef.current = null;
            setSpot(null);
            setNoRoom(false);
            setBubbleBlocked(false);
            return;
        }
        const { inset, size } = PHONE_ROBOT;
        const vw = window.innerWidth;
        const next = findLauncherSpot({
            viewport: { width: vw, height: window.innerHeight },
            size,
            inset,
            topReserve: TOP_RESERVE,
            obstacles: pageControls(rootRef.current),
            current: spotRef.current,
        });
        setNoRoom(!next);
        const home = window.innerHeight - inset - size;
        const resolved = next && next.side === "right" && next.top === home ? null : next;

        // The greeting must not cover a control either: test where the bubble will sit once the robot settles.
        // Layout sizes (offset*), not the on-screen box: the hidden bubble is drawn scaled down.
        const bubbleEl = bubbleRef.current;
        const robotEl = rootRef.current?.querySelector("button");
        const bubble = bubbleEl && { width: bubbleEl.offsetWidth, height: bubbleEl.offsetHeight, top: bubbleEl.offsetTop };
        const robot = robotEl && { top: robotEl.offsetTop };
        if (next && bubble && robot && bubble.width) {
            const robotLeft = next.side === "right" ? vw - inset - size : inset;
            const margin = 6;
            const area = {
                left: (next.side === "right" ? robotLeft + size - 4 - bubble.width : robotLeft + 4) - margin,
                top: next.top + (bubble.top - robot.top) - margin,
                width: bubble.width + 2 * margin,
                height: bubble.height + 2 * margin,
            };
            const hit = pageControls(rootRef.current, false).some(
                (o) => !(o.top + o.height <= area.top || area.top + area.height <= o.top || o.left + o.width <= area.left || area.left + area.width <= o.left)
            );
            setBubbleBlocked(hit);
        } else {
            setBubbleBlocked(true);
        }
        const prev = spotRef.current;
        if (prev?.side === resolved?.side && prev?.top === resolved?.top) return;
        spotRef.current = resolved;
        setSpot(resolved);
    }, []);

    // Re-place on scroll, resize and page changes (client-side navigation, content loading).
    useEffect(() => {
        if (open) {
            spotRef.current = null;
            setSpot(null);
            setNoRoom(false);
            return;
        }
        let frame = 0;
        const check = () => {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(placeLauncher);
        };
        check();
        window.addEventListener("scroll", check, { passive: true, capture: true });
        window.addEventListener("resize", check);
        const timer = window.setInterval(check, 600);
        return () => {
            cancelAnimationFrame(frame);
            window.removeEventListener("scroll", check, { capture: true });
            window.removeEventListener("resize", check);
            window.clearInterval(timer);
        };
    }, [open, placeLauncher]);

    // Phones: step aside while the user types in a page form field (the chat's own field is in the panel).
    useEffect(() => {
        const onFocusIn = (event: FocusEvent) => {
            if (window.innerWidth >= SMALL_SCREEN) return;
            const target = event.target as Element | null;
            if (isTextField(target) && !target?.closest('[role="dialog"]')) setTyping(true);
        };
        const onFocusOut = () => setTyping(false);
        document.addEventListener("focusin", onFocusIn);
        document.addEventListener("focusout", onFocusOut);
        return () => {
            document.removeEventListener("focusin", onFocusIn);
            document.removeEventListener("focusout", onFocusOut);
        };
    }, []);

    useEffect(() => {
        let storage: Storage | null = null;
        try {
            storage = window.sessionStorage;
        } catch {
            storage = null;
        }
        if (!shouldAutoGreet(storage)) return;
        let hide = 0;
        // A beat after load, so the bubble's entrance is noticed. Marked as seen
        // only once it shows (React may run this effect twice in development),
        // and skipped where it would cover something clickable (it can greet on
        // a later page instead).
        const show = window.setTimeout(() => {
            if (window.innerWidth < SMALL_SCREEN && bubbleBlockedRef.current) return;
            markGreetingSeen(storage);
            setAutoShowing(true);
            hide = window.setTimeout(() => setAutoShowing(false), GREETING_AUTO_HIDE_MS);
        }, 600);
        return () => {
            window.clearTimeout(show);
            window.clearTimeout(hide);
        };
    }, []);

    // Opening the chat ends the automatic greeting for good.
    useEffect(() => {
        if (open) setAutoShowing(false);
    }, [open]);

    // Phones: no clear spot anywhere on screen (or typing in a page field) → fade aside until there is
    // room again. Keyboard focus still reveals it, so it is always reachable.
    const stepAside = !open && (typing || noRoom) && !focused;
    const showGreeting = greetingVisible({ panelOpen: open, autoShowing, hovered, focused }) && !stepAside && !bubbleBlocked;

    // Glide to the chosen spot: a transform on the fixed root, so the robot's own animations are untouched.
    const placement =
        spot && typeof window !== "undefined"
            ? {
                  transform: `translate(${spot.side === "left" ? -(window.innerWidth - 2 * PHONE_ROBOT.inset - PHONE_ROBOT.size) : 0}px, ${
                      spot.top - (window.innerHeight - PHONE_ROBOT.inset - PHONE_ROBOT.size)
                  }px)`,
              }
            : undefined;

    return (
        <div
            ref={rootRef}
            style={placement}
            className={cn(styles.root, styles.placed, spot?.side === "left" && styles.onLeft, stepAside && styles.stepAside)}
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
        >
            {open ? (
                <button ref={ref} type="button" onClick={onToggle} aria-label="Close Prism AI Copilot" aria-expanded className={styles.closeButton}>
                    <X className="size-6" aria-hidden />
                </button>
            ) : (
                <>
                    {/* Mouse/touch shortcut to the same action as the robot; keyboard and
                        screen-reader users reach it through the robot button, which it describes. */}
                    <div
                        ref={bubbleRef}
                        id={greetingId}
                        role="presentation"
                        onClick={onToggle}
                        className={cn(styles.bubble, showGreeting && styles.bubbleVisible)}
                    >
                        <span className={styles.bubbleTitle}>{LAUNCHER_GREETING.title}</span>
                        <span className={styles.bubbleBody}>{LAUNCHER_GREETING.body}</span>
                        <span className={styles.bubbleTail} aria-hidden />
                    </div>
                    <button
                        ref={ref}
                        type="button"
                        onClick={onToggle}
                        onFocus={() => setFocused(true)}
                        onBlur={() => setFocused(false)}
                        aria-label="Open Prism AI Copilot"
                        aria-describedby={greetingId}
                        aria-expanded={false}
                        className={styles.robotButton}
                    >
                        <span className={styles.robotFloat}>
                            <RobotMascot />
                        </span>
                    </button>
                </>
            )}
        </div>
    );
});


/** The mascot: Prismconnex indigo → blue, white accents, a cyan face. Decorative (the button carries the label). */
function RobotMascot() {
    const uid = useId().replace(/:/g, "");
    const head = `pcxHead${uid}`;
    const body = `pcxBody${uid}`;
    const visor = `pcxVisor${uid}`;
    const glow = `pcxGlow${uid}`;
    return (
        <svg viewBox="0 0 72 72" className={styles.robotSvg} aria-hidden focusable="false">
            <defs>
                <linearGradient id={head} x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor="#6366F1" />
                    <stop offset="1" stopColor="#3B82F6" />
                </linearGradient>
                <linearGradient id={body} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor="#4F46E5" />
                    <stop offset="1" stopColor="#4338CA" />
                </linearGradient>
                <linearGradient id={visor} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor="#1E1B4B" />
                    <stop offset="1" stopColor="#0F172A" />
                </linearGradient>
                <radialGradient id={glow}>
                    <stop offset="0" stopColor="#E0F2FE" />
                    <stop offset="1" stopColor="#67E8F9" />
                </radialGradient>
            </defs>

            {/* Ground shadow: shrinks as the robot floats up. */}
            <ellipse className={styles.shadow} cx="36" cy="69" rx="14" ry="2.4" fill="#312E81" />

            {/* Antenna */}
            <rect x="34.8" y="6.5" width="2.4" height="8" rx="1.2" fill="#A5B4FC" />
            <circle className={styles.antennaTip} cx="36" cy="5.5" r="3.4" fill={`url(#${glow})`} />

            {/* Ears */}
            <rect x="8.5" y="24" width="5" height="11" rx="2.5" fill="#818CF8" />
            <rect x="58.5" y="24" width="5" height="11" rx="2.5" fill="#818CF8" />

            {/* Head */}
            <rect x="12" y="13.5" width="48" height="33" rx="14" fill={`url(#${head})`} />
            <rect x="15" y="15.5" width="42" height="7" rx="3.5" fill="#fff" opacity="0.18" />

            {/* Face screen */}
            <rect x="18" y="20.5" width="36" height="20" rx="9.5" fill={`url(#${visor})`} />
            <g className={styles.eyes}>
                <ellipse cx="28.5" cy="29.5" rx="3.6" ry="4.1" fill="#A5F3FC" />
                <ellipse cx="43.5" cy="29.5" rx="3.6" ry="4.1" fill="#A5F3FC" />
                <circle cx="29.7" cy="28" r="1.1" fill="#fff" />
                <circle cx="44.7" cy="28" r="1.1" fill="#fff" />
            </g>
            <path d="M31 35.2 Q36 38.6 41 35.2" fill="none" stroke="#A5F3FC" strokeWidth="1.8" strokeLinecap="round" />
            <circle cx="22.8" cy="35" r="1.8" fill="#F0ABFC" opacity="0.55" />
            <circle cx="49.2" cy="35" r="1.8" fill="#F0ABFC" opacity="0.55" />

            {/* Arms, drawn before the body so the shoulders tuck under it */}
            <g>
                <rect x="18" y="51" width="6" height="12" rx="3" fill="#6366F1" transform="rotate(18 21 51)" />
                <circle cx="17.2" cy="63" r="3" fill="#E0E7FF" />
            </g>
            {/* Waving arm: pivots at the right shoulder */}
            <g className={styles.waveArm}>
                <rect x="50.5" y="44" width="6" height="12" rx="3" fill="#6366F1" transform="rotate(35 53.5 56)" />
                <circle cx="61" cy="45.2" r="3.4" fill="#E0E7FF" />
            </g>

            {/* Neck and body */}
            <rect x="31" y="45.5" width="10" height="4" rx="1.5" fill="#6366F1" />
            <rect x="22" y="48.5" width="28" height="17" rx="8" fill={`url(#${body})`} />
            <rect x="25" y="50.5" width="22" height="4" rx="2" fill="#fff" opacity="0.15" />
            <circle className={styles.chestLight} cx="36" cy="57.5" r="3" fill={`url(#${glow})`} />
        </svg>
    );
}
