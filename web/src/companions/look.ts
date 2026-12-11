import * as THREE from "three";

/**
 * Art direction knobs for the companions, kept in one place so a whole new look is a handful of numbers.
 * "origami" is the original hand-folded, flat-shaded look; the others were explored in 2026-12 for the launch reels.
 */
export interface Look {
  /** Share of each part's vertex jitter that is applied (1 = the original folds, 0 = perfectly clean). */
  facet: number;
  /** Extra subdivisions on the round parts (head, haunches, cheeks). */
  detail: number;
  /** Smooth shading on everything instead of flat facets. */
  smooth: boolean;
  surface: "matte" | "clay" | "glaze" | "plush";
  /** Head size relative to the body (1 = original). */
  head: number;
  /** Eye size (1 = original). */
  eye: number;
  /** A white highlight in each eye. */
  catchlight: boolean;
  /** Cheek blush opacity. */
  blush: number;
}

export const LOOKS = {
  origami: { facet: 0.5, detail: 0, smooth: false, surface: "matte", head: 1, eye: 1, catchlight: false, blush: 0.5 },
  clay: { facet: 0, detail: 2, smooth: true, surface: "clay", head: 1.18, eye: 1.45, catchlight: true, blush: 0.7 },
  glaze: { facet: 0.15, detail: 1, smooth: true, surface: "glaze", head: 1.1, eye: 1.3, catchlight: true, blush: 0.6 },
  plush: { facet: 0, detail: 2, smooth: true, surface: "plush", head: 1.28, eye: 1.6, catchlight: true, blush: 0.8 },
} satisfies Record<string, Look>;

export type LookId = keyof typeof LOOKS;

export const LOOK: Look = { ...LOOKS.origami };

export function setLook(id: LookId) {
  Object.assign(LOOK, LOOKS[id]);
}

/** The fur and skin material for the current look. Eyes, mouth and props stay matte. */
export function lookMaterial(params: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
  switch (LOOK.surface) {
    case "clay":
      return new THREE.MeshPhysicalMaterial({ ...params, roughness: 0.7, sheen: 0.25, sheenRoughness: 0.5, sheenColor: 0x8a6a50 });
    case "glaze":
      return new THREE.MeshPhysicalMaterial({ ...params, roughness: 0.45, clearcoat: 1, clearcoatRoughness: 0.08 });
    case "plush":
      return new THREE.MeshPhysicalMaterial({ ...params, roughness: 1, sheen: 1, sheenRoughness: 0.4, sheenColor: 0x9a7a60 });
    default:
      return new THREE.MeshStandardMaterial(params);
  }
}
