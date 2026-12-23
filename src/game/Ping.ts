/**
 * The ping: a pulse that leaves the boat, crosses the seabed and is answered
 * by whatever is worth a look. Pure logic (no Three.js scene, no DOM): the
 * ping system feeds it time and targets, and draws what it reports.
 */

import { PING } from '../core/Config.js';

interface Point {
  x: number;
  y: number;
  z: number;
}

export interface PingTarget {
  id: string;
  position: Point;
}

/** One thing that answered, still glowing. */
export interface Answer {
  id: string;
  /** Live reference: a moving target carries its glint along. */
  position: Point;
  distanceM: number;
  objective: boolean;
  /** Seconds since it answered; negative while the pulse is still on its way. */
  age: number;
  lifeS: number;
}

export class Ping {
  /** Seconds since the pulse left; -1 when the water is quiet. */
  age = -1;
  readonly origin = { x: 0, y: 0, z: 0 };
  readonly answers: Answer[] = [];
  private rechargeS = 0;

  get ready(): boolean {
    return this.rechargeS <= 0;
  }

  /** 0 just after a ping, 1 when the next one may go. */
  get charge(): number {
    return 1 - Math.max(0, this.rechargeS) / PING.rechargeS;
  }

  /** Send a pulse. Everything unrecorded in reach answers; the objective answers from any distance. */
  send(from: Point, targets: Iterable<PingTarget>, objectiveId: string | null): boolean {
    if (!this.ready) return false;
    this.age = 0;
    this.rechargeS = PING.rechargeS;
    Object.assign(this.origin, { x: from.x, y: from.y, z: from.z });
    // Answers already glowing keep glowing until the new pulse reaches them.
    const glowing = this.answers.filter((a) => a.age >= 0);
    this.answers.length = 0;
    for (const t of targets) {
      const d = Math.hypot(t.position.x - from.x, t.position.y - from.y, t.position.z - from.z);
      const objective = t.id === objectiveId;
      if (d > PING.reachM && !objective) continue;
      const old = glowing.find((a) => a.id === t.id);
      if (old) old.lifeS = Math.max(old.lifeS, old.age + d / PING.speedMps + 0.2);
      this.answers.push({
        id: t.id,
        position: t.position,
        distanceM: d,
        objective,
        age: -Math.min(d / PING.speedMps, PING.maxDelayS),
        lifeS: objective ? PING.objectiveGlintS : PING.glintS,
      });
      if (old) this.answers.push(old);
    }
    return true;
  }

  /** A pulse for the picture alone: nothing answers and the next real one is as ready as before. */
  trace(from: Point): void {
    this.age = 0;
    Object.assign(this.origin, { x: from.x, y: from.y, z: from.z });
  }

  /** Advance; calls `heard` once for each target as the pulse reaches it. */
  tick(dt: number, heard: (a: Answer) => void): void {
    this.rechargeS = Math.max(0, this.rechargeS - dt);
    if (this.age >= 0) {
      this.age += dt;
      if (this.age > PING.reachM / PING.speedMps + PING.persistS * 2.2) this.age = -1;
    }
    for (let i = this.answers.length - 1; i >= 0; i--) {
      const a = this.answers[i]!;
      const before = a.age;
      a.age += dt;
      if (before < 0 && a.age >= 0) {
        // The fresh answer replaces the old glow at the same place.
        for (let j = this.answers.length - 1; j >= 0; j--) {
          const b = this.answers[j]!;
          if (b !== a && b.id === a.id) {
            this.answers.splice(j, 1);
            if (j < i) i--;
          }
        }
        heard(a);
      } else if (a.age > a.lifeS) this.answers.splice(i, 1);
    }
  }

  /** A recorded target stops answering. */
  forget(id: string): void {
    for (let i = this.answers.length - 1; i >= 0; i--)
      if (this.answers[i]!.id === id) this.answers.splice(i, 1);
  }

  reset(): void {
    this.age = -1;
    this.rechargeS = 0;
    this.answers.length = 0;
  }
}

/**
 * When the game should speak up. The first ping of a dive and the one after a
 * find go out on their own; a player who gets nowhere for a while gets another
 * ping and then a direction in words.
 */
export class Helper {
  /** Seconds since the player last got somewhere. */
  idleS = 0;
  /** Say where to go. */
  words = false;
  private playedS = 0;
  private due = PING.arrivalS as number;
  private helpAt = PING.helpPingS as number;
  private nearest = Infinity;
  private objective: string | null = null;

  /** Returns true when a ping should go out by itself. */
  tick(
    dt: number,
    s: { recording: boolean; objectiveId: string | null; distanceM: number },
  ): boolean {
    this.playedS += dt;
    if (s.objectiveId !== this.objective) {
      this.objective = s.objectiveId;
      this.nearest = Infinity;
    }
    if (s.recording) this.progress(s.distanceM);
    else if (s.distanceM < this.nearest - PING.progressM) {
      // The first reading is where the approach starts, not an achievement.
      if (this.nearest === Infinity) this.nearest = s.distanceM;
      else this.progress(s.distanceM);
    }
    this.idleS += dt;
    if (this.playedS >= this.due) {
      this.due = Infinity;
      return true;
    }
    if (s.objectiveId === null) {
      this.words = false;
      return false;
    }
    if (this.idleS >= PING.helpWordsS) this.words = true;
    if (this.idleS >= this.helpAt) {
      this.helpAt = this.idleS + PING.helpPingS;
      return true;
    }
    return false;
  }

  /** The player sent one: no need for ours. */
  playerPinged(): void {
    this.due = Infinity;
  }

  /** Something was recorded. */
  found(): void {
    this.progress(Infinity);
    this.due = this.playedS + PING.afterFindS;
  }

  private progress(distanceM: number): void {
    this.idleS = 0;
    this.words = false;
    this.helpAt = PING.helpPingS;
    this.nearest = distanceM;
  }

  reset(): void {
    this.progress(Infinity);
    this.playedS = 0;
    this.due = PING.arrivalS;
    this.objective = null;
  }
}
