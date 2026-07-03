/* ============================================================================
   SeaOasis — main application
   Globe  →  dive transition  →  procedurally-built underwater world
   Pure Three.js (CDN). No build step.
   ============================================================================ */
(function () {
  'use strict';

  const TX_BASE = 'https://cdn.jsdelivr.net/gh/mrdoob/three.js@r128/examples/textures/planets/';
  const $ = (s) => document.querySelector(s);

  // ---- shared ----
  let renderer, clock;
  let state = 'loading';              // loading | globe | diving | ocean | surfacing
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();

  // ---- globe ----
  let gScene, gCam, globeGroup, earthMesh, cloudMesh, atmoMesh, starField, ringSystem;
  const markerMeshes = [];
  let landCtx = null, landW = 0, landH = 0;   // ocean/land mask sampling
  let hoveredMarker = null;

  // drag / rotation
  const dragVel = { x: 0, y: 0 };
  let dragging = false, lastPX = 0, lastPY = 0, movedDist = 0;
  const WORLD_Y = new THREE.Vector3(0, 1, 0);
  const WORLD_X = new THREE.Vector3(1, 0, 0);

  // ---- ocean ----
  let oScene, oCam;
  let oceanBuilt = false, currentSpot = null;
  const fishes = [];
  const panels = [];
  const arTargets = [];               // {mesh, el, name}
  let particleSys = null, godrays = [], waterTop = null;
  const camRig = { yaw: 0, pitch: -0.05, targetYaw: 0, targetPitch: -0.05 };
  // on-rails dive course (Blue Marine "Journeys"-style guided path)
  const course = { curve: null, t: 0, vel: 0, throttle: 0, wps: [], activeWp: -1, finished: false, seekTo: null };
  const keys = { fwd: false, back: false };

  // ---- intro (aerial 2D painted sea + Sea-Buddy craft with wake) ----
  // ---- intro (full-screen hero video) ----
  let heroBg, heroVideo, heroOverlay;
  let introCanvas = null, introCtx = null, seaBase = null;  // legacy (unused with video hero)
  let seaMotion = 'still';
  let introDpr = 1, _t = 0;
  const boat = { p: 0, wake: [], path: [] };

  // ---- magnetic cursor (globe) ----
  const mouseRaw = { x: -999, y: -999 };
  let magnetSpot = null;
  let cursorEl;

  // ---- transition ----
  const trans = { active: false, t: 0, dur: 1, kind: '', spot: null, alignQ: null, fromQ: null };
  let splashCanvas, splashCtx;

  // ============================================================
  // Utilities
  // ============================================================
  const easeInOut = (t) => t < 0.5 ? 2*t*t : 1 - Math.pow(-2*t+2, 2)/2;
  const easeOut = (t) => 1 - Math.pow(1 - t, 3);
  const clamp = (v,a,b) => Math.max(a, Math.min(b, v));
  const lerp = (a,b,t) => a + (b-a)*t;

  const pad2 = (n) => String(n).padStart(2, '0');
  function fmtCoord(lat, lon) {
    const la = Math.abs(lat).toFixed(1) + '°' + (lat >= 0 ? 'N' : 'S');
    const lo = Math.abs(lon).toFixed(1) + '°' + (lon >= 0 ? 'E' : 'W');
    return la + ' ' + lo;
  }

  function latLonToVec3(lat, lon, r) {
    const phi = (90 - lat) * Math.PI / 180;
    const theta = (lon + 180) * Math.PI / 180;
    return new THREE.Vector3(
      -(r * Math.sin(phi) * Math.cos(theta)),
       (r * Math.cos(phi)),
       (r * Math.sin(phi) * Math.sin(theta))
    );
  }

  function radialSprite(inner, outer) {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(64,64,0, 64,64,64);
    g.addColorStop(0, inner);
    g.addColorStop(0.4, outer);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(0,0,128,128);
    const t = new THREE.CanvasTexture(c);
    return t;
  }

  // ============================================================
  // Boot
  // ============================================================
  function init() {
    const canvas = $('#scene');
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.outputEncoding = THREE.sRGBEncoding;
    clock = new THREE.Clock();

    splashCanvas = $('#splash-canvas');
    splashCtx = splashCanvas.getContext('2d');
    sizeSplash();

    cursorEl = $('#cursor');

    buildIntro();
    buildGlobe();
    bindEvents();
    animate();

    // reveal the intro as soon as it can paint (globe textures keep loading behind)
    requestAnimationFrame(() => requestAnimationFrame(hideLoader));
  }

  // ============================================================
  // GLOBE
  // ============================================================
  function buildGlobe() {
    gScene = new THREE.Scene();
    gCam = new THREE.PerspectiveCamera(45, window.innerWidth/window.innerHeight, 0.1, 100);
    gCam.position.set(0, 0, 3.25);

    // lights — bright, even, premium (Vision Pro-like) illumination
    const sun = new THREE.DirectionalLight(0xffffff, 0.82);
    sun.position.set(-2, 1.2, 3);
    gScene.add(sun);
    gScene.add(new THREE.HemisphereLight(0xade9ff, 0x0a2740, 0.75)); // sky-cyan / deep fill
    gScene.add(new THREE.AmbientLight(0x3f6488, 1.2));
    const rim = new THREE.DirectionalLight(0x5ecbff, 0.7);
    rim.position.set(3, -1, -2);
    gScene.add(rim);

    globeGroup = new THREE.Group();
    gScene.add(globeGroup);

    // Earth sphere (textures fill in async; starts as a plain ocean-blue globe)
    const geo = new THREE.SphereGeometry(1, 96, 96);
    const mat = new THREE.MeshPhongMaterial({
      color: 0x113b63, specular: 0x224a6b, shininess: 18
    });
    earthMesh = new THREE.Mesh(geo, mat);
    globeGroup.add(earthMesh);

    // Cloud shell
    const cloudGeo = new THREE.SphereGeometry(1.015, 96, 96);
    const cloudMat = new THREE.MeshLambertMaterial({
      transparent: true, opacity: 0.0, depthWrite: false
    });
    cloudMesh = new THREE.Mesh(cloudGeo, cloudMat);
    globeGroup.add(cloudMesh);

    // Atmosphere (back-side fresnel glow — brighter, wider halo)
    atmoMesh = new THREE.Mesh(
      new THREE.SphereGeometry(1.22, 64, 64),
      new THREE.ShaderMaterial({
        side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        uniforms: { c: { value: new THREE.Color(0x8fd6ff) } },
        vertexShader: `varying float i; void main(){
          vec3 n = normalize(normalMatrix * normal);
          vec3 v = normalize((modelViewMatrix * vec4(position,1.0)).xyz);
          i = pow(0.80 - dot(n, v), 2.3);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0);
        }`,
        fragmentShader: `varying float i; uniform vec3 c; void main(){
          gl_FragColor = vec4(c, clamp(i,0.0,1.0) * 1.25);
        }`
      })
    );
    gScene.add(atmoMesh);

    // Ocean glow — a tight front-side rim just above the surface (premium sheen)
    gScene.add(new THREE.Mesh(
      new THREE.SphereGeometry(1.025, 64, 64),
      new THREE.ShaderMaterial({
        side: THREE.FrontSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        uniforms: { c: { value: new THREE.Color(0x53d8ff) } },
        vertexShader: `varying float i; void main(){
          vec3 n = normalize(normalMatrix * normal);
          vec3 v = normalize(-(modelViewMatrix * vec4(position,1.0)).xyz);
          i = pow(1.0 - max(dot(n, v), 0.0), 3.2);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0);
        }`,
        fragmentShader: `varying float i; uniform vec3 c; void main(){
          gl_FragColor = vec4(c, clamp(i,0.0,1.0) * 0.7);
        }`
      })
    ));

    starField = makeStars();
    gScene.add(starField);

    ringSystem = buildRingSystem();
    gScene.add(ringSystem);

    buildMarkers();
    loadEarthTextures(mat, cloudMat);

    $('#spot-num').textContent = pad2(DIVE_SPOTS.length);
  }

  function makeStars() {
    const n = 1400, pos = new Float32Array(n*3);
    // deterministic scatter (no Math.random dependence on Date)
    const rnd = mulberry(9931);
    for (let i=0;i<n;i++){
      const r = 40 + rnd()*40;
      const th = rnd()*Math.PI*2, ph = Math.acos(rnd()*2-1);
      pos[i*3]   = r*Math.sin(ph)*Math.cos(th);
      pos[i*3+1] = r*Math.cos(ph);
      pos[i*3+2] = r*Math.sin(ph)*Math.sin(th);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos,3));
    return new THREE.Points(g, new THREE.PointsMaterial({ color: 0x9fc7e8, size: 0.22, sizeAttenuation: true, transparent:true, opacity:0.8 }));
  }

  function mulberry(seed){
    let s = seed>>>0;
    return function(){ s|=0; s=(s+0x6D2B79F5)|0; let t=Math.imul(s^(s>>>15),1|s); t=(t+Math.imul(t^(t>>>7),61|t))^t; return ((t^(t>>>14))>>>0)/4294967296; };
  }

  // Saturn-like orbital rings around the globe — a quiet design element:
  // a few hairline rings on an inclined plane, plus a slow-travelling node.
  function buildRingSystem(){
    const grp = new THREE.Group();
    grp.rotation.set(-0.62, 0, 0.2);         // inclined plane
    const rings = [
      { r: 1.5,  w: 0.006, o: 0.16 },
      { r: 1.66, w: 0.004, o: 0.30 },
      { r: 1.72, w: 0.004, o: 0.14 },
      { r: 1.95, w: 0.005, o: 0.11 }
    ];
    rings.forEach(cfg => {
      const g = new THREE.RingGeometry(cfg.r - cfg.w, cfg.r + cfg.w, 160);
      const m = new THREE.MeshBasicMaterial({
        color: 0x8fe6ff, transparent: true, opacity: cfg.o,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false
      });
      grp.add(new THREE.Mesh(g, m));
    });
    // faint tick marks on the primary ring
    const tickGeo = new THREE.RingGeometry(1.63, 1.69, 2, 1, 0, 0.012);
    for (let i=0;i<48;i++){
      const t = new THREE.Mesh(tickGeo, new THREE.MeshBasicMaterial({
        color: 0x8fe6ff, transparent: true, opacity: 0.22,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false
      }));
      t.rotation.z = (i/48) * Math.PI * 2;
      grp.add(t);
    }
    // a small travelling node ("satellite")
    const node = new THREE.Sprite(new THREE.SpriteMaterial({
      map: radialSprite('rgba(180,255,245,0.95)','rgba(90,210,230,0.25)'),
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
    }));
    node.scale.set(0.08, 0.08, 0.08);
    node.userData.radius = 1.66;
    grp.add(node);
    grp.userData.node = node;
    return grp;
  }

  // real representative photo per spot (keyword-based, stable via lock seed)
  function spotImageURL(spot){
    return `https://loremflickr.com/480/300/${encodeURIComponent(spot.img)}?lock=${spot.seed}`;
  }
  const starStr = (d) => '★★★★★☆☆☆☆☆'.slice(5 - d, 10 - d);

  function buildMarkers() {
    const glow = radialSprite('rgba(120,255,235,0.95)','rgba(70,200,220,0.35)');
    DIVE_SPOTS.forEach((spot) => {
      spot._img = spotImageURL(spot);
      const pre = new Image(); pre.src = spot._img;   // warm the cache for hover
      const pos = latLonToVec3(spot.lat, spot.lon, 1.012);

      const pin = new THREE.Mesh(
        new THREE.SphereGeometry(0.014, 16, 16),
        new THREE.MeshBasicMaterial({ color: 0x7dffe6 })
      );
      pin.position.copy(pos);
      pin.userData.spot = spot;
      pin.userData.mag = 1; pin.userData.magTarget = 1;
      globeGroup.add(pin);
      markerMeshes.push(pin);

      const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, transparent:true, depthWrite:false, blending: THREE.AdditiveBlending, opacity: 0.9 }));
      spr.position.copy(pos);
      spr.scale.set(0.08,0.08,0.08);
      spr.userData.baseScale = 0.08;
      globeGroup.add(spr);
      pin.userData.sprite = spr;

      // pulse ring
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.02, 0.026, 24),
        new THREE.MeshBasicMaterial({ color: 0x7dffe6, transparent:true, opacity:0.6, side:THREE.DoubleSide, depthWrite:false })
      );
      ring.position.copy(pos);
      ring.lookAt(pos.clone().multiplyScalar(2));
      pin.userData.ring = ring;
      globeGroup.add(ring);
    });
  }

  function loadEarthTextures(mat, cloudMat) {
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin('anonymous');
    let pending = 3, failed = false;
    const done = () => { if (--pending <= 0) hideLoader(failed); };

    loader.load(TX_BASE + 'earth_atmos_2048.jpg',
      (tx) => { tx.encoding = THREE.sRGBEncoding; mat.map = tx; mat.color.set(0xffffff); mat.needsUpdate = true; done(); },
      undefined,
      () => { failed = true; applyProceduralEarth(mat); done(); }
    );
    loader.load(TX_BASE + 'earth_specular_2048.jpg',
      (tx) => { mat.specularMap = tx; mat.specular = new THREE.Color(0x35617f); mat.shininess = 30;
                // oceans (bright in the specular map) self-illuminate → brighter deep blue + glow
                mat.emissiveMap = tx; mat.emissive = new THREE.Color(0x123a58); mat.emissiveIntensity = 0.6;
                mat.needsUpdate = true;
                buildLandMaskFromTexture(tx.image); done(); },
      undefined,
      () => { done(); }
    );
    loader.load(TX_BASE + 'earth_clouds_1024.png',
      (tx) => { cloudMat.map = tx; cloudMat.opacity = 0.42; cloudMat.needsUpdate = true; done(); },
      undefined,
      () => { done(); }
    );

    // bump/normal for relief (non-blocking, no loader gate)
    loader.load(TX_BASE + 'earth_normal_2048.jpg',
      (tx) => { mat.normalMap = tx; mat.normalScale = new THREE.Vector2(0.6, 0.6); mat.needsUpdate = true; },
      undefined, () => {}
    );

    // safety: never hang on the loader
    setTimeout(() => hideLoader(failed), 9000);
  }

  function hideLoader() {
    if (state !== 'loading') return;
    state = 'intro';
    $('#loader').classList.add('hidden');
    $('#scene').classList.add('pointer');   // whole ocean is clickable
  }

  // Procedural fallback Earth — recognisable land/ocean split via noise,
  // only used if the real texture fails to load.
  function applyProceduralEarth(mat) {
    const w = 1024, h = 512;
    const c = document.createElement('canvas'); c.width=w; c.height=h;
    const ctx = c.getContext('2d');
    const noise = new SimplexNoise(4242);
    const img = ctx.createImageData(w,h);
    for (let y=0;y<h;y++){
      const lat = 90 - (y/h)*180;
      for (let x=0;x<w;x++){
        const lon = (x/w)*360 - 180;
        const rlat = lat*Math.PI/180, rlon = lon*Math.PI/180;
        const nx = Math.cos(rlat)*Math.cos(rlon), ny = Math.sin(rlat), nz = Math.cos(rlat)*Math.sin(rlon);
        let e = noise.fbm(nx*1.6, ny*1.6, nz*1.6, 6, 2.1, 0.55);
        e += 0.12*Math.cos(rlat*2);
        const i = (y*w+x)*4;
        let r,g,b;
        if (e > 0.06) {                       // land
          const t = clamp((e-0.06)/0.5,0,1);
          r = lerp(70,150,t); g = lerp(120,140,t); b = lerp(60,90,t);
          if (e>0.42){ r=lerp(150,235,(e-0.42)/0.3); g=lerp(140,238,(e-0.42)/0.3); b=lerp(90,240,(e-0.42)/0.3);} // snow
        } else {                              // ocean
          const d = clamp((-e)/0.5,0,1);
          r = lerp(24,10,d); g = lerp(94,40,d); b = lerp(140,86,d);
        }
        img.data[i]=r; img.data[i+1]=g; img.data[i+2]=b; img.data[i+3]=255;
      }
    }
    ctx.putImageData(img,0,0);
    const tx = new THREE.CanvasTexture(c);
    tx.encoding = THREE.sRGBEncoding;
    mat.map = tx; mat.color.set(0xffffff); mat.needsUpdate = true;
    buildLandMaskFromCanvas(c, true);
  }

  function buildLandMaskFromTexture(image) {
    try {
      const w = 512, h = 256;
      const c = document.createElement('canvas'); c.width=w; c.height=h;
      const ctx = c.getContext('2d');
      ctx.drawImage(image, 0, 0, w, h);
      landCtx = ctx; landW = w; landH = h; landCtx._specular = true;
    } catch (e) { /* CORS-tainted; leave null, allow diving anywhere */ }
  }
  function buildLandMaskFromCanvas(canvas, isColor) {
    const w = 512, h = 256;
    const c = document.createElement('canvas'); c.width=w; c.height=h;
    const ctx = c.getContext('2d');
    ctx.drawImage(canvas, 0, 0, w, h);
    landCtx = ctx; landW = w; landH = h; landCtx._color = isColor;
  }

  // returns true if uv is ocean
  function isOcean(u, v) {
    if (!landCtx) return true;
    const x = clamp(Math.floor(u*landW), 0, landW-1);
    const y = clamp(Math.floor((1-v)*landH), 0, landH-1);
    const d = landCtx.getImageData(x, y, 1, 1).data;
    if (landCtx._specular) return d[0] > 70;          // specular: bright = water
    // colour fallback: bluer than green/red = water
    return d[2] > d[1] && d[2] > 70;
  }

  // ============================================================
  // INTRO — aerial (top-down) painted sea + a small Sea-Buddy craft
  // with a wake. Rendered on a 2D canvas layered over the WebGL view.
  // Clicking plunges (강하) straight down into the sea → globe.
  // ============================================================
  // Bright turquoise → pale mint aerial water (matches reference)
  const SEA = {
    top:    [46, 168, 191],   // turquoise (upper)
    mid:    [92, 198, 206],   // bright teal
    deep:   [23, 118, 143],   // darker teal cloud blotches
    bottom: [199, 228, 206],  // pale mint / seafoam (lower)
    foam:   [240, 248, 244]   // near-white foam
  };
  const lerp3 = (a, b, t) => [a[0]+(b[0]-a[0])*t, a[1]+(b[1]-a[1])*t, a[2]+(b[2]-a[2])*t];

  function buildIntro() {
    heroBg = $('#intro-bg');
    heroVideo = $('#hero-video');
    heroOverlay = $('#hero-overlay');
    if (heroVideo){
      heroVideo.play().catch(()=>{});
      // browsers that block autoplay until interaction — retry on first pointer
      const kick = () => { heroVideo.play().catch(()=>{}); window.removeEventListener('pointerdown', kick); };
      window.addEventListener('pointerdown', kick, { once: true });
    }
  }

  // Use a real ocean scene if the user dropped one into assets/:
  //   assets/ocean.mp4  → live footage (best)   |   assets/ocean.jpg → photo
  // Falls back silently to the procedural sea when neither exists.
  function loadSeaAsset() {
    let decided = false;
    const useVideo = () => {
      const v = document.createElement('video');
      v.muted = true; v.loop = true; v.playsInline = true;
      v.setAttribute('playsinline',''); v.setAttribute('muted','');
      v.preload = 'auto'; v.src = 'assets/ocean.mp4';
      v.addEventListener('loadeddata', () => {
        if (decided) return; decided = true;
        seaBase = v; seaMotion = 'video'; v.play().catch(()=>{});
      });
      v.addEventListener('error', useImage);
      v.load();
      setTimeout(() => { if (!decided) useImage(); }, 2500);
    };
    const useImage = () => {
      if (decided) return;
      const img = new Image();
      img.onload = () => { if (decided) return; decided = true; seaBase = img; seaMotion = 'still'; };
      img.onerror = () => { /* keep procedural fallback */ };
      img.src = 'assets/ocean.jpg';
    };
    useVideo();
  }

  function srcSize(img) {
    return { w: img.videoWidth || img.naturalWidth || img.width || 0,
             h: img.videoHeight || img.naturalHeight || img.height || 0 };
  }

  // Procedural aerial sea: turquoise-top → mint-bottom gradient with soft
  // foam clouds and fine white speckle (matches the reference wallpaper).
  function generateSeaTexture(W, H) {
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(W, H);
    const nBase = new SimplexNoise(1177), nMist = new SimplexNoise(2255), nFine = new SimplexNoise(3399);
    const smooth = (a,b,x)=>{ const t=clamp((x-a)/(b-a),0,1); return t*t*(3-2*t); };
    for (let y=0; y<H; y++){
      const v = y/H;
      const gv = smooth(0.08, 1.0, v);            // 0 top .. 1 bottom
      for (let x=0; x<W; x++){
        const u = x/W;
        // vertical gradient: turquoise → pale mint
        let col = lerp3(SEA.top, SEA.bottom, gv);
        // tonal clouds — darker teal blotches (stronger up top), brighter teal elsewhere
        const blot = nBase.fbm(u*1.9, v*1.9, 0, 5, 2.1, 0.55);
        col = lerp3(col, SEA.deep, clamp((blot)*1.1, 0, 0.55) * (1 - gv*0.85));
        col = lerp3(col, SEA.mid,  clamp((-blot)*0.7, 0, 0.4) * (1 - gv*0.6));
        // soft foam mottling — denser toward the bottom
        const mist = nMist.fbm(u*2.3, v*2.3, 5, 5, 2.0, 0.55)*0.5+0.5;
        col = lerp3(col, SEA.foam, clamp((mist-0.46)*1.4, 0, 1) * (0.32 + gv*0.55));
        // finer foam wisps
        const m2 = nFine.fbm(u*5.2, v*5.2, 2, 4, 2.2, 0.5)*0.5+0.5;
        col = lerp3(col, SEA.foam, clamp((m2-0.6)*0.9, 0, 0.5) * (0.28 + gv*0.6));
        // subtle grain
        const g = (nMist.noise3D(x*0.7, y*0.7, 30))*5;
        const i = (y*W+x)*4;
        img.data[i]   = clamp(col[0]+g, 0, 255);
        img.data[i+1] = clamp(col[1]+g, 0, 255);
        img.data[i+2] = clamp(col[2]+g, 0, 255);
        img.data[i+3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    // dense bright foam speckle
    const rnd = mulberry(8123);
    ctx.fillStyle = 'rgba(244,250,246,0.6)';
    const dots = Math.floor(W*H*0.008);
    for (let i=0;i<dots;i++){
      const x=rnd()*W, y=rnd()*H, s=rnd()*1.2+0.2;
      ctx.globalAlpha = 0.12 + rnd()*0.35;
      ctx.beginPath(); ctx.arc(x, y, s, 0, 7); ctx.fill();
    }
    ctx.globalAlpha = 1;
    return c;
  }

  function catmull2D(pts, t) {
    const n = pts.length, ft = t*n, i = Math.floor(ft), f = ft - i;
    const p0 = pts[(i-1+n)%n], p1 = pts[i%n], p2 = pts[(i+1)%n], p3 = pts[(i+2)%n];
    const f2 = f*f, f3 = f2*f;
    const cx = 0.5*((2*p1[0]) + (-p0[0]+p2[0])*f + (2*p0[0]-5*p1[0]+4*p2[0]-p3[0])*f2 + (-p0[0]+3*p1[0]-3*p2[0]+p3[0])*f3);
    const cy = 0.5*((2*p1[1]) + (-p0[1]+p2[1])*f + (2*p0[1]-5*p1[1]+4*p2[1]-p3[1])*f2 + (-p0[1]+3*p1[1]-3*p2[1]+p3[1])*f3);
    return [cx, cy];
  }
  function boatPosAt(p, BW, BH) {
    const q = catmull2D(boat.path, ((p%1)+1)%1);
    return { x: q[0]*BW, y: q[1]*BH };
  }
  function advanceBoat(dt, BW, BH) {
    boat.p = (boat.p + dt*0.032) % 1;
    const pos = boatPosAt(boat.p, BW, BH);
    boat.wake.push(pos);
    if (boat.wake.length > 95) boat.wake.shift();
  }

  function drawCover(ctx, img, BW, BH, ox, oy, extra) {
    const S = srcSize(img); if (!S.w || !S.h) return;
    const s = Math.max(BW/S.w, BH/S.h) * extra;
    const w = S.w*s, h = S.h*s;
    ctx.drawImage(img, (BW-w)/2 + ox, (BH-h)/2 + oy, w, h);
  }
  function drawMist(ctx, t, BW, BH) {
    const blobs = [[0.3,0.2,0.03],[0.72,0.35,0.05],[0.5,0.75,0.02],[0.15,0.6,0.04]];
    for (let k=0;k<blobs.length;k++){
      const b = blobs[k];
      const x = (b[0] + Math.sin(t*0.05 + k)*0.03)*BW;
      const y = (b[1] + Math.cos(t*0.04 + k*1.7)*0.03)*BH;
      const R = Math.min(BW,BH)*(0.28 + b[2]);
      const g = ctx.createRadialGradient(x, y, 0, x, y, R);
      g.addColorStop(0, `rgba(150,180,184,${0.10 + b[2]})`);
      g.addColorStop(1, 'rgba(150,180,184,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, BW, BH);
    }
  }
  // Living sea: the base texture is drawn in horizontal strips, each shifted
  // by a travelling sine → the whole surface undulates like rolling swell.
  function drawSeaWaves(ctx, t, BW, BH) {
    const img = seaBase, extra = 1.16;
    const S = srcSize(img); if (!S.w || !S.h) return;
    const s = Math.max(BW/S.w, BH/S.h) * extra;
    const w = S.w*s, h = S.h*s;
    const ox = (BW-w)/2 + Math.sin(t*0.05)*8;
    const oy = (BH-h)/2 + Math.cos(t*0.04)*8;
    const strips = 42, sh = BH/strips;
    for (let i=0;i<strips;i++){
      const dy = i*sh, yy = dy/BH;
      const wob = Math.sin(yy*7.0 + t*1.1)*11 + Math.sin(yy*15.0 - t*1.7)*5;
      const sy = (dy - oy)/s, sHt = (sh+1)/s;
      ctx.drawImage(img, 0, sy, S.w, sHt, ox + wob, dy, w, sh+1);
    }
    drawCrests(ctx, t, BW, BH);
  }
  // soft light bands travelling across = wave crests catching the light
  function drawCrests(ctx, t, BW, BH) {
    ctx.save(); ctx.globalCompositeOperation = 'screen'; ctx.lineCap = 'round';
    for (let k=0;k<5;k++){
      const phase = (t*0.05 + k/5) % 1;
      const y = phase*(BH*1.3) - BH*0.15;
      ctx.strokeStyle = 'rgba(200,224,228,0.055)';
      ctx.lineWidth = 16 + k*5;
      ctx.beginPath();
      for (let x=-20;x<=BW+20;x+=24){
        const yy = y + Math.sin(x*0.012 + t*0.8 + k*1.3)*16;
        x===-20 ? ctx.moveTo(x, yy) : ctx.lineTo(x, yy);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  // Sea-Buddy — a top-down manta/stingray drone (matches the product design)
  function drawDrone(ctx, t, BW, BH) {
    const pos = boatPosAt(boat.p, BW, BH);
    const nxt = boatPosAt(boat.p + 0.002, BW, BH);
    const ang = Math.atan2(nxt.y - pos.y, nxt.x - pos.x);
    // disturbed-water trail behind the drone
    ctx.save(); ctx.lineCap = 'round';
    const wl = boat.wake.length;
    for (let i=1;i<wl;i++){
      const a = i/wl, p0 = boat.wake[i-1], p1 = boat.wake[i];
      ctx.strokeStyle = `rgba(214,234,238,${a*0.16})`;
      ctx.lineWidth = 0.5 + a*2.4;
      ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.stroke();
    }
    ctx.restore();

    const L = Math.min(BW, BH)*0.085, W = L*0.72;
    ctx.save();
    ctx.translate(pos.x, pos.y); ctx.rotate(ang);   // nose = +x

    // soft cast shadow on the water (light from front-left)
    ctx.save(); ctx.translate(-L*0.06, W*0.12); ctx.scale(1.06, 1.06);
    ctx.fillStyle = 'rgba(4,18,26,0.28)';
    mantaPath(ctx, L*1.03, W*1.03); ctx.fill(); ctx.restore();

    // body — white with a soft volume gradient
    const grad = ctx.createLinearGradient(L*0.5, -W*0.4, -L*0.5, W*0.6);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.55, '#f2f5f6');
    grad.addColorStop(1, '#d7dee1');
    ctx.fillStyle = grad;
    mantaPath(ctx, L, W); ctx.fill();
    // crisp outline so it reads against the bright water
    ctx.strokeStyle = 'rgba(70,104,116,0.55)'; ctx.lineWidth = L*0.014;
    mantaPath(ctx, L, W); ctx.stroke();

    // darker underside hint along the trailing edge
    ctx.save(); ctx.clip(); mantaPath(ctx, L, W);
    ctx.fillStyle = 'rgba(70,86,92,0.0)'; ctx.restore();

    // centre ridge highlight (nose → tail)
    ctx.strokeStyle = 'rgba(255,255,255,0.65)'; ctx.lineWidth = L*0.02;
    ctx.beginPath(); ctx.moveTo(L*0.42, 0); ctx.lineTo(-L*0.42, 0); ctx.stroke();
    // subtle wing crease lines
    ctx.strokeStyle = 'rgba(150,168,174,0.35)'; ctx.lineWidth = L*0.012;
    ctx.beginPath(); ctx.moveTo(L*0.2, 0); ctx.quadraticCurveTo(-L*0.05, W*0.5, -L*0.06, W*0.9); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(L*0.2, 0); ctx.quadraticCurveTo(-L*0.05,-W*0.5, -L*0.06,-W*0.9); ctx.stroke();

    // twin camera eyes at the nose
    ctx.fillStyle = '#12181c';
    ctx.beginPath(); ctx.ellipse(L*0.4,  W*0.13, L*0.06, L*0.045, 0.2, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.ellipse(L*0.4, -W*0.13, L*0.06, L*0.045,-0.2, 0, 7); ctx.fill();
    ctx.fillStyle = 'rgba(180,230,245,0.9)';
    ctx.beginPath(); ctx.arc(L*0.41,  W*0.11, L*0.012, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.arc(L*0.41, -W*0.15, L*0.012, 0, 7); ctx.fill();

    // sensor panel on the flank
    ctx.strokeStyle = 'rgba(150,168,174,0.55)'; ctx.lineWidth = L*0.01;
    roundRect(ctx, L*0.02, -W*0.5, L*0.16, W*0.2, L*0.02); ctx.stroke();

    ctx.restore();
  }
  function mantaPath(ctx, L, W) {
    ctx.beginPath();
    ctx.moveTo(L*0.52, 0);
    ctx.bezierCurveTo(L*0.46, W*0.42, L*0.12, W*0.95, -L*0.06, W);
    ctx.quadraticCurveTo(-L*0.34, W*0.55, -L*0.5, W*0.08);
    ctx.quadraticCurveTo(-L*0.58, 0, -L*0.5, -W*0.08);
    ctx.quadraticCurveTo(-L*0.34, -W*0.55, -L*0.06, -W);
    ctx.bezierCurveTo(L*0.12, -W*0.95, L*0.46, -W*0.42, L*0.52, 0);
    ctx.closePath();
  }
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x+r, y);
    ctx.arcTo(x+w, y,   x+w, y+h, r);
    ctx.arcTo(x+w, y+h, x,   y+h, r);
    ctx.arcTo(x,   y+h, x,   y,   r);
    ctx.arcTo(x,   y,   x+w, y,   r);
    ctx.closePath();
  }

  // paint the sea (+optional drone) at a given zoom about (cx,cy)
  function paintSea(t, zoom, cx, cy, waves, drone) {
    const BW = window.innerWidth, BH = window.innerHeight;
    introCtx.setTransform(introDpr, 0, 0, introDpr, 0, 0);
    introCtx.save();
    introCtx.translate(cx, cy); introCtx.scale(zoom, zoom); introCtx.translate(-cx, -cy);
    // real footage already moves → draw flat; stills get the wobble swell
    if (waves && seaMotion !== 'video') drawSeaWaves(introCtx, t, BW, BH);
    else drawCover(introCtx, seaBase, BW, BH, Math.sin(t*0.04)*8, Math.cos(t*0.05)*8, waves ? 1.16 : 1.35);
    if (seaMotion !== 'video') drawMist(introCtx, t, BW, BH);
    if (drone) drawDrone(introCtx, t, BW, BH);
    introCtx.restore();
  }

  function renderIntro(t) {
    const BW = window.innerWidth, BH = window.innerHeight;
    introCtx.setTransform(introDpr, 0, 0, introDpr, 0, 0);
    introCtx.clearRect(0, 0, BW, BH);
    paintSea(t, 1, BW/2, BH/2, true, true);
  }

  // 강하 render: zoom-blur composite (sea drawn at several trailing zoom levels)
  // so the suck-in reads as fast acceleration, not flat scaling.
  function renderPlunge(t, zoom, cx, cy, darken, blur) {
    const BW = window.innerWidth, BH = window.innerHeight;
    introCtx.setTransform(introDpr, 0, 0, introDpr, 0, 0);
    introCtx.clearRect(0, 0, BW, BH);
    const N = Math.max(0, blur|0);
    for (let k=N;k>=0;k--){
      const z = zoom * (1 - k*0.05);
      introCtx.globalAlpha = (k===0) ? 1 : 0.5/N;
      paintSea(t, z, cx, cy, false, k===0 && zoom < 2.4);
    }
    introCtx.globalAlpha = 1;
    if (darken > 0) {
      introCtx.setTransform(introDpr, 0, 0, introDpr, 0, 0);
      const g = introCtx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(BW, BH));
      g.addColorStop(0, `rgba(8,30,46,${darken*0.65})`);
      g.addColorStop(1, `rgba(2,10,18,${darken})`);
      introCtx.fillStyle = g; introCtx.fillRect(0, 0, BW, BH);
    }
  }

  function updateIntro(dt, t) {
    const BW = window.innerWidth, BH = window.innerHeight;
    advanceBoat(dt, BW, BH);
    renderIntro(t);
  }

  // ============================================================
  // OCEAN WORLD (built on first dive, rebuilt per region)
  // ============================================================
  function buildOceanScene() {
    oScene = new THREE.Scene();
    oCam = new THREE.PerspectiveCamera(62, window.innerWidth/window.innerHeight, 0.1, 900);
    oceanBuilt = true;
  }

  function clearGroup(scene) {
    for (let i = scene.children.length-1; i>=0; i--) {
      const o = scene.children[i];
      scene.remove(o);
      o.traverse && o.traverse((m)=>{ if(m.geometry) m.geometry.dispose(); if(m.material){ (Array.isArray(m.material)?m.material:[m.material]).forEach(mt=>mt.dispose()); } });
    }
    fishes.length = 0; panels.length = 0; godrays.length = 0;
    arTargets.forEach(a => a.el && a.el.remove()); arTargets.length = 0;
    particleSys = null; waterTop = null;
  }

  function buildRegion(spot) {
    if (!oceanBuilt) buildOceanScene();
    clearGroup(oScene);
    currentSpot = spot;

    const P = spot.palette;
    const water = new THREE.Color(P.water);
    oScene.background = new THREE.Color(P.deep);
    oScene.fog = new THREE.FogExp2(P.deep, 0.016);

    // ---- lights ----
    const sun = new THREE.DirectionalLight(0xcdeeff, 1.5);
    sun.position.set(6, 20, 4);
    oScene.add(sun);
    oScene.add(new THREE.HemisphereLight(0x9fe6ff, P.deep, 0.85));
    oScene.add(new THREE.AmbientLight(0x2b6f92, 0.6));

    buildTerrain(spot);
    buildWaterSurface(P);
    buildGodrays(P);
    buildParticles(P);
    buildCourse(spot);          // guided path + waypoints (before panels)
    buildFish(spot);
    buildPanels(spot);
    buildCourseTicks();

    // camera start: descending from above onto the course start
    oCam.position.set(0, 34, 46);
    oCam.lookAt(0, 2, 0);
    camRig.yaw = camRig.targetYaw = 0;
    camRig.pitch = camRig.targetPitch = 0;
    course.t = 0; course.vel = 0; course.throttle = 0; course.activeWp = -1; course.finished = false; course.seekTo = null;
    keys.fwd = keys.back = false;
    hideFinish();

    // HUD
    const idx = DIVE_SPOTS.indexOf(spot);
    $('#r-idx').textContent = pad2((idx < 0 ? 0 : idx) + 1);
    $('#r-name').textContent = spot.name;
    $('#r-country').textContent = spot.country;
    $('#r-coord').textContent = fmtCoord(spot.lat, spot.lon);
    $('#r-diff').innerHTML = `<span class="r-stars">${starStr(spot.difficulty)}</span> ${spot.difficulty}.0<span class="r-rank">RANK ${spot.rank}</span>`;
    $('#r-tag').textContent = spot.tagline;
    $('#g-temp').textContent = spot.temp + '°';
    $('#g-viz').textContent = spot.viz;
  }

  function buildTerrain(spot) {
    const P = spot.palette;
    const SIZE = 240, SEG = 150;
    const geo = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG);
    geo.rotateX(-Math.PI/2);
    const noise = new SimplexNoise(spot.seed);
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count*3);
    const cSand = new THREE.Color(P.sand), cRock = new THREE.Color(P.rock),
          cCoral = new THREE.Color(P.coral), cDeep = new THREE.Color(P.deep);
    const isWall = spot.type === 'wall';
    const isVolc = spot.type === 'volcanic';

    for (let i=0;i<pos.count;i++){
      const x = pos.getX(i), z = pos.getZ(i);
      const nx = x*0.012, nz = z*0.012;
      let h = noise.fbm(nx, 7.7, nz, 6, 2.1, 0.52) * 10;
      h += noise.fbm(nx*3.1, 2.2, nz*3.1, 4, 2.3, 0.5) * 3.2;   // detail

      // regional character
      if (isWall) {                                  // a dramatic drop-off
        const wall = Math.tanh((x)*0.05) ;
        h += wall*16 - 6;
      }
      if (isVolc) {                                  // rocky pinnacles
        const p = Math.pow(Math.abs(noise.noise3D(nx*2, 11, nz*2)), 2.0);
        h += p*14;
      }
      // a gentle bowl so edges sit lower (basin feel)
      const r = Math.sqrt(x*x+z*z);
      h -= Math.pow(r/120, 2.4)*10;

      pos.setY(i, h);

      // colour by height + coral speckle
      let col;
      const hn = clamp((h+12)/26, 0, 1);
      if (hn < 0.32) col = cDeep.clone().lerp(cRock, hn/0.32);
      else if (hn < 0.62) col = cRock.clone().lerp(cSand, (hn-0.32)/0.30);
      else col = cSand.clone();
      // coral patches on shallow reef
      if (spot.type === 'reef' && hn > 0.5) {
        const cp = noise.noise3D(nx*6+50, 3, nz*6+50);
        if (cp > 0.35) col.lerp(cCoral, clamp((cp-0.35)*1.6,0,0.7));
      }
      colors[i*3]=col.r; colors[i*3+1]=col.g; colors[i*3+2]=col.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors,3));
    geo.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.94, metalness: 0.02, flatShading: false
    });
    const terrain = new THREE.Mesh(geo, mat);
    terrain.position.y = -12;
    oScene.add(terrain);

    // scatter coral / rock clusters for reef & volcanic
    scatterFeatures(spot, terrain, noise);
  }

  function scatterFeatures(spot, terrain, noise) {
    const P = spot.palette;
    const count = spot.type === 'reef' ? 46 : 26;
    const rnd = mulberry(spot.seed*7+3);
    const coralCols = [P.coral, 0xffd27f, 0x7fd6ff, 0xff9ad2, 0xa0ffb0];
    for (let i=0;i<count;i++){
      const x = (rnd()*2-1)*95, z = (rnd()*2-1)*95;
      const nx=x*0.012, nz=z*0.012;
      let h = noise.fbm(nx,7.7,nz,6,2.1,0.52)*10 + noise.fbm(nx*3.1,2.2,nz*3.1,4,2.3,0.5)*3.2;
      h -= Math.pow(Math.sqrt(x*x+z*z)/120,2.4)*10;
      const y = h - 12;
      if (spot.type === 'reef') {
        // coral fan/branch: a cluster of stretched icosahedrons
        const grp = new THREE.Group();
        const col = coralCols[Math.floor(rnd()*coralCols.length)];
        const n = 3 + Math.floor(rnd()*4);
        for (let k=0;k<n;k++){
          const s = 0.7 + rnd()*1.8;
          const m = new THREE.Mesh(
            new THREE.IcosahedronGeometry(s, 0),
            new THREE.MeshStandardMaterial({ color: col, roughness:0.7, flatShading:true, emissive: new THREE.Color(col).multiplyScalar(0.12) })
          );
          m.position.set((rnd()*2-1)*2, s*0.6+rnd()*1.4, (rnd()*2-1)*2);
          m.scale.y = 1.6+rnd();
          grp.add(m);
        }
        grp.position.set(x, y, z);
        oScene.add(grp);
      } else {
        // rock boulder
        const s = 1.6+rnd()*4;
        const m = new THREE.Mesh(
          new THREE.DodecahedronGeometry(s, 0),
          new THREE.MeshStandardMaterial({ color: P.rock, roughness:0.98, flatShading:true })
        );
        m.position.set(x, y+s*0.3, z);
        m.rotation.set(rnd()*3, rnd()*3, rnd()*3);
        oScene.add(m);
      }
    }
  }

  function buildWaterSurface(P) {
    // shimmering surface far above, seen when you look up
    const c = document.createElement('canvas'); c.width=c.height=256;
    const ctx = c.getContext('2d');
    const noise = new SimplexNoise(77);
    const img = ctx.createImageData(256,256);
    for (let y=0;y<256;y++) for(let x=0;x<256;x++){
      const n = noise.fbm(x*0.03,y*0.03,0,4,2,0.5);
      const v = clamp(0.4+n*0.6,0,1);
      const i=(y*256+x)*4;
      img.data[i]=180*v+40; img.data[i+1]=230*v+20; img.data[i+2]=255; img.data[i+3]=110*v;
    }
    ctx.putImageData(img,0,0);
    const tx = new THREE.CanvasTexture(c); tx.wrapS=tx.wrapT=THREE.RepeatWrapping; tx.repeat.set(6,6);
    waterTop = new THREE.Mesh(
      new THREE.PlaneGeometry(700,700),
      new THREE.MeshBasicMaterial({ map:tx, transparent:true, opacity:0.5, depthWrite:false, side:THREE.DoubleSide, color: new THREE.Color(P.water).lerp(new THREE.Color(0xffffff),0.4) })
    );
    waterTop.rotation.x = Math.PI/2;
    waterTop.position.y = 55;
    oScene.add(waterTop);
  }

  function buildGodrays(P) {
    const tex = radialSprite('rgba(200,245,255,0.5)','rgba(150,220,255,0.06)');
    for (let i=0;i<5;i++){
      const w = 10+Math.random()*0; // deterministic-ish
      const geo = new THREE.PlaneGeometry(16, 120);
      const mat = new THREE.MeshBasicMaterial({ map:tex, transparent:true, opacity:0.10, depthWrite:false, blending:THREE.AdditiveBlending, side:THREE.DoubleSide, color:0xbfeeff });
      const ray = new THREE.Mesh(geo, mat);
      const a = (i/5)*Math.PI*2;
      ray.position.set(Math.cos(a)*35, 30, Math.sin(a)*35);
      ray.rotation.y = a;
      ray.rotation.z = 0.12*(i%2?1:-1);
      ray.userData.phase = i;
      godrays.push(ray);
      oScene.add(ray);
    }
  }

  function buildParticles(P) {
    const n = 900;
    const pos = new Float32Array(n*3);
    const rnd = mulberry(1234);
    for (let i=0;i<n;i++){
      pos[i*3]   = (rnd()*2-1)*120;
      pos[i*3+1] = rnd()*60 - 12;
      pos[i*3+2] = (rnd()*2-1)*120;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos,3));
    particleSys = new THREE.Points(g, new THREE.PointsMaterial({
      color: 0xdff4ff, size: 0.35, transparent:true, opacity:0.5, depthWrite:false, sizeAttenuation:true
    }));
    oScene.add(particleSys);
  }

  function makeFishMesh(color, size) {
    const grp = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({ color, roughness:0.5, metalness:0.15, flatShading:true });
    const body = new THREE.Mesh(new THREE.SphereGeometry(size,10,8), bodyMat);
    body.scale.set(1.9, 1, 0.7);
    grp.add(body);
    const tail = new THREE.Mesh(new THREE.ConeGeometry(size*0.9, size*1.3, 4), bodyMat);
    tail.rotation.z = Math.PI/2; tail.position.x = -size*2.1; tail.scale.set(1,1,0.4);
    grp.add(tail);
    return grp;
  }

  function buildFish(spot) {
    const rnd = mulberry(spot.seed*3+11);
    const cols = [0xffd36b, 0x6bd0ff, 0xff8f6b, 0xf0f0f0, 0x9affc0, 0xffa6d8];
    // schools
    for (let s=0;s<3;s++){
      const cx=(rnd()*2-1)*40, cz=(rnd()*2-1)*40, cy=rnd()*22+4;
      const col = cols[Math.floor(rnd()*cols.length)];
      const size = 0.5+rnd()*0.5;
      const n = 8+Math.floor(rnd()*10);
      for (let i=0;i<n;i++){
        const f = makeFishMesh(col, size);
        f.userData = {
          radius: 6+rnd()*10, speed: 0.2+rnd()*0.3, phase: rnd()*Math.PI*2,
          cx, cy: cy+(rnd()*2-1)*3, cz, bob: rnd()*Math.PI*2, tilt: 0.15
        };
        fishes.push(f); oScene.add(f);
      }
    }
    // a few big "hero" creatures with AR labels
    const heroCols = [0x486a86, 0x5a7a94, 0x6f5a86];
    for (let i=0;i<Math.min(4, spot.species.length);i++){
      const f = makeFishMesh(heroCols[i%heroCols.length], 1.8+Math.random()*0.6);
      f.userData = {
        radius: 20+i*7, speed: 0.06+i*0.015, phase: i*1.7,
        cx: 0, cy: 8+i*4, cz: 0, bob: i, tilt: 0.1, hero: true
      };
      fishes.push(f); oScene.add(f);
      // AR label element
      const el = document.createElement('div');
      el.className = 'ar-label';
      el.innerHTML = `🐟 ${spot.species[i]} <span style="opacity:.6">· AI 식별</span>`;
      document.getElementById('app').appendChild(el);
      arTargets.push({ mesh: f, el, name: spot.species[i] });
    }
  }

  // ---- Sea-Buddy captured footage panels ----
  // Add `video:'videos/xxx.mp4'` (or a URL) to any scene → the popup plays that
  // video instead of the canvas. Omit it → the procedural canvas is used.
  const CAP_SCENES = [
    { key:'turtle', title:'Sea-Buddy 유영 기록', drawer: drawTurtle, video: 'videos/turtle.mp4',
      desc:'Sea-Buddy가 Third-person view로 자율 촬영. 다이버는 촬영 걱정 없이 유영에만 몰입.' },
    { key:'school', title:'해저 지형 기록', drawer: drawSchool, video: 'videos/school.mp4',
      desc:'3D 스캐너가 지형을 매핑하는 동안 실시간으로 담은 해저 기록.' },
    { key:'shark', title:'귀상어와의 조우', drawer: drawShark, video: 'videos/shark.mp4',
      desc:'열화상·영상 분석으로 접근을 감지, 안전거리를 유지하며 담은 한 컷.' },
    { key:'coral', title:'연산호 군락', drawer: drawCoral, video: 'videos/coral.mp4',
      desc:'딥러닝 영상 분석이 리프의 색채와 생물을 실시간 인식해 최적 구도로 촬영.' },
    { key:'manta', title:'만타레이의 활공', drawer: drawManta, video: 'videos/manta.mp4',
      desc:'조류를 뚫고 다이버 곁을 지키던 Sea-Buddy가 담은 대형 원양생물.' },
    { key:'diver', title:'다이버 인생샷', drawer: drawDiver, video: 'videos/diver.mp4',
      desc:'버디 시스템을 대체한 Sea-Buddy가 남긴, 촬영자 없는 완벽한 한 장.' }
  ];

  // Build the guided course — a spline through the seabed with narrative
  // waypoints. The camera rides it forward/back via the arrow keys.
  function buildCourse(spot){
    const pts = [
      new THREE.Vector3(  0, 13,  48),
      new THREE.Vector3(-22, 11,  20),
      new THREE.Vector3( 16, 10,  -6),
      new THREE.Vector3(-14, 10, -34),
      new THREE.Vector3( 18,  9, -60),
      new THREE.Vector3( -4, 12, -88)
    ];
    course.curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.5);
    const sp = spot.species;
    const defs = [
      { t:0.06, title:'리프 관문',   en:'Reef Gateway',     text:`${spot.name} 코스에 진입합니다. 완만한 경사면을 따라 하강.` },
      { t:0.30, title:'산호 정원',   en:'Coral Garden',     text:`연산호 군락과 ${sp[0]}가 밀집한 생명의 밀도 구간.` },
      { t:0.52, title:'청소 정거장', en:'Cleaning Station',  text:`대형 회유종이 청소를 받으러 멈추는 지점 — ${sp[1]||'대형종'} 출현 주의.` },
      { t:0.74, title:'급강하 절벽', en:'The Drop-off',      text:`수심이 급격히 떨어지는 벽. 현재 조류 ${spot.current} · 안전 루트 유지.` },
      { t:0.94, title:'안전 정박',   en:'Safe Anchorage',    text:`코스 종점. 감압 후 수면으로 상승할 수 있습니다.` }
    ];
    course.wps = defs.map(w => ({ ...w, pos: course.curve.getPointAt(w.t) }));

    // faint guide-line drawn along the route (the "safe route")
    const gp = course.curve.getPoints(160);
    const gGeo = new THREE.BufferGeometry().setFromPoints(gp);
    const gLine = new THREE.Line(gGeo, new THREE.LineBasicMaterial({ color:0x59ffb0, transparent:true, opacity:0.35, blending:THREE.AdditiveBlending, depthWrite:false }));
    oScene.add(gLine);
    // waypoint beacons
    course.wps.forEach(w=>{
      const b = new THREE.Sprite(new THREE.SpriteMaterial({ map: radialSprite('rgba(150,255,205,0.95)','rgba(70,220,150,0.25)'), transparent:true, depthWrite:false, blending:THREE.AdditiveBlending }));
      b.position.copy(w.pos); b.position.y += 1.5; b.scale.set(3,3,3); oScene.add(b);
    });
  }

  function buildPanels(spot) {
    const rnd = mulberry(spot.seed+555);
    const wps = course.wps;
    for (let i=0;i<wps.length;i++){
      const sc = CAP_SCENES[i % CAP_SCENES.length];
      const cnv = document.createElement('canvas'); cnv.width=320; cnv.height=200;
      sc.drawer(cnv.getContext('2d'), spot, rnd);
      const tex = new THREE.CanvasTexture(cnv);

      const photo = new THREE.Mesh(new THREE.PlaneGeometry(9, 5.6), new THREE.MeshBasicMaterial({ map:tex, toneMapped:false }));
      const frame = new THREE.Mesh(new THREE.PlaneGeometry(9.7, 6.3), new THREE.MeshBasicMaterial({ color:0x0a2233 }));
      frame.position.z = -0.05;
      const glowEdge = new THREE.Mesh(new THREE.PlaneGeometry(10.1, 6.7), new THREE.MeshBasicMaterial({ color:0x4fd1e0, transparent:true, opacity:0.25, blending:THREE.AdditiveBlending, depthWrite:false }));
      glowEdge.position.z = -0.1;

      const grp = new THREE.Group();
      grp.add(glowEdge); grp.add(frame); grp.add(photo);

      // place beside the path at this waypoint, angled toward the route
      const wp = wps[i];
      const tan = course.curve.getTangentAt(wp.t);
      const side = new THREE.Vector3(-tan.z, 0, tan.x).normalize();
      const off = (i % 2 ? 1 : -1);
      grp.position.copy(wp.pos).addScaledVector(side, 12 * off);
      grp.position.y += 2 + (i % 2) * 2;
      grp.lookAt(wp.pos.x, grp.position.y, wp.pos.z);
      grp.userData = { bob: rnd()*Math.PI*2, baseY: grp.position.y, scene: sc, spot, hit: photo, wp: i };
      photo.userData.panel = grp;
      panels.push(grp);
      oScene.add(grp);
    }
  }

  // ---- course UI helpers ----
  function buildCourseTicks(){
    const track = $('#course-track'); if (!track) return;
    track.querySelectorAll('.ct-tick').forEach(n=>n.remove());
    course.wps.forEach((w,i)=>{
      const tick = document.createElement('button');
      tick.className = 'ct-tick'; tick.style.left = (w.t*100)+'%';
      tick.dataset.i = i;
      tick.title = 'WP ' + pad2(i+1) + ' · ' + w.title;
      tick.innerHTML = `<span class="ct-tip">${pad2(i+1)} ${w.title}</span>`;
      tick.addEventListener('click', (e)=>{ e.stopPropagation(); seekCourseTo(w.t); });
      track.appendChild(tick);
    });
  }
  // glide the on-rails camera straight to a course position (pinpoint jump)
  function seekCourseTo(t){
    if (state !== 'ocean') return;
    course.seekTo = clamp(t, 0, 1);
    keys.fwd = keys.back = false;
    hideFinish(); course.finished = false;
  }
  function updateCourseUI(){
    const fill = $('#ct-fill'), posEl = $('#ct-pos');
    if (fill) fill.style.width = (course.t*100)+'%';
    if (posEl) posEl.style.left = (course.t*100)+'%';
    const track = $('#course-track');
    if (track) track.querySelectorAll('.ct-tick').forEach(n=>{
      n.classList.toggle('done', course.t >= course.wps[n.dataset.i].t - 0.02);
      n.classList.toggle('active', +n.dataset.i === course.activeWp);
    });
  }
  function showWaypoint(w, i){
    const el = $('#course-wp'); if (!el) return;
    el.querySelector('.cw-idx').textContent = 'WP ' + pad2(i+1) + ' / ' + pad2(course.wps.length);
    el.querySelector('.cw-title').innerHTML = w.title + ' <span>' + w.en + '</span>';
    el.querySelector('.cw-text').textContent = w.text;
    el.classList.add('show');
  }
  function hideWaypoint(){ const el = $('#course-wp'); if (el) el.classList.remove('show'); }

  // ============================================================
  // Footage "photo" drawers (procedural stylised captures)
  // ============================================================
  function bg(ctx, top, bot) {
    const g = ctx.createLinearGradient(0,0,0,200);
    g.addColorStop(0, top); g.addColorStop(1, bot);
    ctx.fillStyle = g; ctx.fillRect(0,0,320,200);
  }
  function rays(ctx){
    ctx.save(); ctx.globalAlpha=0.12; ctx.fillStyle='#dffaff';
    for(let i=0;i<5;i++){ ctx.beginPath(); const x=30+i*60; ctx.moveTo(x,0); ctx.lineTo(x+18,0); ctx.lineTo(x+60,200); ctx.lineTo(x+30,200); ctx.closePath(); ctx.fill(); }
    ctx.restore();
  }
  function drawTurtle(ctx,s){ bg(ctx,'#1a86b8','#053a5c'); rays(ctx);
    ctx.fillStyle='#3c5a2a'; ctx.beginPath(); ctx.ellipse(170,110,52,40,0.2,0,7); ctx.fill();
    ctx.fillStyle='#4d7038'; ctx.beginPath(); ctx.ellipse(160,105,40,30,0.2,0,7); ctx.fill();
    ctx.fillStyle='#3c5a2a'; ctx.beginPath(); ctx.ellipse(222,96,15,11,0,0,7); ctx.fill(); // head
    ctx.beginPath(); ctx.ellipse(140,145,20,10,0.6,0,7); ctx.fill();
    ctx.beginPath(); ctx.ellipse(200,150,22,10,-0.5,0,7); ctx.fill();
    caption(ctx,'GREEN SEA TURTLE'); }
  function drawSchool(ctx,s,rnd){ bg(ctx,'#0f7fb0','#042c48'); rays(ctx);
    rnd=rnd||mulberry(9); ctx.fillStyle='#cfe9f5';
    for(let i=0;i<120;i++){ const x=rnd()*320,y=40+rnd()*130,r=2+rnd()*2.2; ctx.save(); ctx.translate(x,y); ctx.rotate(-0.3); ctx.beginPath(); ctx.ellipse(0,0,r*2,r,0,0,7); ctx.fill(); ctx.restore(); }
    caption(ctx,'SCHOOLING FUSILIERS'); }
  function drawShark(ctx){ bg(ctx,'#0c6f9e','#03243c');
    ctx.fillStyle='rgba(10,30,45,0.85)'; ctx.beginPath();
    ctx.moveTo(60,110); ctx.quadraticCurveTo(160,80,250,105); ctx.lineTo(300,88);
    ctx.lineTo(268,112); ctx.quadraticCurveTo(160,135,60,118); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.moveTo(150,92); ctx.lineTo(168,60); ctx.lineTo(182,95); ctx.closePath(); ctx.fill(); // dorsal
    caption(ctx,'REEF SHARK'); }
  function drawCoral(ctx,s){ bg(ctx,'#159bc4','#064a68'); rays(ctx);
    const cols=['#ff6f7d','#ffd27f','#7fd6ff','#ff9ad2','#a0ffb0'];
    for(let i=0;i<10;i++){ ctx.fillStyle=cols[i%cols.length]; const x=20+i*30, y=200; ctx.beginPath();
      for(let k=0;k<3;k++){ ctx.ellipse(x+k*6-6, y-30-k*10, 8, 22, 0,0,7);} ctx.fill(); }
    caption(ctx,'SOFT CORAL GARDEN'); }
  function drawManta(ctx){ bg(ctx,'#0b6fa2','#03233a'); rays(ctx);
    ctx.fillStyle='rgba(15,35,52,0.9)'; ctx.beginPath();
    ctx.moveTo(160,90); ctx.quadraticCurveTo(80,70,50,120); ctx.quadraticCurveTo(120,110,160,120);
    ctx.quadraticCurveTo(200,110,270,120); ctx.quadraticCurveTo(240,70,160,90); ctx.closePath(); ctx.fill();
    ctx.fillStyle='#eef8ff'; ctx.beginPath(); ctx.ellipse(160,108,12,8,0,0,7); ctx.fill();
    caption(ctx,'MANTA RAY'); }
  function drawDiver(ctx){ bg(ctx,'#1287bb','#052f4d'); rays(ctx);
    ctx.strokeStyle='#0c1e2b'; ctx.fillStyle='#0c1e2b'; ctx.lineWidth=8; ctx.lineCap='round';
    ctx.beginPath(); ctx.arc(170,90,12,0,7); ctx.fill();                       // head
    ctx.beginPath(); ctx.moveTo(170,102); ctx.lineTo(150,140); ctx.stroke();    // body
    ctx.beginPath(); ctx.moveTo(160,118); ctx.lineTo(130,110); ctx.moveTo(160,118); ctx.lineTo(195,112); ctx.stroke(); // arms
    ctx.beginPath(); ctx.moveTo(150,140); ctx.lineTo(128,170); ctx.moveTo(150,140); ctx.lineTo(165,172); ctx.stroke(); // legs
    ctx.fillStyle='rgba(220,245,255,0.5)'; for(let i=0;i<8;i++){ ctx.beginPath(); ctx.arc(182+i*3,80-i*8,2+i*0.4,0,7); ctx.fill(); }
    caption(ctx,'DIVER · THIRD-PERSON'); }
  function caption(ctx, t){
    ctx.fillStyle='rgba(0,0,0,0.35)'; ctx.fillRect(0,176,320,24);
    ctx.fillStyle='#bff0ff'; ctx.font='bold 11px monospace'; ctx.fillText('● REC  '+t, 10, 192);
  }

  // ============================================================
  // Interaction
  // ============================================================
  function bindEvents() {
    const el = $('#scene');
    el.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    el.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('resize', onResize);
    $('#surface-btn').addEventListener('click', surface);
    // click anywhere on the course track to seek to that position
    const track = $('#course-track');
    if (track) track.addEventListener('click', (e)=>{
      if (e.target.closest('.ct-tick')) return;         // ticks handle themselves
      const r = track.getBoundingClientRect();
      seekCourseTo((e.clientX - r.left) / r.width);
    });
    // hero CTA — clicking it dives (whole screen also dives via #scene)
    const cta = document.querySelector('#intro-ui .cta');
    if (cta) cta.addEventListener('click', (e)=>{ e.stopPropagation(); startIntroDive(); });
    // finish scene
    $('#finish-btn').addEventListener('click', onFinishContinue);
    $('#modal-close').addEventListener('click', closeFootage);
    $('#modal').addEventListener('click', (e)=>{ if(e.target.id==='modal') closeFootage(); });
    // spot detail panel
    $('#spot-close').addEventListener('click', closeSpotDetail);
    $('#spot-modal').addEventListener('click', (e)=>{ if(e.target.id==='spot-modal') closeSpotDetail(); });
    $('#spot-dive').addEventListener('click', ()=>{ const s = spotModalSpot; closeSpotDetail(); if (s) startDive(s); });
    // course keyboard drive (forward / back along the guided path)
    window.addEventListener('keydown', onCourseKey);
    window.addEventListener('keyup', onCourseKey);
    window.addEventListener('blur', ()=>{ keys.fwd = keys.back = false; });
    // on-screen course buttons (mobile)
    const holdBtn = (id, which) => {
      const b = $(id); if (!b) return;
      const set = (v) => (e) => { if (state!=='ocean') return; keys[which]=v; e.preventDefault(); };
      b.addEventListener('pointerdown', set(true));
      b.addEventListener('pointerup', set(false));
      b.addEventListener('pointerleave', set(false));
    };
    holdBtn('#course-fwd', 'fwd');
    holdBtn('#course-back', 'back');
  }

  function onCourseKey(e){
    if (state!=='ocean') return;
    const down = e.type === 'keydown';
    const k = e.key;
    if (k==='ArrowUp' || k==='w' || k==='W'){ keys.fwd = down; e.preventDefault(); }
    else if (k==='ArrowDown' || k==='s' || k==='S'){ keys.back = down; e.preventDefault(); }
  }

  function setPointer(e){
    pointer.x = (e.clientX/window.innerWidth)*2 - 1;
    pointer.y = -(e.clientY/window.innerHeight)*2 + 1;
  }

  function onDown(e){
    if (state==='globe' || state==='ocean' || state==='intro'){
      dragging=true; movedDist=0; lastPX=e.clientX; lastPY=e.clientY;
    }
  }
  function onMove(e){
    mouseRaw.x = e.clientX; mouseRaw.y = e.clientY;
    setPointer(e);
    if (dragging){
      const dx=e.clientX-lastPX, dy=e.clientY-lastPY;
      lastPX=e.clientX; lastPY=e.clientY; movedDist+=Math.abs(dx)+Math.abs(dy);
      if (state==='globe'){
        rotateGlobe(dx*0.005, dy*0.005);
        dragVel.x=dx*0.005; dragVel.y=dy*0.005;
      } else if (state==='ocean'){
        // free orbit look — yaw 360°, pitch limited to ±65°
        camRig.targetYaw  -= dx*0.004;
        camRig.targetPitch = clamp(camRig.targetPitch - dy*0.004, -1.134, 1.134);
      }
      // intro: no rotation — a click (small move) dives in
    }
  }
  function onUp(e){
    if (dragging && state==='globe' && movedDist < 6) clickGlobe();
    else if (dragging && state==='ocean' && movedDist < 6) clickOcean();
    else if (dragging && state==='intro' && movedDist < 8) startIntroDive(e.clientX, e.clientY);
    dragging=false;
  }
  function onWheel(e){
    if (state==='globe'){ e.preventDefault();
      gCam.position.z = clamp(gCam.position.z + e.deltaY*0.0015, 1.6, 6);
    }
  }

  function rotateGlobe(dx, dy){
    const qy = new THREE.Quaternion().setFromAxisAngle(WORLD_Y, dx);
    const qx = new THREE.Quaternion().setFromAxisAngle(WORLD_X, dy);
    globeGroup.quaternion.premultiply(qy).premultiply(qx);
  }

  function updateHover(){
    raycaster.setFromCamera(pointer, gCam);
    const hit = raycaster.intersectObjects(markerMeshes, false)[0];
    const cls = $('#scene').classList;
    if (hit){
      const spot = hit.object.userData.spot;
      hoveredMarker = hit.object;
      showTooltip(spot);
      cls.remove('grab'); cls.add('pointer');
    } else {
      hoveredMarker = null; hideTooltip();
      if(!dragging){ cls.remove('pointer'); cls.add('grab'); }
    }
  }

  let tipEl;
  function showTooltip(spot){
    if(!tipEl){ tipEl=document.createElement('div'); tipEl.id='tooltip'; document.getElementById('app').appendChild(tipEl); }
    // rebuild content only when the hovered spot changes (avoids image reload flicker)
    if (tipEl._spot !== spot.id){
      tipEl._spot = spot.id;
      const n = pad2(DIVE_SPOTS.indexOf(spot) + 1);
      tipEl.innerHTML =
        `<div class="tt-img"><img src="${spot._img}" alt="" ` +
          `onload="this.parentNode.classList.add('ok')" ` +
          `onerror="this.parentNode.classList.add('err')"><span class="tt-idx">${n}</span></div>` +
        `<div class="tt-inner">` +
          `<div class="tt-eyebrow">${spot.nameEn}</div>` +
          `<div class="tt-name">${spot.name}</div>` +
          `<div class="tt-row"><span class="tt-country">${spot.country}</span><span class="tt-coord">${fmtCoord(spot.lat, spot.lon)}</span></div>` +
          `<div class="tt-diff"><span class="tt-diff-lab">난이도</span><span class="tt-stars">${starStr(spot.difficulty)}</span><span class="tt-diff-n">${spot.difficulty}.0</span><span class="tt-rank">RANK ${spot.rank}</span></div>` +
          `<div class="tt-go">클릭하여 강하 ↓</div>` +
        `</div>`;
    }
    const v = latLonToVec3(spot.lat, spot.lon, 1.05).applyQuaternion(globeGroup.quaternion).project(gCam);
    tipEl.style.left = ((v.x*0.5+0.5)*window.innerWidth)+'px';
    tipEl.style.top = ((-v.y*0.5+0.5)*window.innerHeight)+'px';
    tipEl.classList.add('show');
  }
  function hideTooltip(){ if(tipEl) tipEl.classList.remove('show'); }

  function clickGlobe(){
    // a spot click opens its course-preview panel first (dive happens from there)
    if (magnetSpot){ openSpotDetail(magnetSpot); return; }
    raycaster.setFromCamera(pointer, gCam);
    // 1) marker hit
    const mk = raycaster.intersectObjects(markerMeshes, false)[0];
    if (mk){ openSpotDetail(mk.object.userData.spot); return; }
    // 2) ocean surface hit → nearest spot
    const hit = raycaster.intersectObject(earthMesh, false)[0];
    if (hit && hit.uv && isOcean(hit.uv.x, hit.uv.y)){
      const local = hit.point.clone().applyQuaternion(globeGroup.quaternion.clone().invert());
      let best=null, bd=1e9;
      DIVE_SPOTS.forEach(s=>{
        const v = latLonToVec3(s.lat,s.lon,1);
        const d = v.distanceTo(local);
        if(d<bd){ bd=d; best=s; }
      });
      if (best) openSpotDetail(best);
    }
  }

  // ============================================================
  // Spot detail — course preview + dossier (opens before diving)
  // ============================================================
  let spotModalSpot = null;

  function openSpotDetail(spot){
    spotModalSpot = spot;
    hideTooltip();
    if (cursorEl) cursorEl.classList.remove('show');
    magnetSpot = null;
    drawCourseMap($('#spot-canvas'), spot);
    // redraw once the web font is ready (canvas can't wait on CSS font-loading)
    if (document.fonts && !document.fonts.check("600 14px 'Pretendard Variable'")){
      document.fonts.ready.then(()=>{ if (spotModalSpot === spot) drawCourseMap($('#spot-canvas'), spot); });
    }

    $('#spot-rank').querySelector('.sr-val').textContent = spot.rank;
    $('#spot-rank-chip').textContent = 'RANK ' + spot.rank;
    $('#spot-en').textContent = spot.nameEn;
    $('#spot-name').textContent = spot.name;
    $('#spot-country').textContent = spot.country + ' · ' + fmtCoord(spot.lat, spot.lon);
    $('#spot-stars').textContent = starStr(spot.difficulty);
    $('#spot-diff-n').textContent = spot.difficulty + '.0';
    $('#spot-tag').textContent = spot.tagline;

    const la = Math.abs(spot.lat).toFixed(2) + '° ' + (spot.lat >= 0 ? 'N' : 'S');
    const lo = Math.abs(spot.lon).toFixed(2) + '° ' + (spot.lon >= 0 ? 'E' : 'W');
    const stats = [
      ['위도', la],
      ['경도', lo],
      ['최대 수심', spot.depth + '<small>m</small>'],
      ['수온', spot.temp + '<small>°C</small>'],
      ['시야', spot.viz + '<small>m</small>'],
      ['조류', spot.current],
      ['다이빙 사고', spot.accidents + '<small>건</small>', spot.accidents >= 15],
      ['베스트 시즌', spot.season]
    ];
    $('#spot-stats').innerHTML = stats.map(s =>
      `<div class="spot-stat"><div class="ss-lab">${s[0]}</div><div class="ss-val${s[2] ? ' warn' : ''}">${s[1]}</div></div>`
    ).join('');

    $('#spot-species').innerHTML =
      `<span class="chip-lab">대표 생물</span>` +
      spot.species.map(s => `<span class="chip">${s}</span>`).join('');

    $('#spot-modal').classList.add('show');
  }

  function closeSpotDetail(){
    $('#spot-modal').classList.remove('show'); spotModalSpot = null;
    if (state === 'globe' && cursorEl) cursorEl.classList.add('show');
  }

  // Holographic 3D-scan course map — perspective wireframe seabed with a
  // safe route (green), hazard ridges (red) and feature callouts.
  const PFONT = "'Pretendard Variable', -apple-system, 'Apple SD Gothic Neo', sans-serif";

  function drawCourseMap(cnv, spot){
    const ctx = cnv.getContext('2d');
    const W = cnv.width, H = cnv.height;
    const P = spot.palette;
    const noise = new SimplexNoise(spot.seed * 3 + 7);
    const rnd = mulberry(spot.seed * 13 + 3);

    // ---- per-spot parameters (make every map look distinct) ----
    const rgb = (hex) => [(hex>>16)&255, (hex>>8)&255, hex&255];
    const mix = (a,b,t) => [Math.round(a[0]+(b[0]-a[0])*t), Math.round(a[1]+(b[1]-a[1])*t), Math.round(a[2]+(b[2]-a[2])*t)];
    const deep = rgb(P.deep), water = rgb(P.water);
    const gc = mix(water, [150,225,250], 0.5);                 // grid line colour (from palette)
    const bgTop = mix(deep, [255,255,255], 0.16), bgBot = mix(deep, [0,0,0], 0.55);
    const cols = 28 + Math.floor(rnd()*8), rows = 16 + Math.floor(rnd()*6);
    const nf  = 0.11 + rnd()*0.12, nfz = 0.15 + rnd()*0.14;    // terrain frequency
    const amp = (spot.type==='wall' ? 0.16 : spot.type==='volcanic' ? 0.14 : 0.10) * (0.75 + spot.difficulty*0.09);
    const wallDir = rnd() > 0.5 ? 1 : -1;
    const hazTh = 0.52 - spot.difficulty*0.035;                // harder → more red ridges
    const rAmp = 0.12 + rnd()*0.24, rFreq = 0.32 + rnd()*0.55, rPhase = rnd()*6.283, rDrift = (rnd()-0.5)*0.5;
    const horizon = H * (0.26 + rnd()*0.1), cx = W/2;
    const nearHalf = W*0.66, farHalf = W*0.08;

    // ---- backdrop ----
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, `rgb(${bgTop.join(',')})`);
    bg.addColorStop(0.5, `rgb(${mix(deep,[0,0,0],0.2).join(',')})`);
    bg.addColorStop(1, `rgb(${bgBot.join(',')})`);
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    // light shafts (varied count/position)
    ctx.save(); ctx.globalCompositeOperation = 'screen';
    const shafts = 3 + Math.floor(rnd()*3);
    for (let k=0;k<shafts;k++){
      const x = W*(0.1 + rnd()*0.8);
      const g = ctx.createLinearGradient(x, 0, x+60, H);
      g.addColorStop(0,'rgba(150,215,240,0.13)'); g.addColorStop(1,'rgba(150,215,240,0)');
      ctx.fillStyle=g; ctx.beginPath(); ctx.moveTo(x-30,0); ctx.lineTo(x+40,0); ctx.lineTo(x+120,H); ctx.lineTo(x+10,H); ctx.closePath(); ctx.fill();
    }
    ctx.restore();

    const project = (i, j) => {
      const wx = i/cols - 0.5, wz = j/rows;
      const py = horizon + (1 - wz) * (H - horizon);
      const half = nearHalf + (farHalf - nearHalf) * wz;
      const px = cx + wx * 2 * half;
      let h = noise.fbm(i*nf + 12, j*nfz + 5, 0, 4, 2.1, 0.5);
      if (spot.type === 'wall') h += Math.tanh((i/cols - 0.5) * 3) * 0.5 * wallDir;   // drop-off
      const yoff = h * (H * amp) * (1 - wz * 0.45);
      return { x: px, y: py - yoff, h, wz };
    };
    const seg = (a, b) => {
      const hh = (a.h + b.h) * 0.5;
      const fade = 0.85 - a.wz * 0.6;
      if (hh > hazTh) ctx.strokeStyle = `rgba(255,92,80,${(0.5*fade).toFixed(3)})`;             // hazard ridge
      else ctx.strokeStyle = `rgba(${gc[0]},${gc[1]},${gc[2]},${(0.5*fade).toFixed(3)})`;        // seabed grid
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    };
    ctx.save(); ctx.globalCompositeOperation = 'screen';
    for (let j=0;j<=rows;j++) for (let i=0;i<=cols;i++){
      const p = project(i, j);
      if (i < cols) seg(p, project(i+1, j));
      if (j < rows) seg(p, project(i, j+1));
    }
    // safe route — a glowing green path (shape varies per spot)
    ctx.lineCap = 'round';
    const route = [];
    for (let j=0;j<=rows;j++){
      const iR = cols * (0.5 + rAmp*Math.sin(j*rFreq + rPhase) + rDrift*(j/rows));
      route.push(project(clamp(iR,1,cols-1), j));
    }
    for (let pass=0; pass<2; pass++){
      ctx.beginPath();
      route.forEach((p,k)=> k? ctx.lineTo(p.x,p.y): ctx.moveTo(p.x,p.y));
      ctx.strokeStyle = pass ? 'rgba(150,255,205,0.95)' : 'rgba(70,255,170,0.35)';
      ctx.lineWidth = pass ? 2 : 7; ctx.stroke();
    }
    ctx.restore();

    // feature callouts (chosen by spot type, positioned per spot)
    const pool = [
      { t:'가파른 급강하', e:'STEEP DROP-OFF', types:['wall'] },
      { t:'강조류 구역',   e:'STRONG CURRENT', cur:true },
      { t:'암초 통로',     e:'ROCK PASSAGE', types:['volcanic','wall'] },
      { t:'좁은 협곡',     e:'NARROW CANYON', types:['wall','volcanic'] },
      { t:'산호 서식지',   e:'CORAL HABITAT', types:['reef'] },
      { t:'심해 평원',     e:'ABYSSAL PLAIN', types:['volcanic','reef'] },
      { t:'안전 루트',     e:'SAFE ROUTE', always:true }
    ];
    const anchors = [ [0.15,0.28], [0.72,0.24], [0.75,0.54], [0.14,0.62] ];
    const picks = [];
    pool.forEach(f => {
      if (picks.length >= 4) return;
      const ok = f.always || (f.cur && (spot.current==='강'||spot.current==='매우 강')) ||
                 (f.types && f.types.indexOf(spot.type) >= 0);
      if (ok) picks.push(f);
    });
    for (let i=0;i<pool.length && picks.length<4;i++){ if (picks.indexOf(pool[i])<0) picks.push(pool[i]); }
    picks.slice(0,4).forEach((f, k) => {
      const a = anchors[k]; const bx = a[0]*W, by = a[1]*H;
      const target = project(3 + Math.floor(rnd()*(cols-6)), 5 + Math.floor(rnd()*(rows-6)));
      ctx.strokeStyle = 'rgba(190,230,245,0.5)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(target.x, target.y); ctx.stroke();
      ctx.beginPath(); ctx.arc(target.x, target.y, 3, 0, 7); ctx.fillStyle='rgba(190,230,245,0.8)'; ctx.fill();
      // label plate
      const w = 172, h = 42; const lx = bx - (a[0] > 0.5 ? w : 0), ly = by - h/2;
      ctx.fillStyle = 'rgba(8,26,38,0.66)'; ctx.strokeStyle = 'rgba(150,214,230,0.4)';
      roundRect(ctx, lx, ly, w, h, 6); ctx.fill(); ctx.stroke();
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = '#eaf6fb'; ctx.font = '600 15px ' + PFONT;
      ctx.fillText(f.t, lx + 13, ly + 19);
      ctx.fillStyle = 'rgba(150,220,240,0.7)'; ctx.font = '500 10px ' + PFONT;
      ctx.fillText(f.e, lx + 13, ly + 33);
    });
  }

  // ============================================================
  // INTRO → GLOBE transition + magnetic cursor
  // ============================================================
  function enterGlobe(){
    state='globe';
    $('#globe-ui').classList.remove('fade');
    cursorEl.classList.add('show');
    $('#scene').className='nocursor';
    gCam.position.z = 3.25;
    dragVel.x = 0.0008; dragVel.y = 0;
  }

  // 강하 — GSAP-driven cinematic plunge from the hero video into the globe.
  // The footage accelerates (scale + blur), darkens, then reveals the globe
  // which pulls back to its framing. 60fps, ease-in-out.
  function startIntroDive(){
    if (state!=='intro') return;
    state='intro-dive';
    $('#intro-ui').classList.add('fade');
    $('#scene').className='';
    gCam.position.z = 1.5;               // globe starts zoomed in, then pulls back
    dragVel.x = 0.0006; dragVel.y = 0;

    const tl = gsap.timeline({ defaults: { ease: 'power2.inOut' } });
    tl.to('#hero-video', { scale: 1.45, filter: 'blur(9px)', duration: 1.5, ease: 'power2.in' }, 0);
    tl.to('#hero-overlay', { opacity: 1, duration: 0.9, ease: 'power2.in' }, 0.15);
    tl.to(gCam.position, { z: 3.25, duration: 1.5, ease: 'power2.out' }, 0.55);
    tl.to('#intro-bg', { opacity: 0, duration: 0.85, ease: 'power2.inOut' }, 0.85);
    tl.add(() => { if (heroBg) heroBg.style.display = 'none'; enterGlobe(); }, '>-0.05');
  }

  // Pull the (virtual) cursor toward nearby dive points like a magnet.
  function updateMagnet(){
    const cx = mouseRaw.x, cy = mouseRaw.y;
    if (cx < 0) return;
    let best=null, bestPx=null, bestD=1e9;
    const W = window.innerWidth, H = window.innerHeight;
    for (const m of markerMeshes){
      const wp = m.position.clone().applyQuaternion(globeGroup.quaternion);
      if (wp.z < 0.12) { m.userData.magTarget = 1.0; continue; }  // back of globe
      const v = wp.clone().project(gCam);
      const sx = (v.x*0.5+0.5)*W, sy = (-v.y*0.5+0.5)*H;
      const d = Math.hypot(sx-cx, sy-cy);
      m.userData._sx = sx; m.userData._sy = sy;
      m.userData.magTarget = 1.0;
      if (d < bestD){ bestD = d; best = m; bestPx = { x:sx, y:sy }; }
    }
    const RANGE = 120;
    let curX = cx, curY = cy, lock = false;
    if (best && bestD < RANGE){
      const t = 1 - bestD/RANGE;
      const pull = Math.pow(t, 1.5);
      curX = lerp(cx, bestPx.x, pull);
      curY = lerp(cy, bestPx.y, pull);
      lock = pull > 0.45;
      best.userData.magTarget = lock ? 2.1 : 1.4;
      if (lock){ magnetSpot = best.userData.spot; showTooltip(magnetSpot); }
      else { magnetSpot = null; hideTooltip(); }
    } else {
      magnetSpot = null; hideTooltip();
    }
    cursorEl.style.left = curX+'px';
    cursorEl.style.top  = curY+'px';
    cursorEl.classList.toggle('lock', lock);
  }

  // ============================================================
  // DIVE transition
  // ============================================================
  function startDive(spot){
    if (state!=='globe') return;
    state='diving'; hideTooltip();
    magnetSpot=null;
    $('#globe-ui').classList.add('fade');
    cursorEl.classList.remove('show');
    $('#scene').className='';   // reset cursor

    // align the spot to face the camera (front), then zoom
    const vLocal = latLonToVec3(spot.lat, spot.lon, 1).normalize();
    trans.fromQ = globeGroup.quaternion.clone();
    trans.alignQ = new THREE.Quaternion().setFromUnitVectors(vLocal, new THREE.Vector3(0,0,1));
    trans.active=true; trans.t=0; trans.dur=2.6; trans.kind='dive'; trans.spot=spot;
    trans.zoomFrom = gCam.position.z;

    // prep the underwater region during the splash
    buildRegion(spot);
    $('#splash').style.opacity = 1;
  }

  function updateDive(dt){
    trans.t += dt;
    const p = clamp(trans.t/trans.dur, 0, 1);

    // Phase A (0–0.45): spin to front + zoom in on globe
    const pa = clamp(p/0.45, 0, 1);
    globeGroup.quaternion.copy(trans.fromQ).slerp(trans.alignQ, easeInOut(pa));
    gCam.position.z = lerp(trans.zoomFrom, 1.28, easeInOut(pa));
    dragVel.x = dragVel.y = 0;

    // Splash overlay across the whole transition
    drawSplash(p);

    // Phase B: at p≈0.45 hand over to the ocean scene (hidden behind splash)
    if (p >= 0.46 && state==='diving'){
      state='ocean-descend';
      $('#ocean-ui').classList.add('show');
      $('#vignette').classList.add('show');
    }

    // Phase C (0.5–1): descend the underwater camera
    if (state==='ocean-descend'){
      const pc = clamp((p-0.46)/0.54, 0, 1);
      const e = easeOut(pc);
      oCam.position.y = lerp(34, 9, e);
      oCam.position.z = lerp(46, 20, e);
      oCam.lookAt(0, lerp(2, 7, e), 0);
      oScene.fog.density = lerp(0.05, 0.016, e);
    }

    if (p >= 1){
      trans.active=false;
      state='ocean';
      $('#splash').style.opacity = 0;
      camRig.yaw = camRig.targetYaw = 0;
      camRig.pitch = camRig.targetPitch = -0.05;
      $('#scene').classList.add('grab');
    }
  }

  // splash canvas — the "falling into water" moment
  function drawSplash(p){
    const w = splashCanvas.width, h = splashCanvas.height;
    splashCtx.clearRect(0,0,w,h);
    const cx=w/2, cy=h/2;

    if (p < 0.5){
      // approach shimmer + bright breach flash near p~0.45
      const flash = clamp((p-0.32)/0.14, 0, 1);
      const blue = clamp(p/0.5, 0, 1);
      // deepening blue veil
      const g = splashCtx.createRadialGradient(cx,cy,0,cx,cy,Math.max(w,h)*0.7);
      g.addColorStop(0, `rgba(120,210,240,${0.15+blue*0.4})`);
      g.addColorStop(1, `rgba(6,40,70,${0.2+blue*0.55})`);
      splashCtx.fillStyle=g; splashCtx.fillRect(0,0,w,h);
      // white breach
      if (flash>0){
        splashCtx.fillStyle=`rgba(255,255,255,${flash*0.9})`;
        splashCtx.fillRect(0,0,w,h);
      }
    } else {
      // underwater: blue veil fades out to reveal the 3D scene, bubbles rise
      const rev = clamp((p-0.5)/0.5, 0, 1);
      splashCtx.fillStyle=`rgba(8,45,75,${(1-rev)*0.9})`;
      splashCtx.fillRect(0,0,w,h);
      // expanding ripple rings
      const rr = easeOut(clamp((p-0.45)/0.4,0,1));
      splashCtx.strokeStyle=`rgba(220,245,255,${(1-rr)*0.5})`;
      for(let i=0;i<3;i++){ splashCtx.lineWidth=3; splashCtx.beginPath();
        splashCtx.arc(cx,cy, rr*(300+i*160)+i*30, 0, 7); splashCtx.stroke(); }
      // rising bubbles
      splashCtx.fillStyle=`rgba(230,248,255,${(1-rev)*0.8})`;
      const bseed = mulberry(42);
      for(let i=0;i<40;i++){
        const bx = bseed()*w;
        const by = h - ((p-0.5)*2*h*(0.4+bseed())) % (h*1.4);
        const br = 2+bseed()*6;
        splashCtx.beginPath(); splashCtx.arc(bx, by, br, 0, 7); splashCtx.fill();
      }
    }
  }

  function clickOcean(){
    raycaster.setFromCamera(pointer, oCam);
    const hits = raycaster.intersectObjects(panels.map(p=>p.userData.hit), false);
    if (hits[0]){ openFootage(hits[0].object.userData.panel.userData); }
  }

  function openFootage(ud){
    const sc = ud.scene, spot = ud.spot;
    const cnv = $('#m-media'), vid = $('#m-video');
    if (sc.video){
      // ---- video mode ----
      cnv.style.display = 'none';
      vid.style.display = 'block';
      if (vid.getAttribute('src') !== sc.video){ vid.src = sc.video; }
      vid.currentTime = 0; vid.play().catch(()=>{});
    } else {
      // ---- canvas mode (procedural capture) ----
      vid.pause(); vid.style.display = 'none';
      cnv.style.display = 'block';
      const ctx = cnv.getContext('2d');
      ctx.save(); ctx.scale(cnv.width/320, cnv.height/200);
      sc.drawer(ctx, spot, mulberry(spot.seed+9));
      ctx.restore();
    }
    $('#m-title').textContent = sc.title;
    $('#m-meta').textContent = `${spot.name} · ${spot.country} · 수심 ${(6+Math.random()*spot.depth).toFixed(0)}m`;
    $('#m-desc').textContent = sc.desc;
    $('#modal').classList.add('show');
  }
  function closeFootage(){
    $('#modal').classList.remove('show');
    const vid = $('#m-video'); if (vid){ vid.pause(); }
  }

  // ---- Finish scene ----
  function showFinish(){
    const f = $('#finish'); if (!f) return;
    f.classList.add('show');
    gsap.fromTo('.finish-inner', { y: 22, opacity: 0 }, { y: 0, opacity: 1, duration: 0.7, ease: 'power2.out', delay: 0.1 });
  }
  function hideFinish(){ const f = $('#finish'); if (f) f.classList.remove('show'); }
  function onFinishContinue(){
    hideFinish();
    surface();          // rise to the surface → back to the globe
  }

  function surface(){
    if (state!=='ocean') return;
    state='surfacing';
    $('#ocean-ui').classList.remove('show');
    $('#vignette').classList.remove('show');
    arTargets.forEach(a=>a.el.classList.remove('show'));
    trans.active=true; trans.t=0; trans.dur=1.4; trans.kind='surface';
    $('#splash').style.opacity=1;
  }

  function updateSurface(dt){
    trans.t += dt;
    const p = clamp(trans.t/trans.dur,0,1);
    // ocean camera rises
    oCam.position.y = lerp(9, 40, easeInOut(p));
    oCam.position.z = lerp(20, 50, easeInOut(p));
    oCam.lookAt(0, 4, 0);
    // splash reversed (blue → clear)
    splashCtx.clearRect(0,0,splashCanvas.width,splashCanvas.height);
    splashCtx.fillStyle=`rgba(8,45,75,${p<0.5? p*1.6 : (1-p)*1.6})`;
    splashCtx.fillRect(0,0,splashCanvas.width,splashCanvas.height);
    if (p>=0.5 && state==='surfacing'){ /* swap back to globe visuals */ }
    if (p>=1){
      trans.active=false;
      $('#splash').style.opacity=0;
      enterGlobe();
    }
  }

  // ============================================================
  // Resize
  // ============================================================
  function onResize(){
    renderer.setSize(window.innerWidth, window.innerHeight);
    gCam.aspect = window.innerWidth/window.innerHeight; gCam.updateProjectionMatrix();
    if (oCam){ oCam.aspect = gCam.aspect; oCam.updateProjectionMatrix(); }
    sizeSplash();
    sizeIntroCanvas();
  }
  function sizeIntroCanvas(){
    if (!introCanvas) return;
    introDpr = Math.min(window.devicePixelRatio || 1, 2);
    introCanvas.width  = Math.floor(window.innerWidth  * introDpr);
    introCanvas.height = Math.floor(window.innerHeight * introDpr);
    introCanvas.style.width  = window.innerWidth + 'px';
    introCanvas.style.height = window.innerHeight + 'px';
  }
  function sizeSplash(){
    splashCanvas.width = window.innerWidth; splashCanvas.height = window.innerHeight;
  }

  // ============================================================
  // Main loop
  // ============================================================
  function animate(){
    requestAnimationFrame(animate);
    const dt = Math.min(clock.getDelta(), 0.05);
    const t = clock.elapsedTime;
    _t = t;

    // --- intro visuals (2D aerial sea; drawn straight to the intro canvas) ---
    if (state==='intro' && introCtx){
      updateIntro(dt, t);
    }

    // --- globe visuals ---
    if (gScene){
      // auto-rotate + momentum when idle on globe
      if (state==='globe' && !dragging){
        rotateGlobe(dragVel.x, dragVel.y);
        dragVel.x *= 0.94; dragVel.y *= 0.94;
        if (Math.abs(dragVel.x)<0.0004) dragVel.x = 0.0008;   // gentle idle spin
      }
      if (state==='globe' && !spotModalSpot) updateMagnet();
      if (cloudMesh) cloudMesh.rotation.y += dt*0.006;
      starField.rotation.y += dt*0.005;
      if (ringSystem){
        ringSystem.rotation.y += dt*0.03;           // slow orbital drift
        const node = ringSystem.userData.node;
        if (node){ const a = t*0.35; node.position.set(Math.cos(a)*node.userData.radius, 0, Math.sin(a)*node.userData.radius); }
      }
      markerMeshes.forEach((m,i)=>{
        // magnet grow easing
        m.userData.mag += ((m.userData.magTarget||1) - m.userData.mag) * 0.2;
        const mg = m.userData.mag;
        m.scale.setScalar(mg);
        const s = 0.08*mg*(1+0.25*Math.sin(t*2+i));
        if(m.userData.sprite) m.userData.sprite.scale.set(s,s,s);
        const ring=m.userData.ring;
        if(ring){ const rp=(t*0.6+i)%1; ring.scale.setScalar((1+rp*2.2)*mg); ring.material.opacity=0.6*(1-rp); }
      });
    }

    // --- transitions ---
    if (trans.active){
      if (trans.kind==='dive') updateDive(dt);
      else if (trans.kind==='surface') updateSurface(dt);
    }

    // --- ocean visuals ---
    if (oScene && (state==='ocean' || state==='ocean-descend' || state==='surfacing')){
      updateOcean(dt, t);
    }

    // --- render WebGL scene beneath the overlays ---
    // (Pure intro shows only the 2D sea canvas; during the plunge the globe
    //  renders underneath and is revealed as the sea canvas fades out.)
    if (state==='globe' || state==='diving' || state==='intro-dive'){
      renderer.render(gScene, gCam);
    } else if (state!=='intro' && oScene){
      renderer.render(oScene, oCam);
    }
  }

  function updateOcean(dt, t){
    // on-rails camera — arrow keys drive t along the course (with momentum)
    if (state==='ocean' && course.curve){
      course.throttle = (keys.fwd ? 1 : 0) + (keys.back ? -1 : 0);
      if (course.seekTo !== null){
        // pinpoint jump — glide toward the target waypoint (arrow keys cancel it)
        if (course.throttle !== 0){ course.seekTo = null; }
        else {
          const diff = course.seekTo - course.t;
          course.t = clamp(course.t + diff * Math.min(1, dt*3.2), 0, 1);
          course.vel = 0;
          if (Math.abs(diff) < 0.004){ course.t = course.seekTo; course.seekTo = null; }
        }
      } else {
        const targetV = course.throttle * 0.075;              // t units / second
        course.vel += (targetV - course.vel) * Math.min(1, dt*3.5);
        if (Math.abs(course.vel) < 0.0002 && course.throttle === 0) course.vel = 0;
        course.t = clamp(course.t + course.vel*dt, 0, 1);
      }

      const p = course.curve.getPointAt(course.t);
      const ahead = course.curve.getPointAt(clamp(course.t + 0.02, 0, 1));
      camRig.yaw += (camRig.targetYaw - camRig.yaw)*0.08;
      camRig.pitch += (camRig.targetPitch - camRig.pitch)*0.08;
      oCam.position.set(p.x, p.y + Math.sin(t*0.6)*0.3, p.z);
      oCam.lookAt(ahead.x, ahead.y, ahead.z);
      oCam.rotateY(camRig.yaw);
      oCam.rotateX(camRig.pitch);

      // waypoint proximity → narrative card
      let near=-1, nd=1;
      course.wps.forEach((w,i)=>{ const d=Math.abs(course.t-w.t); if(d<nd){nd=d;near=i;} });
      if (nd < 0.055){ if (course.activeWp!==near){ course.activeWp=near; showWaypoint(course.wps[near], near); } }
      else if (course.activeWp!==-1){ course.activeWp=-1; hideWaypoint(); }
      updateCourseUI();

      // reached the end → Finish scene
      if (course.t >= 0.999 && !course.finished){ course.finished = true; keys.fwd = keys.back = false; showFinish(); }

      // panel hover cursor
      raycaster.setFromCamera(pointer, oCam);
      const overPanel = raycaster.intersectObjects(panels.map(p=>p.userData.hit), false)[0];
      $('#scene').classList.toggle('pointer', !!overPanel && !dragging);
    }

    // fish motion
    fishes.forEach((f)=>{
      const u=f.userData; u.phase += dt*u.speed;
      const x = u.cx + Math.cos(u.phase)*u.radius;
      const z = u.cz + Math.sin(u.phase)*u.radius;
      const y = u.cy + Math.sin(t*0.8+u.bob)*0.8;
      const nx = u.cx + Math.cos(u.phase+0.05)*u.radius;
      const nz = u.cz + Math.sin(u.phase+0.05)*u.radius;
      f.position.set(x,y,z);
      f.lookAt(nx, y, nz);
    });

    // panels bob + face camera-ish
    panels.forEach((pl)=>{
      pl.position.y = pl.userData.baseY + Math.sin(t*0.7+pl.userData.bob)*0.6;
    });

    // particles slow drift
    if (particleSys){
      particleSys.rotation.y += dt*0.01;
      const pa = particleSys.geometry.attributes.position;
      for (let i=1;i<pa.count*3;i+=3){ pa.array[i]+=dt*0.4; if(pa.array[i]>48) pa.array[i]=-14; }
      pa.needsUpdate = true;
    }

    // godrays shimmer
    godrays.forEach((r,i)=>{ r.material.opacity = 0.06+0.06*(0.5+0.5*Math.sin(t*0.7+i)); r.rotation.y += dt*0.02; });
    if (waterTop && waterTop.material.map){ waterTop.material.map.offset.x = t*0.01; waterTop.material.map.offset.y = t*0.006; }

    // AR labels projected to screen
    if (state==='ocean'){
      arTargets.forEach(a=>{
        const v = a.mesh.position.clone().project(oCam);
        const onScreen = v.z<1 && v.x>-1 && v.x<1 && v.y>-1 && v.y<1;
        if (onScreen){
          a.el.style.left = ((v.x*0.5+0.5)*window.innerWidth)+'px';
          a.el.style.top  = ((-v.y*0.5+0.5)*window.innerHeight - 22)+'px';
          a.el.classList.add('show');
        } else a.el.classList.remove('show');
      });
    }
  }

  // ============================================================
  window.addEventListener('DOMContentLoaded', init);
})();
