// The Holodeck scene graph, as content/holodeck/scene.schema.json defines it. The API is the only writer (SceneOps
// validates every tool call); the browser only renders what it receives.
import catalogue from '@content/holodeck/assets.json';

export type AssetId =
  | 'wall' | 'window' | 'server_rack' | 'desk' | 'chair' | 'monitor' | 'lamp' | 'mug' | 'plant' | 'bookshelf'
  | 'crate' | 'person' | 'cat' | 'tree' | 'rock' | 'bench' | 'fire' | 'smoke' | 'rain' | 'snow';
export type TimeOfDay = 'night' | 'dawn' | 'day' | 'dusk';
export type Animation = 'none' | 'flicker' | 'spin' | 'bob' | 'pulse' | 'sway';
export type CameraPreset = 'wide' | 'close' | 'top' | 'low';

export interface Vec { x: number; y: number; z: number }
export interface SceneObject {
  id: string;
  asset: AssetId;
  position: Vec;
  rotation: number;
  scale: number;
  color?: string;
  animation?: Animation;
}
export interface Scene {
  version: 1;
  objects: SceneObject[];
  light: { time: TimeOfDay; color?: string; intensity?: number };
  camera: { preset: CameraPreset; target?: string };
}

export interface AssetInfo { id: AssetId; kind: string; size: [number, number, number]; description: string }

export const ASSETS: Record<AssetId, AssetInfo> = Object.fromEntries(
  (catalogue.assets as AssetInfo[]).map((a) => [a.id, a]),
) as Record<AssetId, AssetInfo>;

export const emptyScene = (): Scene => ({ version: 1, objects: [], light: { time: 'day' }, camera: { preset: 'wide' } });
