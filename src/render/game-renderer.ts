// Three.js - шейдерный реактивный фон, неоновая линия попадания, ноты в 3D с аддитивным свечением, hit-кольца
// + Постобработка (Bloom, Glitch, ChromaticAberration, Vignette, Noise)
import * as THREE from 'three';
import {
  Effect,
  EffectAttribute,
  EffectComposer,
  RenderPass,
  EffectPass,
  BloomEffect,
  GlitchEffect,
  ChromaticAberrationEffect,
  VignetteEffect,
  NoiseEffect,
  BlendFunction,
} from 'postprocessing';
import type { NoteEvent } from '../game/chart';


export const LANE_X = [-20, 0, 20] as const;


export interface RenderNote {
  data: NoteEvent;
  hit: boolean;
  missed: boolean;
  mesh: THREE.Group;
}

export interface RenderFx {
  glitch: number;
  bassPump: number;
  radialBlur: number;
  chroma: number;
  flip: boolean;
  flipWarn: number;
}


class RadialPulseEffect extends Effect {
  constructor() {
    super(
      'RadialPulseEffect',
      `
        uniform float uStrength;
        uniform float uFlipFold;
        uniform float uFlipMirror;
        uniform float uFlipWarn;
        uniform float uTime;

        vec4 sampleWithRadialBlur(const in vec2 uv, const in float strength) {
          vec4 result = texture2D(inputBuffer, uv);

          if (strength >= 0.001) {
            vec2 center = vec2(0.5);
            vec2 dir = uv - center;
            vec4 sum = vec4(0.0);

            for (int i = 0; i < 2; i++) {
              float t = float(i);
              float scale = 1.0 - strength * 0.12 * t;
              sum += texture2D(inputBuffer, center + dir * scale);
            }

            result = sum / 2.0;
          }

          return result;
        }

        void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
          if (uFlipFold > 0.995 && uFlipMirror < 0.5 && uStrength < 0.001 && uFlipWarn < 0.001) {
            outputColor = inputColor;
            return;
          }

          float fold = clamp(uFlipFold, 0.002, 1.0);
          float distY = abs(uv.y - 0.5);
          float halfBand = 0.5 * fold;

          float localY = 0.5 + (uv.y - 0.5) / fold;
          if (uFlipMirror > 0.5) {
            localY = 1.0 - localY;
          }
          vec2 sceneUv = vec2(uv.x, clamp(localY, 0.0, 1.0));
          vec4 sceneCol = sampleWithRadialBlur(sceneUv, uStrength);

          float edgeDist = max(0.0, distY - halfBand);
          float core = exp(-edgeDist * 42.0);
          float halo = exp(-edgeDist * 11.0);

          float scan = 0.85 + 0.15 * sin(uv.x * 70.0 + uTime * 35.0);
          vec3 cyan = vec3(0.0, 0.94, 1.0);
          vec3 magenta = vec3(1.0, 0.0, 0.88);
          vec3 beamCol = (vec3(1.0, 0.98, 1.0) * core * 1.8 + (cyan * 0.55 + magenta * 0.45) * halo * 1.2) * scan;

          float insideMask = 1.0 - smoothstep(halfBand - 0.012, halfBand + 0.008, distY);
          vec3 col = mix(beamCol, sceneCol.rgb, insideMask);

          float sd = (distY - halfBand) * 38.0;
          float seam = exp(-sd * sd);
          col += vec3(0.7, 0.95, 1.0) * seam * (1.0 - fold) * 1.4;

          if (uFlipWarn > 0.001) {
            float edge = smoothstep(0.40, 0.5, abs(uv.y - 0.5));
            float pulse = 0.6 + 0.4 * sin(uTime * 18.0);
            col += (cyan * 0.6 + magenta * 0.4) * edge * uFlipWarn * pulse * 0.55;
          }

          outputColor = vec4(col, 1.0);
        }
      `,
      {
        attributes: EffectAttribute.CONVOLUTION,
        uniforms: new Map<string, THREE.Uniform<number>>([
          ['uStrength', new THREE.Uniform(0)],
          ['uFlipFold', new THREE.Uniform(1)],
          ['uFlipMirror', new THREE.Uniform(0)],
          ['uFlipWarn', new THREE.Uniform(0)],
          ['uTime', new THREE.Uniform(0)],
        ]),
      }
    );
  }
}


export class GameRenderer {
  public hitY = -10;
  public topY = 28;
  public isLowQuality: boolean;

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private composer: EffectComposer | null = null;

  private bloom: BloomEffect | null = null;
  private glitch: GlitchEffect | null = null;
  private glitchPass: EffectPass | null = null;
  private chroma: ChromaticAberrationEffect | null = null;
  private chromaPass: EffectPass | null = null;
  private radialPulse: RadialPulseEffect | null = null;
  private pulsePass: EffectPass | null = null;

  private bgMat: THREE.ShaderMaterial;
  private hitLine: THREE.Mesh;
  private laneMarkers: THREE.Mesh[] = [];

  private flashPool: THREE.Mesh[] = [];
  private flashLife: number[] = [];
  private notePool: RenderNote[] = [];

  private container: HTMLElement;
  private ro: ResizeObserver;
  // private onQualityChange?: (isLow: boolean) => void;

  private shake = 0;
  private lastW = 0;
  private lastH = 0;
  private baseCameraZ = 60;
  private isTouchDevice: boolean;

  // базовые и перевёрнутые координаты линии/спавна (для Low-режима)
  private baseHitY = -10;
  private baseTopY = 28;
  private flippedHitY = 10;
  private flippedTopY = -28;

  // FPS-проверка для адаптивного переключения на слабом железе
  // private fpsStartTime = 0;
  // private fpsFrameCount = 0;
  // private fpsChecked = false;

  // цветовая волна фона
  private currentColorA = new THREE.Color('#00f0ff');
  private currentColorB = new THREE.Color('#ff00e0');
  private prevColorA = new THREE.Color('#00f0ff');
  private prevColorB = new THREE.Color('#ff00e0');
  private waveColor = new THREE.Color('#ffffff');
  private readonly whiteColor = new THREE.Color(1, 1, 1);
  private readonly hslA = { h: 0, s: 0, l: 0 };
  private readonly hslB = { h: 0, s: 0, l: 0 };
  private waveActive = false;
  private waveRadius = 3.0;

  // состояния переворота (High: CRT-сворачивание; Low: вертикальный свап поля + фон)
  private flipMirror = false;
  private flipFold = 1;
  private flipAnimTime = -1;
  private flipPhase: 'collapse' | 'expand' = 'collapse';
  private targetFlip = false;
  private pendingFlip = false;


  // общая геометрия и материалы нот
  private readonly noteHaloGeometry = new THREE.RingGeometry(1.75, 2.55, 24);
  private readonly noteRingGeometry = new THREE.RingGeometry(1.15, 1.85, 32);
  private readonly noteCoreGeometry = new THREE.CircleGeometry(0.95, 24);

  // материал центральной части
  private readonly noteCoreMaterial = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  // материалы внешних колец по цветам
  private readonly noteRingMaterials = new Map<number, THREE.MeshBasicMaterial>();
  private readonly noteHaloMaterials = new Map<number, THREE.MeshBasicMaterial>();


  // constructor(container: HTMLElement, onQualityChange?: (isLow: boolean) => void) {
  constructor(container: HTMLElement) {
    this.container = container;
    // this.onQualityChange = onQualityChange;
    this.isTouchDevice = window.matchMedia('(pointer: coarse)').matches;
    // для теста лоу-режима, в консоли:
    // localStorage.setItem('heartbeat_low_quality', '1')
    this.isLowQuality = localStorage.getItem('heartbeat_low_quality') === '1';


    const canvas = document.createElement('canvas');
    canvas.className = 'game-canvas';
    container.appendChild(canvas);

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: this.isLowQuality ? 'default' : 'high-performance',
    });

    const maxPixelRatio = this.isLowQuality ? 1 : this.isTouchDevice ? 1 : 2;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxPixelRatio));

    this.renderer.toneMapping = this.isLowQuality ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 500);
    this.camera.position.set(0, 0, 60);


    // фоновый шейдер
    const bgGeo = new THREE.PlaneGeometry(260, 260);
    this.bgMat = new THREE.ShaderMaterial({
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uBeat: { value: 0 },
        uEnergy: { value: 0 },
        uGlitch: { value: 0 },
        uBassPump: { value: 0 },
        uWaveRadius: { value: 3.0 },
        uColorA: { value: this.currentColorA },
        uColorB: { value: this.currentColorB },
        uPrevColorA: { value: this.prevColorA },
        uPrevColorB: { value: this.prevColorB },
        uWaveColor: { value: this.waveColor },
        uLowQuality: { value: this.isLowQuality ? 1 : 0 },
        uLowFlip: { value: 0 },
        uFlipWarn: { value: 0 },
        uChroma: { value: 0 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        precision mediump float;
        varying vec2 vUv;
        uniform float uTime;
        uniform float uBeat;
        uniform float uEnergy;
        uniform float uGlitch;
        uniform float uBassPump;
        uniform float uWaveRadius;
        uniform float uLowQuality;
        uniform float uLowFlip;
        uniform float uFlipWarn;
        uniform float uChroma;
        uniform vec3 uColorA;
        uniform vec3 uColorB;
        uniform vec3 uPrevColorA;
        uniform vec3 uPrevColorB;
        uniform vec3 uWaveColor;

        vec3 paletteCol(vec2 baseUv, float r, float pulse, float line, vec3 cA, vec3 cB) {
          vec3 col = mix(
            vec3(0.012, 0.004, 0.04) + cA * 0.03,
            vec3(0.03, 0.008, 0.09) + cB * 0.07,
            1.0 - clamp(r, 0.0, 1.0)
          );
          col += line * mix(cA, cB, baseUv.y) * (0.08 + uEnergy * 0.18);
          col += (cA * 0.25 + cB * 0.15) * exp(-r * 2.8) * (0.32 + pulse * 0.35 + uEnergy * 0.3);
          return col;
        }

        void main() {
          vec2 baseUv = vUv;
          if (uLowQuality > 0.5 && uLowFlip > 0.5) {
            baseUv.y = 1.0 - baseUv.y;
          }

          vec2 uv = baseUv * 2.0 - 1.0;
          uv.x *= 1.25;
          float r0 = length(uv);

          float pumpWave = sin(r0 * 16.0 - uTime * 18.0) * 0.045 * uBassPump;
          vec2 warpedUv = uv * (1.0 + pumpWave);
          float r = length(warpedUv);

          vec2 gridUv = (warpedUv / vec2(1.25, 1.0)) * 0.5 + 0.5;
          vec2 grid = abs(fract(gridUv * vec2(18.0, 24.0) + vec2(0.0, uTime * 0.15)) - 0.5);
          float line = smoothstep(0.48, 0.5, max(grid.x, grid.y));

          float pulse = 0.5 + 0.5 * sin(uBeat * 6.28318);

          vec3 newCol = paletteCol(baseUv, r, pulse, line, uColorA, uColorB);
          vec3 oldCol = (uWaveRadius < 2.4)
            ? paletteCol(baseUv, r, pulse, line, uPrevColorA, uPrevColorB)
            : newCol;

          float behind = uWaveRadius < 2.4
            ? 1.0 - smoothstep(uWaveRadius - 0.16, uWaveRadius + 0.16, r0)
            : 1.0;

          vec3 col = mix(oldCol, newCol, behind);

          if (uWaveRadius < 2.2) {
            float d = (r0 - uWaveRadius) * 12.0;
            float ring = exp(-d * d);
            col += uWaveColor * ring * 1.35;
          }

          if (uGlitch > 0.01) {
            float slice = step(0.92, fract(sin(floor(baseUv.y * 40.0) * 12.9898 + uTime * 5.0) * 43758.5));
            col += vec3(slice * uGlitch) * (uColorA + uColorB) * 0.5;
          }

          if (uLowQuality > 0.5) {
            if (uFlipWarn > 0.001) {
              float edge = smoothstep(0.35, 0.5, abs(baseUv.y - 0.5));
              float pulseW = 0.6 + 0.4 * sin(uTime * 18.0);
              col += (uColorA * 0.6 + uColorB * 0.4) * edge * uFlipWarn * pulseW * 0.6;
            }
            if (uChroma > 0.05) col += (uColorA + uColorB) * 0.04 * uChroma;
          }

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    const bg = new THREE.Mesh(bgGeo, this.bgMat);
    bg.position.z = -30;
    this.scene.add(bg);


    // линия попадания
    this.hitLine = new THREE.Mesh(
      new THREE.PlaneGeometry(86, 0.35),
      new THREE.MeshBasicMaterial({
        color: 0x00f0ff,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.hitLine.position.set(0, this.hitY, 0);
    this.scene.add(this.hitLine);


    // маркеры трех дорожек на линии попадания
    for (const x of LANE_X) {
      const marker = new THREE.Mesh(
        new THREE.RingGeometry(1.4, 1.7, 24),
        new THREE.MeshBasicMaterial({
          color: 0x00f0ff,
          transparent: true,
          opacity: 0.35,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        })
      );
      marker.position.set(x, this.hitY, 0.2);
      this.scene.add(marker);
      this.laneMarkers.push(marker);
    }


    // пул вспышек попадания
    for (let i = 0; i < 8; i++) {
      const m = new THREE.Mesh(
        new THREE.RingGeometry(2.2, 3.0, 36),
        new THREE.MeshBasicMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        })
      );
      m.position.set(0, this.hitY, 2);
      m.visible = false;
      this.scene.add(m);
      this.flashPool.push(m);
      this.flashLife.push(0);
    }

    if (!this.isLowQuality) this.initPostProcessing();
    this.resize(true);

    // прогрев шейдеров и материалов в high-режиме
    if (this.composer && this.glitchPass && this.chromaPass) {
      const warmColors = [0x00f0ff, 0xff00e0, 0x7c00ff];
      const warmGroups: THREE.Group[] = [];

      for (const color of warmColors) {
        const g = new THREE.Group();
        g.add(
          new THREE.Mesh(this.noteHaloGeometry, this.getNoteHaloMaterial(color)),
          new THREE.Mesh(this.noteRingGeometry, this.getNoteRingMaterial(color)),
          new THREE.Mesh(this.noteCoreGeometry, this.noteCoreMaterial)
        );
        g.position.set(0, this.hitY, 0.5);
        this.scene.add(g);
        warmGroups.push(g);
      }

      for (const m of this.flashPool) m.visible = true;

      this.chromaPass.enabled = true;
      this.glitchPass.enabled = true;
      this.composer.render();
      this.chromaPass.enabled = false;
      this.glitchPass.enabled = false;

      for (const m of this.flashPool) m.visible = false;
      for (const g of warmGroups) this.scene.remove(g);
    }

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);
  }


  // постобработка
  private initPostProcessing() {
    this.composer = new EffectComposer(this.renderer);

    this.bloom = new BloomEffect({
      mipmapBlur: true,
      levels: this.isTouchDevice ? 3 : 5,
      luminanceThreshold: 0.2,
      luminanceSmoothing: 0.85,
      intensity: 1.65,
    });

    this.glitch = new GlitchEffect({
      delay: new THREE.Vector2(0, 0),
      duration: new THREE.Vector2(0.12, 0.3),
      strength: new THREE.Vector2(0.06, 0.14),
      columns: 0.025,
    });

    this.chroma = new ChromaticAberrationEffect({
      offset: new THREE.Vector2(0.0012, 0.0012),
      radialModulation: true,
      modulationOffset: 0.5,
    });

    this.radialPulse = new RadialPulseEffect();
    const vignette = new VignetteEffect({ darkness: 0.5, offset: 0.35 });

    const noise = new NoiseEffect({ premultiply: true, blendFunction: BlendFunction.OVERLAY, });
    noise.blendMode.opacity.value = 0.06;

    // convolution-совместимые эффекты (bloom, chroma, vignette, noise)
    const mainEffects = this.isTouchDevice ? [this.bloom, vignette] : [this.bloom, vignette, noise];
    const mainPass = new EffectPass(this.camera, ...mainEffects);
    this.chromaPass = new EffectPass(this.camera, this.chroma);
    this.chromaPass.enabled = false;

    // эффект, трансформирующий UV (glitch)
    this.glitchPass = new EffectPass(this.camera, this.glitch);
    this.pulsePass = new EffectPass(this.camera, this.radialPulse);
    this.glitchPass.enabled = false;
    this.pulsePass.enabled = true;

    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.composer.addPass(mainPass);
    this.composer.addPass(this.chromaPass);
    this.composer.addPass(this.glitchPass);
    this.composer.addPass(this.pulsePass);
  }


  // private enableLowQuality() {
  //   if (this.isLowQuality) return;
  //   this.isLowQuality = true;

  //   if (this.glitchPass) this.glitchPass.enabled = false;
  //   if (this.composer) {
  //     this.composer.dispose();
  //     this.composer = null;
  //   }

  //   this.bloom = null;
  //   this.glitch = null;
  //   this.chroma = null;
  //   this.radialPulse = null;
  //   this.glitchPass = null;
  //   this.chromaPass = null;
  //   this.pulsePass = null;

  //   this.bgMat.uniforms.uLowQuality.value = 1;
  //   this.renderer.toneMapping = THREE.NoToneMapping;
  //   this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1));

  //   this.applyPlayfieldY();
  //   this.resize(true);
  //   this.onQualityChange?.(true);
  // }


  private applyPlayfieldY() {
    if (this.isLowQuality && this.flipMirror) {
      this.hitY = this.flippedHitY;
      this.topY = this.flippedTopY;
    } else {
      this.hitY = this.baseHitY;
      this.topY = this.baseTopY;
    }

    this.hitLine.position.y = this.hitY;
    for (const m of this.laneMarkers) m.position.y = this.hitY;
    for (const f of this.flashPool) f.position.y = this.hitY;
  }


  private getNoteRingMaterial(color: number): THREE.MeshBasicMaterial {
    let material = this.noteRingMaterials.get(color);

    if (!material) {
      material = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });

      this.noteRingMaterials.set(color, material);
    }

    return material;
  }


  private getNoteHaloMaterial(color: number): THREE.MeshBasicMaterial {
    let material = this.noteHaloMaterials.get(color);

    if (!material) {
      material = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.22,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      this.noteHaloMaterials.set(color, material);
    }

    return material;
  }


  // запуск волны смены цвета фона от центра к краям (импульс)
  triggerColorWave() {
    const hslA = this.hslA;
    const hslB = this.hslB;
    this.currentColorA.getHSL(hslA);
    this.currentColorB.getHSL(hslB);

    const shifts = [0.08, -0.08, 0.17, -0.17, 0.5, 0.33, -0.33];
    const shift = shifts[Math.floor(Math.random() * shifts.length)];

    this.prevColorA.copy(this.currentColorA);
    this.prevColorB.copy(this.currentColorB);

    const newHueA = (hslA.h + shift + 1) % 1;
    const newHueB = (newHueA + 0.08 + Math.random() * 0.12) % 1;

    this.currentColorA.setHSL(newHueA, 0.95, 0.55);
    this.currentColorB.setHSL(newHueB, 0.95, 0.55);

    this.waveColor.copy(this.currentColorA).lerp(this.whiteColor, 0.45);
    this.waveRadius = 0;
    this.waveActive = true;
  }


  createNote(note: NoteEvent, hitY: number): RenderNote {
    const color = note.band === 'bass' ? 0x00f0ff : note.band === 'high' ? 0x7c00ff : 0xff00e0;


    let rn = this.notePool.pop();
    if(!rn) {
      const group = new THREE.Group();
      // общая геометрия и материал
      const halo = new THREE.Mesh(
        this.noteHaloGeometry,
        this.getNoteHaloMaterial(color)
      );

      const ring = new THREE.Mesh(
        this.noteRingGeometry,
        this.getNoteRingMaterial(color)
      );

      const core = new THREE.Mesh(
        this.noteCoreGeometry,
        this.noteCoreMaterial
      );

      group.add(halo, ring, core);
      // дочерние объекты не двигаются относительно Group. Их локальные матрицы можно вычислить только один раз
      for (const child of group.children) {
        child.matrixAutoUpdate = false;
        child.updateMatrix();
      }
      group.matrixAutoUpdate = false;

      rn = { data: note, hit: false, missed: false, mesh: group };
    } else {
      rn.data = note;
      rn.hit = false;
      rn.missed = false;

      const [halo, ring] = rn.mesh.children as THREE.Mesh[];
      halo.material = this.getNoteHaloMaterial(color);
      ring.material = this.getNoteRingMaterial(color);
    }


    const [haloMesh] = rn.mesh.children as THREE.Mesh[];
    if (haloMesh) haloMesh.visible = this.isLowQuality;

    const laneX = LANE_X[note.lane as 0 | 1 | 2] ?? 0;
    rn.mesh.position.set(laneX, hitY, 0.5);
    rn.mesh.scale.setScalar(0.75 + note.strength * 0.55);
    rn.mesh.visible = false;
    rn.mesh.updateMatrix();
    
    return rn;
  }


  addNote(rn: RenderNote) {
    rn.mesh.visible = true;
    this.scene.add(rn.mesh);
  }

  removeNote(rn: RenderNote) {
    this.scene.remove(rn.mesh);
    rn.mesh.visible = false;
    this.notePool.push(rn);
  }


  triggerHitFlash(color = 0xffffff, lane = 1) {
    const idx = this.flashLife.findIndex((l) => l <= 0);
    if (idx === -1) return;

    const mesh = this.flashPool[idx];

    mesh.position.x = LANE_X[lane as 0 | 1 | 2] ?? 0;
    (mesh.material as THREE.MeshBasicMaterial).color.setHex(color);
    (mesh.material as THREE.MeshBasicMaterial).opacity = 1;
    mesh.scale.setScalar(1);
    mesh.visible = true;
    this.flashLife[idx] = 1;
  }


  shakeCamera(amount: number) {
    this.shake = Math.max(this.shake, amount);
  }


  render(
    timeSec: number,
    beat: number,
    energy: number,
    dt: number,
    fx: RenderFx
  ) {
    // // адаптивная страховка: если в High-режиме FPS < 42 после пары сек, уходим в Low-режим
    // if (!this.isLowQuality && !this.fpsChecked) {
    //   const now = performance.now();
    //   if (this.fpsStartTime === 0) this.fpsStartTime = now;
    //   this.fpsFrameCount++;
    //   const elapsed = now - this.fpsStartTime;

    //   if (this.fpsFrameCount >= 60 && elapsed >= 2000) {
    //     const fps = (this.fpsFrameCount / elapsed) * 1000;
    //     this.fpsChecked = true;
    //     if (fps < 55) this.enableLowQuality();
    //   }
    // }


    // цветовая волна
    if (this.waveActive) {
      this.waveRadius += dt * 4.2;
      
      if (this.waveRadius > 2.4) {
        this.waveActive = false;
        this.waveRadius = 3.0;
      }
    }


    // переворот
    if (this.isLowQuality) {
      if (fx.flip !== this.flipMirror) {
        this.flipMirror = fx.flip;
        this.applyPlayfieldY();
        this.triggerColorWave();
        this.shakeCamera(1.8);
      }
      this.flipFold = 1;
    } else {
      // плавный CRT-переворот: сжатие в луч - смена зеркала - разлёт
      if (fx.flip !== this.targetFlip) {
        this.targetFlip = fx.flip;
        this.pendingFlip = fx.flip;
        if (this.flipAnimTime < 0) {
          this.flipAnimTime = 0;
          this.flipPhase = 'collapse';
        }
      }

      let fold = 1;
      if (this.flipAnimTime >= 0) {
        this.flipAnimTime += dt;
        if (this.flipPhase === 'collapse') {
          const dur = 0.22;
          const t = Math.min(1, this.flipAnimTime / dur);
          fold = 1 - t * t;

          if (t >= 1) {
            this.flipMirror = this.pendingFlip;
            this.triggerColorWave();
            this.shakeCamera(1.8);
            this.flipPhase = 'expand';
            this.flipAnimTime = 0;
            fold = 0;
          }
        } else {
          const dur = 0.28;
          const t = Math.min(1, this.flipAnimTime / dur);
          fold = 1 - Math.pow(1 - t, 3);
          if (t >= 1) {
            this.flipAnimTime = -1;
            fold = 1;

            if (this.pendingFlip !== this.targetFlip) {
              this.flipAnimTime = 0;
              this.flipPhase = 'collapse';
            }
          }
        }
      } else if (fx.flipWarn > 0.01) {
        const pulse = 0.5 + 0.5 * Math.sin(beat * Math.PI * 2);
        fold = 1 - fx.flipWarn * (0.06 + 0.04 * pulse);
      }
      this.flipFold = fold;
    }


    const u = this.bgMat.uniforms;
    u.uTime.value = timeSec;
    u.uBeat.value = beat;
    u.uEnergy.value = energy;
    u.uGlitch.value = fx.glitch;
    u.uBassPump.value = fx.bassPump;
    u.uWaveRadius.value = this.waveRadius;
    u.uPrevColorA.value.copy(this.prevColorA);
    u.uPrevColorB.value.copy(this.prevColorB);
    u.uColorA.value.copy(this.currentColorA);
    u.uColorB.value.copy(this.currentColorB);
    u.uWaveColor.value.copy(this.waveColor);
    u.uLowQuality.value = this.isLowQuality ? 1 : 0;
    u.uLowFlip.value = this.flipMirror ? 1 : 0;
    u.uFlipWarn.value = fx.flipWarn;
    u.uChroma.value = this.isLowQuality ? fx.chroma : 0;


    // пульсация маркеров дорожек + лёгкий RGB-разъезд в Low-режиме
    const pulse = 1 + Math.sin(beat * Math.PI * 2) * 0.12;
    const markerScale = pulse * (1 + fx.bassPump * 0.18 + fx.radialBlur * 0.12);
    
    for (let i = 0; i < this.laneMarkers.length; i++) {
      const m = this.laneMarkers[i];
      m.scale.setScalar(markerScale);

      if (this.isLowQuality) {
        const split = fx.glitch * 1.4 + fx.chroma * 1.0;
        const jitter = split > 0.02 ? (i % 2 === 0 ? split : -split) : 0;
        m.position.x = LANE_X[i] + jitter;
      } else m.position.x = LANE_X[i];
    }

    if (this.isLowQuality) {
      const lineSplit = fx.glitch * 1.8 + fx.chroma * 0.8;
      this.hitLine.position.x =
        lineSplit > 0.02 ? (Math.random() - 0.5) * lineSplit : 0;
      this.hitLine.scale.x = 1 + fx.radialBlur * 0.08;
    } else {
      this.hitLine.position.x = 0;
      this.hitLine.scale.x = 1;
    }


    // обновление composer-эффектов в high-режиме
    if (!this.isLowQuality && this.bloom && this.chroma && this.radialPulse) {
      this.bloom.intensity = 1.55 + Math.sin(beat * Math.PI * 2) * 0.25 + energy * 0.5 + fx.chroma * 0.35;

      const ca = fx.glitch * 0.006 + fx.chroma * 0.009;
      this.chroma.offset.set(ca, ca);
      const needGlitch = fx.glitch > 0.05;
      if (this.chromaPass) this.chromaPass.enabled = ca > 0.0005 && !needGlitch;
      
      const pulseUniforms = this.radialPulse.uniforms;
      const uStrength = pulseUniforms.get('uStrength');
      if (uStrength) uStrength.value = fx.radialBlur;

      const uFold = pulseUniforms.get('uFlipFold');
      if (uFold) uFold.value = this.flipFold;

      const uMirror = pulseUniforms.get('uFlipMirror');
      if (uMirror) uMirror.value = this.flipMirror ? 1 : 0;

      const uWarn = pulseUniforms.get('uFlipWarn');
      if (uWarn) uWarn.value = fx.flipWarn;

      const uTime = pulseUniforms.get('uTime');
      if (uTime) uTime.value = timeSec;
    }


    // вспышки попаданий
    for (let i = 0; i < this.flashPool.length; i++) {
      if (this.flashLife[i] > 0) {
        this.flashLife[i] = Math.max(0, this.flashLife[i] - dt * 4.5);
        const mesh = this.flashPool[i];
        const t = 1 - this.flashLife[i];

        mesh.scale.setScalar(1 + t * 4.5);
        (mesh.material as THREE.MeshBasicMaterial).opacity = this.flashLife[i];
        if (this.flashLife[i] <= 0) mesh.visible = false;
      }
    }


    // тряска + басовый зум камеры
    if (this.isLowQuality) {
      const totalShake =
        this.shake +
        fx.bassPump * 0.6 +
        fx.radialBlur * 1.1 +
        fx.flipWarn * 0.8 +
        fx.glitch * 1.2 +
        fx.chroma * 0.9;
      
      if (totalShake > 0.001) {
        this.shake *= Math.pow(0.001, dt);
        this.camera.position.x = (Math.random() - 0.5) * totalShake;
        this.camera.position.y = (Math.random() - 0.5) * totalShake;
      } else {
        this.camera.position.x = 0;
        this.camera.position.y = 0;
        this.shake = 0;
      }

      this.camera.position.z = this.baseCameraZ - (fx.bassPump * 5.0 + fx.radialBlur * 11.0 + fx.flipWarn * 7.0);
      this.renderer.render(this.scene, this.camera);
      return;
    }

    const totalShake = this.shake + fx.bassPump * 0.6;
    if (totalShake > 0.001) {
      this.shake *= Math.pow(0.001, dt);
      this.camera.position.x = (Math.random() - 0.5) * totalShake;
      this.camera.position.y = (Math.random() - 0.5) * totalShake;
    } else {
      this.camera.position.x = 0;
      this.camera.position.y = 0;
      this.shake = 0;
    }
    this.camera.position.z = this.baseCameraZ - fx.bassPump * 5.0;

    if (this.glitchPass) this.glitchPass.enabled = fx.glitch > 0.05;


    const needPulse =
      fx.radialBlur > 0.001 ||
      fx.flipWarn > 0.001 ||
      this.flipMirror ||
      this.flipAnimTime >= 0 ||
      this.flipFold < 0.999;

    if (this.pulsePass) this.pulsePass.enabled = needPulse;

    const passes = this.composer?.passes;
    if (passes) {
      let lastEnabled = 0;
      for (let i = 0; i < passes.length; i++) {
        if (passes[i].enabled) lastEnabled = i;
      }
      for (let i = 0; i < passes.length; i++) {
        passes[i].renderToScreen = i === lastEnabled;
      }
    }


    this.composer?.render();
  }


  private resize(force = false) {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;

    if (
      !force &&
      this.lastW > 0 &&
      Math.abs(w - this.lastW) <= 4 &&
      Math.abs(h - this.lastH) <= 100
    ) return;

    this.lastW = w;
    this.lastH = h;
    this.renderer.setSize(w, h, false);
    if (this.composer) this.composer.setSize(w, h);

    const aspect = w / h;
    this.camera.aspect = aspect;

    const fovRad = THREE.MathUtils.degToRad(this.camera.fov);
    const requiredHalfWidth = 32;
    const zByWidth = requiredHalfWidth / (aspect * Math.tan(fovRad / 2));
    const z = Math.max(60, zByWidth);
    this.baseCameraZ = z;
    this.camera.position.z = z;

    const halfH = z * Math.tan(fovRad / 2);

    this.baseHitY = -halfH * 0.68;
    this.baseTopY = halfH * 0.85;
    this.flippedHitY = halfH * 0.68;
    this.flippedTopY = -halfH * 0.85;

    this.applyPlayfieldY();
    this.camera.updateProjectionMatrix();
  }


  dispose() {
    this.ro.disconnect();
    if (this.composer) {
      this.composer.dispose();
      this.composer = null;
    }

    this.noteHaloGeometry.dispose();
    this.noteRingGeometry.dispose();
    this.noteCoreGeometry.dispose();
    this.noteCoreMaterial.dispose();

    for (const material of this.noteRingMaterials.values()) {
      material.dispose();
    }

    for (const material of this.noteHaloMaterials.values()) {
      material.dispose();
    }

    this.noteRingMaterials.clear();
    this.noteHaloMaterials.clear();

    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}