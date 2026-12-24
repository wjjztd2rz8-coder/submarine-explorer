/**
 * The real sea floor at each site, hung beside its name: a small height crop from the survey
 * (`data/line/reliefs.bin`, built by `tools/build_line.mjs`) drawn as contour lines that turn slowly.
 * Sites you have finished burn lamp-warm; the rest are cold.
 */
import * as THREE from 'three';
import type { OceanView } from './OceanView.js';

export interface ReliefPlace {
  id: string;
  /** World position of the centre and width, in the Line's metres. */
  x: number;
  y: number;
  width: number;
  /** 0..1: visible, lit (finished) and attended (hovered or nearest). */
  show: number;
  lit: number;
  focus: number;
}

const VERT = /* glsl */ `
attribute float aHeight;
varying float vH;
varying vec2 vP;
varying float vShade;
uniform float uLift;
void main() {
  vH = aHeight; vP = position.xz * 2.;
  vec4 mv = modelViewMatrix * vec4( position.x, ( aHeight - .5 ) * uLift, position.z, 1. );
  vShade = clamp( .5 - position.z, 0., 1. );
  gl_Position = projectionMatrix * mv;
}`;
const FRAG = /* glsl */ `
precision highp float;
varying float vH, vShade;
varying vec2 vP;
uniform float uShow, uLit, uFocus, uTime, uBands;
void main() {
  float r = length( vP * vec2( 1., 1.12 ) );
  float edge = 1. - smoothstep( .62, 1., r );
  float h = vH * uBands;
  float w = fwidth( h );
  float line = 1. - smoothstep( .0, 1.35, abs( fract( h - .5 ) - .5 ) / max( w, 1e-4 ) );
  float major = 1. - smoothstep( .0, 1.6, abs( fract( h / 4. - .125 ) - .5 ) / max( w / 4., 1e-4 ) );
  line *= 1. - smoothstep( .35, .8, w );
  // A ping crosses the attended relief, the way it will in the dive.
  float ping = fract( uTime * .28 );
  float ring = exp( -pow( ( r - ping * 1.25 ) * 9., 2. ) ) * ( 1. - ping ) * uFocus;
  vec3 cold = mix( vec3( .10, .30, .42 ), vec3( .38, .78, .90 ), vH );
  vec3 warm = mix( vec3( .42, .18, .06 ), vec3( 1., .74, .42 ), vH );
  vec3 c = mix( cold, warm, uLit );
  float a = line * ( .34 + .5 * vH ) + major * .22;
  a = a * ( .62 + .75 * uFocus ) + ring * ( .12 + line * .8 );
  a += .05 * vH * ( .5 + uFocus );
  gl_FragColor = vec4( c * ( 1. + ring * 1.1 ) * a * edge * uShow * 1.15, 1. );
}`;

export class Reliefs {
  private readonly meshes = new Map<
    string,
    THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>
  >();
  private time = 0;
  /** 0..1 since they loaded. */
  private here = 0;

  constructor(
    private readonly view: OceanView,
    meta: {
      cols: number;
      rows: number;
      sites: Array<{ id: string; widthM: number; reliefM: number }>;
    },
    heights: Uint8Array,
  ) {
    const { cols, rows } = meta;
    const count = cols * rows;
    const position = new Float32Array(count * 3);
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++)
        position.set(
          [c / (cols - 1) - 0.5, 0, ((r / (rows - 1) - 0.5) * rows) / cols],
          (r * cols + c) * 3,
        );
    const index: number[] = [];
    for (let r = 0; r < rows - 1; r++)
      for (let c = 0; c < cols - 1; c++) {
        const i = r * cols + c;
        index.push(i, i + cols, i + 1, i + 1, i + cols, i + cols + 1);
      }
    const shared = new THREE.BufferAttribute(position, 3);
    const sharedIndex = new THREE.BufferAttribute(new Uint16Array(index), 1);
    meta.sites.forEach((site, k) => {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', shared);
      geometry.setIndex(sharedIndex);
      const raw = heights.subarray(k * count, (k + 1) * count);
      geometry.setAttribute('aHeight', new THREE.BufferAttribute(smooth(raw, cols, rows), 1));
      // True slope, lifted enough to read and never so far that a plain looks like a mountain.
      const lift = Math.min(0.34, Math.max(0.05, (site.reliefM / site.widthM) * 1.6));
      const mesh = new THREE.Mesh(
        geometry,
        new THREE.ShaderMaterial({
          name: 'ocean-relief',
          vertexShader: VERT,
          fragmentShader: FRAG,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
          toneMapped: false,
          uniforms: {
            uLift: { value: lift },
            uShow: { value: 0 },
            uLit: { value: 0 },
            uFocus: { value: 0 },
            uTime: { value: 0 },
            uBands: { value: 6 + 26 * lift },
          },
        }),
      );
      mesh.frustumCulled = false;
      mesh.visible = false;
      mesh.renderOrder = 2;
      this.meshes.set(site.id, mesh);
      view.scene.add(mesh);
    });
  }

  update(dt: number, places: readonly ReliefPlace[]): void {
    this.time += dt;
    this.here = Math.min(1, this.here + dt / 1.5);
    for (const p of places) {
      const mesh = this.meshes.get(p.id);
      if (!mesh) continue;
      mesh.visible = p.show > 0.01;
      if (!mesh.visible) continue;
      mesh.position.set(p.x, p.y, 0);
      mesh.scale.setScalar(p.width);
      mesh.rotation.set(
        0.62,
        0.32 * Math.sin(this.time * (this.view.frame.calm ? 0.03 : 0.11) + p.width),
        0,
        'XYZ',
      );
      const u = mesh.material.uniforms;
      u.uShow!.value = p.show * this.here;
      u.uLit!.value = p.lit;
      u.uFocus!.value = p.focus;
      u.uTime!.value = this.time;
    }
  }

  hide(): void {
    for (const mesh of this.meshes.values()) mesh.visible = false;
  }

  dispose(): void {
    for (const mesh of this.meshes.values()) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    this.meshes.clear();
  }
}

/** 8-bit steps to 0..1 floats, softened once so contour lines do not stair-step. */
function smooth(raw: Uint8Array, cols: number, rows: number): Float32Array {
  const out = new Float32Array(raw.length);
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      let sum = 0;
      let weight = 0;
      for (let y = -1; y <= 1; y++)
        for (let x = -1; x <= 1; x++) {
          const v = raw[(r + y) * cols + c + x];
          if (v === undefined || c + x < 0 || c + x >= cols) continue;
          const w = (2 - Math.abs(x)) * (2 - Math.abs(y));
          sum += v * w;
          weight += w;
        }
      out[r * cols + c] = sum / weight / 255;
    }
  return out;
}
