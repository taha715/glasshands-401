// The hand: loads the MIT WebXR generic hand, orients it behind the glass, and poses it.
// Units: 1 world unit = 1 cm. Glass is the plane z = 0; the hand lives at z < 0.
// The model's joints are all siblings (no chain), so finger curls are done here by hand:
// each curl rotates every joint further along that finger about the current joint.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const FINGERS = ['index', 'middle', 'ring', 'pinky'];
const JOINTS = ['metacarpal', 'phalanx-proximal', 'phalanx-intermediate', 'phalanx-distal', 'tip'];
const THUMB = ['thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip'];
const SPREAD = { index: -1, middle: -.25, ring: .5, pinky: 1.1 };
const PALM = new THREE.Vector3(1, 0, 0); // model +X is the palm side
const UP = new THREE.Vector3(0, 1, 0);

// curl angles (rad) at [knuckle, middle joint, end joint]; positive folds toward the palm.
// swing: how far the thumb is laid out flat beside the palm.
export const POSES = {
  open:  { f: [.12, .12, .06], t: [.05, .1, .05], spread: 1,    swing: -.44, pitch: .75 },
  press: { f: [-.25, -.1, 0],  t: [-1, -.55, -.3], spread: 1.25, swing: -.35, pitch: .5 }, // thumb out to the side, tipped back
  // index straight up, the other fingers folded into a fist; pitched so only the fingertip reaches the glass
  point: { f: [1.5, 1.6, 1.1], index: [0, .05, 0], t: [.3, .5, .3], spread: .9, swing: -.9, pitch: 1.1 },
  // the pointing fist with the index folded in too: the angry first press pounds with it
  fist:  { f: [1.5, 1.6, 1.1], t: [.3, .5, .3], spread: .9, swing: -.9, pitch: 1.1 },
  // knuckles straight, the two outer joints hooked: the hand twitches between this and the fist as it calms down
  claw:  { f: [.15, 1.2, 1], t: [.2, .6, .5], spread: 1.4, swing: -.6, pitch: .6 },
};

// blend two poses (a finger-specific curl list, like point.index, falls back to the other pose's f)
export function mixPose(a, b, t) {
  const L = (x, y) => x + (y - x) * t, LA = (x, y) => x.map((v, i) => L(v, y[i]));
  const m = { f: LA(a.f, b.f), t: LA(a.t, b.t), spread: L(a.spread, b.spread), swing: L(a.swing, b.swing), pitch: L(a.pitch, b.pitch) };
  for (const f of FINGERS) if (a[f] || b[f]) m[f] = LA(a[f] || a.f, b[f] || b.f);
  return m;
}

export async function loadHand(bytes) { // the model's bytes, already in the page: artifact links can't serve .glb files
  const gltf = await new GLTFLoader().parseAsync(bytes, '');
  const model = gltf.scene;
  let mesh; const bones = {};
  model.traverse(o => { if (o.isSkinnedMesh) mesh = o; if (o.isBone) bones[o.name] = o; });
  mesh.frustumCulled = false;
  const rest = {};
  for (const [n, b] of Object.entries(bones)) rest[n] = { p: b.position.clone(), q: b.quaternion.clone() };

  // model: fingers along -Y, palm toward +X, spread along Z  ->  world: fingers up, palm toward the glass (+Z)
  const orient = new THREE.Group();
  orient.matrixAutoUpdate = false;
  orient.matrix.makeBasis(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, -1, 0), new THREE.Vector3(1, 0, 0)).scale(new THREE.Vector3(100, 100, 100));
  orient.add(model);

  // centre the palm on the group origin
  const mid = rest['middle-finger-metacarpal'].p.clone().lerp(rest['middle-finger-phalanx-proximal'].p, .55);
  const palmWorld = mid.clone().applyMatrix4(orient.matrix);
  const root = new THREE.Group(), inner = new THREE.Group();
  inner.position.set(-palmWorld.x, -palmWorld.y, 0);
  inner.add(orient); root.add(inner);

  // forearm: palm-wide, flattened, widening toward the elbow. It hangs in the hand's own frame
  // (inner) and starts up inside the heel of the palm, so the wrist never shows a seam.
  const W = n => rest[n].p.clone().applyMatrix4(orient.matrix);
  const wrist = W('wrist');
  const heelX = (W('index-finger-metacarpal').x + W('pinky-finger-metacarpal').x + wrist.x) / 3;
  // top radius < 1 narrows the wrist below the palm; the forearm widens back out toward the elbow
  const armGeo = k => new THREE.CylinderGeometry(k, 1.35, 1, 32, 8, true).translate(0, -.5, 0); // unit radius: width set by scale
  const arm = new THREE.Mesh(armGeo(1));
  let wristK = 1;
  const setWrist = k => { if (k === wristK) return; wristK = k; arm.geometry.dispose(); arm.geometry = armGeo(k); };
  arm.frustumCulled = false;
  const armPivot = new THREE.Group();
  armPivot.position.set(heelX, wrist.y + 2.5, wrist.z);
  armPivot.add(arm); inner.add(armPivot);

  // palm pads: the model's palm is cupped, so on press its centre would stay far back and read pale.
  // A pressed palm touches at the knuckle pad and the two heel mounds.
  // (A big centre lens was removed: its top edge showed as a pale wedge between the finger bases.)
  // Flat lenses inside the palm; the caller pushes the group toward the glass as the press grows.
  const lens = new THREE.SphereGeometry(1, 64, 32); // fine enough that no corners show at contact
  const padAt = W('middle-finger-metacarpal').lerp(wrist, .25);
  const pads = new THREE.Group();
  pads.position.z = padAt.z;
  inner.add(pads);
  const lensAt = (x, y, sx, sy, rz) => {
    const m = new THREE.Mesh(lens); m.frustumCulled = false;
    m.position.set(x, y, 0); m.scale.set(sx, sy, 1); m.rotation.z = rz; pads.add(m); return m;
  };
  const padsByPart = {
    knuckle: lensAt(1.4, 2.1, 3.4, 1.15, -.3), // across the finger bases (inner-frame cm, measured live)
    thumbMound: lensAt(-1.3, -1.9, 2.1, 2.3, -.35),
    pinkyHeel: lensAt(3, -2, 1.4, 2.5, .1),
  };

  const tmp = new THREE.Vector3(), axis = new THREE.Vector3(), q = new THREE.Quaternion();

  function chain(names, curls, spreadAngle, swing = 0, len = 1, inAngle = 0) {
    const p = names.map(n => rest[n].p.clone());
    // len < 1 pulls the joints toward the chain's base: a shorter digit (thumb only)
    if (len !== 1) for (let k = 1; k < p.length; k++) p[k].sub(p[0]).multiplyScalar(len).add(p[0]);
    const acc = new THREE.Quaternion();
    const rotateFrom = (j, quat) => { for (let k = j + 1; k < p.length; k++) p[k].sub(p[j]).applyQuaternion(quat).add(p[j]); acc.premultiply(quat); };
    // thumb only: swing it from in front of the palm out to the side, flat with the hand
    if (swing) rotateFrom(0, q.setFromAxisAngle(UP, swing).clone());
    // thumb only: swing it sideways in the palm's plane, in toward the fingers
    if (inAngle) rotateFrom(0, q.setFromAxisAngle(PALM, inAngle).clone());
    if (spreadAngle) rotateFrom(1, q.setFromAxisAngle(PALM, spreadAngle).clone());
    // joint 1 is the knuckle; the metacarpal (joint 0) only turns with the thumb swing
    for (let j = 0; j < p.length; j++) {
      const c = j ? curls[j - 1] : 0;
      if (c && j < p.length - 1) {
        axis.subVectors(p[j + 1], p[j]).cross(PALM).normalize();
        rotateFrom(j, q.setFromAxisAngle(axis, c).clone());
      }
      const b = bones[names[j]];
      b.position.copy(p[j]);
      b.quaternion.copy(acc).multiply(rest[names[j]].q);
    }
  }

  // pose: blend between two named poses by t (0..1), plus global tweaks
  function pose(a, b, t, tweak) {
    const L = (x, y) => x + (y - x) * t;
    const spread = L(a.spread, b.spread) * tweak.spread;
    for (const f of FINGERS) {
      const fa = a[f] || a.f, fb = b[f] || b.f;
      const curls = fa.map((v, i) => L(v, fb[i]) + tweak.curl);
      chain(JOINTS.map(j => `${f}-finger-${j}`), curls, (spread - 1) * .16 * SPREAD[f]);
    }
    chain(THUMB, a.t.map((v, i) => L(v, b.t[i]) + tweak.curl * .5), 0, L(a.swing, b.swing) * tweak.thumb, tweak.thumbLen ?? 1, tweak.thumbIn ?? 0);
    // pitch: tip the fingers toward the glass (positive) about the palm centre
    inner.rotation.x = L(a.pitch, b.pitch) + tweak.pitch;
  }

  // nearest skin to the glass, in world z (after the caller has placed the root)
  const v = new THREE.Vector3(), pos = mesh.geometry.attributes.position;
  function nearestZ() {
    root.updateMatrixWorld(true);
    let max = -1e9;
    for (let i = 0; i < pos.count; i += 3) { // ponytail: every third vertex is plenty for the gap
      v.fromBufferAttribute(pos, i); mesh.applyBoneTransform(i, v); v.applyMatrix4(mesh.matrixWorld);
      if (v.z > max) max = v.z;
    }
    return max;
  }

  return { root, inner, mesh, arm, armPivot, pads, padsByPart, setWrist, pose, nearestZ, bone: n => bones[n] };
}
