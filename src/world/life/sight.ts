/**
 * What the player can make out just now. Animals come and go only where they cannot be seen: outside the
 * picture, or so far off in the water that nothing of them is left. Pure numbers, set once a frame.
 */

/** Smaller than this, as a share of the picture's height and dimmed by the water, is not noticed. */
const FAINT = 0.0045;
/** Room round the picture (rad): the camera turns faster than an animal can be moved. */
const MARGIN = 0.05;

interface Lens {
  matrixWorldInverse: { elements: ArrayLike<number> };
  matrixWorld: { elements: ArrayLike<number> };
  fov: number;
  aspect: number;
}

export class Sight {
  x = 0;
  y = 0;
  z = 0;
  /** Where the camera looks, level, and half the width of the picture (rad). */
  dirX = 0;
  dirZ = -1;
  half = 0.7;
  private view: ArrayLike<number> = new Float32Array(16);
  private tanW = 1;
  private tanH = 1;
  private tan = 0.5;
  /** From a sphere's radius to how far beside the edge its middle must be. */
  private wide = 1;
  private tall = 1;
  private fog = 0;
  private dark = 0;

  /** @param dark 0 by day .. 1 where only the lamps light anything. */
  look(camera: Lens, fogDensity: number, dark: number): void {
    const at = camera.matrixWorld.elements;
    this.view = camera.matrixWorldInverse.elements;
    this.x = at[12]!;
    this.y = at[13]!;
    this.z = at[14]!;
    const level = Math.hypot(at[8]!, at[10]!);
    if (level > 1e-3) {
      this.dirX = -at[8]! / level;
      this.dirZ = -at[10]! / level;
    }
    this.tan = Math.tan((camera.fov * Math.PI) / 360);
    this.half = Math.atan(this.tan * camera.aspect);
    this.tanW = Math.tan(Math.min(1.4, this.half + MARGIN));
    this.tanH = Math.tan(Math.min(1.4, Math.atan(this.tan) + MARGIN));
    this.wide = Math.hypot(1, this.tanW);
    this.tall = Math.hypot(1, this.tanH);
    this.fog = fogDensity;
    this.dark = dark;
  }

  /**
   * How much of the picture's height `size` metres still fill, once the water has had its share. Size and fog
   * go by the depth into the picture, the lamps by the way there.
   */
  private left(size: number, deep: number, dist: number, glows: boolean): number {
    const lamps = glows ? 1 : Math.min(1, (45 / dist) ** 0.75);
    const lit = 1 + (lamps - 1) * this.dark;
    return (size / (2 * this.tan * deep)) * Math.exp(-((this.fog * deep) ** 2)) * lit;
  }

  /** Beyond this (m), wherever it is in the picture, an animal of `size` metres is lost in the water. */
  reach(size: number, glows: boolean, most = 400): number {
    // In the corner of the picture a thing is further off than it is deep.
    const corner = Math.hypot(this.wide, this.tan);
    let d = 20;
    while (d < most && this.left(size, d / corner, d, glows) > FAINT) d += 10;
    return d;
  }

  /** Would an animal of `size` metres, anywhere within `spread` of here, be noticed? Its own light shows further than the lamps. */
  sees(x: number, y: number, z: number, size: number, spread = 0, glows = false): boolean {
    const v = this.view;
    const r = spread + size * 0.5;
    const deep = -(v[2]! * x + v[6]! * y + v[10]! * z + v[14]!);
    if (deep < -r) return false;
    const ahead = Math.max(0, deep);
    const across = Math.abs(v[0]! * x + v[4]! * y + v[8]! * z + v[12]!);
    if (across > ahead * this.tanW + r * this.wide) return false;
    const up = Math.abs(v[1]! * x + v[5]! * y + v[9]! * z + v[13]!);
    if (up > ahead * this.tanH + r * this.tall) return false;
    const near = Math.max(1, deep - spread);
    return (
      this.left(size, near, Math.max(near, Math.hypot(deep, across, up) - spread), glows) > FAINT
    );
  }

  /** Is (x, z) in the direction the camera looks, give or take `room` (rad)? */
  toward(x: number, z: number, room: number): boolean {
    const dx = x - this.x;
    const dz = z - this.z;
    const d = Math.hypot(dx, dz);
    return d < 1 || (dx * this.dirX + dz * this.dirZ) / d > Math.cos(Math.min(3, this.half + room));
  }
}
