/* Galaxie procédurale : WebGL natif, sans CDN ni texture téléchargée.
 * Étoiles en 3D, sillage au pointeur et diffusion lumineuse sur le GPU.
 * Le décor n'est jamais nécessaire à la navigation ou à la lecture.
 */
(Math => {
  'use strict';
  function init() {
    const canvas = document.getElementById('ambient-canvas');
    const hero = document.getElementById('home');
    const surface = document.getElementById('galaxy-interaction');
    if (!canvas) return;
    const hasHero = Boolean(hero && surface);
    const root = document.documentElement;
    const stage = canvas.parentElement;
    const journey = document.querySelector('[data-cosmos=journey]');
    const journeyHalo = journey?.querySelector('.journey-halo');
    const sceneWindow = surface ? surface.parentElement : null;
    const hint = document.getElementById('galaxy-hint');
    const replay = document.getElementById('galaxy-replay');
    const motion = document.getElementById('motion-toggle');
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
    const smooth = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
    const TAU = Math.PI * 2;
    let reduced = media.matches;
    let paused = root.classList.contains('motion-paused');
    try { paused = paused || sessionStorage.getItem('hq-motion-paused') === 'true'; } catch (_) { /* Stockage facultatif. */ }
    let pageActive = true, lost = false, available = false;
    let gl = null, program = null, buffer = null, uniforms = {}, vertices = null;
    let motionBuffer = null, motionAttributes = [], positions = null, momentum = null;
    let simulatedTime = 0, coastRemaining = 0, scrollCooldown = 0;
    let cursor = null, previousCursor = null, returning = false;
    const spiral = { rate: 4.65, bend: 3.65, eye: 2.45 };
    const view = { wake: 0, wakeX: 0, wakeY: 0 };
    let volume = null, flight = 1, dragged = false;
    let post = null, targets = [], targetWidth = 0, targetHeight = 0;
    let targetType = null;
    let attributes = [];
    let vertexCount = 0, quality = '', maxPoint = 64;
    let width = 1, height = 1, dpr = 1, mobile = false, rtl = false;
    let anchorX = 0, anchorY = 0, scale = 1, scrollProgress = 0;
    let frame = 0, lastTime = 0, dirty = true, needsMeasure = true, time = 0;
    let lastDraw = 0;
    try { time = clamp(Number(sessionStorage.getItem('hq-cosmos-time')) || 0, 0, 100000); } catch (_) { /* Continuité facultative. */ }
    let intro = !hasHero || reduced || paused || time > 0 ? 1 : 0;
    let hoverX = 0, hoverY = 0, pointerX = 0, pointerY = 0;
    let targetYaw = 0, targetPitch = 0, yaw = 0, pitch = 0;
    let velocityYaw = 0, velocityPitch = 0, drag = null;
    let surfaceRect = { left: 0, top: 0, width: 1, height: 1 };
    // Un seul nuage traverse ces compositions ; aucun système n'est redémarré au scroll.
    const profiles = {
      home:       { x:.76, y:.5, ribbon:0, orbit:0, light:.5, spread:1, clearX:.27, clearWidth:.24 },
      journey:    { x:.85, y:.5, ribbon:.45, orbit:.7, light:.72, spread:.78, clearX:.26, clearWidth:.25 },
      features:   { x:.5, y:.5, ribbon:1, orbit:0, light:.62, spread:1.15, clearX:.5, clearWidth:.31 },
      school:     { x:.88, y:.52, ribbon:.15, orbit:1, light:.62, spread:.85, clearX:.3, clearWidth:.28 },
      tools:      { x:.5, y:.4, ribbon:.85, orbit:.1, light:.54, spread:1.2, clearX:.5, clearWidth:.32 },
      tutorials:  { x:.5, y:.5, ribbon:0, orbit:0, light:.3, spread:1, clearX:.5, clearWidth:.37 },
      preview:    { x:.83, y:.5, ribbon:.1, orbit:1, light:.68, spread:.8, clearX:.26, clearWidth:.26 },
      quote:      { x:.5, y:.5, ribbon:.7, orbit:.1, light:.35, spread:1.2, clearX:.5, clearWidth:.4 },
      download:   { x:.5, y:.5, ribbon:0, orbit:1, light:.72, spread:1.55, clearX:.5, clearWidth:.25 },
      reading:    { x:.5, y:.5, ribbon:.25, orbit:0, light:.4, spread:1, clearX:.5, clearWidth:.33 },
      about:      { x:.5, y:.5, ribbon:.65, orbit:.3, light:.58, spread:1.3, clearX:.5, clearWidth:.32 },
      contact:    { x:.5, y:.5, ribbon:.2, orbit:.6, light:.32, spread:1.5, clearX:.5, clearWidth:.38 },
      footer:     { x:.5, y:.5, ribbon:.8, orbit:0, light:.32, spread:1.1, clearX:.5, clearWidth:.39 }
    };
    const chapters = Array.from(document.querySelectorAll('[data-cosmos]'));
    let scene = { ...profiles[hasHero ? 'home' : 'reading'] };
    let travel = 0;

    // Le masque suit la grille (y compris en RTL) quand la caméra se rapproche.
    const heroMaskSource = `
      uniform vec2 uEdge;
      float galaxyMask(vec2 pixel, float w, float rtl, float mobile) {
        float side = mix(pixel.x, w - pixel.x, rtl);
        float clearance = mix(side - uEdge.x, uEdge.y - pixel.y, mobile);
        float top = smoothstep(48.0, 132.0, pixel.y);
        float bottom = mix(.14 + .86 * smoothstep(-16.0, 80.0, uEdge.y - pixel.y), 1.0, mobile);
        return top * bottom * smoothstep(mix(-23.0, -8.0, mobile), mix(140.0, 74.0, mobile), clearance);
      }
    `;
    const vertexShader = `
      precision highp float;
      ${heroMaskSource}
      attribute vec4 aOrbit;
      attribute vec3 aStyle;
      attribute vec3 aColor;
      attribute vec3 aScatter;
      attribute vec4 aScreen;
      attribute float aEnergy;
      uniform vec2 uViewport, uCamera, uPointer;
      uniform vec4 uScene;
      uniform vec2 uReading;
      uniform vec4 uJourney;
      uniform float uTime, uIntro, uScroll, uDpr, uPointMax, uMobile, uRtl, uHover;
      varying mediump vec3 vColor;
      varying mediump float vAlpha, vSize, vDiameter, vRay, vBlur;
      void main() {
        float seed = aOrbit.w;
        float kind = aStyle.z;
        float bg = step(1.5, kind) * (1.0 - step(2.5, kind));
        vec2 pixel = aScreen.xy;
        float disperse = uScroll;
        float size = aStyle.x * aScreen.z * mix(1.0, 0.76, disperse * (1.0 - bg));
        float heroMask = galaxyMask(pixel, uViewport.x, uRtl, uMobile) * (1.0 - 0.42 * bg) + 0.14 * bg;
        float clearDistance = abs(pixel.x / uViewport.x - uReading.x);
        float readingMask = mix(0.055, 1.0, smoothstep(uReading.y, uReading.y + 0.13, clearDistance));
        float thread = uJourney.x * (1.0 - bg);
        float mobileMask = smoothstep(.28, .46, abs(pixel.x / uViewport.x - .5));
        float side = mix(pixel.x, uViewport.x - pixel.x, uRtl) / uViewport.x;
        float margins = mix(smoothstep(.47, .61, side), mobileMask, uMobile * (1.0 - uJourney.w));
        float chapter = mix(readingMask * uScene.z, .032 + .91 * margins, thread);
        float mask = mix(heroMask, chapter, smoothstep(.0, .74, disperse));
        // Garder les mentions lisibles sans interrompre le sillage de part et d'autre.
        float distanceToBadges = max(uJourney.y - pixel.y, pixel.y - uJourney.z);
        mask *= mix(.42, 1.0, smoothstep(-4.0, 82.0, distanceToBadges));
        size *= 1.0 + thread * smoothstep(.28, .85, disperse) * .32;
        float twinkle = 0.84 + 0.16 * sin(uTime * (0.8 + seed * 0.9) + seed * 127.0);
        float cursorLight = exp(-pow(length(pixel - (uPointer * 0.5 + 0.5) * uViewport) / 120.0, 2.0)) * uHover;
        float dust = aEnergy * (1.0 - disperse);
        size *= 1.0 + 0.45 * dust;
        vColor = aColor * (1.0 + dust * 0.85 + cursorLight * 0.22);
        vAlpha = aStyle.y * mask * twinkle * mix(0.66, 1.0, smoothstep(0.0, 0.18, uIntro));
        vAlpha *= aScreen.w;
        vAlpha *= mix(1.0, mix(0.82, 0.55, bg), uMobile);
        vAlpha *= mix(1.0, 0.72, disperse * (1.0 - bg));
        vBlur = kind > 3.5 ? smoothstep(1.65, 5.2, aScreen.z) : 0.0;
        vDiameter = size * (1.0 + vBlur * 1.3);
        vRay = (aScatter.z - 0.5) * 0.18 + uCamera.y * 0.05;
        gl_PointSize = clamp(max(4.0, size * mix(3.2, 9.0, smoothstep(2.4, 3.8, size))) * uDpr, 1.0, uPointMax);
        vSize = gl_PointSize / uDpr;
        gl_Position = vec4(pixel / uViewport * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0);
      }
    `;
    const fragmentShader = `
      precision mediump float;
      varying mediump vec3 vColor;
      varying mediump float vAlpha, vSize, vDiameter, vRay, vBlur;
      void main() {
        vec2 p = gl_PointCoord * 2.0 - 1.0;
        float rr = dot(p, p);
        if (rr > 1.0) discard;
        float edge = 1.0 - smoothstep(0.7, 1.0, rr);
        // Empreinte minimale de 4px : conserve l'énergie des étoiles sous-pixel.
        vec2 px = p * vSize * 0.5;
        float sigma = max(0.42, vDiameter * 0.29);
        float core = exp(-dot(px, px) / (2.0 * sigma * sigma));
        float energy = min(1.0, vDiameter * vDiameter);
        float bright = smoothstep(2.2, 4.8, vDiameter);
        float halo = exp(-rr * 11.0) * 0.068 * bright;
        vec2 ray = abs(mat2(cos(vRay), -sin(vRay), sin(vRay), cos(vRay)) * px);
        float rays = exp(-ray.x * 2.6 - ray.y * 0.14) + exp(-ray.y * 2.6 - ray.x * 0.14);
        // La mise au point reste sur la galaxie quand un astre passe tout près.
        float sharp = core + halo + rays * bright * 0.65;
        float light = mix(sharp, core * .24 + halo * .58, vBlur) * energy;
        vec3 color = mix(vColor, vec3(1.0, 0.99, 0.97), core * bright * 0.68);
        gl_FragColor = vec4(color, light * vAlpha * edge);
      }
    `;

    const screenVertex = `
      attribute vec2 aPosition;
      varying mediump vec2 vUv;
      void main() { vUv = aPosition * 0.5 + 0.5; gl_Position = vec4(aPosition, 0.0, 1.0); }
    `;
    const screenFragment = `
      precision mediump float;
      varying mediump vec2 vUv;
      uniform sampler2D uScene, uBloom, uWide;
      uniform vec2 uDirection;
      uniform float uPass;
      void main() {
        vec3 c = texture2D(uScene, vUv).rgb;
        if (uPass < 0.5) {
          // Extraction douce, sans faire rayonner le noir ni les étoiles lointaines.
          float peak = max(c.r, max(c.g, c.b));
          c *= smoothstep(0.08, 0.26, peak);
        } else if (uPass < 1.5) {
          c *= 0.227027;
          c += texture2D(uScene, vUv + uDirection * 1.384615).rgb * 0.316216;
          c += texture2D(uScene, vUv - uDirection * 1.384615).rgb * 0.316216;
          c += texture2D(uScene, vUv + uDirection * 3.230769).rgb * 0.070270;
          c += texture2D(uScene, vUv - uDirection * 3.230769).rgb * 0.070270;
        } else {
          c += texture2D(uBloom, vUv).rgb * 0.7;
          c += texture2D(uWide, vUv).rgb * 0.8;
          // Courbe filmique après bloom ; les cibles HDR préservent les hautes lumières.
          c *= 1.05;
          c = clamp((c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14), 0.0, 1.0);
          c = pow(max(c, vec3(0.0)), vec3(0.82));
          c += vec3(0.014, 0.023, 0.032);
        }
        gl_FragColor = vec4(c, 1.0);
      }
    `;

    // Chaque traînée décrit une orbite inclinée. Les points sont projetés
    // comme les étoiles, ce qui conserve la perspective pendant les gestes.
    const trailLength = 420;
    const comets = [
      { radius: .94, speed: .59, phase: -1.05, height: .32, color: [1.32, .68, .21] },
      { radius: .78, speed: .76, phase: 1.95, height: -.37, color: [.26, .71, 1.4] }
    ];
    // Le fond (2) et les bras (0) accompagnent le défilement. Les étoiles
    // proches (4) et les comètes (3) ne sont dessinées que dans l'accueil.
    let fieldStart = 0, trailStart = 0;
    function buildGeometry(compact) {
      let seed = 84173;
      const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) | 0; return (seed >>> 0) / 4294967296; };
      const gaussian = () => Math.sqrt(-2 * Math.log(Math.max(0.00001, random()))) * Math.cos(TAU * random());
      const stars = hasHero ? (compact ? 8500 : 18500) : (compact ? 4200 : 7200);
      const background = compact ? 780 : 1800;
      fieldStart = background + stars;
      trailStart = fieldStart + (hasHero ? (compact ? 1150 : 2950) : 0);
      vertexCount = trailStart + (hasHero ? trailLength * comets.length : 0);
      const data = new Float32Array(vertexCount * 13);
      for (let i = 0; i < fieldStart; i++) {
        const bg = i >= stars;
        const core = i % 15 === 0;
        const r = core ? Math.pow(random(), 1.8) * .32 : .055 + random() * 1.09;
        const arm = (i % 2) * Math.PI;
        const spur = i % 5 === 0;
        const phase = spiral.rate * Math.log(1 + r * spiral.bend);
        const angle = core ? random() * TAU : phase + arm + (spur ? .93 + .48 * Math.sin(r * 7 + phase + arm + .93) : 0)
          + gaussian() * (i % 4 === 0 ? .55 : .18) + .09 * Math.sin(24 * r + arm);
        const elevation = gaussian() * (core ? .105 : (random() < .16 ? .21 : .038 + r * .053));
        const luminosity = random();
        const depth = random();
        const size = bg ? .55 + 1.95 * Math.pow(depth, 6) : .48 + random() * .75
          + (luminosity > .996 ? 3.4 : luminosity > .96 ? 1.12 : 0);
        const alpha = bg ? .12 + depth * .34 : .135 + luminosity * .54;
        const warm = core || random() < .16 + .6 * (1 - smooth((r - .16) / .42));
        const color = warm ? [1.18, .36 + random() * .41, .15 + random() * .27]
          : random() < .17 ? [.76, .64, 1.13] : [.21 + random() * .29, .55 + random() * .34, 1.22];
        data.set([Math.cos(angle) * r, Math.sin(angle) * r, elevation, random(), size, alpha, bg ? 2 : 0,
          ...color, random() * 2 - 1, random() * 2 - 1, depth], i * 13);
      }
      // Champ autour de l'observateur. La caméra se trouve à l'intérieur
      // de la sphère, certaines étoiles passent même derrière elle.
      for (let i = fieldStart; i < trailStart; i++) {
        const azimuth = random() * TAU, dz = random() * 2 - 1;
        const radius = (i % 3 === 0 ? 1.55 : 3.8) * Math.cbrt(random());
        const radial = radius * Math.sqrt(1 - dz * dz);
        const size = .62 + 1.55 * random() ** 3 + (random() > .955 ? 1.55 : 0);
        const color = random() < .32 ? [1.12, .68, .32] : [.46, .74, 1.16];
        data.set([Math.cos(azimuth) * radial, Math.sin(azimuth) * radial, dz * radius, random(),
          size, .3 + random() * .58, 4, ...color, random() * 2 - 1, random() * 2 - 1, random()], i * 13);
      }
      if (hasHero) comets.forEach(({ color }, index) => {
        for (let i = 0; i < trailLength; i++) {
          const t = i / trailLength;
          const size = i === 0 ? 6.4 : 1.16 - .44 * t;
          const alpha = i === 0 ? 1.85 : .49 * (1 - t) ** 2;
          data.set([t, 0, 0, .51, size, alpha, 3, ...color, 0, 0, .5],
            (trailStart + index * trailLength + i) * 13);
        }
      });
      positions = new Float32Array(vertexCount * 5);
      // x/y décalage, x/y vitesse, masse. Aucun objet créé par particule/frame.
      momentum = new Float32Array(vertexCount * 5);
      for (let i = 0; i < vertexCount; i++) momentum[i * 5 + 4] = .65 + 1.75 * smooth((data[i * 13 + 4] - 1) / 7);
      coastRemaining = 0; previousCursor = null;
      return data;
    }

    function updateView(spread) {
      const opening = Math.pow(1 - intro, 3);
      const dive = flight < 1 ? Math.pow(Math.sin(Math.PI * flight), 2) : 0;
      // Trajectoire de l'œil dans l'espace. On vise toujours le cœur :
      // un déplacement latéral défile plus vite devant le point de visée.
      const drift = time * .24;
      const arc = Math.sin(flight * TAU) * dive;
      view.eye = Math.max(.96, spiral.eye + .13 * Math.sin(drift) - opening * .82 - dive * 1.48);
      view.side = .27 * Math.sin(drift * 1.23) + pointerX * .34 + .18 * Math.sin(yaw) + .58 * arc - opening * .42;
      view.lift = .095 * Math.cos(drift * 1.7) + pointerY * .135 - dive * .1;
      view.x = anchorX + pointerX * 9 + scale * (.052 * Math.sin(drift) + .36 * arc + .18 * dive);
      view.y = anchorY + pointerY * 7 + scale * (.042 * Math.cos(drift * 1.6) - .16 * dive);
      view.stretch = mobile ? 1.09 : 1.16;
      view.scale = scale * spiral.eye / view.eye * (1 - spread * .5);
      view.spin = -.63 + yaw + pointerX * .12 + .14 * Math.sin(drift) - opening * .93 + dive * .56;
      view.tilt = clamp(.87 + pitch + .15 * Math.sin(yaw) + pointerY * .12 + .16 * Math.sin(drift * 1.32) + opening * .37 + dive * .34, .04, 1.38);
      view.roll = -.32 + .09 * Math.sin(time * .17) + pointerX * .055 + opening * .21 - arc * .2;
      view.alpha = 1 - smooth(spread / (mobile ? .54 : .65));
      view.time = time;
      view.pulse = flight < 1 ? flight * 2.45 - .55 : (intro < 1 ? intro * 2.4 - .54 : 2);
    }

    // Le gaz et les étoiles suivent le même courant (voir galaxy.js).
    // Calculer une rotation et une courbure par rayon, puis les partager
    // entre les étoiles. Le rayon de référence est fixe sur toute l'orbite.
    const shells = 384;
    const flow = new Float32Array(shells * 4);
    function updateFlow() {
      for (let j = 0; j < shells; j++) {
        const r = 1.2 * (j + .5) / shells;
        const angle = time * .064 + .31 * Math.sin(time * .51 + r * 4.4) + .13 * Math.sin(r * 7.3 - time * .38);
        const phase = r * 6.2 + time * .46;
        flow[j * 4] = Math.cos(angle);
        flow[j * 4 + 1] = Math.sin(angle);
        flow[j * 4 + 2] = .145 * Math.sin(phase);
        flow[j * 4 + 3] = .145 * Math.cos(phase);
      }
    }

    function clearMomentum() {
      cursor = previousCursor = null; coastRemaining = view.wake = 0;
      if (momentum) for (let i = 0; i < vertexCount; i++) momentum.fill(0, i * 5, i * 5 + 4);
    }

    function updateParticles(dt) {
      const mix = (a, b, t) => a + (b - a) * t;
      const fract = n => n - Math.floor(n);
      const spread = reduced ? (scrollProgress > .5 ? 1 : 0) : scrollProgress;
      const fieldX = rtl ? 1 - scene.x : scene.x;
      const link = view.link;
      updateView(spread);
      if (spread < 1) updateFlow();
      const ca = Math.cos(view.spin), sa = Math.sin(view.spin);
      const ci = Math.cos(view.tilt), si = Math.sin(view.tilt);
      const cr = Math.cos(view.roll), sr = Math.sin(view.roll);
      let dx = 0, dy = 0, segmentLength = 0, impulseX = 0, impulseY = 0;
      const strokes = cursor && previousCursor && !drag && scrollCooldown <= 0 && playing();
      if (strokes) {
        dx = cursor.x - previousCursor.x; dy = cursor.y - previousCursor.y;
        segmentLength = dx * dx + dy * dy;
        const cap = Math.min(1, height * .09 / Math.max(1, Math.sqrt(segmentLength)));
        impulseX = dx * cap; impulseY = dy * cap;
        if (segmentLength > .01) coastRemaining = 9;
      }
      // Le sillage est ample dans les bras et reste discret sur les pages de lecture.
      const stirring = view.alpha;
      const radius = mix(88, clamp(scale * .48, 105, 185), stirring);
      const force = Math.hypot(impulseX, impulseY) * stirring;
      const maxSpeed = mix(height * .25, clamp(scale * 1.58, 350, 680), stirring);
      const returnRate = 1 - .28 * stirring;
      const returnDecay = Math.exp(-dt * returnRate);
      if (force > .1) {
        view.wakeX = cursor.x;
        view.wakeY = cursor.y;
      }
      view.wake = Math.max(view.wake * Math.exp(-dt * 4.2), Math.min(1, force / 16));
      view.radius = radius;
      const hasCoast = coastRemaining > 0;
      // Le rendu et la physique partagent cette projection : le sillage reste attaché aux étoiles.
      const focal = view.eye * view.scale;
      const count = view.alpha > 0 ? vertexCount : fieldStart;
      for (let i = 0, a = 0, o = 0; i < count; i++, a += 13, o += 5) {
        let x = vertices[a], y = vertices[a + 1], z = vertices[a + 2];
        const seed = vertices[a + 3], kind = vertices[a + 6];
        const sx = vertices[a + 10], sy = vertices[a + 11], depth = vertices[a + 12];
        // Les bords se détachent avant le cœur, sans changer l'identité des étoiles.
        const release = link > 0 && spread > 0 && spread < 1
          ? mix(spread, smooth((spread - .13 * depth) / .64), link) : spread;
        const disperse = kind === 2 ? 1 : kind >= 3 ? 0 : release;
        let px = view.x, py = view.y, life = 1, perspective = 1, cycleFade = 1;
        if (disperse < 1) {
          let r = Math.sqrt(x * x + y * y);
          if (kind === 0) {
            // Vitesses orbitales variables. Les étoiles traversent les bras
            // puis sont renouvelées progressivement, sans enroulement infini.
            const cycle = fract(seed + time * (.068 + depth * .058));
            const offset = (cycle - .5) * (1.64 - r * .95);
            const j = Math.floor(r * shells / 1.2) * 4;
            const c = Math.cos(offset), s = Math.sin(offset);
            const vx = x * flow[j] - y * flow[j + 1];
            const vy = y * flow[j] + x * flow[j + 1];
            x = vx * c - vy * s;
            y = vy * c + vx * s;
            z += x * flow[j + 2] + y * flow[j + 3] + .14 * x * y + .09 * sy * s;
            cycleFade = smooth(Math.min(cycle, 1 - cycle) * 7);
          } else if (kind === 3) {
            const comet = comets[Math.floor((i - trailStart) / trailLength)];
            const angle = time * comet.speed + comet.phase - x * .87;
            r = comet.radius * (1 + .15 * Math.cos(angle + comet.phase));
            x = Math.cos(angle) * r;
            y = Math.sin(angle) * r;
            z = Math.sin(angle + 1.3) * comet.height + .09 * Math.sin(angle * 2);
          } else {
            // Dérive lente indépendante de la spirale.
            x += .08 * Math.sin(time * .26 + sx * 7);
            y += .06 * Math.sin(time * .33 + sy * 5);
          }
          const u = x * ca - y * sa, v = x * sa + y * ca;
          const up = v * ci - z * si, near = v * si + z * ci;
          const distance = view.eye - near;
          // Sortie douce du champ ; ne jamais projeter derrière l'œil.
          if (distance <= .12) {
            positions[o + 3] = 0;
            continue;
          }
          const shift = near / view.eye;
          const dx = (u - view.side * shift) * focal / distance;
          const dy = (up - view.lift * shift) * focal / distance;
          px += (dx * cr - dy * sr) * view.stretch;
          py += dx * sr + dy * cr;
          const wave = clamp(1 - Math.abs(r - view.pulse) * 7.5, 0, 1);
          if (kind === 4) {
            life = view.alpha * smooth((distance - .12) / .86) * (1 - smooth((distance - 2.3) / 2.5));
            perspective = Math.min(7, spiral.eye / distance);
          } else {
            life *= kind === 3 ? (.65 + near * .48) * view.alpha
              : (1 - smooth((r - .72) / .43)) * (1 + near * .38 + wave * 1.45);
            life *= smooth((distance - .12) / .56);
            perspective = Math.min(3.2, Math.sqrt(spiral.eye / distance) * (.8 + .2 * spiral.eye / distance)) * (1 + .2 * wave);
          }
        }
        if (disperse > 0) {
          let fx = 0, fy = 0;
          if (kind !== 0 || link < 1) {
            const speed = .4 + depth * .4;
            fx = sx * .55 + .5 + Math.sin(seed * 29 + time * speed) * (.014 + depth * .025);
            fy = fract(sy * .5 + .5 + travel * (.012 + depth * depth * .035) + Math.cos(seed * 41 + time * speed * .73) * .028);
            if (kind !== 2 && scene.ribbon > 0) {
              const along = fract(seed + time * .014) * 1.4 - .7;
              fx = mix(fx, along + .5, scene.ribbon);
              fy = mix(fy, .5 + Math.sin(along * 4 + travel * .45) * .3 + sy * .055, scene.ribbon);
            }
            if (kind !== 2 && scene.orbit > 0) {
              const angle = seed * TAU + time * (.045 + depth * .026);
              const radius = (.28 + depth * .14) * scene.spread;
              fx = mix(fx, fieldX + Math.cos(angle) * radius, scene.orbit);
              fy = mix(fy, scene.y + Math.sin(angle) * radius * .82 + sy * .018, scene.orbit);
            }
          }
          if (kind === 0 && link > 0) {
            // Les étoiles quittent la spirale en suivant trois filets courbes.
            // Le même grain rejoint ensuite l'orbite du téléphone.
            const t = seed * 1.44 - .22 + .075 * Math.sin(time * .57 + depth * 2) + .13 * (spread - .5);
            const strand = (i % 3) - 1;
            const wave = Math.sin(t * TAU + spread * 1.55 - 1.7 + strand * .25);
            const thickness = .16 + depth * depth * 1.85;
            const side = mobile
              ? (sx < 0 ? .045 : .955) + wave * .064
              : .815 + .097 * wave + .015 * strand;
            let tx = (rtl ? 1 - side : side) * width + sx * 32 * thickness;
            let ty = t * height + sy * 16 * thickness;
            if (view.ring > 0) {
              const angle = seed * TAU + time * (.085 + .042 * depth) + .28 * strand;
              const radius = view.haloR * (1.1 + strand * .117 + .14 * sx * thickness + .077 * Math.sin(angle * 3 + time * .45));
              tx = mix(tx, view.haloX + radius * Math.cos(angle), view.ring);
              ty = mix(ty, view.haloY + radius * Math.sin(angle) * .93 + sy * 13 * thickness, view.ring);
            }
            fx = mix(fx, tx / width, link);
            fy = mix(fy, ty / height, link);
          }
          const openingScale = Math.sin(disperse * Math.PI) * .13;
          px += (px - anchorX) * openingScale; py += (py - anchorY) * openingScale;
          px = mix(px, fx * width + pointerX * (8 + depth * 20), disperse);
          py = mix(py, fy * height + pointerY * (8 + depth * 20), disperse);
        }
        // Conserver la densité discrète du fond de lecture, même après le survol.
        if (kind === 0) {
          const fieldLife = hasHero ? mix(.44, mobile ? .63 : .91, link) : 1;
          life = mix(life, fieldLife, disperse) * mix(cycleFade, 1, smooth((disperse - .87) / .13));
        }
        if (kind === 2) {
          px += (pointerX * 14 + Math.sin(view.spin) * 22) * depth * (1 - spread);
          py += (pointerY * 12 + Math.cos(view.tilt) * 18) * depth * (1 - spread);
          life = mix(.8, .54, spread);
        }
        if (hasCoast && dt > 0 && kind < 3) {
          const mass = momentum[o + 4];
          if (momentum[o] || momentum[o + 1] || momentum[o + 2] || momentum[o + 3]) {
            const dragRate = (2.3 - .72 * stirring) / Math.sqrt(mass), decay = Math.exp(-dragRate * dt);
            const integration = (returnDecay - decay) / (dragRate - returnRate);
            momentum[o] = momentum[o] * returnDecay + momentum[o + 2] * integration;
            momentum[o + 1] = momentum[o + 1] * returnDecay + momentum[o + 3] * integration;
            momentum[o + 2] *= decay; momentum[o + 3] *= decay;
          }
          if (segmentLength > .01) {
            const ox = px + momentum[o] - previousCursor.x, oy = py + momentum[o + 1] - previousCursor.y;
            const projection = clamp((ox * dx + oy * dy) / segmentLength, 0, 1);
            const rx = ox - dx * projection, ry = oy - dy * projection;
            const distance2 = rx * rx + ry * ry;
            if (distance2 < radius * radius) {
              const d = Math.sqrt(distance2);
              const proximity = 1 - smooth(d / radius);
              const weight = proximity * proximity / mass;
              // Le geste entraîne les grains et les écarte de part et d'autre
              // du trajet. Les déviations propres à chaque étoile évitent un bloc compact.
              const mobility = .32 + .96 * depth;
              const sweep = force * proximity * mobility / mass;
              const radial = sweep * 5.2 / (d + 9);
              const carry = weight * (5.4 + (8 * mobility - 5.4) * stirring);
              momentum[o + 2] += impulseX * carry + rx * radial + sx * sweep * 5.6;
              momentum[o + 3] += impulseY * carry + ry * radial + sy * sweep * 5.6;
              const speedLimit = maxSpeed * (1 + (mobility - 1) * stirring);
              const limit = Math.min(1, speedLimit / Math.max(1, Math.hypot(momentum[o + 2], momentum[o + 3])));
              momentum[o + 2] *= limit; momentum[o + 3] *= limit;
            }
          }
        }
        positions[o] = px + momentum[o]; positions[o + 1] = py + momentum[o + 1];
        positions[o + 2] = mix(perspective, .9 + depth * .35, disperse);
        positions[o + 3] = life;
        positions[o + 4] = hasCoast ? Math.min(1, Math.sqrt(momentum[o + 2] ** 2 + momentum[o + 3] ** 2) / maxSpeed) : 0;
      }
      coastRemaining = Math.max(0, coastRemaining - dt);
      if (hasCoast && coastRemaining === 0) for (let i = 0; i < vertexCount; i++) momentum.fill(0, i * 5, i * 5 + 4);
      previousCursor = cursor && !drag && scrollCooldown <= 0 ? { ...cursor } : null;
      gl.bindBuffer(gl.ARRAY_BUFFER, motionBuffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, positions);
    }

    function freeResources() {
      if (!gl) return;
      freeTargets();
      if (volume) { volume.dispose(); volume = null; }
      if (post) { gl.deleteBuffer(post.buffer); gl.deleteProgram(post.program); post = null; }
      if (buffer) gl.deleteBuffer(buffer);
      if (motionBuffer) gl.deleteBuffer(motionBuffer);
      if (program) gl.deleteProgram(program);
      buffer = null; motionBuffer = null; program = null;
    }
    function compile(type, source) {
      const shader = gl.createShader(type);
      if (!shader) throw new Error('Shader unavailable');
      gl.shaderSource(shader, source); gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        gl.deleteShader(shader);
        throw new Error('Shader compilation failed');
      }
      return shader;
    }
    function freeTargets() {
      if (gl) targets.forEach(target => { gl.deleteTexture(target.texture); gl.deleteFramebuffer(target.framebuffer); });
      targets = []; targetWidth = targetHeight = 0;
    }
    function createPost() {
      let vs = null, fs = null, p = null, quad = null;
      try {
        vs = compile(gl.VERTEX_SHADER, screenVertex); fs = compile(gl.FRAGMENT_SHADER, screenFragment);
        p = gl.createProgram();
        if (!p) throw new Error('Post program unavailable');
        gl.attachShader(p, vs); gl.attachShader(p, fs); gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('Post link failed');
        quad = gl.createBuffer();
        if (!quad) throw new Error('Post buffer unavailable');
        gl.bindBuffer(gl.ARRAY_BUFFER, quad);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 1,-1, -1,1, -1,1, 1,-1, 1,1]), gl.STATIC_DRAW);
        const position = gl.getAttribLocation(p, 'aPosition');
        if (position < 0) throw new Error('Post attribute unavailable');
        const locations = {};
        ['uScene', 'uBloom', 'uWide', 'uDirection', 'uPass'].forEach(name => {
          locations[name] = gl.getUniformLocation(p, name);
          if (locations[name] === null) throw new Error('Post uniform unavailable');
        });
        return { program: p, buffer: quad, position, uniforms: locations };
      } catch (_) {
        if (quad) gl.deleteBuffer(quad);
        if (p) gl.deleteProgram(p);
        return null;
      } finally {
        if (vs) gl.deleteShader(vs);
        if (fs) gl.deleteShader(fs);
      }
    }
    function resizeTargets(w, h) {
      if (!post || (w === targetWidth && h === targetHeight)) return;
      freeTargets();
      try {
        const half = gl.getExtension('OES_texture_half_float');
        const linear = gl.getExtension('OES_texture_half_float_linear');
        const color = gl.getExtension('EXT_color_buffer_half_float');
        targetType = half && linear && color ? half.HALF_FLOAT_OES : gl.UNSIGNED_BYTE;
        for (const ratio of [1, 0.5, 0.5, 0.125, 0.125]) {
          const target = { width: Math.max(1, Math.round(w * ratio)), height: Math.max(1, Math.round(h * ratio)), texture: gl.createTexture(), framebuffer: gl.createFramebuffer() };
          targets.push(target);
          if (!target.texture || !target.framebuffer) throw new Error('Render target unavailable');
          gl.bindTexture(gl.TEXTURE_2D, target.texture);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, target.width, target.height, 0, gl.RGBA, targetType, null);
          gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.texture, 0);
          if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Incomplete render target');
        }
        targetWidth = w; targetHeight = h;
      } catch (_) {
        // Le rendu direct reste utilisable sur les appareils sans cibles hors écran.
        freeTargets(); gl.deleteBuffer(post.buffer); gl.deleteProgram(post.program); post = null;
      } finally { gl.bindFramebuffer(gl.FRAMEBUFFER, null); }
      canvas.dataset.bloom = post ? 'multi-scale' : 'unavailable';
      canvas.dataset.dynamicRange = post && targetType !== gl.UNSIGNED_BYTE ? 'hdr' : 'standard';
    }
    function composite() {
      attributes.forEach(attribute => gl.disableVertexAttribArray(attribute.location));
      motionAttributes.forEach(attribute => gl.disableVertexAttribArray(attribute.location));
      gl.disable(gl.BLEND); gl.useProgram(post.program);
      gl.bindBuffer(gl.ARRAY_BUFFER, post.buffer);
      gl.enableVertexAttribArray(post.position);
      gl.vertexAttribPointer(post.position, 2, gl.FLOAT, false, 0, 0);
      gl.uniform1i(post.uniforms.uScene, 0); gl.uniform1i(post.uniforms.uBloom, 1); gl.uniform1i(post.uniforms.uWide, 2);
      const pass = (source, target, mode, x = 0, y = 0) => {
        gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.framebuffer : null);
        gl.viewport(0, 0, target ? target.width : canvas.width, target ? target.height : canvas.height);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, source.texture);
        gl.uniform1f(post.uniforms.uPass, mode); gl.uniform2f(post.uniforms.uDirection, x, y);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      };
      // Les unités secondaires sont détachées pendant les passes pour éviter tout feedback.
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, null);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, null);
      pass(targets[0], targets[1], 0);
      pass(targets[1], targets[2], 1, 1 / targets[1].width, 0);
      pass(targets[2], targets[1], 1, 0, 1 / targets[1].height);
      pass(targets[1], targets[3], 1, 1 / targets[3].width, 0);
      pass(targets[3], targets[4], 1, 0, 1 / targets[4].height);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, targets[1].texture);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, targets[4].texture);
      pass(targets[0], null, 2);
      gl.disableVertexAttribArray(post.position);
    }
    function createResources() {
      freeResources();
      let vs = null, fs = null;
      try {
        vs = compile(gl.VERTEX_SHADER, vertexShader);
        fs = compile(gl.FRAGMENT_SHADER, fragmentShader);
        program = gl.createProgram();
        if (!program) throw new Error('Program unavailable');
        gl.attachShader(program, vs); gl.attachShader(program, fs); gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('Program link failed');
        gl.useProgram(program);
        buffer = gl.createBuffer();
        if (!buffer) throw new Error('Buffer unavailable');
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        attributes = [['aOrbit', 4, 0], ['aStyle', 3, 4], ['aColor', 3, 7], ['aScatter', 3, 10]].map(([name, size, offset]) => {
          const location = gl.getAttribLocation(program, name);
          if (location < 0) throw new Error('Attribute unavailable');
          gl.enableVertexAttribArray(location);
          gl.vertexAttribPointer(location, size, gl.FLOAT, false, 13 * 4, offset * 4);
          return { location, size, offset: offset * 4 };
        });
        if (vertices) gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
        motionBuffer = gl.createBuffer();
        if (!motionBuffer) throw new Error('Motion buffer unavailable');
        gl.bindBuffer(gl.ARRAY_BUFFER, motionBuffer);
        motionAttributes = [['aScreen', 4, 0], ['aEnergy', 1, 16]].map(([name, size, offset]) => {
          const location = gl.getAttribLocation(program, name);
          if (location < 0) throw new Error('Motion attribute unavailable');
          return { location, size, offset };
        });
        if (positions) gl.bufferData(gl.ARRAY_BUFFER, positions.byteLength, gl.DYNAMIC_DRAW);
        uniforms = {};
        ['uViewport', 'uCamera', 'uPointer', 'uHover', 'uTime', 'uIntro', 'uScroll', 'uDpr', 'uPointMax', 'uMobile', 'uRtl', 'uScene', 'uReading', 'uEdge', 'uJourney'].forEach(name => {
          uniforms[name] = gl.getUniformLocation(program, name);
          if (uniforms[name] === null) throw new Error('Uniform unavailable');
        });
        maxPoint = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)[1];
        gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND);
        // Canvas opaque : évite la seconde prémultiplication du compositeur HTML.
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE); gl.clearColor(0.025, 0.04, 0.065, 1);
        post = createPost();
        if (hasHero && window.createGalaxyVolume) {
          try {
            volume = window.createGalaxyVolume(gl, compile, screenVertex, heroMaskSource, spiral, stage.clientWidth <= 900);
          } catch (error) {
            // Les étoiles restent autonomes sur les GPU limités.
            console.warn('Galaxy volume unavailable', error);
          }
          canvas.dataset.volume = volume ? 'active' : 'unavailable';
        }
        if (!post) canvas.dataset.bloom = 'unavailable';
        return true;
      } catch (_) {
        freeResources(); return false;
      } finally {
        if (vs) gl.deleteShader(vs);
        if (fs) gl.deleteShader(fs);
      }
    }
    function setAvailability(value) {
      available = value;
      canvas.hidden = !value;
      if (surface) surface.hidden = !value;
      if (hint) hint.hidden = !value;
      if (replay) replay.hidden = !value;
      document.body.classList.toggle('galaxy-unavailable', !value);
      canvas.dataset.renderer = value ? 'webgl' : 'fallback';
      updateControls();
    }
    function measureScene() {
      const probe = height * 0.46;
      const sections = chapters.map(element => ({ element, top: element.getBoundingClientRect().top }));
      let index = 0;
      while (index < sections.length - 1 && sections[index + 1].top <= probe) index++;
      const current = sections[index], next = sections[index + 1];
      const name = current ? current.element.dataset.cosmos : 'reading';
      const a = profiles[name] || profiles.reading;
      const b = next ? profiles[next.element.dataset.cosmos] || profiles.reading : a;
      let blend = next ? smooth((probe - current.top) / Math.max(1, next.top - current.top)) : 0;
      if (reduced) blend = blend > 0.5 ? 1 : 0;
      for (const key of Object.keys(a)) scene[key] = a[key] + (b[key] - a[key]) * blend;
      travel = index + blend;
      canvas.dataset.composition = name;
    }
    function measure() {
      needsMeasure = false;
      width = Math.max(1, stage.clientWidth || window.innerWidth);
      height = Math.max(1, stage.clientHeight || window.innerHeight);
      mobile = width <= 900; rtl = root.dir === 'rtl';
      dpr = Math.min(window.devicePixelRatio || 1, mobile ? 1.5 : 1.75);
      surfaceRect = sceneWindow ? sceneWindow.getBoundingClientRect() : { left:0, top:0, right:width, bottom:height, width, height };
      const heroRect = hasHero ? hero.getBoundingClientRect() : null;
      // Le mouvement commence dans l'accueil et se termine sur le premier
      // chapitre. Les coordonnées du téléphone incluent son positionnement sticky.
      const chapter = journey?.getBoundingClientRect();
      const halo = journeyHalo?.getBoundingClientRect();
      const scrolled = heroRect ? Math.max(0, -heroRect.top) : 0;
      const span = mobile ? surfaceRect.bottom + scrolled + height * .12 : chapter ? chapter.top + scrolled : height;
      scrollProgress = heroRect ? smooth(scrolled / Math.max(1, span)) : 1;
      const follow = mobile || reduced ? 0 : scrolled * .79;
      view.edgeX = (rtl ? width - surfaceRect.right : surfaceRect.left) - Math.min(42, surfaceRect.width * .055);
      view.edgeY = surfaceRect.bottom - 12 + follow;
      anchorX = surfaceRect.left + surfaceRect.width * .5;
      anchorY = surfaceRect.top + surfaceRect.height * .435 + follow;
      scale = Math.max(1, Math.min(surfaceRect.width * .49, surfaceRect.height * .59));
      view.trustTop = heroRect?.bottom ?? -1000;
      view.trustBottom = chapter?.top ?? -1000;
      view.ring = 0;
      view.link = 0;
      if (chapter && !reduced) {
        if (halo?.width) {
          view.haloX = halo.left + halo.width * .5;
          view.haloY = halo.top + halo.height * .5;
          view.haloR = halo.width * .5;
          view.ring = smooth((height * 1.22 - view.haloY) / (height * .71));
          view.link = smooth((view.haloY + 40) / (height * .45));
        } else {
          view.link = smooth((chapter.top + height * .28) / (height * .82));
        }
      }
      if (heroRect && heroRect.bottom < 0) cancelDrag();
      measureScene(); updateControls();
      if (!available || lost) return;
      const w = Math.round(width * dpr), h = Math.round(height * dpr);
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      gl.viewport(0, 0, w, h);
      resizeTargets(w, h);
      const nextQuality = mobile ? 'compact' : 'full';
      if (quality !== nextQuality) {
        quality = nextQuality; vertices = buildGeometry(mobile);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
        gl.bindBuffer(gl.ARRAY_BUFFER, motionBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, positions.byteLength, gl.DYNAMIC_DRAW);
        canvas.dataset.particles = String(vertexCount);
      }
    }
    function draw() {
      if (!available || lost || !program || !pageActive || document.hidden) return;
      updateParticles(playing() ? clamp(time - simulatedTime, 0, .05) : 0);
      simulatedTime = time;
      const hasBloom = post && targets.length === 5;
      gl.bindFramebuffer(gl.FRAMEBUFFER, hasBloom ? targets[0].framebuffer : null);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(hasBloom ? 0 : 0.016, hasBloom ? 0 : 0.026, hasBloom ? 0 : 0.037, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (volume) volume.draw(view, width, height, mobile, rtl);
      gl.useProgram(program);
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      attributes.forEach(attribute => {
        gl.enableVertexAttribArray(attribute.location);
        gl.vertexAttribPointer(attribute.location, attribute.size, gl.FLOAT, false, 52, attribute.offset);
      });
      gl.bindBuffer(gl.ARRAY_BUFFER, motionBuffer);
      motionAttributes.forEach(attribute => {
        gl.enableVertexAttribArray(attribute.location);
        gl.vertexAttribPointer(attribute.location, attribute.size, gl.FLOAT, false, 20, attribute.offset);
      });
      gl.uniform2f(uniforms.uViewport, width, height);
      gl.uniform2f(uniforms.uEdge, view.edgeX, view.edgeY);
      gl.uniform4f(uniforms.uJourney, view.link, view.trustTop, view.trustBottom, view.ring);
      gl.uniform2f(uniforms.uCamera, view.tilt, view.roll);
      gl.uniform2f(uniforms.uPointer, pointerX, pointerY);
      gl.uniform1f(uniforms.uHover, cursor && playing() ? 1 : 0);
      gl.uniform4f(uniforms.uScene, scene.ribbon, scene.orbit, scene.light, scene.spread);
      gl.uniform2f(uniforms.uReading, rtl ? 1 - scene.clearX : scene.clearX, mobile ? Math.min(scene.clearWidth, 0.28) : scene.clearWidth);
      gl.uniform1f(uniforms.uTime, time);
      gl.uniform1f(uniforms.uIntro, reduced ? 1 : intro);
      // Sans mouvement, on change de composition sans dispersion interpolée.
      gl.uniform1f(uniforms.uScroll, reduced ? (scrollProgress > 0.5 ? 1 : 0) : scrollProgress);
      gl.uniform1f(uniforms.uDpr, dpr);
      gl.uniform1f(uniforms.uPointMax, maxPoint);
      gl.uniform1f(uniforms.uMobile, mobile ? 1 : 0); gl.uniform1f(uniforms.uRtl, rtl ? 1 : 0);
      gl.drawArrays(gl.POINTS, 0, view.alpha > 0 ? vertexCount : fieldStart);
      if (hasBloom) composite();
    }
    function playing() {
      return available && !lost && !paused && !reduced && pageActive && !document.hidden;
    }
    function tick(timestamp) {
      frame = 0;
      if (needsMeasure) measure();
      const animate = playing();
      if (animate) {
        const dt = lastTime ? clamp((timestamp - lastTime) / 1000, 0, 0.05) : 0;
        lastTime = timestamp; time += dt; intro = Math.min(1, intro + dt / 4.2);
        if (flight < 1) {
          flight = Math.min(1, flight + dt / 4);
          if (flight === 1) sceneWindow.classList.remove('diving');
        }
        scrollCooldown = Math.max(0, scrollCooldown - dt);
        const damping = 1 - Math.exp(-dt * 5.5);
        pointerX += (hoverX - pointerX) * damping;
        pointerY += (hoverY - pointerY) * damping;
        // Conserver l'élan du dernier geste, puis revenir à l'inclinaison de repos.
        if (!drag && returning) {
          const brake = Math.exp(-dt * 3.8);
          targetYaw += velocityYaw * (1 - brake) / 3.8;
          targetPitch = clamp(targetPitch * Math.exp(-dt * 1.15) + velocityPitch * dt, -.95, .60);
          velocityYaw *= brake;
          velocityPitch *= brake;
        }
        // Recadrer les deux angles ensemble pour ne jamais bloquer les tours successifs.
        if (Math.abs(yaw) > Math.PI) {
          const turns = Math.round(yaw / TAU) * TAU;
          yaw -= turns; targetYaw -= turns;
        }
        yaw += (targetYaw - yaw) * (1 - Math.exp(-dt * (returning ? 5.5 : 14)));
        pitch += (targetPitch - pitch) * (1 - Math.exp(-dt * (returning ? 5.5 : 14)));
      } else lastTime = 0;
      // Le fond de lecture reste animé à 30 images/s ; priorité au contenu et à la batterie.
      const interval = scrollProgress > 0.95 || mobile ? 1000 / 30 : 1000 / 60;
      if (dirty || (animate && timestamp - lastDraw >= interval - 1)) { draw(); lastDraw = timestamp; }
      dirty = false;
      if (animate) frame = requestAnimationFrame(tick);
    }
    function schedule(measureLayout = false) {
      dirty = true; needsMeasure = needsMeasure || measureLayout;
      if (!pageActive || document.hidden || lost) return;
      if (!frame) frame = requestAnimationFrame(tick);
    }
    function stop() {
      if (frame) cancelAnimationFrame(frame);
      frame = 0; lastTime = 0; lastDraw = 0;
    }
    function releaseDrag() {
      if (!drag) return;
      const id = drag.id; drag = null;
      returning = true; previousCursor = null;
      surface.dataset.dragging = 'false';
      if (surface.hasPointerCapture && surface.hasPointerCapture(id)) surface.releasePointerCapture(id);
    }
    function updateControls() {
      if (surface) surface.disabled = !available || paused || reduced || lost || scrollProgress > 0.9;
      if (replay) {
        replay.disabled = !available || paused || reduced || lost;
        replay.hidden = !available || scrollProgress > 0.12;
      }
      if (hint) hint.style.opacity = paused || reduced ? '0' : String(1 - smooth(scrollProgress / .055));
      if (!motion) return;
      motion.setAttribute('aria-pressed', String(paused));
      const label = motion.querySelector('span[data-i18n]');
      const icon = motion.querySelector('i');
      const key = paused ? 'motion_play' : 'motion_pause';
      if (label) {
        label.dataset.i18n = key;
        label.textContent = typeof window.i18nT === 'function' ? window.i18nT(key) : paused ? 'Reprendre les animations' : 'Mettre les animations en pause';
        motion.setAttribute('aria-label', label.textContent);
      }
      if (icon) { icon.classList.toggle('fa-play', paused); icon.classList.toggle('fa-pause', !paused); }
    }
    function setPause(value) {
      paused = value; root.classList.toggle('motion-paused', paused);
      try { sessionStorage.setItem('hq-motion-paused', String(paused)); } catch (_) { /* Stockage facultatif. */ }
      if (paused) { releaseDrag(); velocityYaw = velocityPitch = 0; previousCursor = cursor = null; }
      updateControls();
      window.dispatchEvent(new CustomEvent('hq:motionchange', { detail: { paused } }));
      stop(); schedule();
    }
    function resetView(restart) {
      releaseDrag();
      clearMomentum(); returning = true;
      targetYaw = targetPitch = velocityYaw = velocityPitch = hoverX = hoverY = 0;
      flight = 1;
      sceneWindow.classList.remove('diving');
      if (restart) { intro = 0; time = simulatedTime = 0; yaw = pitch = pointerX = pointerY = 0; }
      schedule();
    }
    // Même action au clic, au toucher et par activation clavier du bouton.
    surface?.addEventListener('click', event => {
      if (!playing() || (event.detail > 0 && dragged) || flight < 1) return;
      flight = 0;
      sceneWindow.classList.add('diving');
      schedule();
    });
    surface?.addEventListener('pointerdown', event => {
      if (!playing() || (event.button !== undefined && event.button !== 0) || event.isPrimary === false) return;
      velocityYaw = velocityPitch = 0;
      dragged = returning = false; previousCursor = cursor = null;
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY, t: event.timeStamp, touch: event.pointerType === 'touch', accepted: event.pointerType !== 'touch' };
      if (drag.accepted) { surface.setPointerCapture(event.pointerId); surface.dataset.dragging = 'true'; }
    });
    surface?.addEventListener('pointermove', event => {
      if (!drag || event.pointerId !== drag.id || !playing()) return;
      if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) >= 8) dragged = true;
      if (!drag.accepted) {
        const dx = Math.abs(event.clientX - drag.startX), dy = Math.abs(event.clientY - drag.startY);
        if (dy > 8 && dy > dx) { releaseDrag(); return; }
        if (dx < 8) return;
        drag.accepted = true; surface.setPointerCapture(event.pointerId); surface.dataset.dragging = 'true';
      }
      const deltaX = event.clientX - drag.x, deltaY = event.clientY - drag.y;
      const dt = clamp((event.timeStamp - drag.t) / 1000, 0.008, 0.08);
      // Les angles pilotent la vue. Une rotation négative fait suivre
      // le premier plan au pointeur, y compris pendant l'élan au relâchement.
      const turn = -deltaX * (mobile ? .009 : .006), tilt = -deltaY * .005;
      targetYaw += turn;
      targetPitch = clamp(targetPitch + tilt, -.95, .60);
      velocityYaw = clamp(turn / dt, -2.5, 2.5);
      velocityPitch = clamp(tilt / dt, -1.5, 1.5);
      drag.x = event.clientX; drag.y = event.clientY; drag.t = event.timeStamp;
    });
    surface?.addEventListener('pointerup', event => {
      if (drag && event.pointerId === drag.id) {
        // Un geste arrêté avant le relâchement ne doit pas créer un élan tardif.
        if (event.timeStamp - drag.t > 100) velocityYaw = velocityPitch = 0;
        releaseDrag();
      }
    });
    const cancelDrag = () => { releaseDrag(); velocityYaw = velocityPitch = 0; };
    surface?.addEventListener('pointercancel', cancelDrag);
    surface?.addEventListener('lostpointercapture', () => { if (drag) cancelDrag(); });
    surface?.addEventListener('keydown', event => {
      if (!playing()) return;
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'Escape'].includes(event.key)) return;
      event.preventDefault(); cancelDrag();
      returning = false;
      if (event.key === 'Home' || event.key === 'Escape') resetView(false);
      else if (event.key === 'ArrowLeft') targetYaw += 0.16;
      else if (event.key === 'ArrowRight') targetYaw -= 0.16;
      else targetPitch = clamp(targetPitch + (event.key === 'ArrowUp' ? 0.12 : -0.12), -.95, .60);
      schedule();
    });
    window.addEventListener('pointermove', event => {
      if (event.buttons > 0) { cursor = previousCursor = null; return; }
      if (!playing() || drag || event.pointerType === 'touch' || event.isPrimary === false) return;
      // Écoute passive sur toute la page : ne capture ni liens, ni sélection, ni scroll.
      hoverX = clamp(event.clientX / width * 2 - 1, -1, 1);
      hoverY = clamp(event.clientY / height * 2 - 1, -1, 1);
      cursor = { x:event.clientX, y:event.clientY };
    }, { passive: true });
    window.addEventListener('pointerdown', () => { cursor = previousCursor = null; }, { passive:true });
    window.addEventListener('pointerout', event => { if (!event.relatedTarget) { hoverX = hoverY = 0; previousCursor = cursor = null; } }, { passive:true });
    window.addEventListener('blur', () => { hoverX = hoverY = 0; cancelDrag(); clearMomentum(); });
    if (replay) replay.addEventListener('click', () => { if (!paused && !reduced) resetView(true); });
    if (motion) motion.addEventListener('click', () => setPause(!paused));
    window.addEventListener('scroll', () => { scrollCooldown = .12; previousCursor = null; schedule(true); }, { passive: true });
    window.addEventListener('resize', () => { clearMomentum(); schedule(true); }, { passive: true });
    window.addEventListener('hq:languagechange', () => { updateControls(); schedule(true); });
    const onReduced = event => {
      reduced = event.matches;
      if (reduced) { sceneWindow?.classList.remove('diving'); intro = flight = 1; hoverX = hoverY = pointerX = pointerY = 0; cancelDrag(); clearMomentum(); }
      updateControls(); stop(); schedule();
    };
    if (media.addEventListener) media.addEventListener('change', onReduced);
    else media.addListener(onReduced);
    document.addEventListener('visibilitychange', () => { cancelDrag(); clearMomentum(); stop(); if (!document.hidden) schedule(true); });
    window.addEventListener('pagehide', event => {
      try { sessionStorage.setItem('hq-cosmos-time', String(time)); } catch (_) { /* Stockage facultatif. */ }
      pageActive = false; cancelDrag(); stop();
      if (!event.persisted) freeResources();
    });
    window.addEventListener('pageshow', event => {
      pageActive = true;
      if (event.persisted) {
        try {
          const savedTime = sessionStorage.getItem('hq-cosmos-time');
          if (savedTime !== null) time = clamp(Number(savedTime) || 0, 0, 100000);
          const savedPause = sessionStorage.getItem('hq-motion-paused');
          if (savedPause !== null) setPause(savedPause === 'true');
        } catch (_) { /* Le retour arrière fonctionne aussi sans stockage. */ }
      }
      if (gl && !program && !lost) setAvailability(createResources());
      schedule(true);
    });
    canvas.addEventListener('webglcontextlost', event => {
      event.preventDefault(); lost = true; cancelDrag(); stop();
      program = null; buffer = null; motionBuffer = null; post = null; volume = null; targets = []; targetWidth = targetHeight = 0;
      clearMomentum();
      setAvailability(false);
    });
    canvas.addEventListener('webglcontextrestored', () => {
      lost = false; setAvailability(createResources()); schedule(true);
    });
    if ('ResizeObserver' in window) {
      const observer = new ResizeObserver(() => schedule(true));
      observer.observe(document.body);
      if (sceneWindow) observer.observe(sceneWindow);
    }
    if (document.fonts) document.fonts.ready.then(() => schedule(true));
    try {
      gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' });
    } catch (_) { gl = null; }
    setAvailability(Boolean(gl && createResources()));
    setPause(paused); schedule(true);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})(Math);
