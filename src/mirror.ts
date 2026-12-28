// What stands above a level surface, seen upside down in it. three.js can draw that picture for a mirror of its own.
// Here it is lent to any other material, which then breaks it with its waves.
import * as THREE from "three";
import { Reflector } from "three/addons/objects/Reflector.js";

/** Draw the mirror picture for a level mesh whenever the mesh is drawn. The matrix takes a world position to it. */
export function mirrorFor(mesh: THREE.Mesh, resolution = 1024) {
  const reflector = new Reflector(new THREE.PlaneGeometry(1, 1), { textureWidth: resolution, textureHeight: resolution, clipBias: 0.003 }), turn = new THREE.Matrix4().makeRotationX(-Math.PI / 2), own = (reflector.material as THREE.ShaderMaterial).uniforms;
  const uniforms = { uMirror: { value: reflector.getRenderTarget().texture }, uMirrorMatrix: { value: new THREE.Matrix4() } }, back = new THREE.Matrix4();
  let busy = false;
  mesh.onBeforeRender = (renderer, scene, camera) => {
    if (busy) return;
    busy = true;
    mesh.visible = false;
    reflector.matrixWorld.copy(mesh.matrixWorld).multiply(turn);
    (reflector.onBeforeRender as (r: THREE.WebGLRenderer, s: THREE.Scene, c: THREE.Camera) => void)(renderer, scene as THREE.Scene, camera);
    uniforms.uMirrorMatrix.value.copy(own.textureMatrix.value as THREE.Matrix4).multiply(back.copy(reflector.matrixWorld).invert());
    mesh.visible = true;
    busy = false;
  };
  return uniforms;
}
