/* Simplex noise (3D) — public domain implementation by Stefan Gustavson,
   adapted to a tiny standalone module. Used for procedural seabed terrain,
   the fallback Earth texture, and organic motion. No external dependency. */
(function (global) {
  'use strict';

  const grad3 = [
    [1,1,0],[-1,1,0],[1,-1,0],[-1,-1,0],
    [1,0,1],[-1,0,1],[1,0,-1],[-1,0,-1],
    [0,1,1],[0,-1,1],[0,1,-1],[0,-1,-1]
  ];

  function SimplexNoise(seed) {
    this.p = new Uint8Array(256);
    this.perm = new Uint8Array(512);
    this.permMod12 = new Uint8Array(512);

    // Seeded PRNG (mulberry32)
    let s = (seed == null ? 1 : seed) >>> 0;
    const rand = () => {
      s |= 0; s = (s + 0x6D2B79F5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    for (let i = 0; i < 256; i++) this.p[i] = i;
    for (let i = 255; i > 0; i--) {
      const n = Math.floor(rand() * (i + 1));
      const q = this.p[i]; this.p[i] = this.p[n]; this.p[n] = q;
    }
    for (let i = 0; i < 512; i++) {
      this.perm[i] = this.p[i & 255];
      this.permMod12[i] = this.perm[i] % 12;
    }
  }

  const F3 = 1.0 / 3.0;
  const G3 = 1.0 / 6.0;

  SimplexNoise.prototype.noise3D = function (xin, yin, zin) {
    const perm = this.perm, permMod12 = this.permMod12;
    let n0, n1, n2, n3;
    const s = (xin + yin + zin) * F3;
    const i = Math.floor(xin + s);
    const j = Math.floor(yin + s);
    const k = Math.floor(zin + s);
    const t = (i + j + k) * G3;
    const X0 = i - t, Y0 = j - t, Z0 = k - t;
    const x0 = xin - X0, y0 = yin - Y0, z0 = zin - Z0;

    let i1, j1, k1, i2, j2, k2;
    if (x0 >= y0) {
      if (y0 >= z0)      { i1=1;j1=0;k1=0; i2=1;j2=1;k2=0; }
      else if (x0 >= z0) { i1=1;j1=0;k1=0; i2=1;j2=0;k2=1; }
      else               { i1=0;j1=0;k1=1; i2=1;j2=0;k2=1; }
    } else {
      if (y0 < z0)       { i1=0;j1=0;k1=1; i2=0;j2=1;k2=1; }
      else if (x0 < z0)  { i1=0;j1=1;k1=0; i2=0;j2=1;k2=1; }
      else               { i1=0;j1=1;k1=0; i2=1;j2=1;k2=0; }
    }

    const x1 = x0 - i1 + G3, y1 = y0 - j1 + G3, z1 = z0 - k1 + G3;
    const x2 = x0 - i2 + 2*G3, y2 = y0 - j2 + 2*G3, z2 = z0 - k2 + 2*G3;
    const x3 = x0 - 1 + 3*G3, y3 = y0 - 1 + 3*G3, z3 = z0 - 1 + 3*G3;

    const ii = i & 255, jj = j & 255, kk = k & 255;

    let t0 = 0.6 - x0*x0 - y0*y0 - z0*z0;
    if (t0 < 0) n0 = 0; else {
      const gi0 = permMod12[ii + perm[jj + perm[kk]]];
      t0 *= t0; n0 = t0*t0*(grad3[gi0][0]*x0 + grad3[gi0][1]*y0 + grad3[gi0][2]*z0);
    }
    let t1 = 0.6 - x1*x1 - y1*y1 - z1*z1;
    if (t1 < 0) n1 = 0; else {
      const gi1 = permMod12[ii+i1 + perm[jj+j1 + perm[kk+k1]]];
      t1 *= t1; n1 = t1*t1*(grad3[gi1][0]*x1 + grad3[gi1][1]*y1 + grad3[gi1][2]*z1);
    }
    let t2 = 0.6 - x2*x2 - y2*y2 - z2*z2;
    if (t2 < 0) n2 = 0; else {
      const gi2 = permMod12[ii+i2 + perm[jj+j2 + perm[kk+k2]]];
      t2 *= t2; n2 = t2*t2*(grad3[gi2][0]*x2 + grad3[gi2][1]*y2 + grad3[gi2][2]*z2);
    }
    let t3 = 0.6 - x3*x3 - y3*y3 - z3*z3;
    if (t3 < 0) n3 = 0; else {
      const gi3 = permMod12[ii+1 + perm[jj+1 + perm[kk+1]]];
      t3 *= t3; n3 = t3*t3*(grad3[gi3][0]*x3 + grad3[gi3][1]*y3 + grad3[gi3][2]*z3);
    }
    return 32.0 * (n0 + n1 + n2 + n3);
  };

  // Fractal Brownian motion helper
  SimplexNoise.prototype.fbm = function (x, y, z, octaves, lac, gain) {
    octaves = octaves || 5; lac = lac || 2.0; gain = gain || 0.5;
    let amp = 0.5, freq = 1.0, sum = 0.0, norm = 0.0;
    for (let o = 0; o < octaves; o++) {
      sum += amp * this.noise3D(x*freq, y*freq, z*freq);
      norm += amp; amp *= gain; freq *= lac;
    }
    return sum / norm;
  };

  global.SimplexNoise = SimplexNoise;
})(window);
