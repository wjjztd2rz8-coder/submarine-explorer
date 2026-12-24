/** Guard depth-rated free-dive hull selection and safe shallow-tile spawning. */

import { describe, expect, it, vi } from 'vitest';
import { Object3D, Vector3 } from 'three';
import { DEFAULT_CONFIG } from '../../src/core/Config.js';
import * as manifests from '../../src/core/SiteManifest.js';
const { allSiteManifests } = manifests;
import { CameraRig } from '../../src/sub/CameraRig.js';
import {
  applyFreeDiveHull,
  chooseFreeDiveHull,
  chooseSpawn,
  nearestDeepCell,
  spawnHeight,
  spawnSettings,
  nearSiteSpawnPose,
  composedMissionSpawn,
  EYE_ROOM_M,
  type SpawnGrid,
} from '../../src/game/Spawn.js';

const HULLS = DEFAULT_CONFIG.submarine.hullClasses;
const MARGIN = DEFAULT_CONFIG.submarine.freeDiveHullMarginM;
const S = spawnSettings(DEFAULT_CONFIG);
const R = S.hullRadius;

it.each([undefined, 0, 90])(
  'mission bearing %s uses the hero local frame and inherits only when omitted',
  (bearing) => {
    const root = new Object3D();
    root.rotation.y = Math.PI / 3;
    const lookup = vi.spyOn(manifests, 'siteManifest').mockReturnValue({
      id: 'bearing-fixture',
      opening: {
        mission: { rangeM: 220, ...(bearing === undefined ? {} : { bearing }) },
        freeDive: { hero: 'subject', bearing: 50, range: 85 },
      },
    });
    try {
      const target = new Vector3(0, -480, 0);
      const pose = composedMissionSpawn(
        'bearing-fixture',
        [{ position: target }],
        {
          center: { lat: 0, lon: 0 },
          bbox: { north: 0.01, south: -0.01, west: -0.01, east: 0.01 },
        } as import('../../src/util/types.js').TileMeta,
        { sampleHeight: () => -500 },
        {
          placed: [
            { def: { id: 'subject' }, root },
          ] as import('../../src/world/Props.js').Props['placed'],
          collide: () => false,
        },
        S,
        -1000,
      )!;
      expect(pose).not.toBeNull();
      const direction = root
        .worldToLocal(new Vector3(pose.x, pose.y, pose.z))
        .sub(root.worldToLocal(target));
      expect((Math.atan2(direction.x, -direction.z) * 180) / Math.PI).toBeCloseTo(bearing ?? 50, 6);
    } finally {
      lookup.mockRestore();
    }
  },
);

it.each(
  (['x', 'y', 'z'] as const).flatMap((axis) =>
    [NaN, Infinity, -Infinity].map((value) => ({ axis, value })),
  ),
)('mission spawn rejects a nonfinite first primary ($axis=$value)', ({ axis, value }) => {
  const target = new Vector3(0, -480, 0);
  target[axis] = value;
  const meta = {
    center: { lat: 0, lon: 0 },
    bbox: { north: 0.01, south: -0.01, west: -0.01, east: 0.01 },
  } as import('../../src/util/types.js').TileMeta;
  expect(
    composedMissionSpawn(
      'titanic',
      [{ position: target }],
      meta,
      { sampleHeight: () => -500 },
      { placed: [], collide: () => false },
      S,
      -1000,
    ),
  ).toBeNull();
});

describe('mission camera clearance', () => {
  const sites = allSiteManifests().filter(({ opening }) => {
    const arm = opening?.mission;
    return (
      arm?.chaseRadius !== undefined ||
      arm?.chaseOffsetX !== undefined ||
      arm?.chaseOffsetY !== undefined
    );
  });
  it.each(sites)('$id: rejects an obstacle on the authored arm', ({ id }) => {
    const meta = {
      center: { lat: 0, lon: 0 },
      bbox: { north: 0.01, south: -0.01, west: -0.01, east: 0.01 },
    } as import('../../src/util/types.js').TileMeta;
    const terrain = {
      sampleHeight: () => -500,
      getNormal: (_x: number, _z: number, out = new Vector3()) => out.set(0, 1, 0),
    };
    const primaries = [{ position: new Vector3(0, -480, 0) }];
    const props = { placed: [], collide: (_position: Vector3, _radius: number) => false };
    const spawn = () => composedMissionSpawn(id, primaries, meta, terrain, props, S, -1000)!;
    const eye = (pose: ReturnType<typeof spawn>) => {
      const rig = new CameraRig(DEFAULT_CONFIG.camera, 16 / 9, terrain);
      rig.setChaseRadiusDefault(pose.chaseRadius, pose.chaseOffsetX, pose.chaseOffsetY);
      rig.snap(new Vector3(pose.x, pose.y, pose.z), pose.yaw, 0);
      return rig.camera.position;
    };
    const original = spawn();
    expect(original).not.toBeNull();
    const obstacle = eye(original);
    props.collide = (position: Vector3, radius: number) =>
      position.distanceTo(obstacle) < radius + 2;
    const safe = spawn();
    expect(safe).not.toBeNull();
    expect(props.collide(eye(safe), EYE_ROOM_M), 'returned camera eye clears the obstacle').toBe(
      false,
    );
    expect(safe).not.toEqual(original);
  });
});
it.each([true, false])(
  'mission clearance follows the authored camera arm (authored arm blocked: %s)',
  (blocked) => {
    const range = 220;
    const target = new Vector3(0, -480, 0);
    const spawnY = target.y + S.hullRadius + S.seabedClearance + S.spawnClearanceM;
    const manifest = vi.spyOn(manifests, 'siteManifest').mockReturnValue({
      id: 'camera-clearance',
      opening: { mission: { rangeM: range, chaseRadius: 35, chaseOffsetY: 100 } },
    });
    try {
      const pose = composedMissionSpawn(
        'camera-clearance',
        [{ position: target }],
        {
          center: { lat: 0, lon: 0 },
          bbox: { north: 0.01, south: -0.01, west: -0.01, east: 0.01 },
        } as import('../../src/util/types.js').TileMeta,
        { sampleHeight: () => -500 },
        {
          placed: [],
          // A radial shelf intersects only the raised short arm; the outer
          // obstruction intersects only the long default arm on every bearing.
          collide: (p, radius) =>
            radius === EYE_ROOM_M &&
            (blocked
              ? p.y > spawnY + 25 && Math.hypot(p.x, p.z) < range + 30
              : Math.hypot(p.x, p.z) > range + 30),
        },
        S,
        -1000,
      );
      if (blocked) expect(pose).toBeNull();
      else {
        expect(pose).not.toBeNull();
        expect(pose!.chaseRadius).toBe(35);
        expect(pose!.chaseOffsetY).toBe(100);
      }
    } finally {
      manifest.mockRestore();
    }
  },
);

describe('chooseFreeDiveHull', () => {
  it('fits the lowest class that clears the tile depth by the margin', () => {
    expect(chooseFreeDiveHull(HULLS, -535, MARGIN)?.classId).toBe('A'); // monterey
    expect(chooseFreeDiveHull(HULLS, -3978, MARGIN)?.classId).toBe('B'); // titanic
    expect(chooseFreeDiveHull(HULLS, -4300, MARGIN)?.classId).toBe('B'); // within B's rating
    expect(chooseFreeDiveHull(HULLS, -5009, MARGIN)?.classId).toBe('B'); // bismarck
    expect(chooseFreeDiveHull(HULLS, -6575, MARGIN)?.classId).toBe('C'); // beebe
    expect(chooseFreeDiveHull(HULLS, -1000, 0)?.classId).toBe('A'); // exactly at rating
  });

  it('soft margin: Challenger Deep gets the deepest class, flagged as not cleared', () => {
    const c = chooseFreeDiveHull(HULLS, -10931, MARGIN);
    expect(c?.classId).toBe('C');
    expect(c?.cleared).toBe(false);
    expect(chooseFreeDiveHull(HULLS, -5009, MARGIN)?.cleared).toBe(true);
  });

  it('positive tile minima (land) and an empty table', () => {
    expect(chooseFreeDiveHull(HULLS, 50, MARGIN)?.classId).toBe('A');
    expect(chooseFreeDiveHull({}, -100, MARGIN)).toBeNull();
  });

  it('applyFreeDiveHull fits the chosen class on the sub', () => {
    const fitted: string[] = [];
    const choice = applyFreeDiveHull(
      { setHullClass: (id) => (fitted.push(id), true) },
      DEFAULT_CONFIG,
      -5009,
    );
    expect(choice?.classId).toBe('B');
    expect(fitted).toEqual(['B']);
  });
});

describe('nearSiteSpawnPose', () => {
  const meta = {
    center: { lat: 0, lon: 0 },
    bbox: { north: 0.01, south: -0.01, west: -0.01, east: 0.01 },
  } as import('../../src/util/types.js').TileMeta;
  const target = { x: 0, y: -480, z: 0 };
  it('stays 350–600 m from the target, above the seabed, facing it', () => {
    const p = nearSiteSpawnPose(target, meta, { sampleHeight: () => -500 }, S, -1000)!;
    expect(Math.hypot(p.x, p.z)).toBeGreaterThanOrEqual(350);
    expect(Math.hypot(p.x, p.z)).toBeLessThanOrEqual(600);
    expect(p.y).toBeGreaterThanOrEqual(-500 + R + S.seabedClearance + S.spawnClearanceM);
    expect(Math.sin(p.yaw) * -p.x - Math.cos(p.yaw) * -p.z).toBeGreaterThan(0);
  });

  it('falls back when a small tile cannot fit the required approach band', () => {
    const small = { ...meta, bbox: { north: 0.001, south: -0.001, west: -0.001, east: 0.001 } };
    const p = nearSiteSpawnPose(
      target,
      small,
      { sampleHeight: (x) => (x > 0 ? -60 : -500) },
      S,
      -1000,
    );
    expect(p).toBeNull();
  });

  it('clamps to hull rating and rejects an unsafe explicit coordinate', () => {
    const p = nearSiteSpawnPose(target, meta, { sampleHeight: () => -1000 }, S, -450, {
      lat: 1,
      lon: 1,
      depth_m: 900,
      heading_deg: 0,
    })!;
    expect(p.y).toBeGreaterThanOrEqual(-450 + R);
    expect(Math.hypot(p.x, p.z)).toBeGreaterThanOrEqual(350);
    expect(Math.hypot(p.x, p.z)).toBeLessThanOrEqual(600);
  });
});

/** A synthetic tile: 101x101 cells of 50 m, a -5 m reef flat with a -120 m hole. */
function reefTile(hole: { col: number; row: number } | null): {
  grid: SpawnGrid;
  meta: { cols: number; rows: number; cellsize_m_x: number; cellsize_m_y: number };
} {
  const cols = 101;
  const rows = 101;
  const d = 50;
  const half = ((cols - 1) * d) / 2;
  const heightAtCell = (c: number, r: number): number => {
    if (hole && Math.abs(c - hole.col) <= 1 && Math.abs(r - hole.row) <= 1) return -120;
    return -5;
  };
  const grid: SpawnGrid = {
    heightAtCell,
    worldXOfCol: (c) => c * d - half,
    worldZOfRow: (r) => r * d - half,
    sampleHeight: (x, z) => heightAtCell(Math.round((x + half) / d), Math.round((z + half) / d)),
  };
  return { grid, meta: { cols, rows, cellsize_m_x: d, cellsize_m_y: d } };
}

describe('chooseSpawn (shallow tiles)', () => {
  it('a shallow centre moves the spawn to the nearest cell deep enough', () => {
    const { grid, meta } = reefTile({ col: 70, row: 40 });
    const hit = nearestDeepCell(grid, meta, S.minSpawnSeabedM);
    // The 3x3 hole spans cols 69-71, rows 39-41; the nearest corner to the centre is (69, 41).
    expect(hit).toMatchObject({ col: 69, row: 41 });
    const sp = chooseSpawn(grid, meta, null, S);
    expect(sp.moved).toBe(true);
    expect(sp.ground).toBe(-120);
    expect(sp.x).toBe(19 * 50);
    expect(sp.z).toBe(-9 * 50);
    // Below the surface, above the seabed.
    expect(sp.y).toBeLessThanOrEqual(-R);
    expect(sp.y).toBeGreaterThan(sp.ground + R + S.seabedClearance);
  });

  it('?depth= is honoured, clamped to [hullRadius, seabed clearance]', () => {
    const { grid, meta } = reefTile({ col: 70, row: 40 });
    expect(chooseSpawn(grid, meta, 30, S).y).toBe(-30);
    const floor = -120 + R + S.seabedClearance + S.spawnClearanceM;
    expect(chooseSpawn(grid, meta, 500, S).y).toBe(floor);
    expect(chooseSpawn(grid, meta, 2, S).y).toBe(-R);
  });

  it('a deep centre stays at the centre, 90 m up', () => {
    const grid: SpawnGrid = {
      heightAtCell: () => -3800,
      worldXOfCol: (c) => c,
      worldZOfRow: (r) => r,
      sampleHeight: () => -3800,
    };
    const sp = chooseSpawn(grid, { cols: 3, rows: 3, cellsize_m_x: 1, cellsize_m_y: 1 }, null, S);
    expect(sp).toMatchObject({ x: 0, z: 0, moved: false });
    expect(sp.y).toBe(-3800 + S.freeDiveSpawnAltitudeM);
  });

  it('no deep cell anywhere: stays at the centre, never above the surface ceiling if the hull fits', () => {
    const { grid, meta } = reefTile(null);
    const sp = chooseSpawn(grid, meta, 30, S);
    expect(sp.moved).toBe(false);
    // -5 m of water cannot float the hull: aground at ground + hullRadius.
    expect(sp.y).toBe(-5 + R);
    expect(spawnHeight(-14, null, S)).toBe(-R); // hull fits: at the surface ceiling
  });

  it('water shallower than the spawn altitude: mid-water, not at the surface', () => {
    const floor = -61 + R + S.seabedClearance + S.spawnClearanceM;
    expect(spawnHeight(-61, null, S)).toBeCloseTo((floor - R) / 2, 9);
    expect(spawnHeight(-61, null, S)).toBeLessThan(-R);
  });
});
