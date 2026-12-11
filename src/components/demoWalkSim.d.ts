export interface DemoWalkTrack {
  features: { room: number[][]; walls: number[][]; tables: number[][] };
  anchors: { x: number; y: number }[];
  fixes: [number, number, number][];
}

export function mountDemoWalk(
  container: HTMLElement,
  options: { video: string; track: DemoWalkTrack },
): () => void;
