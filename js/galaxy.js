/* Nébuleuse de l'accueil. Les bras sont calculés une seule fois dans une
 * texture de densité. La caméra traverse ensuite plusieurs couches de gaz
 * et de poussière, dans le même repère que les étoiles de ambient.js. */
window.createGalaxyVolume = (gl, compile, vertexSource, heroMaskSource, spiral, compact) => {
  'use strict';
  const densitySource = `
    precision highp float;
    varying mediump vec2 vUv;
    uniform sampler2D uNoise;

    float noise(vec2 p) {
      return texture2D(uNoise, (p + 0.5) / 256.0).r - 0.5;
    }
    float clouds(vec2 p) {
      float sum = 0.0, weight = 1.0;
      for (int i = 0; i < 6; i++) {
        sum += noise(p) * weight;
        p = mat2(1.63, 1.24, -1.24, 1.63) * p + 1.73;
        weight *= 0.64;
      }
      return sum;
    }
    void main() {
      vec2 p = (vUv - 0.5) * 2.6;
      float r = length(p);
      float az = atan(p.y, p.x);
      float angle = az - ${spiral.rate.toFixed(3)} * log(1.0 + r * ${spiral.bend.toFixed(3)});
      vec2 along = vec2(cos(angle), sin(angle));
      // Des filaments cisaillés dans le sens de rotation du disque.
      vec2 flow = along * (0.25 + 0.8 * r);
      float curl = clouds(p * 5.5);
      float gas = clouds(p * 15.0 + curl * 0.55);
      float detail = clouds(flow * 32.0 + gas * 0.8 + curl);
      float grain = noise(p * 412.0);
      float t = angle + curl * 0.31 + gas * 0.21 + detail * 0.095;
      float arms = sin(t);
      float ridge = exp(-arms * arms * 14.0);
      float split = sin(t - 0.93 - 0.48 * sin(r * 7.0 + az));
      float spur = exp(-split * split * 18.0);
      float filaments = sin(t * 3.0 + 1.5 * curl + detail * 0.5);
      float width = 1.0 - smoothstep(0.54, 1.21, r + curl * 0.12 + gas * 0.05);
      float density = (0.045 + 0.59 * ridge + 0.265 * spur + 0.087 * filaments * filaments)
                    * width * exp(1.47 * gas + 1.18 * detail + 0.88 * grain);
      float lane = sin(t + 0.265 + gas * 0.23);
      float dust = exp(-lane * lane * 26.0) + 0.35 * spur + 0.1;
      dust *= smoothstep(0.02, 0.21, r) * width * exp(gas * 1.65 + detail * 1.27);
      float cold = smoothstep(0.24, 0.57, r + gas * 0.25 + curl * 0.15);
      float knots = smoothstep(0.18, 0.91, detail + gas * 0.38 + curl * 0.94);
      float amber = (1.0 - cold) * (0.37 + 0.63 * ridge) + 0.14 * spur;
      // Émission chaude, hydrogène bleu, régions ionisées et absorption.
      gl_FragColor = vec4(sqrt(density * vec3(amber, cold, knots) * 0.44), dust * 0.95);
    }
  `;
  const volumeSource = `
    precision highp float;
    varying mediump vec2 vUv;
    ${heroMaskSource}
    uniform sampler2D uDensity;
    uniform vec2 uSize, uCenter;
    uniform vec4 uCamera;
    uniform vec3 uAngles;
    uniform vec2 uFade;
    uniform vec3 uEye;
    uniform float uStretch;
    uniform vec4 uWake;
    // Les deux canaux contiennent deux tranches voisines d'un bruit 3D.
    // La nébuleuse reste à sa place lorsque le regard change d'angle.
    uniform sampler2D uMist;
    float mist(vec3 p) {
      vec3 cell = floor(p);
      vec3 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      vec2 uv = cell.xy + f.xy + cell.z * vec2(37.0, 17.0);
      vec2 pair = texture2D(uMist, (uv + .5) / 256.0).ra;
      return mix(pair.x, pair.y, f.z);
    }

    mat2 rotate(float a) { return mat2(cos(a), sin(a), -sin(a), cos(a)); }

    void main() {
      vec2 pixel = vec2(vUv.x, 1.0 - vUv.y) * uSize;
      // Légère perturbation du gaz dans le sillage de la poussière.
      vec2 ray = pixel - uWake.xy;
      float push = uWake.w * (1.0 - smoothstep(0.0, uWake.z, length(ray)));
      vec2 sky = pixel - uCenter - ray * (0.55 * push);
      sky.x /= uStretch;
      vec2 q = rotate(-uAngles.z) * sky / uCamera.x;
      float ci = cos(uAngles.y), si = sin(uAngles.y);
      float d = length(q);
      float glow = length(q * vec2(1.0, 1.28));
      float mask = uFade.x * galaxyMask(pixel, uSize.x, uFade.y, uCamera.w);
      if (mask < 0.001 || d > 2.0) discard;
      // Intersection du rayon avec les couches de la nébuleuse, de l'arrière
      // vers l'observateur. uEye.z varie aussi pendant l'approche.
      float slope = uEye.z * ci + (q.y - uEye.y) * si;
      float altitude = uEye.z * ci - uEye.y * si;
      mat2 spin = rotate(-uAngles.x);
      vec3 color = vec3(0.042, 0.066, 0.145) * exp(-1.72 * glow * glow);
      float bulge = length(q * vec2(1.0, 1.31));
      color += vec3(0.63, 0.275, 0.074) * exp(-7.3 * bulge);
      float pulse = uCamera.z;
      float t = uCamera.y;
      if (slope > 0.001) {
        const int steps = ${compact ? 4 : 6};
        for (int i = -steps; i <= steps; i++) {
          float h = float(i) * (.32 + .23 * pow(abs(float(i)) / float(steps), 3.0)) / float(steps);
          float k = (altitude - h) / slope;
          vec2 plane = uEye.xy + k * (q - uEye.xy);
          vec2 pos = spin * vec2(plane.x, plane.y * ci + uEye.z * si * (1.0 - k));
          float r = length(pos);
          if (r > 1.32 || k < 0.0) continue;
          // Suivre la courbure et la rotation différentielle des étoiles.
          float phase = r * 6.2 + t * .46;
          float warp = .145 * dot(pos, vec2(sin(phase), cos(phase))) + .14 * pos.x * pos.y;
          float offset = h - warp;
          float flow = t * .064 + .31 * sin(t * .51 + r * 4.4) + .13 * sin(r * 7.3 - t * .38);
          vec2 pattern = rotate(-flow - offset * 1.38) * pos;
          vec4 layer = texture2D(uDensity, 0.5 + pattern / 2.6, abs(offset) * 13.0 - .78);
          vec3 gas = layer.rgb * layer.rgb;
          vec3 light = gas.x * vec3(1.25, 0.55, 0.15)
                     + gas.y * vec3(0.115, 0.56, 1.25)
                     + gas.z * vec3(1.25, 0.37, 0.67);
          float width = .079 + .034 * r;
          float z = offset / width;
          float mass = exp(-z * z) * .188 / (float(steps) * width);
          // Nappes de poussière et de gaz au-dessus et sous les bras.
          vec3 cloud = vec3(mix(pattern, pos, .24) * 4.7, h * 3.3) + vec3(7.5, 23.7, t * .042);
          float billow = mist(cloud) + .51 * mist(cloud * 2.36) + .35 * mist(cloud * 6.1);
          float density = smoothstep(.78, 1.53, billow);
          float haze = density * density * (1.0 - smoothstep(.73, 1.27, r)) * exp(-h * h * 4.5);
          float wave = (r - pulse) * 8.0;
          light *= .52 + 1.36 * density + 1.75 * exp(-wave * wave);
          vec3 veil = mix(vec3(.30,.085,.38), vec3(.035,.22,.46), smoothstep(-.4,.4,pos.x + .36 * h));
          float visible = smoothstep(.06, .48, k * uEye.z);
          color *= exp(-vec3(2.1, 2.5, 2.85) * layer.a * mass * visible);
          color += visible * (light * mass * (1.42 - ci * .36) + veil * haze * (.67 / float(steps)));
        }
      }
      // Le halo du noyau reste sphérique même lorsque le disque est vu de profil.
      float power = 1.0 + 0.045 * sin(uCamera.y * 1.8) + 0.8 * exp(-pulse * pulse * 8.0);
      vec3 sun = vec3(1.0, 0.57, 0.19);
      color += power * sun * (0.38 * exp(-12.0 * d) + 1.9 * exp(-43.0 * d));
      color += vec3(2.1, 1.67, 1.2) * exp(-d * 106.0);
      vec2 f = abs(sky / uCamera.x);
      float streak = exp(-f.y * 350.0 - f.x * 6.0) + 0.21 * exp(-f.y * 94.0 - f.x * 3.0);
      streak += 0.42 * exp(-f.x * 405.0 - f.y * 22.0);
      color += vec3(1.0, 0.71, 0.36) * streak * power * 0.72;
      gl_FragColor = vec4(color * mask, 1.0);
    }
  `;

  const vertex = compile(gl.VERTEX_SHADER, vertexSource);
  const texture = gl.createTexture();
  const noise = gl.createTexture();
  const target = gl.createFramebuffer();
  const quad = gl.createBuffer();
  let bake, render;
  function link(source) {
    const fragment = compile(gl.FRAGMENT_SHADER, source);
    const program = gl.createProgram();
    if (!program) { gl.deleteShader(fragment); throw new Error('Galaxy program unavailable'); }
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.deleteShader(fragment);
    gl.bindAttribLocation(program, 0, 'aPosition');
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      throw new Error('Galaxy shader unavailable');
    }
    return program;
  }
  function bindQuad(program) {
    gl.useProgram(program);
    gl.disable(gl.BLEND);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.activeTexture(gl.TEXTURE0);
  }
  function dispose() {
    gl.deleteTexture(noise);
    gl.deleteTexture(texture);
    gl.deleteBuffer(quad);
    if (render) gl.deleteProgram(render);
  }
  try {
    if (!texture || !noise || !quad || !target) throw new Error('Galaxy resources unavailable');
    bake = link(densitySource);
    render = link(volumeSource);
    bindQuad(bake);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 3,-1, -1,3]), gl.STATIC_DRAW);
    const pixels = new Uint8Array(2 * 256 * 256);
    let seed = 37427;
    for (let i = 0; i < pixels.length; i += 2) {
      seed = Math.imul(seed, 1664525) + 1013904223;
      pixels[i] = seed >>> 24;
    }
    for (let y = 0; y < 256; y++) {
      for (let x = 0; x < 256; x++) {
        pixels[(y * 256 + x) * 2 + 1] = pixels[(((y + 17) & 255) * 256 + ((x + 37) & 255)) * 2];
      }
    }
    gl.bindTexture(gl.TEXTURE_2D, noise);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE_ALPHA, 256, 256, 0, gl.LUMINANCE_ALPHA, gl.UNSIGNED_BYTE, pixels);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    const size = Math.min(1024, gl.getParameter(gl.MAX_TEXTURE_SIZE));
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Galaxy texture unavailable');
    gl.viewport(0, 0, size, size);
    gl.bindTexture(gl.TEXTURE_2D, noise);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.disableVertexAttribArray(0);

    const loc = name => gl.getUniformLocation(render, name);
    gl.useProgram(render);
    gl.uniform1i(loc('uMist'), 1);
    const stretch = loc('uStretch'), wake = loc('uWake');
    const viewport = loc('uSize'), center = loc('uCenter'), camera = loc('uCamera');
    const eye = loc('uEye'), angles = loc('uAngles'), fade = loc('uFade'), edge = loc('uEdge');
    function draw(view, width, height, mobile, rtl) {
      if (view.alpha <= 0) return;
      bindQuad(render);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, noise);
      gl.activeTexture(gl.TEXTURE0);
      gl.uniform2f(viewport, width, height);
      gl.uniform2f(edge, view.edgeX, view.edgeY);
      gl.uniform2f(center, view.x, view.y);
      gl.uniform1f(stretch, view.stretch);
      gl.uniform4f(wake, view.wakeX, view.wakeY, view.radius, view.wake * view.alpha);
      gl.uniform4f(camera, view.scale, view.time, view.pulse, mobile ? 1 : 0);
      gl.uniform3f(eye, view.side, view.lift, view.eye);
      gl.uniform3f(angles, view.spin, view.tilt, view.roll);
      gl.uniform2f(fade, view.alpha, rtl ? 1 : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.disableVertexAttribArray(0);
    }
    return { draw, dispose };
  } catch (error) {
    dispose();
    throw error;
  } finally {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteShader(vertex);
    if (bake) gl.deleteProgram(bake);
    gl.deleteFramebuffer(target);
  }
};
