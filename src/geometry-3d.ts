import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import type { AbsRecord } from './types';
import type { BendCheck } from './sia';

/**
 * Interactive 3D view of a bent bar or a mat (replaces the former 2D sketch).
 *
 * The bar centerline is modeled true to scale in mm: straight legs as
 * cylinders, bends as torus segments (only the tube thickness gets a minimum
 * visual size so thin bars stay visible when zoomed out). Bend segments are
 * colored by their SIA 262 check status; leg lengths and bend angles stay
 * visible as billboard labels (CSS2DRenderer).
 *
 * Leg dimensions follow DIN EN ISO 3766 (referenced by the BVBS-Richtlinie):
 * outer dimensions, measured to the corner intersection for bends <= 90 deg
 * and over the outer envelope of the bend for hooks > 90 deg. On the
 * centerline this yields a tangent trim of R*tan(theta/2) capped at R.
 * Radially bent legs (BVBS arcs) carry their own length; adjacent legs are
 * full straights (trim 0).
 */

type V2 = THREE.Vector2;
type V3 = THREE.Vector3;

interface StraightPart {
  from: V3;
  to: V3;
  /** Dimensioned length in mm for the label. */
  length: number;
}

interface ArcPart {
  center: V3;
  /** Centerline radius in mm. */
  radius: number;
  /** Unit vector center -> arc start. */
  startVec: V3;
  /** Unit rotation axis; the arc sweeps positively around it. */
  normal: V3;
  /** Sweep in radians, always > 0. */
  sweep: number;
  angleDeg: number;
  innerRadius: number;
  check?: BendCheck;
}

interface BarPath {
  straights: StraightPart[];
  arcs: ArcPart[];
}

/** Maps a planar (x, y) point to world space: shape lies flat on the XZ plane. */
function toWorld(p: V2, y = 0): V3 {
  return new THREE.Vector3(p.x, y, -p.y);
}

/** Maps BVBS 3D coordinates (right-handed, z up) to world (y up). */
function bvbsToWorld(v: { x: number; y: number; z: number }): V3 {
  return new THREE.Vector3(v.x, v.z, -v.y);
}

/** Centerline trim consumed by a corner bend on each adjacent leg (see header note). */
function cornerTrim(axisRadius: number, angleDeg: number): number {
  const half = (Math.min(Math.abs(angleDeg), 179) * Math.PI) / 360;
  return axisRadius * Math.min(Math.tan(half), 1);
}

/** Builds the path of a BF2D bar (elements: legs, corner bends, arc legs). */
function buildBarPath2d(record: AbsRecord, checks: BendCheck[]): BarPath {
  const barRadius = record.diameter / 2;
  const axisRadiusCorner = record.mandrelDiameter / 2 + barRadius;
  const checkByElement = new Map(checks.map((c) => [c.elementIndex, c]));

  interface Item {
    kind: 'leg' | 'bend' | 'arc';
    length?: number;
    angle?: number;
    axisRadius?: number;
    innerRadius?: number;
    trim?: number;
    elementIndex: number;
  }
  // Drop w0 fillers; keep real bends, arcs and legs in order.
  const items: Item[] = [];
  record.geometry.forEach((el, elementIndex) => {
    if (el.kind === 'leg') {
      items.push({ kind: 'leg', length: el.length, elementIndex });
    } else if (el.kind === 'arc' && Math.abs(el.angle) > 0.3) {
      items.push({
        kind: 'arc',
        angle: el.angle,
        innerRadius: el.radius,
        axisRadius: el.radius + barRadius,
        elementIndex,
      });
    } else if (el.kind === 'bend' && Math.abs(el.angle) > 0.3) {
      items.push({
        kind: 'bend',
        angle: el.angle,
        innerRadius: record.mandrelDiameter / 2,
        axisRadius: axisRadiusCorner,
        trim: cornerTrim(axisRadiusCorner, el.angle),
        elementIndex,
      });
    }
  });

  // Clamp corner trims so they never consume more than 80% of an adjacent leg.
  items.forEach((item, i) => {
    if (item.kind !== 'leg') return;
    const prev = items[i - 1];
    const next = items[i + 1];
    const want = (prev?.kind === 'bend' ? prev.trim! : 0) + (next?.kind === 'bend' ? next.trim! : 0);
    const budget = item.length! * 0.8;
    if (want > budget && want > 0) {
      const f = budget / want;
      if (prev?.kind === 'bend') prev.trim! *= f;
      if (next?.kind === 'bend') next.trim! *= f;
    }
  });

  const straights: StraightPart[] = [];
  const arcs: ArcPart[] = [];
  let pos = new THREE.Vector2(0, 0);
  let heading = 0; // radians, positive = CCW in the plane

  const addArc = (axisRadius: number, angleDeg: number, innerRadius: number, check?: BendCheck): void => {
    const sweep = (angleDeg * Math.PI) / 180;
    const side = Math.sign(sweep) || 1;
    const normal2 = new THREE.Vector2(-Math.sin(heading), Math.cos(heading)).multiplyScalar(side);
    const center = pos.clone().addScaledVector(normal2, axisRadius);
    const a0 = Math.atan2(pos.y - center.y, pos.x - center.x);
    arcs.push({
      center: toWorld(center),
      radius: axisRadius,
      startVec: new THREE.Vector3(Math.cos(a0), 0, -Math.sin(a0)),
      normal: new THREE.Vector3(0, side, 0),
      sweep: Math.abs(sweep),
      angleDeg,
      innerRadius,
      check,
    });
    const a1 = a0 + sweep;
    pos = new THREE.Vector2(center.x + axisRadius * Math.cos(a1), center.y + axisRadius * Math.sin(a1));
    heading += sweep;
  };

  items.forEach((item, i) => {
    if (item.kind === 'leg') {
      const prev = items[i - 1];
      const next = items[i + 1];
      const trim = (prev?.kind === 'bend' ? prev.trim! : 0) + (next?.kind === 'bend' ? next.trim! : 0);
      const drawLen = Math.max(item.length! - trim, 1);
      const dir = new THREE.Vector2(Math.cos(heading), Math.sin(heading));
      const next2 = pos.clone().addScaledVector(dir, drawLen);
      straights.push({ from: toWorld(pos), to: toWorld(next2), length: item.length! });
      pos = next2;
    } else {
      addArc(item.axisRadius!, item.angle!, item.innerRadius!, checkByElement.get(item.elementIndex));
    }
  });

  return { straights, arcs };
}

/** Builds the path of a BF3D bar from its axis deltas. */
function buildBarPath3d(record: AbsRecord, checks: BendCheck[]): BarPath {
  const barRadius = record.diameter / 2;
  const axisRadius = record.mandrelDiameter / 2 + barRadius;
  const checkByCorner = new Map(checks.map((c) => [c.elementIndex, c]));

  const deltas = record.geometry3d.map(bvbsToWorld);
  const points: V3[] = [new THREE.Vector3(0, 0, 0)];
  for (const d of deltas) points.push(points[points.length - 1].clone().add(d));
  const dirs = deltas.map((d) => d.clone().normalize());
  const lengths = deltas.map((d) => d.length());

  // Corner trims (axis dimensions are exact here), clamped to the legs.
  const trims: number[] = [];
  for (let c = 0; c + 1 < deltas.length; c++) {
    const angle = dirs[c].angleTo(dirs[c + 1]); // radians, 0..pi
    trims.push(axisRadius * Math.tan(Math.min(angle, Math.PI * 0.994) / 2));
  }
  for (let i = 0; i < lengths.length; i++) {
    const want = (trims[i - 1] ?? 0) + (trims[i] ?? 0);
    const budget = lengths[i] * 0.8;
    if (want > budget && want > 0) {
      const f = budget / want;
      if (i - 1 >= 0 && trims[i - 1] !== undefined) trims[i - 1] *= f;
      if (trims[i] !== undefined) trims[i] *= f;
    }
  }

  const straights: StraightPart[] = [];
  const arcs: ArcPart[] = [];
  for (let i = 0; i < deltas.length; i++) {
    const t0 = trims[i - 1] ?? 0;
    const t1 = trims[i] ?? 0;
    const from = points[i].clone().addScaledVector(dirs[i], t0);
    const to = points[i + 1].clone().addScaledVector(dirs[i], -t1);
    straights.push({ from, to, length: Math.round(lengths[i]) });

    if (i + 1 < deltas.length) {
      const u = dirs[i];
      const v = dirs[i + 1];
      const angle = u.angleTo(v);
      if (angle < 0.005) continue; // collinear
      const normal = new THREE.Vector3().crossVectors(u, v);
      if (normal.lengthSq() < 1e-9) continue; // ~180 deg reversal, cannot fillet
      normal.normalize();
      const corner = points[i + 1];
      const bisector = v.clone().sub(u).normalize();
      const center = corner.clone().addScaledVector(bisector, axisRadius / Math.cos(angle / 2));
      const startVec = to.clone().sub(center).normalize();
      arcs.push({
        center,
        radius: axisRadius,
        startVec,
        normal,
        sweep: angle,
        angleDeg: Math.round(((angle * 180) / Math.PI) * 10) / 10,
        innerRadius: record.mandrelDiameter / 2,
        check: checkByCorner.get(i),
      });
    }
  }
  return { straights, arcs };
}

function makeLabel(text: string, className: string, title?: string): CSS2DObject {
  const div = document.createElement('div');
  div.className = className;
  div.textContent = text;
  if (title) div.title = title;
  const label = new CSS2DObject(div);
  label.center.set(0.5, 0.5);
  return label;
}

/** A unit vector perpendicular to `dir` (used to push labels off the bar). */
function anyPerpendicular(dir: V3): V3 {
  const up = Math.abs(dir.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  return new THREE.Vector3().crossVectors(dir, up).normalize();
}

class Bar3DViewer {
  readonly rootEl: HTMLDivElement;
  private readonly canvasHost: HTMLDivElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly labelRenderer: CSS2DRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private contentGroup: THREE.Group | null = null;
  private grid: THREE.GridHelper | null = null;
  private renderQueued = false;
  private homePosition = new THREE.Vector3(1, 1, 1);
  private homeTarget = new THREE.Vector3();

  constructor() {
    this.rootEl = document.createElement('div');
    this.rootEl.className = 'bar3d';

    this.canvasHost = document.createElement('div');
    this.canvasHost.className = 'bar3d-canvas';
    this.rootEl.appendChild(this.canvasHost);

    const hint = document.createElement('div');
    hint.className = 'bar3d-hint';
    hint.textContent = 'Ziehen: drehen · Scrollen: zoomen · Rechts ziehen: verschieben · Doppelklick: Ansicht zurücksetzen';
    this.rootEl.appendChild(hint);

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.canvasHost.appendChild(this.renderer.domElement);

    this.labelRenderer = new CSS2DRenderer();
    this.labelRenderer.domElement.className = 'bar3d-labels';
    this.canvasHost.appendChild(this.labelRenderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xffffff);

    this.camera = new THREE.PerspectiveCamera(40, 1, 1, 1e6);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.addEventListener('change', () => this.requestRender());
    this.canvasHost.addEventListener('dblclick', () => this.resetView());

    const hemi = new THREE.HemisphereLight(0xffffff, 0xd8d8d8, 1.1);
    this.scene.add(hemi);
    const dir = new THREE.DirectionalLight(0xffffff, 1.6);
    dir.position.set(0.6, 1, 0.8);
    this.scene.add(dir);
    const dir2 = new THREE.DirectionalLight(0xffffff, 0.5);
    dir2.position.set(-0.7, 0.4, -0.6);
    this.scene.add(dir2);

    new ResizeObserver(() => this.resize()).observe(this.canvasHost);
  }

  private resize(): void {
    const w = this.canvasHost.clientWidth;
    const h = this.canvasHost.clientHeight;
    if (w === 0 || h === 0) return;
    this.renderer.setSize(w, h);
    this.labelRenderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.requestRender();
  }

  private requestRender(): void {
    if (this.renderQueued) return;
    this.renderQueued = true;
    requestAnimationFrame(() => {
      this.renderQueued = false;
      this.renderer.render(this.scene, this.camera);
      this.labelRenderer.render(this.scene, this.camera);
    });
  }

  private resetView(): void {
    this.camera.position.copy(this.homePosition);
    this.controls.target.copy(this.homeTarget);
    this.controls.update();
    this.requestRender();
  }

  private clearContent(): void {
    if (this.contentGroup) {
      this.contentGroup.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          (obj.material as THREE.Material).dispose();
        }
        if (obj instanceof CSS2DObject) obj.element.remove();
      });
      this.scene.remove(this.contentGroup);
      this.contentGroup = null;
    }
    if (this.grid) {
      this.grid.geometry.dispose();
      (this.grid.material as THREE.Material).dispose();
      this.scene.remove(this.grid);
      this.grid = null;
    }
  }

  setRecord(record: AbsRecord, checks: BendCheck[]): void {
    this.clearContent();
    const group =
      record.format === 'BFMA' && record.matBars.length > 0
        ? this.buildMatGroup(record)
        : this.buildBarGroup(record, checks);
    this.contentGroup = group;
    this.scene.add(group);
    this.finishScene(group, Math.max(record.diameter, 8));
  }

  private buildBarGroup(record: AbsRecord, checks: BendCheck[]): THREE.Group {
    const path = record.format === 'BF3D' ? buildBarPath3d(record, checks) : buildBarPath2d(record, checks);
    const barRadius = record.diameter / 2;
    const group = new THREE.Group();

    const steelMat = new THREE.MeshStandardMaterial({ color: 0x7f8790, metalness: 0.55, roughness: 0.4 });
    const okMat = new THREE.MeshStandardMaterial({ color: 0x2e7d32, metalness: 0.35, roughness: 0.5 });
    const failMat = new THREE.MeshStandardMaterial({ color: 0xc62828, metalness: 0.35, roughness: 0.5 });
    const neutralMat = new THREE.MeshStandardMaterial({ color: 0x9a9a9a, metalness: 0.35, roughness: 0.5 });

    // Model size for label offsets and minimum visible bar thickness.
    const bbox = new THREE.Box3();
    for (const s of path.straights) bbox.expandByPoint(s.from).expandByPoint(s.to);
    for (const a of path.arcs) bbox.expandByPoint(a.center);
    const diag = bbox.getSize(new THREE.Vector3()).length() || 100;
    const labelOffset = Math.max(diag * 0.035, barRadius * 3, 12);
    const tubeRadius = Math.max(barRadius, diag * 0.005);

    const up = new THREE.Vector3(0, 1, 0);
    path.straights.forEach((s, i) => {
      const drawLen = s.from.distanceTo(s.to);
      if (drawLen > 0.5) {
        const geo = new THREE.CylinderGeometry(tubeRadius, tubeRadius, drawLen, 28, 1, false);
        const mesh = new THREE.Mesh(geo, steelMat);
        const dir3 = s.to.clone().sub(s.from).normalize();
        mesh.quaternion.setFromUnitVectors(up, dir3);
        mesh.position.copy(s.from).addScaledVector(dir3, drawLen / 2);
        group.add(mesh);
      }

      // Length label, offset sideways; alternate the side per leg so labels of
      // adjacent legs don't stack at shared corners.
      const mid = s.from.clone().add(s.to).multiplyScalar(0.5);
      const dir3 = s.to.clone().sub(s.from).normalize();
      const perp = anyPerpendicular(dir3).multiplyScalar(i % 2 === 0 ? 1 : -1);
      const label = makeLabel(`${s.length} mm`, 'bar3d-label bar3d-label-len');
      label.position.copy(mid).addScaledVector(perp, labelOffset);
      group.add(label);
    });

    for (const a of path.arcs) {
      const check = a.check;
      const mat = check ? (check.steelStatus === 'ok' ? okMat : failMat) : neutralMat;
      const radialSegs = Math.max(12, Math.ceil((a.sweep * 180) / Math.PI / 5));
      const geo = new THREE.TorusGeometry(a.radius, tubeRadius, 20, radialSegs, a.sweep);
      const mesh = new THREE.Mesh(geo, mat);
      // Torus local frame: starts at +X, sweeps CCW around +Z. Align +X with
      // the arc start and +Z with the rotation axis.
      const xAxis = a.startVec.clone();
      const zAxis = a.normal.clone();
      const yAxis = new THREE.Vector3().crossVectors(zAxis, xAxis);
      mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis));
      mesh.position.copy(a.center);
      group.add(mesh);

      // Angle label on the outside of the bend.
      const midVec = a.startVec.clone().applyAxisAngle(a.normal, a.sweep / 2);
      const cls = check
        ? `bar3d-label bar3d-label-bend ${check.steelStatus === 'ok' ? 'bend-ok' : 'bend-fail'}`
        : 'bar3d-label bar3d-label-bend';
      const isArc = check?.kind === 'arc';
      const text = isArc ? `${a.angleDeg}° · r=${a.innerRadius}` : `${a.angleDeg}° · ⌀${2 * a.innerRadius}`;
      const title = check
        ? `${isArc ? 'Bogen' : 'Biegung'} ${a.angleDeg}° · wirksamer Biegerollen-⌀ ${check.effectiveMandrel} mm ` +
          `(min. Stahl ${check.minMandrelSteel} mm: ${check.steelStatus === 'ok' ? 'OK' : 'FEHLER'}; ` +
          `15·Ø-Hinweis ${check.minMandrelConcrete} mm: ${check.concreteStatus === 'ok' ? 'OK' : 'nicht erfüllt'})`
        : undefined;
      const label = makeLabel(text, cls, title);
      label.position.copy(a.center).addScaledVector(midVec, a.radius + labelOffset * 1.3);
      group.add(label);
    }

    return group;
  }

  /** Builds a flat mat: X bars along +X, Y bars along world -Z, two touching layers. */
  private buildMatGroup(record: AbsRecord): THREE.Group {
    const group = new THREE.Group();
    const matL = record.totalLength || 1000;
    const matW = record.matWidth || 1000;

    const barMatX = new THREE.MeshStandardMaterial({ color: 0x7f8790, metalness: 0.55, roughness: 0.4 });
    const barMatY = new THREE.MeshStandardMaterial({ color: 0x5f6a75, metalness: 0.55, roughness: 0.4 });

    const maxD = Math.max(...record.matBars.map((b) => b.diameter).filter((d) => !Number.isNaN(d)), 6);
    const diag = Math.hypot(matL, matW);
    const tubeScale = Math.max(1, (diag * 0.004) / maxD);

    for (const block of record.matBars) {
      if (Number.isNaN(block.diameter)) continue;
      const isX = block.direction === 'X';
      const mat = isX ? barMatX : barMatY;
      const r = (block.diameter / 2) * tubeScale;
      // X bars form the lower layer, Y bars rest on top of them.
      const layerY = isX ? r : 2 * (maxD / 2) * tubeScale + r;
      const angleDeg = block.direction === 'E' ? (block.angle ?? 0) : isX ? 0 : 90;
      const dir = new THREE.Vector3(
        Math.cos((angleDeg * Math.PI) / 180),
        0,
        -Math.sin((angleDeg * Math.PI) / 180),
      );
      // Bars repeat perpendicular to their direction (X bars along +y, Y bars along +x).
      const stepDir = isX ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(1, 0, 0);

      const nUnits = 1 + block.spacings.length;
      let offset = 0;
      for (let u = 0; u < nUnits; u++) {
        if (u > 0) offset += block.spacings[u - 1] ?? 0;
        const nBars = block.double ? 2 : 1;
        for (let k = 0; k < nBars; k++) {
          const x0 = block.x[k] ?? block.x[0] ?? 0;
          const y0 = block.y[k] ?? block.y[0] ?? 0;
          const len = block.length[k] ?? block.length[0] ?? 0;
          if (len <= 0) continue;
          const start = new THREE.Vector3(x0, layerY, -y0).addScaledVector(stepDir, offset);
          // Double bars lie directly next to each other across the bar axis.
          const sideShift = block.double ? (k === 0 ? -r : r) : 0;
          const side = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize();
          const geo = new THREE.CylinderGeometry(r, r, len, 16, 1, false);
          const mesh = new THREE.Mesh(geo, mat);
          mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
          mesh.position.copy(start).addScaledVector(dir, len / 2).addScaledVector(side, sideShift);
          group.add(mesh);
        }
      }
    }

    const labelL = makeLabel(`L = ${matL} mm`, 'bar3d-label bar3d-label-len');
    labelL.position.set(matL / 2, 0, diag * 0.06);
    group.add(labelL);
    const labelB = makeLabel(`B = ${matW} mm`, 'bar3d-label bar3d-label-len');
    labelB.position.set(-diag * 0.06, 0, -matW / 2);
    group.add(labelB);
    if (record.matType) {
      const labelT = makeLabel(record.matType, 'bar3d-label bar3d-label-bend');
      labelT.position.set(matL / 2, maxD * 4, -matW / 2);
      group.add(labelT);
    }

    return group;
  }

  private finishScene(group: THREE.Group, refDiameter: number): void {
    const box = new THREE.Box3().setFromObject(group);
    if (box.isEmpty()) box.setFromCenterAndSize(new THREE.Vector3(), new THREE.Vector3(100, 100, 100));
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const gridSize = Math.ceil((Math.max(size.x, size.z) * 1.15) / 100) * 100 || 100;
    this.grid = new THREE.GridHelper(gridSize, Math.max(gridSize / 100, 4), 0xdddddd, 0xf0f0f0);
    this.grid.position.set(center.x, box.min.y - refDiameter * 0.75, center.z);
    this.scene.add(this.grid);

    // Fit camera: three-quarter view, low enough that depth is apparent.
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const dist = (sphere.radius / Math.sin((this.camera.fov * Math.PI) / 360)) * 1.1;
    const viewDir = new THREE.Vector3(0.65, 0.45, 1).normalize();
    this.homeTarget.copy(sphere.center);
    this.homePosition.copy(sphere.center).addScaledVector(viewDir, dist);
    this.camera.near = Math.max(dist / 200, 0.5);
    this.camera.far = dist * 20;
    this.camera.updateProjectionMatrix();
    this.controls.minDistance = sphere.radius * 0.15;
    this.controls.maxDistance = dist * 4;
    this.resetView();
    this.resize();
  }
}

let viewer: Bar3DViewer | null = null;
let webglFailed = false;

/**
 * Mounts the shared 3D viewer into `host` and shows the given record.
 * Returns false if WebGL is unavailable (caller should fall back to the 2D SVG).
 */
export function renderBar3D(host: HTMLElement, record: AbsRecord, checks: BendCheck[]): boolean {
  if (webglFailed) return false;
  try {
    viewer ??= new Bar3DViewer();
    host.appendChild(viewer.rootEl);
    viewer.setRecord(record, checks);
    return true;
  } catch (err) {
    console.warn('WebGL nicht verfügbar, Rückfall auf 2D-Skizze:', err);
    webglFailed = true;
    viewer = null;
    return false;
  }
}
