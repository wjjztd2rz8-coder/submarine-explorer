/**
 * Lamps for a posed boat in a staged scene (the home screen): two spotlights
 * aimed at named surface points, each with an unlit surface-falloff cone.
 * The boat a player flies uses `LampRig.ts`.
 */

import * as THREE from 'three';

interface HeadlightConfig {
  headlightColor: number;
  headlightIntensity: number;
  headlightDistance: number;
  headlightAngleDeg: number;
}

/** Surface-falloff beams for lamps aimed at a nearby surface. */
interface HeadlightAppearance {
  penumbra: number;
  decay: number;
  surfaceBeam: {
    color: number;
    strength: number;
    segments: number;
    angle: number;
    lengthScale: number;
  };
}

export class Headlights {
  readonly group = new THREE.Group();
  readonly lights: THREE.SpotLight[] = [];
  readonly beams: THREE.Mesh[] = [];
  private readonly beamMaterial: THREE.ShaderMaterial;
  private disposed = false;

  constructor(
    config: HeadlightConfig,
    _tier: unknown,
    _tuning: unknown,
    private readonly appearance: HeadlightAppearance,
  ) {
    const beam = appearance.surfaceBeam;
    const geo = surfaceGeometry(beam.segments);
    this.beamMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(beam.color) },
        uStrength: { value: beam.strength },
      },
      vertexShader: SURFACE_VERT,
      fragmentShader: SURFACE_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    for (let i = 0; i < 2; i++) {
      const light = new THREE.SpotLight(
        config.headlightColor,
        config.headlightIntensity,
        config.headlightDistance,
        (config.headlightAngleDeg * Math.PI) / 180,
        appearance.penumbra,
        appearance.decay,
      );
      light.name = `headlight${i}`;
      this.lights.push(light);
      this.group.add(light, light.target);
      const mesh = new THREE.Mesh(geo, this.beamMaterial);
      mesh.frustumCulled = false;
      this.beams.push(mesh);
      this.group.add(mesh);
    }
  }

  /** Aim one lamp at a world-space surface; the group may ride a moving rig. */
  aimAt(index: number, target: THREE.Vector3): void {
    if (this.disposed) return;
    const light = this.lights[index]!;
    this.group.updateWorldMatrix(true, false);
    const origin = light.getWorldPosition(new THREE.Vector3());
    light.target.position.copy(this.group.worldToLocal(target.clone()));
    light.target.updateMatrixWorld(true);
    const beam = this.beams[index];
    const surface = this.appearance.surfaceBeam;
    if (!beam) return;
    const direction = target.clone().sub(origin);
    const length = direction.length() * surface.lengthScale;
    direction
      .normalize()
      .transformDirection(new THREE.Matrix4().copy(this.group.matrixWorld).invert());
    beam.position.copy(light.position);
    beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), direction);
    const radius = length * Math.tan(surface.angle);
    beam.scale.set(radius, radius, length);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.beams[0]?.geometry.dispose();
    this.beamMaterial.dispose();
    for (const light of this.lights) light.dispose();
    this.group.removeFromParent();
    this.group.clear();
  }
}

/** Unit open cone, allowing each lamp's reach to follow its surface target. */
function surfaceGeometry(segments: number): THREE.BufferGeometry {
  const geo = new THREE.ConeGeometry(1, 1, segments, 1, true);
  geo.rotateX(Math.PI / 2);
  geo.translate(0, 0, 0.5);
  const p = geo.getAttribute('position');
  for (let i = 0; i < p.count; i++) p.setZ(i, 1 - p.getZ(i));
  const index = geo.index!;
  for (let i = 0; i < index.count; i += 3) {
    const b = index.getX(i + 1);
    index.setX(i + 1, index.getX(i + 2));
    index.setX(i + 2, b);
  }
  geo.computeVertexNormals();
  return geo;
}

const SURFACE_VERT = `
varying float vAxis;
varying vec3 vN;
varying vec3 vV;
void main() {
  vAxis = position.z;
  vN = normalize(normalMatrix * normal);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;
const SURFACE_FRAG = `
uniform vec3 uColor;
uniform float uStrength;
varying float vAxis;
varying vec3 vN;
varying vec3 vV;
void main() {
  float f = abs(dot(normalize(vN), normalize(vV)));
  float a = pow(f, 1.6) * pow(1.0 - vAxis, 1.3) * smoothstep(0.02, 0.4, vAxis) * uStrength;
  gl_FragColor = vec4(uColor, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
