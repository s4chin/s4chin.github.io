(function() {
  const canvas = document.getElementById('liquid-canvas');
  const fallbackImg = document.getElementById('photo');

  const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
  if (!gl) {
    canvas.classList.add('hidden');
    fallbackImg.classList.add('visible');
    return;
  }

  const PARTICLE_COUNT = 50000;
  const PARTICLE_SIZE = 3.0;
  const DISPERSE_STRENGTH = 0.045;
  const EXPLODE_STRENGTH = 0.25;
  const RETURN_SPEED = 0.35;
  const FRICTION = 0.96;

  let particles = null;
  let imageData = null;
  let isDragging = false;
  let mousePos = { x: 0, y: 0 };
  let imageLoaded = false;
  let dpr = 1;
  let lastClickTime = 0;
  let canvasWidth = 0;
  let canvasHeight = 0;

  const circleRadiusPx = 110;

  const vertexShaderSource = `
    attribute vec2 a_position;
    attribute vec3 a_color;
    uniform float u_pointSize;
    varying vec3 v_color;
    void main() {
      gl_Position = vec4(a_position, 0.0, 1.0);
      gl_PointSize = u_pointSize;
      v_color = a_color;
    }
  `;

  const fragmentShaderSource = `
    precision mediump float;
    varying vec3 v_color;
    void main() {
      vec2 coord = gl_PointCoord - vec2(0.5);
      float dist = length(coord);
      if (dist > 0.5) discard;
      float alpha = 1.0 - smoothstep(0.2, 0.5, dist);
      gl_FragColor = vec4(v_color, alpha);
    }
  `;

  function createShader(gl, type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.error('Shader error:', gl.getShaderInfoLog(shader));
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  }

  function createProgram(gl, vs, fs) {
    const program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.error('Program error:', gl.getProgramInfoLog(program));
      return null;
    }
    return program;
  }

  const vertexShader = createShader(gl, gl.VERTEX_SHADER, vertexShaderSource);
  const fragmentShader = createShader(gl, gl.FRAGMENT_SHADER, fragmentShaderSource);

  if (!vertexShader || !fragmentShader) {
    canvas.classList.add('hidden');
    fallbackImg.classList.add('visible');
    return;
  }

  const program = createProgram(gl, vertexShader, fragmentShader);
  if (!program) {
    canvas.classList.add('hidden');
    fallbackImg.classList.add('visible');
    return;
  }

  const positionLocation = gl.getAttribLocation(program, 'a_position');
  const colorLocation = gl.getAttribLocation(program, 'a_color');
  const pointSizeLocation = gl.getUniformLocation(program, 'u_pointSize');

  const positionBuffer = gl.createBuffer();
  const colorBuffer = gl.createBuffer();

  class Particle {
    constructor(x, y, color) {
      this.px = x;
      this.py = y;
      this.originPx = x;
      this.originPy = y;
      this.vx = 0;
      this.vy = 0;
      this.color = color;
    }
  }

  function setupCanvas() {
    dpr = window.devicePixelRatio || 1;
    canvasWidth = window.innerWidth;
    canvasHeight = window.innerHeight;
    canvas.width = canvasWidth * dpr;
    canvas.height = canvasHeight * dpr;
    gl.viewport(0, 0, canvas.width, canvas.height);
  }

  function sampleImage(img) {
    const sampleCanvas = document.createElement('canvas');
    const size = 300;
    sampleCanvas.width = size;
    sampleCanvas.height = size;
    const ctx = sampleCanvas.getContext('2d');

    ctx.drawImage(img, 0, 0, size, size);
    imageData = ctx.getImageData(0, 0, size, size);

    createParticles();
  }

  function createParticles() {
    particles = [];

    const gridSize = Math.ceil(Math.sqrt(PARTICLE_COUNT * 1.3));

    for (let gy = 0; gy < gridSize && particles.length < PARTICLE_COUNT; gy++) {
      for (let gx = 0; gx < gridSize && particles.length < PARTICLE_COUNT; gx++) {
        const localX = (gx + 0.5) / gridSize + (Math.random() - 0.5) / gridSize * 0.5;
        const localY = (gy + 0.5) / gridSize + (Math.random() - 0.5) / gridSize * 0.5;

        const dx = localX - 0.5;
        const dy = localY - 0.5;
        const dist = Math.sqrt(dx * dx + dy * dy);

        if (dist > 0.5) continue;

        const px = (localX - 0.5) * circleRadiusPx * 2;
        const py = (localY - 0.5) * circleRadiusPx * 2;

        const imgX = Math.floor(Math.max(0, Math.min(299, localX * 300)));
        const imgY = Math.floor(Math.max(0, Math.min(299, localY * 300)));
        const idx = (imgY * 300 + imgX) * 4;

        const r = imageData.data[idx] / 255;
        const g = imageData.data[idx + 1] / 255;
        const b = imageData.data[idx + 2] / 255;

        particles.push(new Particle(px, py, [r, g, b]));
      }
    }

    updateColorBuffer();
  }

  function updateColorBuffer() {
    const colors = new Float32Array(particles.length * 3);

    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      colors[i * 3] = p.color[0];
      colors[i * 3 + 1] = p.color[1];
      colors[i * 3 + 2] = p.color[2];
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, colorBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, colors, gl.STATIC_DRAW);
  }

  function explodeParticles(originX, originY) {
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];

      const dx = p.px - originX;
      const dy = p.py - originY;
      const dist = Math.sqrt(dx * dx + dy * dy);

      const minDist = 10;
      const effectiveDist = Math.max(dist, minDist);
      const force = (EXPLODE_STRENGTH * 8000) / effectiveDist * (0.5 + Math.random());

      const angle = Math.atan2(dy, dx) + (Math.random() - 0.5) * 0.5;

      p.vx += Math.cos(angle) * force;
      p.vy += Math.sin(angle) * force;
    }
  }

  function updatePositions() {
    const positions = new Float32Array(particles.length * 2);

    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];

      if (isDragging) {
        const dx = p.px - mousePos.x;
        const dy = p.py - mousePos.y;
        const dist = Math.sqrt(dx * dx + dy * dy);

        const minDist = 20;
        const effectiveDist = Math.max(dist, minDist);
        const force = (DISPERSE_STRENGTH * 15000) / (effectiveDist * effectiveDist);

        const angle = Math.atan2(dy, dx);
        const randAngle = angle + (Math.random() - 0.5) * 0.3;

        p.vx += Math.cos(randAngle) * force;
        p.vy += Math.sin(randAngle) * force;
      }

      const returnDx = p.originPx - p.px;
      const returnDy = p.originPy - p.py;

      p.vx += returnDx * RETURN_SPEED;
      p.vy += returnDy * RETURN_SPEED;

      p.vx *= FRICTION;
      p.vy *= FRICTION;

      p.px += p.vx;
      p.py += p.vy;

      positions[i * 2] = (p.px / canvasWidth) * 2;
      positions[i * 2 + 1] = -(p.py / canvasHeight) * 2;
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, positions, gl.DYNAMIC_DRAW);
  }

  function render() {
    if (!imageLoaded || !particles) {
      requestAnimationFrame(render);
      return;
    }

    updatePositions();

    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    gl.useProgram(program);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    gl.uniform1f(pointSizeLocation, PARTICLE_SIZE * dpr);

    gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
    gl.enableVertexAttribArray(positionLocation);
    gl.vertexAttribPointer(positionLocation, 2, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, colorBuffer);
    gl.enableVertexAttribArray(colorLocation);
    gl.vertexAttribPointer(colorLocation, 3, gl.FLOAT, false, 0, 0);

    gl.drawArrays(gl.POINTS, 0, particles.length);

    requestAnimationFrame(render);
  }

  const image = new Image();
  image.crossOrigin = 'anonymous';

  image.onload = function() {
    imageLoaded = true;
    setupCanvas();
    sampleImage(image);
    canvas.classList.add('interactive');
    requestAnimationFrame(render);
  };

  image.onerror = function() {
    const placeholderCanvas = document.createElement('canvas');
    placeholderCanvas.width = 300;
    placeholderCanvas.height = 300;
    const ctx = placeholderCanvas.getContext('2d');
    const gradient = ctx.createLinearGradient(0, 0, 300, 300);
    gradient.addColorStop(0, '#E8E8ED');
    gradient.addColorStop(1, '#D2D2D7');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 300, 300);

    imageLoaded = true;
    imageData = ctx.getImageData(0, 0, 300, 300);

    setupCanvas();
    createParticles();
    canvas.classList.add('interactive');
    requestAnimationFrame(render);
  };

  image.src = 'photo.jpg';

  function getCoords(e) {
    const rect = canvas.getBoundingClientRect();
    let clientX, clientY;

    if (e.touches && e.touches.length > 0) {
      clientX = e.touches[0].clientX;
      clientY = e.touches[0].clientY;
    } else {
      clientX = e.clientX;
      clientY = e.clientY;
    }

    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;

    return {
      x: clientX - centerX,
      y: clientY - centerY
    };
  }

  function onStart(e) {
    e.preventDefault();

    const now = Date.now();
    const coords = getCoords(e);

    if (now - lastClickTime < 300) {
      explodeParticles(coords.x, coords.y);
      lastClickTime = 0;
    } else {
      lastClickTime = now;
      isDragging = true;
      mousePos = coords;
    }
  }

  function onMove(e) {
    if (!isDragging) return;
    e.preventDefault();
    mousePos = getCoords(e);
  }

  function onEnd() {
    isDragging = false;
  }

  canvas.addEventListener('mousedown', onStart);
  canvas.addEventListener('mousemove', onMove);
  canvas.addEventListener('mouseup', onEnd);
  canvas.addEventListener('mouseleave', onEnd);

  canvas.addEventListener('touchstart', onStart, { passive: false });
  canvas.addEventListener('touchmove', onMove, { passive: false });
  canvas.addEventListener('touchend', onEnd);
  canvas.addEventListener('touchcancel', onEnd);

  window.addEventListener('resize', function() {
    if (imageLoaded && imageData) {
      setupCanvas();
      createParticles();
    }
  });
})();
