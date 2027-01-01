// A 3D preview of the VRoid model with a replaceable body texture.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';

const HIDE = /(Onepiece|Tops|Bottoms|Shoes|Socks|Inner|Accessory_(?!CatEar|FoxTail))/i;

export const VIEWS = {
  front: { pos: [0, 1.0, 2.35], target: [0, 0.93, 0] },
  back: { pos: [0, 0.98, -2.1], target: [0, 0.92, 0] },
  side: { pos: [2.2, 1.0, 0.6], target: [0, 0.93, 0] },
  full: { pos: [0, 0.95, 4.2], target: [0, 0.85, 0] },
  low: { pos: [0.9, 0.55, 1.6], target: [0, 0.9, 0] },
};

export class Viewer {
  constructor(container) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setClearColor(0x22252d, 1);
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(26, 1, 0.05, 30);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.minDistance = 0.5;
    this.controls.maxDistance = 6;
    this.setView('front');

    const key = new THREE.DirectionalLight(0xffffff, Math.PI * 0.55);
    key.position.set(0.6, 1.6, 2.2);
    this.scene.add(key);
    const back = new THREE.DirectionalLight(0xffffff, Math.PI * 0.18);
    back.position.set(-0.8, 1.2, -2.0);
    this.scene.add(back);
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.2));

    // soft floor disc
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(0.7, 48),
      new THREE.MeshBasicMaterial({ color: 0x2c3039 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.002;
    this.scene.add(floor);

    this.clock = new THREE.Clock();
    this.onCameraChange = null;
    this.controls.addEventListener('change', () => {
      this.invalidate();
      if (!this._syncing && this.onCameraChange) this.onCameraChange(this);
    });
    // render on demand: keep drawing for a moment after any change so spring
    // bones (hair) settle, then stop until something changes again
    this.awake = 0;

    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
    this.renderer.setAnimationLoop(() => this.frame());
  }

  invalidate(frames = 120) {
    this.awake = Math.max(this.awake, frames);
  }

  resize() {
    this.invalidate();
    const w = this.container.clientWidth || 1, h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  setView(name) {
    const v = VIEWS[name];
    this.camera.position.set(...v.pos);
    this.controls.target.set(...v.target);
    this.controls.update();
    this.invalidate?.();
  }

  copyCameraFrom(other) {
    this._syncing = true;
    this.camera.position.copy(other.camera.position);
    this.controls.target.copy(other.controls.target);
    this.controls.update();
    this._syncing = false;
    this.invalidate();
  }

  async load(arrayBuffer) {
    const loader = new GLTFLoader();
    loader.register((parser) => new VRMLoaderPlugin(parser));
    const gltf = await loader.parseAsync(arrayBuffer.slice(0), '');
    const vrm = gltf.userData.vrm;
    if (!vrm) throw new Error('Not a VRM file');
    let hasBody = false;
    vrm.scene.traverse((o) => {
      if (!o.isMesh) return;
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) if (/Body_00_SKIN/i.test(m.name || '')) hasBody = true;
    });
    if (!hasBody) throw new Error('No VRoid body skin material (Body_00_SKIN) in this VRM');
    // replacing a model: drop the previous one only once the new one is known good
    if (this.vrm) {
      this.scene.remove(this.vrm.scene);
      VRMUtils.deepDispose(this.vrm.scene);
      this.bodyTex?.dispose();
      this.faceTex?.dispose();
    }
    this.bodyMat = this.faceMat = null;
    const bodyMats = [], faceMats = [];
    this.faceCanvas = this.faceTex = null;
    VRMUtils.rotateVRM0(vrm);
    this.vrm = vrm;
    this.scene.add(vrm.scene);
    this.invalidate();
    vrm.scene.traverse((o) => {
      if (o.isMesh) o.frustumCulled = false;
    });

    this.tailMeshes = [];
    vrm.scene.traverse((o) => {
      if (!o.isMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        const n = m.name || '';
        if (HIDE.test(n)) o.visible = false;
        if (/FoxTail/i.test(n)) this.tailMeshes.push(o);
        // models with outlines carry an extra "(Outline)" copy of each material:
        // every copy gets the composited texture, the main one supplies the original
        if (/Body_00_SKIN/i.test(n)) bodyMats.push(m);
        if (/Face_00_SKIN/i.test(n)) faceMats.push(m);
      }
    });
    const main = (ms) => ms.find((m) => !/Outline/i.test(m.name || '')) || ms[0] || null;
    this.bodyMat = main(bodyMats);
    this.faceMat = main(faceMats);
    if (!this.bodyMat) throw new Error('Body skin material not found in the VRM');

    this.mixer = null;
    this.action = null;
    this.playing = false;
    this.applyAPose();
    return this._finishLoad(gltf, vrm, bodyMats, faceMats);
  }

  /** Relaxed A-pose so the arms don't hide the hips (the default pose). */
  applyAPose() {
    const vrm = this.vrm;
    const h = vrm.humanoid;
    h.resetNormalizedPose();
    const rot = (bone, x, y, z) => {
      const n = h.getNormalizedBoneNode(bone);
      if (n) n.rotation.set(x, y, z);
    };
    rot('leftUpperArm', 0, 0, -1.18);
    rot('rightUpperArm', 0, 0, 1.18);
    rot('leftLowerArm', 0, -0.25, 0);
    rot('rightLowerArm', 0, 0.25, 0);
    rot('leftUpperLeg', 0, 0, 0.05);
    rot('rightUpperLeg', 0, 0, -0.05);
    vrm.update(0);
    this.invalidate();
  }

  /** Pose from an animation clip on the normalized rig; t = time in seconds. */
  setPoseClip(clip, t = 0, playing = false) {
    this.mixer?.stopAllAction();
    this.vrm.humanoid.resetNormalizedPose();
    this.mixer = new THREE.AnimationMixer(this.vrm.scene);
    this.action = this.mixer.clipAction(clip);
    this.action.play();
    this.playing = playing;
    this.setPoseTime(t);
  }
  setPoseTime(t) {
    if (!this.action) return;
    this.action.time = t;
    this.mixer.update(0);
    this.vrm.update(0);
    this.invalidate();
  }
  setPlaying(on) { this.playing = on && !!this.action; this.invalidate(); }
  clearPose() {
    this.mixer?.stopAllAction();
    this.mixer = this.action = null;
    this.playing = false;
    this.applyAPose();
  }

  _finishLoad(gltf, vrm, bodyMats, faceMats) {

    this.origBody = this.bodyMat.map.image;
    this.origFace = this.faceMat && this.faceMat.map ? this.faceMat.map.image : null;

    // dedicated canvases for the composited body & face textures
    this.bodyCanvas = document.createElement('canvas');
    this.bodyCanvas.width = this.bodyCanvas.height = 2048;
    this.bodyTex = this._makeTex(this.bodyCanvas, this.bodyMat.map);
    for (const m of bodyMats) {
      if (!m.map) continue;
      m.map = this.bodyTex;
      if ('shadeMultiplyTexture' in m) m.shadeMultiplyTexture = this.bodyTex;
      m.needsUpdate = true;
    }

    if (this.faceMat && this.faceMat.map) {
      const img = this.faceMat.map.image;
      this.faceCanvas = document.createElement('canvas');
      this.faceCanvas.width = img.width;
      this.faceCanvas.height = img.height;
      this.faceTex = this._makeTex(this.faceCanvas, this.faceMat.map);
      for (const m of faceMats) {
        if (!m.map) continue;
        m.map = this.faceTex;
        if ('shadeMultiplyTexture' in m) m.shadeMultiplyTexture = this.faceTex;
        m.needsUpdate = true;
      }
    }
    return gltf;
  }

  _makeTex(canvas, like) {
    const t = new THREE.CanvasTexture(canvas);
    t.flipY = false;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    if (like) {
      t.wrapS = like.wrapS;
      t.wrapT = like.wrapT;
    }
    return t;
  }

  /** Draw `layers` (canvases/images, bottom first) into the body texture. */
  setBodyLayers(layers) {
    const ctx = this.bodyCanvas.getContext('2d');
    ctx.clearRect(0, 0, 2048, 2048);
    for (const l of layers) if (l) ctx.drawImage(l, 0, 0, 2048, 2048);
    this.bodyTex.needsUpdate = true;
    this.invalidate(2);
  }

  setFace(source) {
    if (!this.faceCanvas) return;
    const ctx = this.faceCanvas.getContext('2d');
    ctx.clearRect(0, 0, this.faceCanvas.width, this.faceCanvas.height);
    ctx.drawImage(source, 0, 0, this.faceCanvas.width, this.faceCanvas.height);
    this.faceTex.needsUpdate = true;
    this.invalidate(2);
  }

  setTailVisible(v) {
    for (const m of this.tailMeshes || []) m.visible = v;
    this.invalidate(2);
  }

  frame() {
    const dt = Math.min(this.clock.getDelta(), 0.05);
    this.controls.update();           // damping: fires 'change' while still gliding
    if (this.playing && this.mixer) { this.mixer.update(dt); this.awake = Math.max(this.awake, 2); }
    if (this.awake <= 0) return;
    this.awake--;
    if (this.vrm) this.vrm.update(dt);
    this.renderer.render(this.scene, this.camera);
  }
}
