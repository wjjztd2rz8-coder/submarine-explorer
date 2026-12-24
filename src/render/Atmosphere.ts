/**
 * The depth-driven light model: what the water column looks like at a given
 * camera depth. Fog, ambient light, filtered sun, caustics, snow and how much
 * of the boat's hull the open water lights are all continuous functions of
 * depth, decided here and nowhere else, so a fall from the surface to the
 * seabed is one unbroken gradient from turquoise to black.
 *
 * The stops live in `Config.water.bands` (a site may override some of them in
 * its manifest). The *band name* flips at a stop's depth; that flip is what
 * `env:depthBand` reports to audio and UI.
 *
 * See docs/atmosphere.md.
 */

import { smoothstep01 as smoothstep } from '../util/math.js';

import * as THREE from 'three';
import type {
  AtmosphereTier,
  DepthBandName,
  DepthBandSpec,
  GraphicsTier,
  WaterConfig,
} from '../core/Config.js';
import type { EventBus } from '../core/EventBus.js';
import { driftCaustics, makeCausticWeb } from './caustics.js';

/** Everything the rest of the render lane needs to know about "how deep". */
export interface AtmosphereSample {
  /** Camera depth in metres (negative below sea level). */
  depth: number;
  /** Which band the camera is *in*: the deepest stop it has reached. */
  band: DepthBandName;
  /** 0 at the surface stop, 1 at the deepest stop. Drives generic murk. */
  depth01: number;
  fogColor: THREE.Color;
  fogDensity: number;
  ambientColor: THREE.Color;
  ambientIntensity: number;
  sunColor: THREE.Color;
  sunIntensity: number;
  snowDensity: number;
  snowDriftMps: number;
  /** 1 above `causticsStartM`, easing to 0 at `causticsEndM`. */
  causticsStrength: number;
  /** 1 in open sunlight, 0 where the lamps are all there is. Drives the grade and the hull's own shading. */
  daylight: number;
}

/**
 * Which band a depth falls in. Bands are half-open downwards: exactly -200 m
 * is already "midnight".
 */
function bandAt(bands: DepthBandSpec[], depth: number): DepthBandName {
  let name = bands[0]!.name;
  for (const b of bands) {
    if (depth <= b.depth) name = b.name;
  }
  return name;
}

/** The pair of stops bracketing `depth`, plus the 0..1 blend between them. */
function bracket(bands: DepthBandSpec[], depth: number): [DepthBandSpec, DepthBandSpec, number] {
  const first = bands[0]!;
  const last = bands[bands.length - 1]!;
  if (depth >= first.depth) return [first, first, 0];
  if (depth <= last.depth) return [last, last, 0];
  for (let i = 0; i < bands.length - 1; i++) {
    const a = bands[i]!;
    const b = bands[i + 1]!;
    if (depth <= a.depth && depth > b.depth) {
      return [a, b, smoothstep((a.depth - depth) / (a.depth - b.depth))];
    }
  }
  return [last, last, 0];
}

/**
 * Sample the band curve. Pure apart from writing into `out`, so the unit tests
 * can check the curve without a WebGL context.
 */
export function sampleAtmosphere(
  config: WaterConfig,
  depth: number,
  out: AtmosphereSample = makeSample(),
): AtmosphereSample {
  const bands = config.bands;
  const [a, b, t] = bracket(bands, depth);
  const mix = (x: number, y: number): number => x + (y - x) * t;

  out.depth = depth;
  out.band = bandAt(bands, depth);
  const deepest = bands[bands.length - 1]!.depth;
  out.depth01 = deepest === 0 ? 0 : Math.min(1, Math.max(0, depth / deepest));

  out.fogColor.setHex(a.fogColor).lerp(TMP_A.setHex(b.fogColor), t);
  out.fogDensity = mix(a.fogDensity, b.fogDensity);
  out.ambientColor.setHex(a.ambientColor).lerp(TMP_A.setHex(b.ambientColor), t);
  out.ambientIntensity = mix(a.ambientIntensity, b.ambientIntensity);
  out.sunIntensity = mix(a.sunIntensity, b.sunIntensity);
  out.snowDensity = mix(a.snowDensity, b.snowDensity);
  out.snowDriftMps = mix(a.snowDriftMps, b.snowDriftMps);
  // The sun's own colour goes the way of all light: red first, then green.
  const down = Math.max(0, -depth) / (config.clarity ?? 1);
  out.sunColor.setRGB(
    Math.exp(-down * 0.045),
    0.82 * Math.exp(-down * 0.011),
    0.5 + 0.5 * (1 - Math.exp(-down * 0.05)),
  );
  out.daylight = 1 - smoothstep((down - 25) / 215);

  // Caustics ease out between the two config depths rather than cutting off.
  const span = config.causticsStartM - config.causticsEndM;
  out.causticsStrength = span <= 0 ? 0 : 1 - smoothstep((config.causticsStartM - depth) / span);
  return out;
}

const TMP_A = new THREE.Color();

function makeSample(): AtmosphereSample {
  return {
    depth: 0,
    band: 'surface',
    depth01: 0,
    fogColor: new THREE.Color(),
    fogDensity: 0,
    ambientColor: new THREE.Color(),
    ambientIntensity: 0,
    sunColor: new THREE.Color(),
    sunIntensity: 0,
    snowDensity: 0,
    snowDriftMps: 0,
    causticsStrength: 0,
    daylight: 1,
  };
}

/**
 * Installs and drives the scene-wide lighting: fog, background, ambient,
 * filtered sun and the caustic projector.
 */
export class Atmosphere {
  readonly group = new THREE.Group();
  readonly sky: THREE.HemisphereLight;
  /** Weak directional light standing in for sunlight filtered from above. */
  readonly sunlight: THREE.DirectionalLight;
  /** Downward light carrying the caustic web; the shader moves it (`caustics.ts`). */
  readonly caustics: THREE.SpotLight | null;
  readonly sample: AtmosphereSample = makeSample();

  private readonly fog: THREE.FogExp2;
  private causticClock = 0;
  private lastBand: DepthBandName | null = null;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly config: WaterConfig,
    tier: AtmosphereTier,
    private readonly bus?: EventBus,
  ) {
    const first = config.bands[0]!;
    this.fog = new THREE.FogExp2(first.fogColor, first.fogDensity);
    scene.fog = this.fog;
    scene.background = new THREE.Color(first.fogColor);

    // Warm sun highlight #FFE9B8 (art-direction §0), angled so slopes shade.
    this.sunlight = new THREE.DirectionalLight(0xffe9b8, first.sunIntensity);
    this.sunlight.position.set(0.25, 1, 0.15);
    this.sky = new THREE.HemisphereLight(0x000000, 0x000000, 1);
    this.group.add(this.sunlight, this.sunlight.target, this.sky);

    if (tier.causticsSize > 0) {
      const half = config.causticsFootprintM / 2;
      const height = config.causticsFootprintM * 0.8;
      const light = new THREE.SpotLight(
        0xdff3ff,
        0,
        height * 3,
        Math.atan(half / height),
        0.45,
        0, // no decay: this is a projected pattern, not a physical lamp
      );
      light.map = makeCausticWeb(tier.causticsSize);
      light.name = 'caustics';
      this.caustics = light;
      this.group.add(light, light.target);
    } else {
      this.caustics = null;
    }

    scene.add(this.group);
  }

  /**
   * @param depth      camera depth, metres (negative below sea level)
   * @param focus      world point the light rig should centre on (the boat)
   * @param frameDelta real seconds since the last frame
   */
  update(depth: number, focus: THREE.Vector3, frameDelta: number): AtmosphereSample {
    const s = sampleAtmosphere(this.config, depth, this.sample);

    this.fog.color.copy(s.fogColor);
    this.fog.density = s.fogDensity;
    (this.scene.background as THREE.Color).copy(s.fogColor);

    this.scatter(s.ambientColor, s.ambientIntensity);
    this.sunlight.color.copy(s.sunColor);
    this.sunlight.intensity = s.sunIntensity;
    // The directional light is infinitely far away, but its *target* must track
    // the boat or shadow/attenuation maths drifts off the tile.
    this.sunlight.target.position.copy(focus);
    this.sunlight.position.copy(focus).add(SUN_DIR);
    this.sunlight.target.updateMatrixWorld();

    if (this.caustics) {
      // Stays in the scene at intensity 0 below the photic zone: toggling `visible` changes the
      // light count, and three.js then re-links every material's shader program in one frame.
      // The ground's own depth fades the pattern in the shader; this only ends it once all of it is far above.
      const show = 1 - smoothstep((-depth - 70) / 50);
      this.caustics.intensity = this.config.causticsIntensity * show;
      if (show > 0) {
        const height = this.config.causticsFootprintM * 0.8;
        // Straight down from just under the surface onto the seabed.
        this.caustics.position.set(focus.x, Math.min(-1, depth) + height, focus.z);
        this.caustics.target.position.set(focus.x, depth - height, focus.z);
        this.caustics.target.updateMatrixWorld();
        this.causticClock += frameDelta;
      }
      driftCaustics(this.caustics.position, this.causticClock, show);
    }

    if (s.band !== this.lastBand) {
      const previous = this.lastBand;
      this.lastBand = s.band;
      this.bus?.emit('env:depthBand', { band: s.band, previous, depth });
    }

    return s;
  }

  /** Light the water passes on: most from above, some from the side, a little back up from below. */
  scatter(color: THREE.Color, intensity: number): void {
    this.sky.color.copy(color).multiplyScalar(intensity * SKY_SHARE);
    this.sky.groundColor.copy(color).multiplyScalar(intensity * DEEP_SHARE);
  }

  debugString(): string {
    const s = this.sample;
    return (
      `band=${s.band} fog=${s.fogDensity.toExponential(2)} ` +
      `ambient=${s.ambientIntensity.toFixed(2)} sun=${s.sunIntensity.toFixed(2)} ` +
      `caustics=${s.causticsStrength.toFixed(2)}`
    );
  }

  dispose(): void {
    this.caustics?.map?.dispose();
    this.scene.remove(this.group);
    this.scene.fog = null;
  }
}

/** Scattered light on a face turned up and on one turned down, against the stops' `ambientIntensity`. */
const SKY_SHARE = 3;
const DEEP_SHARE = 0.55;

/** Offset of the (infinitely distant) sun from the focus point. */
const SUN_DIR = new THREE.Vector3(0.25, 1, 0.15).normalize().multiplyScalar(4000);

/** Graphics-tier lookup, so callers do not index `config.tiers` by hand. */
export function atmosphereTier(config: WaterConfig, tier: GraphicsTier): AtmosphereTier {
  return config.tiers[tier];
}
