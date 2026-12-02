/*
 * Pip, the quiet companion that sits in an empty chat.
 * Same gaze mechanics as Mnemo (pointer angle + dead zone, after page-mascot), but it never talks,
 * never follows you around, and only reacts when you click it.
 */

const SVG = `
<svg viewBox="0 0 160 160" class="pip-svg" aria-hidden="true">
  <ellipse class="pip-shadow" cx="80" cy="150" rx="40" ry="5"/>
  <g class="pip-body-g">
    <path class="pip-tail" d="M122 120 C150 118 154 84 138 72"/>
    <g class="pip-ear pip-ear-l"><path class="pip-ear-o" d="M38 66 L42 22 L74 50 Z"/><path class="pip-ear-i" d="M45 56 L47 34 L63 49 Z"/></g>
    <g class="pip-ear pip-ear-r"><path class="pip-ear-o" d="M122 66 L118 22 L86 50 Z"/><path class="pip-ear-i" d="M115 56 L113 34 L97 49 Z"/></g>
    <rect class="pip-body" x="26" y="44" width="108" height="100" rx="48"/>
    <g class="pip-stripes"><path d="M72 50 v9"/><path d="M80 48 v12"/><path d="M88 50 v9"/></g>
    <ellipse class="pip-paw" cx="60" cy="142" rx="13" ry="7"/>
    <ellipse class="pip-paw" cx="100" cy="142" rx="13" ry="7"/>
    <g class="pip-face">
      <g class="pip-eyes-open">
        <g transform="translate(62 90)"><g class="pip-pupil"><ellipse rx="8.5" ry="11"/><circle class="pip-hl" cx="-2.5" cy="-4.5" r="3"/></g></g>
        <g transform="translate(98 90)"><g class="pip-pupil"><ellipse rx="8.5" ry="11"/><circle class="pip-hl" cx="-2.5" cy="-4.5" r="3"/></g></g>
      </g>
      <g class="pip-eyes-happy"><path d="M53 93 Q62 81 71 93"/><path d="M89 93 Q98 81 107 93"/></g>
      <g class="pip-eyes-wink"><path d="M53 93 Q62 81 71 93"/><g transform="translate(98 90)"><ellipse rx="8.5" ry="11"/><circle class="pip-hl" cx="-2.5" cy="-4.5" r="3"/></g></g>
      <g class="pip-eyes-love">
        <path d="M62 99 l-9 -9 a5.5 5.5 0 0 1 9 -6 a5.5 5.5 0 0 1 9 6 z"/><path d="M98 99 l-9 -9 a5.5 5.5 0 0 1 9 -6 a5.5 5.5 0 0 1 9 6 z"/>
      </g>
      <g class="pip-eyes-dizzy"><path d="M55 83 l14 14 M69 83 l-14 14"/><path d="M91 83 l14 14 M105 83 l-14 14"/></g>
      <ellipse class="pip-cheek" cx="48" cy="106" rx="7" ry="4"/>
      <ellipse class="pip-cheek" cx="112" cy="106" rx="7" ry="4"/>
      <path class="pip-nose" d="M75.5 101 h9 l-4.5 5 z"/>
      <path class="pip-mouth" d="M71 109 q4.5 4.5 9 0 q4.5 4.5 9 0"/>
      <ellipse class="pip-mouth-o" cx="80" cy="111" rx="4" ry="5"/>
      <g class="pip-whiskers"><path d="M44 102 L24 98"/><path d="M44 108 L24 110"/><path d="M116 102 L136 98"/><path d="M116 108 L136 110"/></g>
    </g>
  </g>
</svg>`;

const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const finePointer = matchMedia("(pointer: fine)").matches;
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
let mouse = { x: innerWidth / 2, y: innerHeight / 2 };
addEventListener("pointermove", (e) => { mouse = { x: e.clientX, y: e.clientY }; }, { passive: true });

export class Buddy {
  constructor(host) {
    this.el = document.createElement("button");
    this.el.type = "button";
    this.el.className = "pip";
    this.el.setAttribute("aria-label", "Pip the cat. Click to pet");
    this.el.innerHTML = SVG;
    host.appendChild(this.el);
    this.root = this.el.querySelector(".pip-svg");
    this.pupils = [...this.el.querySelectorAll(".pip-pupil")];
    this.face = this.el.querySelector(".pip-face");
    this.body = this.el.querySelector(".pip-body-g");
    this.gaze = { x: 0, y: 0 };
    this.clicks = [];
    this.exprTimer = null;
    this.setExpr("neutral");
    this.el.addEventListener("click", () => this._poke());
    this._blink();
    this._twitch();
    requestAnimationFrame(() => this._tick());
  }

  setExpr(e) { this.expr = e; this.root.dataset.expr = e; }

  _poke() {
    const now = performance.now();
    this.clicks = this.clicks.filter((t) => now - t < 2000).concat(now);
    if (!reduceMotion) { this.el.classList.remove("pip-squash"); void this.el.offsetWidth; this.el.classList.add("pip-squash"); }
    const expr = this.clicks.length >= 5 ? "dizzy" : ["happy", "love", "wink", "surprised"][Math.floor(Math.random() * 4)];
    if (expr === "dizzy") this.clicks = [];
    clearTimeout(this.exprTimer);
    this.setExpr(expr);
    this.exprTimer = setTimeout(() => this.setExpr("neutral"), expr === "dizzy" ? 1600 : 650);
  }

  _blink() {
    setTimeout(() => {
      if (!this.el.isConnected) return;
      if (this.expr === "neutral") {
        this.root.classList.add("blink");
        setTimeout(() => this.root.classList.remove("blink"), 120);
      }
      this._blink();
    }, 2000 + Math.random() * 3500);
  }

  _twitch() {
    setTimeout(() => {
      if (!this.el.isConnected) return;
      const ear = Math.random() < 0.5 ? "pip-twitch-l" : "pip-twitch-r";
      this.el.classList.add(ear);
      setTimeout(() => this.el.classList.remove(ear), 400);
      this._twitch();
    }, 4000 + Math.random() * 5000);
  }

  _tick() {
    if (!this.el.isConnected) return;  // chat started: stop the loop
    const r = this.el.getBoundingClientRect();
    const eye = { x: r.left + r.width / 2, y: r.top + r.height * 0.56 };
    const dx = mouse.x - eye.x, dy = mouse.y - eye.y, dist = Math.hypot(dx, dy);
    const DEAD = 46;
    let gx = 0, gy = 0;
    if (finePointer && dist > DEAD) {
      const reach = clamp((dist - DEAD) / 240, 0, 1);
      gx = (dx / dist) * reach; gy = (dy / dist) * reach;
    }
    this.gaze.x = lerp(this.gaze.x, gx, 0.15);
    this.gaze.y = lerp(this.gaze.y, gy, 0.15);
    // cursor resting on Pip: it closes its eyes happily (purr)
    const near = finePointer && dist < DEAD;
    if (near && this.expr === "neutral") this.setExpr("purr");
    if (!near && this.expr === "purr") this.setExpr("neutral");
    for (const p of this.pupils) p.setAttribute("transform", `translate(${this.gaze.x * 6} ${this.gaze.y * 5})`);
    this.face.setAttribute("transform", `translate(${this.gaze.x * 5} ${this.gaze.y * 3})`);
    this.body.style.transform = `rotate(${this.gaze.x * 4}deg)`;
    requestAnimationFrame(() => this._tick());
  }
}
