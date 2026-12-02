import { TileRef } from "@openfront/engine-api/game/GameMap";
import { Cell, UnitType } from "@openfront/engine-api/game/GameTypes";
import { GameUpdateType } from "@openfront/engine-api/game/GameUpdates";
import { EventBus } from "@openfront/shared/EventBus";
import { Controller } from "../Controller";
import { PlaySoundEffectEvent, SoundEffect } from "../sound/Sounds";
import { TransformHandler } from "../TransformHandler";
import { GameView, UnitView } from "../view";

/**
 * OpenPlus meteor showers (engine WorldEventsExecution): meteors are atom
 * bombs owned by the "☄️ Meteor" bot. This dresses them up on the client:
 *   - a burning fireball with a tail on every falling meteor;
 *   - on impact an orange flash, a screen shake (stronger when the impact is
 *     on screen and close to the centre) and a rumbling boom;
 *   - an alarm when a shower begins.
 * Purely cosmetic: nothing here touches the simulation.
 */

/** engine GameImpl METEOR_OWNER_ID. */
export const METEOR_OWNER_ID = "meteor00";

/** One boom every this many ticks at most: 60 meteors would stack otherwise. */
const IMPACT_SOUND_INTERVAL_TICKS = 3;
/** A gap this long (ticks) between meteors means the next one starts a shower. */
const SHOWER_GAP_TICKS = 100;
/** Outer blast radius of a meteor in tiles (engine meteorMagnitude). */
const BLAST_RADIUS_TILES = 38;
/** A tick lasts about this long; fireballs glide between tick positions. */
const TICK_MS = 100;

const reducedMotion = () =>
  window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;

interface Fireball {
  el: HTMLDivElement;
  from: { x: number; y: number };
  to: { x: number; y: number };
  at: number;
}

export function isMeteor(unit: UnitView): boolean {
  return (
    unit.type() === UnitType.AtomBomb && unit.owner().id() === METEOR_OWNER_ID
  );
}

export class MeteorEffectsController implements Controller {
  private root: HTMLDivElement | null = null;
  private fireballs = new Map<number, Fireball>();
  private frame = 0;
  private lastImpactSoundTick = -Infinity;
  private lastMeteorTick = -Infinity;
  private shake: Animation | null = null;

  constructor(
    private readonly game: GameView,
    private readonly eventBus: EventBus,
    private readonly transform: TransformHandler,
  ) {}

  init() {
    this.root = document.createElement("div");
    this.root.className =
      "meteor-effects pointer-events-none fixed inset-0 z-[850] overflow-hidden";
    document.body.appendChild(this.root);
    const loop = () => {
      this.draw();
      this.frame = requestAnimationFrame(loop);
    };
    this.frame = requestAnimationFrame(loop);
  }

  dispose() {
    cancelAnimationFrame(this.frame);
    this.root?.remove();
    this.root = null;
    this.fireballs.clear();
  }

  tick() {
    const updates = this.game.updatesSinceLastTick();
    if (!updates) return;
    for (const u of updates[GameUpdateType.Unit] ?? []) {
      const unit = this.game.unit(u.id);
      if (unit === undefined || !isMeteor(unit)) continue;
      if (unit.isActive()) {
        this.onFalling(unit);
      } else {
        this.removeFireball(unit.id());
        if (unit.reachedTarget()) this.onImpact(unit.tile());
      }
    }
  }

  private worldOf(tile: TileRef) {
    return { x: this.game.x(tile), y: this.game.y(tile) };
  }

  private onFalling(unit: UnitView) {
    const tick = this.game.ticks();
    if (tick - this.lastMeteorTick > SHOWER_GAP_TICKS) {
      this.emit("nuke-warning");
    }
    this.lastMeteorTick = tick;
    const pos = this.worldOf(unit.tile());
    const fb = this.fireballs.get(unit.id());
    if (fb !== undefined) {
      fb.from = this.lerp(fb, performance.now());
      fb.to = pos;
      fb.at = performance.now();
      return;
    }
    if (this.root === null) return;
    const el = document.createElement("div");
    el.className = "absolute";
    // A white-hot head with a fiery tail streaming back up the flight path
    // (meteors fall from the upper left: WorldEventsExecution src offset).
    el.innerHTML = `<div style="position:absolute;left:0;top:0;width:var(--s);height:var(--s);transform:translate(-50%,-50%);border-radius:50%;background:radial-gradient(circle,#fff 0%,#fde68a 25%,#f97316 55%,rgba(239,68,68,0) 72%);filter:blur(0.5px)"></div><div style="position:absolute;left:0;top:0;width:calc(var(--s)*0.55);height:calc(var(--s)*4);transform:translate(-50%,-100%) rotate(-26.6deg);transform-origin:50% 100%;border-radius:50%;background:linear-gradient(to top,rgba(253,186,116,0.95),rgba(249,115,22,0.6) 40%,rgba(127,29,29,0))"></div>`;
    this.root.appendChild(el);
    this.fireballs.set(unit.id(), {
      el,
      from: pos,
      to: pos,
      at: performance.now(),
    });
  }

  private lerp(fb: Fireball, now: number) {
    const t = Math.min(1, (now - fb.at) / TICK_MS);
    return {
      x: fb.from.x + (fb.to.x - fb.from.x) * t,
      y: fb.from.y + (fb.to.y - fb.from.y) * t,
    };
  }

  private removeFireball(id: number) {
    this.fireballs.get(id)?.el.remove();
    this.fireballs.delete(id);
  }

  /** Moves every fireball, every frame, so they glide and follow the camera. */
  private draw() {
    if (this.fireballs.size === 0) return;
    const now = performance.now();
    // About 3 tiles across, never smaller than a few pixels.
    const size = Math.max(10, this.transform.scale * 3);
    for (const fb of this.fireballs.values()) {
      const w = this.lerp(fb, now);
      const p = this.transform.worldToScreenCoordinates(new Cell(w.x, w.y));
      fb.el.style.transform = `translate(${p.x}px, ${p.y}px)`;
      fb.el.style.setProperty("--s", `${size}px`);
    }
  }

  private onImpact(tile: TileRef) {
    const w = this.worldOf(tile);
    const cell = new Cell(w.x, w.y);
    const onScreen = this.transform.isOnScreen(cell);

    const tick = this.game.ticks();
    if (tick - this.lastImpactSoundTick >= IMPACT_SOUND_INTERVAL_TICKS) {
      this.lastImpactSoundTick = tick;
      // Every few booms a deeper one, so a shower rumbles instead of ticking.
      this.emit(tick % 4 === 0 ? "hydrogen-hit" : "atom-hit");
    }

    if (!onScreen || this.root === null) return;
    const p = this.transform.worldToScreenCoordinates(cell);
    this.flash(p.x, p.y);
    if (reducedMotion()) return;
    // Stronger the closer the impact is to the middle of the screen.
    const c = this.transform.screenCenter();
    const r = this.transform.boundingRect();
    const dist = Math.hypot(p.x - c.screenX, p.y - c.screenY);
    const near =
      1 - Math.min(1, dist / Math.max(1, Math.hypot(r.width, r.height) / 2));
    this.shakeScreen(3 + near * 9);
  }

  private flash(x: number, y: number) {
    const d = Math.max(24, BLAST_RADIUS_TILES * 2 * this.transform.scale);
    const el = document.createElement("div");
    el.style.cssText = `position:absolute;left:${x}px;top:${y}px;width:${d}px;height:${d}px;margin:${-d / 2}px 0 0 ${-d / 2}px;border-radius:50%;background:radial-gradient(circle,rgba(255,255,255,0.95) 0%,rgba(253,224,71,0.85) 18%,rgba(249,115,22,0.55) 45%,rgba(220,38,38,0) 70%);mix-blend-mode:screen`;
    this.root!.appendChild(el);
    const anim = el.animate(
      [
        { transform: "scale(0.25)", opacity: 1 },
        { transform: "scale(1)", opacity: 0.8, offset: 0.35 },
        { transform: "scale(1.25)", opacity: 0 },
      ],
      { duration: 900, easing: "ease-out" },
    );
    anim.onfinish = () => el.remove();
  }

  /** Shakes the map (not the HUD) for a moment. */
  private shakeScreen(px: number) {
    const canvas = document.getElementById("webgl-debug-canvas");
    if (canvas === null) return;
    // An impact during a shake restarts it rather than stacking offsets.
    this.shake?.cancel();
    const frames: Keyframe[] = [];
    for (let i = 0; i < 8; i++) {
      const fade = 1 - i / 8;
      const dx = (Math.random() * 2 - 1) * px * fade;
      const dy = (Math.random() * 2 - 1) * px * fade;
      frames.push({ transform: `translate(${dx}px, ${dy}px)` });
    }
    frames.push({ transform: "translate(0, 0)" });
    this.shake = canvas.animate(frames, { duration: 380, easing: "linear" });
  }

  private emit(sound: SoundEffect) {
    this.eventBus.emit(new PlaySoundEffectEvent(sound));
  }
}
