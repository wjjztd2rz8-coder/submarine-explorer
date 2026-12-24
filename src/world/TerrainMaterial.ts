/**
 * The seabed material: a `MeshStandardMaterial` with a biome-driven PBR
 * triplanar blend patched in through `onBeforeCompile`.
 *
 * Why patch instead of a raw ShaderMaterial: the scene's exponential fog, the
 * sub's spotlight, the ambient/directional rig and the filmic tone mapping all
 * come for free from Three's standard lighting chunks, and keep following
 * `Water.ts` and the post stack when they change.
 *
 * Textures are three slots (A soft bottom, B patch, C hard substrate) filled by
 * the site's `Biome` (`TerrainBiome.ts`) from five CC0 sets shipped as compact
 * JPGs in `public/assets/terrain/` (ambientCG and Poly Haven, see
 * ATTRIBUTION.md; packed by tools/make_terrain_textures.py). `<set>_a.jpg` is a
 * luminance pattern with AO baked in, `<set>_n.jpg` holds tangent normal x/y and
 * roughness. They load asynchronously; until each arrives a neutral 1x1
 * placeholder stands in, so the sea floor is never black and a slow network only
 * delays the fine detail. Under Node (unit tests) nothing is fetched.
 * Tier switches: `pbrNormals` compiles the normal path and loads the `_n` maps;
 * `textureBreakup` adds the second larger albedo sample.
 */

import * as THREE from 'three';
import type { GraphicsTier, TerrainConfig, WaterConfig } from '../core/Config.js';
import { siteManifest } from '../core/SiteManifest.js';
import { atmosphereTier } from '../render/Atmosphere.js';
import { setWaterOptics } from '../render/waterOptics.js';
import { makeSceneTarget } from '../shaders/underwater.js';
import { publicUrl } from '../util/publicUrl.js';
import vertGlsl from '../shaders/terrain.vert.glsl?raw';
import fragGlsl from '../shaders/terrain.frag.glsl?raw';
import { reserveGlowLights } from './presets/shared.js';
import { biomeFor, SET_CONTRAST, type Biome, type TerrainSet } from './TerrainBiome.js';

interface TerrainMaterialOptions {
  config: TerrainConfig;
  tier: GraphicsTier;
  biome: Biome;
  /** Vertical exaggeration, so the shader can recover true depth from world Y. */
  exaggeration: number;
  /** Optional site-specific erosion normals; shader path is absent for other sites and Low. */
  rockDetailStrength?: number;
  /** Skip network texture fetches (used when pre-compiling the shader behind a black screen). */
  skipFetch?: boolean;
}

interface TerrainMaterialResult {
  material: THREE.MeshStandardMaterial;
  textures: THREE.Texture[];
  /** Edge length of the shipped albedo textures, for the debug readout. */
  textureSize: number;
  /** The site's slot C (hard substrate) albedo, resolved once loaded; null under Node. */
  rockTexture: Promise<THREE.Texture | null>;
  /** All map loads settled; required fallbacks stay alive after errors. Immediate under Node. */
  texturesReady: Promise<void>;
}

export function createTerrainMaterial(opts: TerrainMaterialOptions): TerrainMaterialResult {
  const { config, tier, biome, exaggeration } = opts;
  const tierCfg = config.tiers[tier];
  const textures: THREE.Texture[] = [];
  const loadable = !opts.skipFetch && typeof document !== 'undefined';
  let rockTexture: Promise<THREE.Texture | null> = Promise.resolve(null);
  let texturesReady = Promise.resolve();

  const albPlaceholder = solidTexture(128, 128, 128);
  const nrPlaceholder = solidTexture(128, 128, 210);
  textures.push(albPlaceholder, nrPlaceholder);

  const uniforms: Record<string, THREE.IUniform> = {
    tAlbA: { value: albPlaceholder },
    tNrmA: { value: nrPlaceholder },
    tAlbB: { value: albPlaceholder },
    tNrmB: { value: nrPlaceholder },
    tAlbC: { value: albPlaceholder },
    tNrmC: { value: nrPlaceholder },
    uColA: { value: new THREE.Color(biome.colorA) },
    uColB: { value: new THREE.Color(biome.colorB) },
    uColC: { value: new THREE.Color(biome.colorC) },
    uStain: { value: new THREE.Color(biome.stain) },
    uStainAmount: { value: biome.stainAmount },
    uPatch: { value: biome.patch },
    uMottle: { value: biome.mottle ?? 1 },
    uRipple: { value: biome.ripple },
    uRippleReach: { value: biome.rippleReach ?? 0 },
    uRippleLen: { value: biome.rippleLenM },
    uRippleDir: { value: new THREE.Vector2(Math.cos(biome.rippleDir), Math.sin(biome.rippleDir)) },
    uBurrow: { value: biome.burrow },
    uRockBias: { value: biome.rockBias },
    uTexScale: { value: config.materialTextureScaleM },
    uMacroScale: { value: config.materialMacroScaleM },
    uNormalStrength: { value: config.materialNormalStrength * (biome.detail ?? 1) },
    uFadeNormal: { value: new THREE.Vector2(...config.detailFadeNormalM) },
    uFadeRipple: { value: new THREE.Vector2(...config.detailFadeRippleM) },
    uFadeBurrow: { value: new THREE.Vector2(...config.detailFadeBurrowM) },
    uContrast: {
      value: new THREE.Vector3(
        SET_CONTRAST[biome.a],
        SET_CONTRAST[biome.b],
        SET_CONTRAST[biome.c],
      ).multiplyScalar(config.materialContrast * (biome.contrast ?? 1)),
    },
    uRockLo: { value: 1 - Math.cos((config.rockSlopeLoDeg * Math.PI) / 180) },
    uRockHi: { value: 1 - Math.cos((config.rockSlopeHiDeg * Math.PI) / 180) },
    uExaggeration: { value: exaggeration },
    uDepthShade: {
      value: new THREE.Vector2(biome.depthShade?.startM ?? 0, biome.depthShade?.endM ?? 0),
    },
    uStrata: { value: new THREE.Vector2(biome.strata?.periodM ?? 0, biome.strata?.amount ?? 0) },
    uDepthTint: { value: new THREE.Color(biome.depthShade?.tint ?? 0xffffff) },
    uRockDetail: { value: opts.rockDetailStrength ?? 0 },
    tHash: { value: hashTexture() },
  };

  if (loadable) {
    const slots: Array<[string, string, TerrainSet]> = [
      ['tAlbA', 'tNrmA', biome.a],
      ['tAlbB', 'tNrmB', biome.b],
      ['tAlbC', 'tNrmC', biome.c],
    ];
    const cache = new Map<string, Promise<THREE.Texture | null>>();
    const fetch = (file: string, srgb: boolean, uniform: string): Promise<THREE.Texture | null> => {
      let p = cache.get(file);
      if (!p) {
        const tex = loadSeabedTexture(file, srgb);
        textures.push(tex);
        p = tex.userData.ready as Promise<THREE.Texture | null>;
        cache.set(file, p);
      }
      // Bind only once the image is there: an unloaded texture samples as black.
      void p.then((tex) => {
        if (tex) (uniforms[uniform] as THREE.IUniform).value = tex;
      });
      return p;
    };
    for (const [ua, un, set] of slots) {
      const p = fetch(`${set}_a.jpg`, true, ua);
      if (ua === 'tAlbC') rockTexture = p;
      if (tierCfg.pbrNormals) void fetch(`${set}_n.jpg`, false, un);
    }
    texturesReady = Promise.all(cache.values()).then(() => {
      // Uniform bindings above run first. A failed map still samples the neutral
      // fallback; release only placeholders that no active slot needs anymore.
      const uses = (prefix: string, texture: THREE.Texture): boolean =>
        Object.entries(uniforms).some(
          ([key, uniform]) => key.startsWith(prefix) && uniform.value === texture,
        );
      if (!uses('tAlb', albPlaceholder)) albPlaceholder.dispose();
      if (!tierCfg.pbrNormals || !uses('tNrm', nrPlaceholder)) nrPlaceholder.dispose();
    });
  }

  const vert = splitSections(vertGlsl, ['@body']);
  // Shader blocks between //~flow and //~endflow stay out of the source entirely unless the biome asks for them.
  const flowRe = /^\/\/~flow\n([\s\S]*?)^\/\/~endflow\n/gm;
  const frag = splitSections(fragGlsl.replace(flowRe, biome.flow ? '$1' : ''), [
    '@lit',
    '@albedo',
    '@rough',
    '@normal',
  ]);
  const defines: string[] = [];
  if (tierCfg.pbrNormals) defines.push('#define TERRAIN_PBR_NORMALS');
  if (tierCfg.textureBreakup) defines.push('#define TERRAIN_BREAKUP');
  if (biome.flow) uniforms.uFlow = { value: biome.flow };
  if (tierCfg.pbrNormals && biome.flow) defines.push('#define TERRAIN_FLOW');
  if (opts.rockDetailStrength) defines.push('#define TERRAIN_ROCK_DETAIL');

  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.92,
    metalness: 0.0,
    side: THREE.FrontSide,
  });
  material.name = 'seabed';
  material.userData.uniforms = uniforms;
  material.customProgramCacheKey = () => `seabed-${defines.join('')}`;

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    // Inject into Three's source FIRST, then prepend our declarations. Doing it
    // the other way round would let the `#include <...>` names quoted in the
    // .glsl header comments win the `String.replace` race.
    shader.vertexShader =
      vert.head + '\n' + after(shader.vertexShader, 'begin_vertex', vert.sections[0] as string);
    let frg = after(shader.fragmentShader, 'lights_pars_begin', frag.sections[0] as string);
    frg = after(frg, 'map_fragment', frag.sections[1] as string);
    frg = after(frg, 'roughnessmap_fragment', frag.sections[2] as string);
    frg = after(frg, 'normal_fragment_begin', frag.sections[3] as string);
    shader.fragmentShader = defines.join('\n') + '\n' + frag.head + '\n' + frg;
  };

  return { material, textures, textureSize: tierCfg.textureSize, rockTexture, texturesReady };
}

/** Keeps a pre-compiled seabed program referenced in Three's cache until Terrain adopts it. */
let prewarmedSeabed: { dispose(): void } | null = null;

/** Release the pre-warmed placeholder seabed material once the dive's own terrain has compiled. */
export function releasePrewarmedSeabed(): void {
  prewarmedSeabed?.dispose();
  prewarmedSeabed = null;
}

/**
 * Compile and first-draw the site's exact seabed shader variant while the screen is still black,
 * so the real Terrain chunks get a program-cache hit during the fall with zero link stall.
 */
export function prewarmSeabedShader(
  renderer: THREE.WebGLRenderer,
  siteId: string,
  tier: GraphicsTier,
  config: { terrain: TerrainConfig; water: WaterConfig },
): void {
  releasePrewarmedSeabed();
  const biome = biomeFor(siteId);
  const rawFidelity = config.terrain.fidelity?.[siteId];
  const fidelity = tier !== 'low' || rawFidelity?.resolveLow ? (rawFidelity ?? null) : null;
  const rockDetailStrength =
    tier === 'low' || biome.smoothRock ? undefined : fidelity?.normalStrength;
  const built = createTerrainMaterial({
    config: config.terrain,
    tier,
    biome,
    exaggeration: 1,
    rockDetailStrength,
    skipFetch: true,
  });
  const hasVertexColors = Boolean(
    biome.vertexTint ||
    siteManifest(siteId)?.terrain?.carve === 'sulfide-mound' ||
    (fidelity?.scour?.tint ?? 0) > 0 ||
    (fidelity?.scour?.shade ?? 0) > 0 ||
    fidelity?.paleTalus,
  );
  built.material.vertexColors = hasVertexColors;

  const atmoTier = atmosphereTier(config.water, tier);
  const shadows = config.water.lamp.shadowSize[tier] > 0;

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x000000, 0.001);
  reserveGlowLights(scene, siteId);
  const ambient = new THREE.AmbientLight(0xffffff, 0.1);
  const sun = new THREE.DirectionalLight(0xffe9b8, 0.1);
  scene.add(ambient, sun, sun.target);

  let causticMap: THREE.DataTexture | null = null;
  let caustics: THREE.SpotLight | null = null;
  if (atmoTier.causticsSize > 0) {
    causticMap = solidTexture(255, 255, 255);
    caustics = new THREE.SpotLight(0xdff3ff, 0);
    caustics.map = causticMap;
    scene.add(caustics, caustics.target);
  }
  const key = new THREE.SpotLight(0xffffff, 0);
  key.castShadow = shadows;
  const flood = new THREE.SpotLight(0xffffff, 0);
  const glow = new THREE.PointLight(0xffffff, 0);
  scene.add(key, key.target, flood, flood.target, glow);

  const geom = new THREE.BufferGeometry();
  geom.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array([0, 0, -2, 1, 0, -2, 0, 1, -2]), 3),
  );
  geom.setAttribute(
    'normal',
    new THREE.BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]), 3),
  );
  geom.setAttribute('aCavity', new THREE.BufferAttribute(new Uint8Array([128, 128, 128]), 1, true));
  if (hasVertexColors) {
    geom.setAttribute(
      'color',
      new THREE.BufferAttribute(new Float32Array([1, 1, 1, 1, 1, 1, 1, 1, 1]), 3),
    );
  }
  const mesh = new THREE.Mesh(geom, built.material);
  mesh.receiveShadow = shadows;
  mesh.frustumCulled = false;
  scene.add(mesh);

  const cam = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
  const target = atmoTier.post
    ? makeSceneTarget(config.water.tiers[tier].msaa)
    : null;
  const prevTarget = renderer.getRenderTarget();
  const prevShadows = renderer.shadowMap.enabled;
  const prevAutoShadow = renderer.shadowMap.autoUpdate;
  try {
    setWaterOptics(true);
    renderer.shadowMap.enabled = shadows;
    // The shader reads a shadow map, so there must be one, or the driver refuses the draw.
    renderer.shadowMap.autoUpdate = true;
    renderer.setRenderTarget(target);
    if (!target) {
      renderer.setScissor(0, 0, 1, 1);
      renderer.setScissorTest(true);
    }
    renderer.compile(mesh, cam, scene);
    renderer.render(scene, cam);
  } finally {
    if (!target) renderer.setScissorTest(false);
    renderer.setRenderTarget(prevTarget);
    renderer.shadowMap.enabled = prevShadows;
    renderer.shadowMap.autoUpdate = prevAutoShadow;
    target?.depthTexture?.dispose();
    target?.dispose();
    geom.dispose();
    causticMap?.dispose();
    for (const light of [ambient, sun, caustics, key, flood, glow]) light?.dispose();
  }

  prewarmedSeabed = {
    dispose() {
      built.material.dispose();
      for (const t of built.textures) t.dispose();
    },
  };
}

let hashes: THREE.DataTexture | null = null;

/**
 * The shader's `terrainHash` over 512 x 512 lattice points around the tile's centre, each texel holding its
 * own point and the next one along x, z and both: one fetch where the noise would hash four times.
 */
function hashTexture(): THREE.DataTexture {
  if (hashes) return hashes;
  const N = 512;
  const one = new Uint8Array(N * N);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      let a = (Math.imul(x < N / 2 ? x : x - N, 1664525) + 1013904223) | 0;
      let b = (Math.imul(y < N / 2 ? y : y - N, 1664525) + 1013904223) | 0;
      a = (a + Math.imul(b, 1664525)) | 0;
      b = (b + Math.imul(a, 1664525)) | 0;
      a ^= a >>> 16;
      b ^= b >>> 16;
      a = (a + Math.imul(b, 1664525)) | 0;
      b = (b + Math.imul(a, 1664525)) | 0;
      a ^= a >>> 16;
      one[y * N + x] = Math.round(((a >>> 8) / 16777216) * 255);
    }
  const data = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const [x1, y1] = [(x + 1) % N, (y + 1) % N];
      data.set(
        [one[y * N + x]!, one[y * N + x1]!, one[y1 * N + x]!, one[y1 * N + x1]!],
        (y * N + x) * 4,
      );
    }
  hashes = new THREE.DataTexture(data, N, N);
  hashes.needsUpdate = true;
  return hashes;
}

/** A 1x1 stand-in shown until the real map arrives. */
function solidTexture(r: number, g: number, b: number): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1, THREE.RGBAFormat);
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Start loading one packed seabed map; the returned texture fills in when it arrives. */
function loadSeabedTexture(file: string, srgb: boolean): THREE.Texture {
  const tex = new THREE.Texture();
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.userData.ready = new Promise<THREE.Texture | null>((resolve) => {
    const img = new Image();
    img.onload = () => {
      tex.image = img;
      tex.needsUpdate = true;
      resolve(tex);
    };
    // A missing map leaves the neutral placeholder in place.
    img.onerror = () => {
      console.warn(`[terrain] could not load seabed map ${file}`);
      resolve(null);
    };
    img.src = publicUrl(`assets/terrain/${file}`);
  });
  return tex;
}

/** Insert `code` immediately after a Three shader chunk include. */
function after(source: string, chunk: string, code: string): string {
  const tag = `#include <${chunk}>`;
  if (!source.includes(tag)) {
    throw new Error(`terrain material: Three's shader no longer contains ${tag}`);
  }
  return source.replace(tag, `${tag}\n${code}`);
}

/**
 * Split a .glsl file on `// @marker` lines. Everything before the first marker is
 * the declaration block; each following span is one injection site.
 */
function splitSections(source: string, markers: string[]): { head: string; sections: string[] } {
  let rest = source;
  const sections: string[] = [];
  const head = cut(markers[0] as string);
  for (let i = 1; i < markers.length; i++) sections.push(cut(markers[i] as string));
  sections.push(rest);
  return { head, sections };

  function cut(marker: string): string {
    // The marker must be a line of its own; the files mention the markers in
    // their own header comments, and those must not be mistaken for one.
    const re = new RegExp(`^[ \\t]*// ${marker}[ \\t]*$`, 'm');
    const m = re.exec(rest);
    if (!m) throw new Error(`terrain shader is missing the "${marker}" marker line`);
    const before = rest.slice(0, m.index);
    rest = rest.slice(m.index + m[0].length);
    return before;
  }
}
