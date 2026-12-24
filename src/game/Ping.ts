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

  /** Send a pulse. Everything unrecorded in reach answers; the objective answers from any
   *  distance. A free one leaves the player's next ping ready. */
  send(
    from: Point,
    targets: Iterable<PingTarget>,
    objectiveId: string | null,
    free = false,
  ): boolean {
    if (!this.ready) return false;
    this.age = 0;
    if (!free) this.rechargeS = PING.rechargeS;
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
 * When the game should speak up. The first ping of a dive goes out on its own,
 * and no other does; a player who gets nowhere for a while is told the
 * direction in words.
 */
export class Helper {
  /** Seconds since the player last got somewhere. */
  idleS = 0;
  /** Say where to go. */
  words = false;
  private playedS = 0;
  private arrived = false;
  private nearest = Infinity;
  private objective: string | null = null;

  /** Returns true when the arrival ping should go out. */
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
    this.words = s.objectiveId !== null && this.idleS >= PING.helpWordsS;
    if (this.arrived || this.playedS < PING.arrivalS) return false;
    this.arrived = true;
    return true;
  }

  /** The player sent one: no need for ours. */
  playerPinged(): void {
    this.arrived = true;
  }

  /** Something was recorded. */
  found(): void {
    this.progress(Infinity);
  }

  private progress(distanceM: number): void {
    this.idleS = 0;
    this.words = false;
    this.nearest = distanceM;
  }

  reset(): void {
    this.progress(Infinity);
    this.playedS = 0;
    this.arrived = false;
    this.objective = null;
  }
}

/**
 * One control, two meanings. A tap pings; near a subject, holding records it.
 *
 * With nothing near, the ping leaves the moment the control goes down. With a
 * subject offered it leaves on release, because only then is it known to be a
 * tap: a tap lasts about a tenth of a second and the ring reacts at once.
 */
export class PressToRecord {
  private downS = 0;
  private down = false;
  /** This press has already pinged or recorded something. */
  private pinged = false;
  /** This frame's verdict: send a ping. */
  ping = false;
  private spent = false;

  constructor(private readonly tapS: number) {}

  /** The control is down on a subject and may yet be a tap. */
  get pressing(): boolean {
    return this.down && !this.spent;
  }

  /**
   * @param pressed the control went down since the last frame (it may be up again already)
   * @param held the control is down now
   * @param direct a control that only records (press on the subject itself) is down
   * @param subject something is offered for recording
   * @returns whether to record this frame; `ping` holds the other half of the verdict
   */
  update(dt: number, pressed: boolean, held: boolean, direct: boolean, subject: boolean): boolean {
    this.ping = false;
    if (pressed) {
      this.down = true;
      this.downS = 0;
      this.pinged = this.spent = false;
      if (!subject) this.ping = this.pinged = true;
    }
    if (this.down && !held) {
      // A slow tap still counts: too short to have recorded anything.
      if (!this.pinged && !this.spent && this.downS < this.tapS * 2) this.ping = true;
      this.down = false;
    }
    if (!held && !direct) this.spent = false;
    if (this.down) this.downS += dt;
    return subject && !this.spent && (direct || (this.down && this.downS >= this.tapS));
  }

  /** Something was recorded: the next one needs a fresh press. */
  recorded(): void {
    this.spent = true;
  }

  reset(): void {
    this.down = this.spent = this.pinged = this.ping = false;
    this.downS = 0;
  }
}
