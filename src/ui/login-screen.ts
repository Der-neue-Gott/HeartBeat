// Главный экран
import * as THREE from 'three';
import { createUnlockedAudioContext } from '../audio/audio-engine';


const DEPTH = 26;
const BEVEL = 3.5;


function applyNeonColors(geo: THREE.BufferGeometry) {
  const pos = geo.attributes.position;

  const colors = new Float32Array(pos.count * 3);
  const cCyan = new THREE.Color('#00f0ff');
  const cMagenta = new THREE.Color('#ff00e0');
  const cPurple = new THREE.Color('#7c00ff');
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const tx = THREE.MathUtils.clamp((x + 30) / 110, 0, 1);
    const ty = THREE.MathUtils.clamp((70 - y) / 115, 0, 1);
    const t = THREE.MathUtils.clamp(tx * 0.55 + ty * 0.65, 0, 1);

    if(t < 0.5) tmp.copy(cCyan).lerp(cMagenta, t * 2);
    else tmp.copy(cMagenta).lerp(cPurple, (t - 0.5) * 2);

    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}


function createNeonEnvMap(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x05020f);

  const addLightBall = (color: number, mult: number, x: number, y: number, z: number, r = 6) => {
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(r, 16, 16),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(mult) })
    );
    mesh.position.set(x, y, z);
    envScene.add(mesh);
  };

  addLightBall(0x00f0ff, 4, -10, 7, 7, 7);
  addLightBall(0xff00e0, 4, 10, -5, 6, 7);
  addLightBall(0x7c00ff, 3, 0, 3, -9, 8);
  addLightBall(0xffffff, 2.2, 0, 11, 3, 4);

  const texture = pmrem.fromScene(envScene, 0.04).texture;
  pmrem.dispose();

  return texture;
}


function buildNoteMesh(material: THREE.Material): THREE.Group {
  // внешняя группа крутится вокруг (0 0 0), внутренняя центрирует саму ноту
  const outer = new THREE.Group();
  const inner = new THREE.Group();

  inner.position.set(-27, -12, 0);
  outer.add(inner);

  const extrudeOpts  = {
    depth: DEPTH,
    bevelEnabled: true,
    bevelThickness: BEVEL,
    bevelSize: BEVEL * 0.85,
    bevelSegments: 6,
    curveSegments: 48,
  };

  
  const addShape = (shape: THREE.Shape, hasHole = false) => {
    if(hasHole && shape.holes.length) {} // holes уже добавлены в head

    const geo = new THREE.ExtrudeGeometry(shape, extrudeOpts);
    geo.translate(0, 0, -DEPTH / 2);
    applyNeonColors(geo);
    inner.add(new THREE.Mesh(geo, material));
  };


  const head = new THREE.Shape();
  head.absellipse(0, -28, 23, 16, 0, Math.PI * 2, false, 0.35);

  const hole = new THREE.Path();
  hole.absellipse(2.5, -27, 11, 7, 0, Math.PI * 2, true, 0.35);
  head.holes.push(hole);
  addShape(head, true);


  const stem = new THREE.Shape();
  stem.moveTo(17, -24);
  stem.lineTo(24, -24);
  stem.lineTo(24, 68);
  stem.quadraticCurveTo(20.5, 72, 17, 68);
  stem.closePath();
  addShape(stem);


  const flag = new THREE.Shape();
  flag.moveTo(17, 68);
  flag.bezierCurveTo(55, 68, 78, 42, 74, 6);
  flag.bezierCurveTo(68, 28, 48, 42, 24, 46);
  flag.closePath();
  addShape(flag);

  return outer;
}


function createNote3D(container: HTMLElement): () => void {
  const canvas = document.createElement('canvas');
  canvas.className = 'note-canvas';
  container.appendChild(canvas);

  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.35;

  const scene = new THREE.Scene();
  const envTex = createNeonEnvMap(renderer);
  scene.environment = envTex;

  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 1000);
  camera.position.set(0, 0, 320);

  const material = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    vertexColors: true,
    metalness: 0.45,
    roughness: 0.2,
    clearcoat: 1,
    clearcoatRoughness: 0.1,
    iridescence: 0.85,
    iridescenceIOR: 1.3,
    iridescenceThicknessMinimum: 140,
    iridescenceThicknessMaximum: 420,
    emissive: 0x1a0535,
    emissiveIntensity: 1.1,
    envMapIntensity: 2.2,
  });


  const note = buildNoteMesh(material);
  scene.add(note);

  scene.add(new THREE.AmbientLight(0x442288, 1.2));

  const cyanLight = new THREE.DirectionalLight(0x00f0ff, 3.5);
  cyanLight.position.set(-1.5, 1.5, 2);
  scene.add(cyanLight);

  const magentaLight = new THREE.DirectionalLight(0xff00e0, 3.5);
  magentaLight.position.set(1.8, -1.2, 1.5);
  scene.add(magentaLight);

  const purpleLight = new THREE.DirectionalLight(0xaa55ff, 2.5);
  purpleLight.position.set(0, 0.5, -2);
  scene.add(purpleLight);


  const resize = () => {
    const w = container.clientWidth || 180;
    const h = container.clientHeight || 210;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };

  resize();
  const ro = new ResizeObserver(resize);
  ro.observe(container);


  let raf = 0;
  const timer = new THREE.Timer();
  timer.connect(document); // чтобы после переключения вкладки не было огромного скачка времени

  const animate = () => {
    timer.update(); // обязательно (обновляет внутреннее состояние таймера)
    const t = timer.getElapsed();

    note.rotation.y = t * 0.85;
    note.rotation.x = -0.14;

    renderer.render(scene, camera);
    raf = requestAnimationFrame(animate);
  };
  
  animate();

  return () => {
    cancelAnimationFrame(raf);
    ro.disconnect();
    renderer.dispose();
    envTex.dispose();
    canvas.remove();
  };
}


export function createLoginScreen(onStart: (ctx: AudioContext) => void): { element: HTMLElement; dispose: () => void } {
  const root = document.createElement('div');
  root.className = 'login-screen';

  root.innerHTML = `
    <div class="login-aura"></div>
    <div class="note-stage">
      <div class="note-backlight"></div>
      <div class="note-mount"></div>
    </div>
    <button class="neon-btn" id="start-btn">Загрузить трек</button>
  `;

  const disposeNote = createNote3D(root.querySelector<HTMLDivElement>('.note-mount')!);

  root.querySelector<HTMLButtonElement>('#start-btn')!.addEventListener('click', () => {
    const ctx = createUnlockedAudioContext();
    onStart(ctx);
  });

  return { element: root, dispose: disposeNote };
}