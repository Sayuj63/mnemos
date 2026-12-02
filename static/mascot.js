/*
 * Mnemo — the memory mascot.
 *
 * Mechanics borrowed from open-source cursor mascots, re-implemented in vanilla SVG
 * so the character can show *memory* states (dreaming, recalling, blocking poison):
 *   - page-mascot (MIT, Kamran Ahmed, github.com/nilbuild/page-mascot):
 *       head direction from pointer angle, dead zone so it settles when the cursor is close,
 *       ~0.5 s poke reaction with squash, respects prefers-reduced-motion, no tracking without a fine pointer.
 *   - oneko.js (MIT, adryd325): a companion that chases the cursor around the page (our "roam" mode),
 *       idles when you stop, and falls asleep when ignored.
 */

const SVG = `
<svg viewBox="0 0 200 230" class="mn-svg" aria-hidden="true">
  <defs>
    <linearGradient id="mnHead" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#FF9A4D"/><stop offset="1" stop-color="#FF6A13"/>
    </linearGradient>
    <radialGradient id="mnGlow"><stop offset="0" stop-color="#FFD9B8"/><stop offset="1" stop-color="#FF6A13" stop-opacity="0"/></radialGradient>
  </defs>
  <ellipse class="mn-shadow" cx="100" cy="218" rx="46" ry="7"/>
  <g class="mn-float">
    <g class="mn-lean">
      <g class="mn-arm mn-arm-l"><rect x="22" y="150" width="20" height="34" rx="10"/></g>
      <g class="mn-arm mn-arm-r"><rect x="158" y="150" width="20" height="34" rx="10"/></g>
      <rect class="mn-body" x="58" y="148" width="84" height="56" rx="26"/>
      <rect class="mn-belt" x="58" y="168" width="84" height="10"/>
      <circle class="mn-core" cx="100" cy="190" r="6"/>
      <g class="mn-head">
        <line class="mn-antenna" x1="100" y1="44" x2="100" y2="18"/>
        <circle class="mn-bulb-glow" cx="100" cy="14" r="16" fill="url(#mnGlow)"/>
        <circle class="mn-bulb" cx="100" cy="14" r="7"/>
        <g class="mn-orbit"><circle cx="100" cy="-2" r="3"/><circle cx="116" cy="14" r="2.4"/><circle cx="84" cy="14" r="2"/></g>
        <rect class="mn-ear" x="16" y="78" width="20" height="44" rx="10"/>
        <rect class="mn-ear" x="164" y="78" width="20" height="44" rx="10"/>
        <rect class="mn-skull" x="28" y="40" width="144" height="118" rx="50" fill="url(#mnHead)"/>
        <rect class="mn-screen" x="46" y="60" width="108" height="80" rx="34"/>
        <g class="mn-face">
          <g class="mn-brows"><path d="M66 74 L90 80"/><path d="M134 74 L110 80"/></g>
          <g class="mn-eyes-open">
            <g class="mn-eye" transform="translate(80 100)"><g class="mn-pupil"><ellipse rx="9.5" ry="12.5"/><circle class="mn-hl" cx="-3" cy="-5" r="3.2"/></g></g>
            <g class="mn-eye" transform="translate(120 100)"><g class="mn-pupil"><ellipse rx="9.5" ry="12.5"/><circle class="mn-hl" cx="-3" cy="-5" r="3.2"/></g></g>
          </g>
          <g class="mn-eyes-happy"><path d="M70 104 Q80 90 90 104"/><path d="M110 104 Q120 90 130 104"/></g>
          <g class="mn-eyes-closed"><path d="M70 101 Q80 108 90 101"/><path d="M110 101 Q120 108 130 101"/></g>
          <g class="mn-eyes-love">
            <path d="M80 110 l-9 -9 a5.5 5.5 0 0 1 9 -6 a5.5 5.5 0 0 1 9 6 z"/>
            <path d="M120 110 l-9 -9 a5.5 5.5 0 0 1 9 -6 a5.5 5.5 0 0 1 9 6 z"/>
          </g>
          <g class="mn-eyes-dizzy">
            <path d="M80 100 m-8 0 a8 8 0 1 0 8 -8 a5 5 0 1 0 5 5"/>
            <path d="M120 100 m-8 0 a8 8 0 1 0 8 -8 a5 5 0 1 0 5 5"/>
          </g>
          <ellipse class="mn-cheek" cx="64" cy="120" rx="8" ry="4.5"/>
          <ellipse class="mn-cheek" cx="136" cy="120" rx="8" ry="4.5"/>
          <path class="mn-mouth mn-m-smile" d="M91 121 Q100 129 109 121"/>
          <ellipse class="mn-mouth mn-m-o" cx="100" cy="124" rx="5" ry="6"/>
          <path class="mn-mouth mn-m-flat" d="M93 124 L107 124"/>
          <path class="mn-mouth mn-m-zig" d="M90 124 l5 -3 l5 3 l5 -3 l5 3"/>
          <path class="mn-mouth mn-m-grin" d="M88 119 Q100 134 112 119 Z"/>
        </g>
      <g class="mn-shades">
          <rect x="62" y="88" width="34" height="22" rx="9"/><rect x="104" y="88" width="34" height="22" rx="9"/>
          <path d="M96 96 H104" /><path class="mn-shine" d="M68 94 l8 -3"/><path class="mn-shine" d="M110 94 l8 -3"/>
        </g>
      </g>
      <g class="mn-shield"><path d="M100 30 L160 52 V100 C160 140 132 160 100 172 C68 160 40 140 40 100 V52 Z"/></g>
    </g>
  </g>
  <g class="mn-zzz"><text x="150" y="40">z</text><text x="164" y="24">z</text><text x="178" y="8">Z</text></g>
</svg>`;

const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const finePointer = matchMedia("(pointer: fine)").matches;
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export class Mascot {
  constructor({ dock, bubble }) {
    this.dock = dock;
    this.bubbleEl = bubble;
    this.el = document.createElement("div");
    this.el.className = "mascot";
    this.el.innerHTML = SVG;
    this.el.title = "Mnemo: click to poke";
    document.body.appendChild(this.el);

    this.root = this.el.querySelector(".mn-svg");
    this.pupils = [...this.el.querySelectorAll(".mn-pupil")];
    this.face = this.el.querySelector(".mn-face");
    this.head = this.el.querySelector(".mn-head");
    this.lean = this.el.querySelector(".mn-lean");

    this.mouse = { x: innerWidth / 2, y: innerHeight / 2 };
    this.gaze = { x: 0, y: 0 };
    this.pos = null;           // current screen position (top-left)
    this.vel = { x: 0, y: 0 };
    this.roam = false;
    this.focusTarget = null;   // {el|point, until}
    this.state = "idle";       // idle | listening | thinking | sleeping | dreaming
    this.expr = "neutral";
    this.lastActivity = performance.now();
    this.pokes = [];
    this.exprTimer = null;
    this.bubbleTimer = null;

    this.el.dataset.state = "idle";
    this.setExpr("closed");
    this._bind();
    this._scheduleBlink();
    this._scheduleIdleBehaviour();
    requestAnimationFrame((t) => this._tick(t));
  }

  /* ---------- public API ---------- */
  intro(text) {
    // "Opening the chat": drop in, land with squash, wake up, wave, look at the chat input.
    this.el.classList.add("mn-drop");
    setTimeout(() => { this.el.classList.remove("mn-drop"); this.squash(); }, 650);
    setTimeout(() => this.react("surprised", 400), 700);
    setTimeout(() => { this.wave(); this.say(text, 5200); }, 1150);
    setTimeout(() => this.lookAt(document.querySelector("#composer textarea"), 1800), 2600);
  }

  setState(state) {
    if (this.state === state) return;
    this.state = state;
    this.el.dataset.state = state;
    if (state === "thinking") { this.setExpr("thinking"); }
    else if (state === "sleeping" || state === "dreaming") { this.setExpr("closed"); }
    else if (state === "listening") { this.setExpr("neutral"); }
    else { this.setExpr("neutral"); }
  }

  setExpr(expr) {
    this.expr = expr;
    this.root.dataset.expr = expr;
  }

  react(expr, ms = 900) {
    clearTimeout(this.exprTimer);
    const back = ["sleeping", "dreaming"].includes(this.state) ? "closed" : this.state === "thinking" ? "thinking" : "neutral";
    this.setExpr(expr);
    this.exprTimer = setTimeout(() => this.setExpr(back), ms);
  }

  say(text, ms = 3200) {
    if (!this.bubbleEl) return;
    clearTimeout(this.bubbleTimer);
    this.bubbleEl.textContent = text;
    this.bubbleEl.classList.add("show");
    if (ms) this.bubbleTimer = setTimeout(() => this.bubbleEl.classList.remove("show"), ms);
  }

  lookAt(target, ms = 1400) {
    if (!target) return;
    this.focusTarget = { target, until: performance.now() + ms };
  }

  squash() {
    if (reduceMotion) return;
    this.el.classList.remove("mn-squash"); void this.el.offsetWidth; this.el.classList.add("mn-squash");
  }

  wave() {
    this.el.classList.remove("mn-wave"); void this.el.offsetWidth; this.el.classList.add("mn-wave");
  }

  nod() {
    this.el.classList.remove("mn-nod"); void this.el.offsetWidth; this.el.classList.add("mn-nod");
  }

  shield(text) {
    this.el.classList.remove("mn-shielding"); void this.el.offsetWidth; this.el.classList.add("mn-shielding");
    this.react("angry", 2200);
    this.say(text, 4500);
  }

  /** A little "+memory" particle that flies from Mnemo to an element (e.g. the Facts tab). */
  flyParticle(toEl, label, delay = 0) {
    if (!toEl) return;
    setTimeout(() => {
      const from = this.el.getBoundingClientRect();
      const to = toEl.getBoundingClientRect();
      const p = document.createElement("div");
      p.className = "mn-particle";
      p.textContent = label;
      p.style.left = `${from.left + from.width / 2}px`;
      p.style.top = `${from.top + from.height * 0.15}px`;
      document.body.appendChild(p);
      const dx = to.left + to.width / 2 - (from.left + from.width / 2);
      const dy = to.top + to.height / 2 - (from.top + from.height * 0.15);
      p.animate(
        [
          { transform: "translate(-50%,-50%) scale(.6)", opacity: 0 },
          { transform: `translate(calc(-50% + ${dx * 0.35}px), calc(-50% + ${dy * 0.1 - 60}px)) scale(1.05)`, opacity: 1, offset: 0.35 },
          { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(.5)`, opacity: 0.2 },
        ],
        { duration: reduceMotion ? 10 : 1100, easing: "cubic-bezier(.5,0,.3,1)" }
      ).onfinish = () => { p.remove(); toEl.classList.remove("ping"); void toEl.offsetWidth; toEl.classList.add("ping"); };
    }, delay);
  }

  /** Roam = follow the cursor around the page. Clicking Mnemo, Esc, or the home button sends it back. */
  setRoam(on) {
    if (this.roam === on) return;
    this.roam = on;
    this.el.classList.toggle("roaming", on);
    document.body.classList.toggle("mascot-roaming", on);
    this.el.title = on ? "Click me (or press Esc) to send me home" : "Mnemo: click to poke";
    this.react("happy", 700);
    this.say(on ? "Wheee, I'll follow you! Click me or press Esc to send me home." : "Back to my spot.", 2200);
  }

  setIncognito(on) { this.el.classList.toggle("incognito", on); }

  /* ---------- internals ---------- */
  _bind() {
    addEventListener("pointermove", (e) => {
      if (e.pointerType !== "mouse" && !finePointer) return;
      this.mouse = { x: e.clientX, y: e.clientY };
      this._activity();
    }, { passive: true });
    addEventListener("keydown", () => this._activity());

    this.el.addEventListener("click", () => (this.roam ? this.setRoam(false) : this._poke()));
    addEventListener("keydown", (e) => { if (e.key === "Escape" && this.roam) this.setRoam(false); });
  }

  _activity() {
    const now = performance.now();
    if (this.state === "sleeping") {   // startled awake
      this.setState("idle");
      this.react("surprised", 600);
      this.squash();
      this.say("Huh? I'm awake!", 1600);
    }
    this.lastActivity = now;
  }

  _poke() {
    const now = performance.now();
    this.pokes = this.pokes.filter((t) => now - t < 2000).concat(now);
    this.squash();
    if (this.pokes.length >= 5) {
      this.pokes = [];
      this.react("dizzy", 1800);
      this.say("Too many pokes… my memories are spinning.", 2200);
      return;
    }
    const options = ["happy", "surprised", "love", "grin"];
    this.react(options[Math.floor(Math.random() * options.length)], 520);
  }

  _scheduleBlink() {
    const next = 1800 + Math.random() * 4200;
    setTimeout(() => {
      if (["neutral", "thinking"].includes(this.expr)) {
        this.root.classList.add("blink");
        setTimeout(() => this.root.classList.remove("blink"), 130);
        if (Math.random() < 0.25) setTimeout(() => {
          this.root.classList.add("blink");
          setTimeout(() => this.root.classList.remove("blink"), 120);
        }, 260);
      }
      this._scheduleBlink();
    }, next);
  }

  _scheduleIdleBehaviour() {
    setTimeout(() => {
      const idleFor = performance.now() - this.lastActivity;
      if (this.state === "idle") {
        if (idleFor > 40000) {
          this.setState("sleeping");
          this.say("zZz… (move the mouse to wake me)", 3000);
        } else if (idleFor > 7000) {
          const r = Math.random();
          if (r < 0.4) {  // look around
            this.lookAt({ x: Math.random() * innerWidth, y: Math.random() * innerHeight * 0.6 }, 900);
          } else if (r < 0.6) {
            this.react("closed", 700); this.el.classList.add("mn-yawn"); setTimeout(() => this.el.classList.remove("mn-yawn"), 900);
          } else if (r < 0.75) {
            this.lookAt(document.querySelector("#memBtn"), 1500);
          } else {
            this.nod();
          }
        }
      }
      this._scheduleIdleBehaviour();
    }, 3500 + Math.random() * 3000);
  }

  _targetPoint() {
    const ft = this.focusTarget;
    if (ft && performance.now() < ft.until) {
      if (ft.target instanceof Element) {
        const r = ft.target.getBoundingClientRect();
        if (ft.target.tagName === "TEXTAREA") return { x: r.left + Math.min(r.width - 20, 40 + this._caretX(ft.target)), y: r.top + r.height / 2 };
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      }
      return ft.target;
    }
    this.focusTarget = null;
    if (this.state === "listening") {
      const ta = document.querySelector("#composer textarea");
      if (ta) {
        const r = ta.getBoundingClientRect();
        return { x: r.left + Math.min(r.width - 20, 24 + this._caretX(ta)), y: r.top + r.height / 2 };
      }
    }
    return this.mouse;
  }

  _caretX(textarea) {
    this._ctx = this._ctx || document.createElement("canvas").getContext("2d");
    this._ctx.font = getComputedStyle(textarea).font;
    const lastLine = textarea.value.slice(0, textarea.selectionStart).split("\n").pop();
    return this._ctx.measureText(lastLine).width;
  }

  _tick() {
    const box = this.el.getBoundingClientRect();
    const w = box.width || 120, h = box.height || 138;

    // --- position: docked spot, or chase the cursor (oneko-style, but with spring physics)
    let goal;
    if (this.roam) {
      goal = { x: this.mouse.x + 26, y: this.mouse.y + 18 };
    } else {
      const d = this.dock.getBoundingClientRect();
      goal = { x: d.left + d.width / 2 - w / 2, y: d.top + d.height - h };
    }
    if (!this.pos) this.pos = { ...goal };
    if (this.roam && !reduceMotion) {
      const k = 0.018, damp = 0.86;
      const dist = Math.hypot(goal.x - this.pos.x, goal.y - this.pos.y);
      const pull = dist < 30 ? 0 : 1;             // stop when close, like oneko
      this.vel.x = (this.vel.x + (goal.x - this.pos.x) * k * pull) * damp;
      this.vel.y = (this.vel.y + (goal.y - this.pos.y) * k * pull) * damp;
      this.pos.x += this.vel.x; this.pos.y += this.vel.y;
    } else {
      this.pos.x = lerp(this.pos.x, goal.x, reduceMotion ? 1 : 0.2);
      this.pos.y = lerp(this.pos.y, goal.y, reduceMotion ? 1 : 0.2);
      this.vel.x *= 0.8; this.vel.y *= 0.8;
    }
    this.el.style.transform = `translate(${this.pos.x}px, ${this.pos.y}px)`;

    // --- gaze: pointer angle relative to the eyes, with a dead zone (page-mascot)
    const eye = { x: this.pos.x + w / 2, y: this.pos.y + h * 0.43 };
    const target = this.state === "thinking" ? { x: eye.x - 120, y: eye.y - 160 } : this._targetPoint();
    let dx = target.x - eye.x, dy = target.y - eye.y;
    const dist = Math.hypot(dx, dy);
    const DEAD = 60;
    let gx = 0, gy = 0;
    if (!["sleeping", "dreaming"].includes(this.state) && (finePointer || this.focusTarget)) {
      if (dist > DEAD) {
        const reach = clamp((dist - DEAD) / 260, 0, 1);
        gx = (dx / dist) * reach; gy = (dy / dist) * reach;
      }
    }
    if (this.state === "thinking") { const t = performance.now() / 380; gx = Math.cos(t) * 0.7; gy = -0.6 + Math.sin(t) * 0.25; }
    this.gaze.x = lerp(this.gaze.x, gx, 0.16);
    this.gaze.y = lerp(this.gaze.y, gy, 0.16);

    // cursor resting on Mnemo -> blush & settle
    const near = this.state === "idle" && finePointer && dist < DEAD && !this.roam;
    this.el.classList.toggle("mn-near", near);

    for (const p of this.pupils) p.setAttribute("transform", `translate(${this.gaze.x * 7} ${this.gaze.y * 6})`);
    this.face.setAttribute("transform", `translate(${this.gaze.x * 5} ${this.gaze.y * 4})`);
    this.head.style.transform = `rotate(${this.gaze.x * 9}deg) translateY(${this.gaze.y * 3}px)`;
    const leanDeg = this.roam ? clamp(this.vel.x * 1.6, -18, 18) : this.gaze.x * 3;
    this.lean.style.transform = `rotate(${leanDeg}deg)`;

    requestAnimationFrame((t) => this._tick(t));
  }
}
