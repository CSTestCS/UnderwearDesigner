/*
 * Mixamo .fbx animation -> VRM pose, following three-vrm's Mixamo example:
 * every Mixamo bone track is mapped to the matching VRM humanoid bone and its
 * rotations are converted from Mixamo's rest pose into the VRM's normalized rig.
 */
import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';

const RIG = {
  Hips: 'hips', Spine: 'spine', Spine1: 'chest', Spine2: 'upperChest', Neck: 'neck', Head: 'head',
  LeftShoulder: 'leftShoulder', LeftArm: 'leftUpperArm', LeftForeArm: 'leftLowerArm', LeftHand: 'leftHand',
  RightShoulder: 'rightShoulder', RightArm: 'rightUpperArm', RightForeArm: 'rightLowerArm', RightHand: 'rightHand',
  LeftUpLeg: 'leftUpperLeg', LeftLeg: 'leftLowerLeg', LeftFoot: 'leftFoot', LeftToeBase: 'leftToes',
  RightUpLeg: 'rightUpperLeg', RightLeg: 'rightLowerLeg', RightFoot: 'rightFoot', RightToeBase: 'rightToes',
};
for (const side of ['Left', 'Right']) {
  const s = side.toLowerCase();
  for (const [m, v] of [['Thumb', 'Thumb'], ['Index', 'Index'], ['Middle', 'Middle'], ['Ring', 'Ring'], ['Pinky', 'Little']]) {
    const parts = m === 'Thumb' ? ['Metacarpal', 'Proximal', 'Distal'] : ['Proximal', 'Intermediate', 'Distal'];
    parts.forEach((part, i) => (RIG[`${side}Hand${m}${i + 1}`] = `${s}${v}${part}`));
  }
}

/** Parse an .fbx (ArrayBuffer) once; returns the FBX scene. */
export function parseFbx(buffer) {
  return new FBXLoader().parse(buffer, '');
}

/** Retarget the FBX's animation onto `vrm`; returns a THREE.AnimationClip (or throws). */
export function mixamoClip(buffer, vrm) {
  const asset = parseFbx(buffer);                 // parsed fresh: retargeting edits track values
  const src = THREE.AnimationClip.findByName(asset.animations, 'mixamo.com') || asset.animations[0];
  if (!src) throw new Error('No animation in this .fbx');
  const bone = (name) => asset.getObjectByName(`mixamorig${name}`) || asset.getObjectByName(`mixamorig:${name}`) || asset.getObjectByName(name);
  const hipsNode = bone('Hips');
  if (!hipsNode) throw new Error('Not a Mixamo rig (no mixamorig:Hips bone)');
  const restInv = new THREE.Quaternion(), parentRest = new THREE.Quaternion(), q = new THREE.Quaternion(), v = new THREE.Vector3();
  const vrm0 = vrm.meta?.metaVersion === '0';
  const motionHips = hipsNode.position.y;
  const vrmHips = vrm.humanoid.getNormalizedBoneNode('hips').getWorldPosition(v).y - vrm.scene.getWorldPosition(new THREE.Vector3()).y;
  const scale = Math.abs(vrmHips / (motionHips || 1));
  const tracks = [];
  for (const track of src.tracks) {
    const [nodeName, prop] = track.name.split('.');
    const key = nodeName.replace(/^mixamorig:?/, '');
    const vrmBone = RIG[key];
    const vrmNode = vrmBone && vrm.humanoid.getNormalizedBoneNode(vrmBone);
    const node = asset.getObjectByName(nodeName);
    if (!vrmNode || !node) continue;
    node.getWorldQuaternion(restInv).invert();
    node.parent.getWorldQuaternion(parentRest);
    if (track instanceof THREE.QuaternionKeyframeTrack) {
      const vals = track.values.slice();
      for (let i = 0; i < vals.length; i += 4) {
        q.fromArray(vals, i).premultiply(parentRest).multiply(restInv);
        q.toArray(vals, i);
      }
      tracks.push(new THREE.QuaternionKeyframeTrack(`${vrmNode.name}.${prop}`, track.times, vals.map((x, i) => (vrm0 && i % 2 === 0 ? -x : x))));
    } else if (track instanceof THREE.VectorKeyframeTrack && key === 'Hips' && prop === 'position') {
      // keep the figure where it stands: motion relative to the first frame
      const vals = track.values.map((x, i) => (vrm0 && i % 3 !== 1 ? -x : x) * scale);
      const x0 = vals[0], z0 = vals[2];
      for (let i = 0; i < vals.length; i += 3) { vals[i] -= x0; vals[i + 2] -= z0; vals[i + 1] = vals[i + 1]; }
      tracks.push(new THREE.VectorKeyframeTrack(`${vrmNode.name}.${prop}`, track.times, vals));
    }
  }
  if (!tracks.length) throw new Error('No Mixamo bones matched this model');
  return new THREE.AnimationClip('pose', src.duration, tracks);
}
