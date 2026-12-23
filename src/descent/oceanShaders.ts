/** GLSL for the ocean column: water, sky, plankton, the line, and the final composite. */
import { LAST_LIGHT_M } from './daylight.js';

const f = (n: number): string => n.toFixed(4);

export const NOISE = /* glsl */ `
float hash11( float p ) { p = fract( p * .1031 ); p *= p + 33.33; p *= p + p; return fract( p ); }
float hash21( vec2 p ) { vec3 q = fract( vec3( p.xyx ) * .1031 ); q += dot( q, q.yzx + 33.33 ); return fract( ( q.x + q.y ) * q.z ); }
float vnoise1( float x ) { float i = floor( x ), u = fract( x ); u = u * u * ( 3. - 2. * u ); return mix( hash11( i ), hash11( i + 1. ), u ); }
float vnoise( vec2 x ) {
  vec2 i = floor( x ), u = fract( x ); u = u * u * ( 3. - 2. * u );
  return mix( mix( hash21( i ), hash21( i + vec2( 1, 0 ) ), u.x ), mix( hash21( i + vec2( 0, 1 ) ), hash21( i + vec2( 1, 1 ) ), u.x ), u.y );
}`;

/** Daylight colour of open water at a depth in metres (linear). Mirrors `daylight.ts`. */
export const WATER = /* glsl */ `
vec3 daylightAt( float d ) {
  vec3 left = clamp( 1. - d / vec3( ${LAST_LIGHT_M.map(f).join(', ')} ), 0., 1. );
  vec3 c = vec3( .26, .56, .64 ) * pow( left, vec3( 1.5, 2.1, 2.9 ) );
  c.g += c.b * .19; c.r += c.b * .022;
  return c;
}`;

export const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vNdc;
void main() { vNdc = position.xy; gl_Position = vec4( position.xy, 1., 1. ); }`;

export const WATER_FRAG = /* glsl */ `
precision highp float;
varying vec2 vNdc;
uniform mat3 uCamRot;
uniform vec2 uTan;
uniform vec3 uCam;
uniform float uOrigin, uReach, uFall, uTime, uFloor, uFlow, uCalm;
${NOISE}
${WATER}

vec3 sky( vec3 rd, float up, float x ) {
  // Low morning sun behind the line: cream at the horizon, pale slate above.
  vec3 c = mix( vec3( 1.02, .72, .46 ), vec3( .74, .68, .60 ), smoothstep( 0., .13, up ) );
  c = mix( c, vec3( .42, .53, .60 ), smoothstep( .07, .30, up ) );
  c = mix( c, vec3( .15, .27, .40 ), smoothstep( .22, .85, up ) );
  float sun = exp( -( x * x ) * 5. - up * up * 60. );
  c += vec3( 1., .62, .30 ) * sun * .85;
  // High thin cloud, drawn out along the horizon and lit from under.
  vec2 q = vec2( x * 1.5 + uTime * .002, up * 9. );
  float warp = vnoise( q * 1.3 + 9. );
  float cloud = vnoise( q + warp * .9 ) * .55 + vnoise( q * vec2( 2.3, 2.9 ) + warp ) * .3 + vnoise( q * vec2( 5.1, 6.3 ) - warp ) * .15;
  float wisp = smoothstep( .46, .82, cloud ) * smoothstep( .015, .12, up ) * ( 1. - smoothstep( .5, .95, up ) );
  c = mix( c, vec3( .98, .82, .68 ), wisp * .5 );
  return c;
}

void main() {
  vec3 rd = normalize( uCamRot * vec3( vNdc * uTan, -1. ) );
  vec3 fwd = uCamRot * vec3( 0., 0., -1. );
  vec2 fh = normalize( fwd.xz + 1e-5 );
  // The point this pixel looks at: on a wall of water 'uReach' metres ahead.
  float t = uReach / max( dot( rd.xz, fh ), .10 );
  vec3 p = uCam + rd * t;
  float x = dot( p.xz - uCam.xz, vec2( -fh.y, fh.x ) );
  float s = uReach / 640.;
  float calmTime = uTime * ( 1. - .7 * uCalm );
  float swell = ( sin( x * .021 / s + calmTime * .5 ) + .6 * sin( x * .047 / s - calmTime * .73 ) + .35 * sin( x * .11 / s + calmTime * 1.3 ) ) * 1.5 * s;
  float d = uOrigin - p.y + swell * ( 1. - smoothstep( 0., 40. * s, abs( uOrigin - p.y ) ) );
  float depth = max( d, 0. );

  vec3 c = daylightAt( depth );
  float xs = x / uReach;

  // Sunlight arrives as a shaft around the line and spreads as it goes down.
  float left = clamp( 1. - depth / 700., 0., 1. );
  float spread = .30 + depth / 900.;
  float shaft = exp( -xs * xs / ( spread * spread ) );
  c *= mix( .46, 1.42, shaft );
  if ( depth < 640. ) {
    float h = 150. * mix( s, 1., .25 );
    float a = x / ( depth + h );
    float r1 = vnoise1( a * 15. + calmTime * .045 + 7. );
    float r2 = vnoise1( a * 37. - calmTime * .07 + 31. );
    float r3 = vnoise1( a * 83. + calmTime * .11 );
    float gather = smoothstep( .25, .8, vnoise1( a * 4.3 - calmTime * .02 + 11. ) );
    float rays = pow( r1 * .62 + r2 * .38, 2.6 ) * ( .7 + .6 * r3 ) * ( .25 + 1.35 * gather );
    // Rays dim with the water they cross, and end where the last of them would be seen.
    rays *= exp( -depth / 150. ) * smoothstep( 640., 300., depth ) * shaft * smoothstep( 0., 26. * s, depth );
    c += mix( vec3( .46, .92, .84 ), vec3( .16, .50, .86 ), smoothstep( 20., 330., depth ) ) * rays * 1.25;
  }

  // From below, the surface is a bright disc: the whole sky squeezed into Snell's window.
  float camDepth = uOrigin - uCam.y;
  if ( uFall > .001 && rd.y > .02 && camDepth > .3 && camDepth < 260. ) {
    float dist = camDepth / rd.y;
    vec2 hit = uCam.xz + rd.xz * dist;
    float w = vnoise( hit * .16 + calmTime * .35 ) + .5 * vnoise( hit * .41 - calmTime * .5 ) - .75;
    float disc = smoothstep( .60, .74, rd.y + w * .17 );
    float sparkle = pow( clamp( vnoise( hit * .33 + calmTime * .6 ) * vnoise( hit * .21 - calmTime * .4 ) * 2.1, 0., 1. ), 3. );
    vec3 seen = mix( daylightAt( 26. ) * ( .62 + .6 * w ), vec3( .66, .92, .86 ) * ( .8 + .8 * w ), disc );
    seen += vec3( 1., .90, .68 ) * sparkle * ( .4 + 1.5 * disc );
    c = mix( c, seen, uFall * exp( -dist * .021 ) );
  }

  // The deep is never quite flat: faint drifting veils, almost at the threshold of sight.
  float veil = vnoise( vec2( x, p.y + uFlow ) / uReach * 2.3 + vec2( uTime * .01, 0. ) );
  c += vec3( .0011, .0026, .0046 ) * ( .35 + veil ) * smoothstep( 500., 1100., depth );

  // The bottom of the sea.
  float below = depth - uFloor + ( vnoise1( x / uReach * 5. + 3. ) - .5 ) * 22. * s + ( vnoise1( x / uReach * 34. ) - .5 ) * 3.5 * s;
  if ( below > 0. ) {
    float pool = exp( -xs * xs * 14. - below / uReach * 9. );
    float grain = .8 + .4 * vnoise( vec2( x, below * 5. ) / uReach * 160. );
    c = vec3( .0010, .0015, .0021 ) + vec3( .60, .42, .25 ) * pool * grain * .20;
    c += vec3( .8, .58, .34 ) * .30 * exp( -below / ( 2.5 * s ) ) * exp( -xs * xs * 9. );
  }

  // Above the surface.
  float up = -d / uReach;
  float air = smoothstep( -.4 * s, .4 * s, -d ) * step( camDepth, 1e5 );
  if ( air > 0. ) {
    float skyIn = ( 1. - smoothstep( 4., 14., camDepth ) * uFall );
    c = mix( c, sky( rd, max( up, 0. ), xs ), air * max( skyIn, 1. - uFall ) );
  }
  // The waterline catches the sun.
  float edge = exp( -abs( d ) / ( 1.3 * s ) );
  float glint = .35 + .9 * vnoise( vec2( x / s * .09 + calmTime * .5, calmTime * .4 ) );
  c += vec3( 1., .84, .62 ) * edge * glint * mix( .25, 1., shaft ) * ( 1. - uFall * smoothstep( 2., 10., camDepth ) );

  gl_FragColor = vec4( c, 1. );
}`;

/**
 * Drifting specks, drawn as capsules stretched along the fall. One population carries three lights:
 * daylight near the surface, the sub's lamps, and its own cold flashes in the dark.
 */
export const PLANKTON_VERT = /* glsl */ `
attribute vec3 aSeed;
attribute vec4 aRand;
uniform vec3 uBox;
uniform vec3 uCentre;
uniform float uOffset, uStreak, uTime, uOrigin, uSize, uMinPx, uPxPerTan, uNight, uStir, uDim;
uniform vec3 uLampPos, uLampDir;
uniform float uLamps, uLampCos, uSparkRate;
uniform vec4 uWake[ 10 ];
varying vec2 vUv;
varying vec3 vColor;
varying float vStretch;
${WATER}
void main() {
  vec3 p = aSeed * uBox;
  p.x += sin( uTime * .13 + aRand.y * 40. ) * .012 * uBox.x;
  p.z += cos( uTime * .11 + aRand.z * 40. ) * .012 * uBox.z;
  p.y += uOffset * ( .75 + .5 * aRand.x );
  p = mod( p - uCentre + uBox * .5, uBox ) - uBox * .5;
  vec3 edge = 1. - smoothstep( vec3( .36 ), vec3( .5 ), abs( p ) / uBox );
  float fade = edge.x * edge.y * edge.z;
  p += uCentre;

  float depth = uOrigin - p.y;
  float size = uSize * ( .45 + 1.1 * aRand.x * aRand.x );

  // Its own light: a rare flash of its own, and more when something stirs the water.
  float beat = uTime * ( .05 + .12 * aRand.y ) * uSparkRate + aRand.z * 57.;
  float flash = pow( max( 0., sin( beat * 6.2831 ) ), 60. ) * step( .45, aRand.w );
  float stir = uStir * pow( max( 0., sin( uTime * ( 1.5 + 3. * aRand.x ) + aRand.z * 90. ) ), 8. ) * step( .3, aRand.w );
  vec4 clip = projectionMatrix * viewMatrix * vec4( p, 1. );
  vec2 ndc = clip.xy / max( clip.w, 1e-4 );
  float wake = 0.;
  for ( int i = 0; i < 10; i++ ) {
    vec2 q = ( ndc - uWake[ i ].xy ) * vec2( projectionMatrix[ 1 ][ 1 ] / projectionMatrix[ 0 ][ 0 ], 1. );
    wake += uWake[ i ].z * exp( -dot( q, q ) * uWake[ i ].w );
  }
  wake *= .4 + .6 * sin( uTime * 9. + aRand.z * 70. ) * sin( uTime * 5. + aRand.y * 70. );
  float glow = ( flash * .9 + stir * .55 + max( wake, 0. ) * 1.7 ) * uNight;
  vec3 own = aRand.y < .72 ? vec3( .10, .52, 1. ) : ( aRand.y < .93 ? vec3( .12, .95, .78 ) : vec3( .42, 1., .36 ) );

  // The lamps.
  vec3 fromLamp = p - uLampPos;
  float far = length( fromLamp );
  float cone = smoothstep( uLampCos - .10, uLampCos + .07, dot( fromLamp / max( far, 1e-3 ), uLampDir ) );
  float lamp = uLamps * ( cone / ( 1. + far * far * .0016 ) + .16 * exp( -far * .06 ) );

  vec3 sun = daylightAt( max( depth, 0. ) );
  vColor = ( sun * .55 + vec3( .10, .12, .12 ) * dot( sun, vec3( .3 ) ) ) * ( .25 + .75 * aRand.x );
  vColor += vec3( 1., .74, .46 ) * lamp * ( .3 + .7 * aRand.x ) * 1.15;
  vColor += own * glow * 2.6;
  vColor *= fade * smoothstep( -.5, 1.5, depth ) * uDim;

  size *= 1. + 1.6 * clamp( glow, 0., 1.4 );
  vec4 mv = viewMatrix * vec4( p, 1. );
  float px = size / max( -mv.z, .1 ) * uPxPerTan;
  float grow = max( 1., uMinPx / max( px, 1e-3 ) );
  vColor /= grow;
  size *= grow;
  // Fade specks that would smear across the lens.
  vColor *= smoothstep( 2., 9., -mv.z );
  float half_ = uStreak * ( .6 + .8 * aRand.x ) * .5;
  vec3 axis = ( viewMatrix * vec4( 0., 1., 0., 0. ) ).xyz;
  vec2 along = axis.xy / max( length( axis.xy ), 1e-3 );
  vec2 across = vec2( along.y, -along.x );
  mv.xyz += axis * half_ * sign( position.y );
  mv.xy += ( along * position.y + across * position.x ) * size;
  vStretch = half_ / max( size, 1e-4 );
  vColor /= 1. + vStretch * .45;
  vUv = position.xy;
  gl_Position = projectionMatrix * mv;
}`;

export const PLANKTON_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
varying vec3 vColor;
varying float vStretch;
void main() {
  float r = dot( vUv, vUv );
  float a = exp( -r * 5. ) - .0067;
  if ( a <= 0. ) discard;
  gl_FragColor = vec4( vColor * a * 1.6, 1. );
}`;

/** The line itself: a hairline of constant width with a bead every so many metres. */
export const LINE_VERT = /* glsl */ `
uniform float uTop, uBottom, uPx, uWidth;
varying float vY;
varying float vSide;
varying float vDist;
void main() {
  float y = mix( uBottom, uTop, position.y );
  vec4 mv = viewMatrix * vec4( modelMatrix[ 3 ].x, y, modelMatrix[ 3 ].z, 1. );
  float w = max( uWidth, uPx * -mv.z );
  mv.x += position.x * w;
  vSide = position.x; vY = y; vDist = -mv.z;
  gl_Position = projectionMatrix * mv;
}`;
export const LINE_FRAG = /* glsl */ `
precision highp float;
varying float vY, vSide, vDist;
uniform float uFlow, uOrigin, uAlpha, uBeads, uLamps, uFall;
${WATER}
void main() {
  float depth = uOrigin - vY;
  float a = 1. - smoothstep( .3, 1., abs( vSide ) );
  float bead = uBeads * smoothstep( .47, .5, abs( fract( ( vY + uFlow ) / 12. ) - .5 ) );
  vec3 day = daylightAt( max( depth, 0. ) );
  vec3 c = mix( vec3( .55, .68, .74 ), vec3( .95, .98, .96 ), smoothstep( .15, .5, day.b ) );
  float reach = exp( -abs( vY ) * .012 );
  vec3 lit = vec3( 1., .78, .5 ) * uLamps * reach * ( .55 + 2.2 * bead );
  c = mix( c, c * ( day * 2.4 + .02 ) + lit, uFall );
  gl_FragColor = vec4( c, a * uAlpha * smoothstep( -2., 1., depth ) );
}`;

/** Tone shoulder, vignette, lamp bloom and dither, straight to sRGB. `uAlpha` cross-fades over the dive. */
export const COMPOSITE_FRAG = /* glsl */ `
precision highp float;
varying vec2 vNdc;
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform float uAlpha, uVignette, uTime, uBloom, uVeil;
uniform vec3 uVeilColor;
${NOISE}
void main() {
  vec2 uv = vNdc * .5 + .5;
  vec3 c = texture2D( tScene, uv ).rgb + texture2D( tBloom, uv ).rgb * uBloom;
  c = mix( c, uVeilColor, uVeil );
  c *= 1. - uVignette * dot( vNdc, vNdc ) * .34;
  vec3 over = max( c - .62, 0. );
  c = min( c, .62 ) + .38 * ( 1. - exp( -over / .38 ) );
  vec3 s = mix( c * 12.92, 1.055 * pow( max( c, 1e-5 ), vec3( 1. / 2.4 ) ) - .055, step( .0031308, c ) );
  float n = hash21( gl_FragCoord.xy + fract( uTime ) * 61. ) + hash21( gl_FragCoord.yx + 17. + fract( uTime ) * 37. ) - 1.;
  gl_FragColor = vec4( s + n / 255., uAlpha );
}`;

/** One 13-tap step of the bloom pyramid; the first keeps only what is brighter than the water. */
export const BLUR_FRAG = /* glsl */ `
precision highp float;
varying vec2 vNdc;
uniform sampler2D tScene;
uniform vec2 uStep;
uniform float uKnee;
void main() {
  vec2 uv = vNdc * .5 + .5;
  vec3 c = vec3( 0. );
  float total = 0.;
  for ( int i = -5; i <= 5; i++ ) {
    float w = exp( -float( i * i ) * .09 );
    vec3 s = min( texture2D( tScene, uv + uStep * float( i ) ).rgb, 6. );
    float peak = max( s.r, max( s.g, s.b ) );
    c += s * w * ( uKnee > 0. ? smoothstep( uKnee, uKnee * 2.4, peak ) : 1. );
    total += w;
  }
  gl_FragColor = vec4( c / total, 1. );
}`;
