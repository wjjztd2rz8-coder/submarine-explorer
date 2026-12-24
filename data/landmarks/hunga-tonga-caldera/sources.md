# Hunga Tonga caldera site content: sources and notes (package C4)

## S-fact-check-journal-2 — 2026-11-05

The [second Journal fact-check](../../../plan/progress/S-fact-check-journal-2.md)
records source checks, corrections, species-export limits and unresolved claims.
It supplements the first pass and supersedes conflicting historical notes below.
Existing Journal tags identify each scene addition once.

## Phase F era and route decision — 2026-10-01

Retain the historical pre-January-2022 experience. [Ribó et al. 2026, repeat bathymetry](https://www.nature.com/articles/s41561-026-02099-7) documents the pre-eruption central basin at 150–200 m, the 2014–2015 cone joining the islands, and the later ~850 m basin. The fetched tile metadata provides GMRT provenance but no per-cell survey year; its shallow ~132 m basin is consistent with the earlier morphology. This is an era choice grounded in morphology, not new verification of an exact tile survey vintage.

The existing scan at ~469 m cannot be an inner wall descending into that shallow basin. Retain its objective ID, route and scan requirements, but describe the volcanic rim slope beyond the central basin. Move the authored tuff scarp 0.002° west (~208 m) onto the existing scan coordinate; it snaps to 468.6 m terrain instead of the former ~410 m slope. Height, width and heading stay scenic and unchanged. The research brief now requests older tuff and local sediment, removing fresh 2022 ash and collapse staging.

Correct the basin pressure from 200 atmospheres to about 15–20. Remove the erroneous “at least six deaths in Tonga” figure (it conflated geographic totals) and the unsupported claim that outer slopes were unaffected by the eruption: the repeat-mapping paper documents flank scours. Post-eruption depths and changes remain historical context in the Journal, not scene promises.

Researched 2026-09-23. Files: `pois.json`, `guide.json`, `props.json` (empty),
`mission.json`, `species.json` in this folder. Tile: `data/tiles/hunga-tonga-caldera`
(GMRT; bbox N -20.39964/S -20.69956/E -175.23907/W -175.56097; `min_m` -1951.36,
`max_m` 82.09 -- part of the tile is the two islands, above sea level).

**Central honesty constraint, per `plan/PHASE-C-CONTRACTS.md` §5: this tile's
bathymetry predates the 15 January 2022 eruption.** The GMRT Synthesis this tile is
built from aggregates surveys collected over time, and this area's data reflects
pre-eruption multibeam work (2015 WASSP survey, 2017 multibeam survey) rather than
the post-eruption TESMaP survey. That is stated plainly in `mission.json`'s briefing,
every objective title, and `guide.json`'s `overview` entry, which also describes the
real post-eruption caldera from sources rather than fabricating it in the terrain.
No props are placed (per the task brief); `props.json` is an empty array.

## Sources consulted

| #   | Source                                                                                                                                        | URL                                                                                            | Used for                                                                                                                                                                                       | Primary?                                            |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| 1   | Mapping the Tongan eruption — NIWA (Earth Sciences New Zealand)                                                                               | https://niwa.co.nz/hazards/mapping-tongan-eruption                                             | Pre-eruption caldera depth (~150 m), post-eruption depth (~850 m), TESMaP project phases, RV Tangaroa and USV Maxlimer, islands "smaller and no longer joined together"                        | **Yes** — NIWA co-led TESMaP                        |
| 2   | Ongoing Activity at Hunga Submarine Volcano, Tonga — Walker et al. 2024, _Geochemistry, Geophysics, Geosystems_ (AGU)                         | https://agupubs.onlinelibrary.wiley.com/doi/full/10.1029/2024GC011685                          | Pre-eruption caldera diameter (~4.5 km) and max depth (155 m), post-eruption diameter (~4.8 km), 2015 WASSP survey (S. Cronin, RV Pacific Rose), 2017 multibeam survey, edifice height (~2 km) | **Yes** — peer-reviewed                             |
| 3   | NIWA-Nippon Seabed Mapping Project press materials (search summary; TESMaP project pages, SEA-KIT, Hydro International, Hydrographic Society) | https://www.sea-kit.com/tongaeruptionseabedmappingproject and related                          | TESMaP Phase 1 (Apr/May 2022, Tangaroa) and Phase 2 (Jul/Aug 2022, USV Maxlimer), area mapped (>800 km²), Nippon Foundation-GEBCO Seabed2030 link                                              | Secondary/primary mix (project's own partner pages) |
| 4   | 2022 Hunga Tonga-Hunga Ha'apai eruption and tsunami — Wikipedia                                                                               | https://en.wikipedia.org/wiki/2022_Hunga_Tonga%E2%80%93Hunga_Ha%CA%BBapai_eruption_and_tsunami | Eruption date/time (15 Jan 2022), plume height (~58 km), VEI, tsunami heights, casualties                                                                                                      | Secondary corroboration                             |
| 5   | GMRT Synthesis (Ryan et al. 2009), doi:10.1029/2008GC002332                                                                                   | https://www.gmrt.org/                                                                          | This tile's own terrain readings (caldera floor, saddle, rim wall, outer flank)                                                                                                                | **Yes** — the dataset itself                        |

## Terrain check (this tile, bilinear sample of `heightmap.bin`)

| Point                     | lat, lon              | This tile's reading | Published (pre-eruption)                                          |
| ------------------------- | --------------------- | ------------------- | ----------------------------------------------------------------- |
| hunga-tonga-caldera-floor | -20.560, -175.390     | 131.6 m             | ~150-155 m (sources 1-2)                                          |
| hunga-tonga-island-saddle | -20.553, -175.4075    | ~0 m (sea level)    | shallow saddle, above/near sea level pre-2022 (source 1)          |
| hunga-tonga-rim-wall      | -20.570, -175.420     | 468.6 m             | not separately published; identified from this tile's own terrain |
| hunga-tonga-outer-flank   | -20.56892, -175.41675 | 381.7 m (2026-11)   | consistent with a ~2 km edifice (source 2)                        |

The caldera-floor reading (131.6 m) is within about 20 m of the widely cited
pre-eruption figure (~150-155 m), a reasonable match for real pre-eruption survey
data. No attempt was made to locate the post-eruption ~850 m floor in this tile,
because that terrain is not present here (and should not be, per the task brief).

## Fabricated vs. sourced

| Item                                         | Sourced (measured/published)                                                             | Reconstructed / estimated                                                       |
| -------------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Pre-eruption caldera terrain                 | GMRT/GEBCO morphology consistent with the earlier basin; exact survey vintage unverified | —                                                                               |
| Post-eruption caldera (not modelled)         | Described in guide.json from TESMaP/NIWA/AGU sources only                                | Not represented in terrain or props anywhere                                    |
| Caldera-wall POI's exact identity            | This tile's own depth reading                                                            | Volcanic rim slope beyond the central basin; exact feature identity is authored |
| Eruption facts (date, plume height, tsunami) | Wikipedia, cross-checked against the AGU paper's introduction                            | —                                                                               |
| Spawn point                                  | —                                                                                        | Chosen for gameplay: over the pre-eruption caldera, heading 250°                |

## Not verified / open

- No source consulted gives a named identity for the specific volcanic rim slope
  point used for `hunga-tonga-rim-wall`; it is picked from the tile's own bathymetry
  and flagged `confidence: "medium"` rather than treated as a named surveyed feature.
- Casualty figures are omitted from the guide; the earlier figure combined reports with different geographic scopes.
- `species.json`'s OBIS records cannot be reliably dated to before or after the
  eruption; the note says so explicitly rather than assuming either.

## OBIS command

```
python3 tools/obis_export.py --landmark hunga-tonga-caldera --tile-bbox --out data/landmarks/hunga-tonga-caldera/species.json
```

Returned 25 kept taxa (of 134 matching at species rank, 175 in the bbox at any rank),
1,068 records — mostly shallow Tongan reef fish. See `species.json`'s own `note` for
the pre/post-eruption caveat.

## Route (2026-11)

`hunga-tonga-outer-flank` was restored on the slope between the rim slope and the flank-transect point, about 300 m below the flank point (381.7 m on this grid), so the climb from the rim to the flank comes in two short legs.

## W21 copy and fact-check update (2026-12-24)

- Verified 57 km plume height (Proud et al. 2022; corrected 58 km in `data/landmarks.json`), ~150 m to ~850 m caldera deepening and ~4.5 to ~4.8 km widening (Ribó et al. 2026), and 122 km/h density currents scouring >100 m deep channels and severing >89 km of international cable (Clare et al. 2023).
