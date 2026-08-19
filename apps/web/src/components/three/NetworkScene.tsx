import { ReactNode, RefObject, useEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useMediaQuery } from '../../hooks/useMediaQuery';

/**
 * Abstract "university ecosystem" visual for the marketing hero: a rotating
 * wireframe core (the platform) surrounded by a cloud of nodes (institutions,
 * students, courses) drifting in orbit — an educational network / SaaS data
 * flow metaphor.
 *
 * The composition also PARALLAXES toward the cursor (see ParallaxRig): the core
 * and the node cloud tilt by different amounts, which reads as depth rather than
 * as one flat card being rotated.
 *
 * Performance is deliberately bounded so it never overloads a browser:
 *  - Lazy-loaded (only the landing route pulls in three.js, in its own chunk).
 *  - dpr capped, antialias off, a single points cloud + one wireframe mesh.
 *  - Pauses rendering when the tab is hidden (frameloop handled by R3F).
 *  - The pointer never triggers a React render (see usePointerTarget).
 *  - Nothing interactive is attached on touch, or under reduced-motion.
 *
 * Colours are read from the CSS custom properties when present, falling back to
 * the brand indigo / accent cyan defaults.
 */

/** Peak tilt in radians (~13°) at the very edge of the viewport. Subtle on purpose. */
const MAX_TILT = 0.23;
/** Peak lateral drift, in world units, applied with the tilt. */
const MAX_SHIFT = 0.32;
/** Damping rate. Higher = snappier; ~4 settles in roughly a third of a second. */
const DAMPING = 4;

/**
 * The cursor as normalized viewport coordinates (-1…1 on both axes), in a REF
 * rather than state: a mouse move must not re-render React, it only needs to be
 * visible to the next animation frame.
 *
 * That is also why this is not throttled, and does not need to be. The handler
 * is two divisions and a ref write — no layout is read (deliberately viewport
 * coordinates, not getBoundingClientRect, which would thrash layout on every
 * move) — and the value is CONSUMED once per frame by useFrame. Throttling would
 * only make the input staler without saving measurable work.
 *
 * Returns a target of (0, 0) — i.e. dead centre, no tilt — whenever the pointer
 * is not a fine one (touch) or the visitor asked for reduced motion, in which
 * case no listener is attached at all.
 */
function usePointerTarget(enabled: boolean): RefObject<{ x: number; y: number }> {
  const target = useRef({ x: 0, y: 0 });

  useEffect(() => {
    if (!enabled) {
      target.current.x = 0;
      target.current.y = 0;
      return;
    }
    const onMove = (e: PointerEvent) => {
      target.current.x = (e.clientX / window.innerWidth) * 2 - 1;
      target.current.y = (e.clientY / window.innerHeight) * 2 - 1;
    };
    // Leaving the page (or tabbing away) recentres. The rig damps toward it, so
    // the graphic eases home instead of snapping.
    const recentre = () => {
      target.current.x = 0;
      target.current.y = 0;
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    document.documentElement.addEventListener('pointerleave', recentre);
    window.addEventListener('blur', recentre);
    return () => {
      window.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('pointerleave', recentre);
      window.removeEventListener('blur', recentre);
    };
  }, [enabled]);

  return target;
}

/**
 * Tilts and drifts its children toward the cursor. `strength` scales the effect
 * so two rigs at different depths separate visually.
 *
 * Children keep their own spin (their rotation is relative to this group), so
 * the idle animation and the pointer response compose instead of fighting.
 *
 * MathUtils.damp is frame-rate independent — a plain lerp by a fixed factor
 * would move faster on a 144 Hz display than on a 60 Hz one.
 */
function ParallaxRig({
  pointer,
  strength = 1,
  children,
}: {
  pointer: RefObject<{ x: number; y: number }>;
  strength?: number;
  children: ReactNode;
}) {
  const group = useRef<THREE.Group>(null);

  useFrame((_, delta) => {
    const g = group.current;
    const p = pointer.current;
    if (!g || !p) return;
    // Guard against a huge delta after the tab was backgrounded, which would
    // otherwise let damp() jump the whole way in one frame.
    const dt = Math.min(delta, 0.1);
    const tilt = MAX_TILT * strength;
    const shift = MAX_SHIFT * strength;
    g.rotation.y = THREE.MathUtils.damp(g.rotation.y, p.x * tilt, DAMPING, dt);
    g.rotation.x = THREE.MathUtils.damp(g.rotation.x, p.y * tilt, DAMPING, dt);
    g.position.x = THREE.MathUtils.damp(g.position.x, p.x * shift, DAMPING, dt);
    // Screen Y grows downward, world Y upward — hence the negation, so the
    // graphic drifts WITH the cursor rather than away from it.
    g.position.y = THREE.MathUtils.damp(g.position.y, -p.y * shift, DAMPING, dt);
  });

  return <group ref={group}>{children}</group>;
}

function readBrandColor(): THREE.Color {
  try {
    const raw = getComputedStyle(document.documentElement).getPropertyValue('--brand-500').trim();
    const [r, g, b] = raw.split(/\s+/).map(Number);
    if ([r, g, b].every((n) => Number.isFinite(n))) return new THREE.Color(r / 255, g / 255, b / 255);
  } catch {
    /* fall through */
  }
  return new THREE.Color('#6366f1');
}

function readAccentColor(): THREE.Color {
  try {
    const raw = getComputedStyle(document.documentElement).getPropertyValue('--accent-500').trim();
    const [r, g, b] = raw.split(/\s+/).map(Number);
    if ([r, g, b].every((n) => Number.isFinite(n))) return new THREE.Color(r / 255, g / 255, b / 255);
  } catch {
    /* fall through */
  }
  return new THREE.Color('#06b6d4');
}

function NodeCloud({ count = 260 }: { count?: number }) {
  const ref = useRef<THREE.Points>(null);

  const positions = useMemo(() => {
    const arr = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      // Spread points on a fuzzy spherical shell.
      const r = 2.3 + Math.random() * 1.6;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      arr[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      arr[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
      arr[i * 3 + 2] = r * Math.cos(phi);
    }
    return arr;
  }, [count]);

  useFrame((_, delta) => {
    if (ref.current) {
      ref.current.rotation.y += delta * 0.06;
      ref.current.rotation.x += delta * 0.02;
    }
  });

  return (
    <points ref={ref}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
      </bufferGeometry>
      <pointsMaterial
        size={0.055}
        sizeAttenuation
        color={readAccentColor()}
        transparent
        opacity={0.85}
        depthWrite={false}
      />
    </points>
  );
}

function Core() {
  const ref = useRef<THREE.Mesh>(null);
  useFrame((_, delta) => {
    if (ref.current) {
      ref.current.rotation.y -= delta * 0.12;
      ref.current.rotation.z += delta * 0.04;
    }
  });
  return (
    <mesh ref={ref}>
      <icosahedronGeometry args={[1.5, 1]} />
      <meshBasicMaterial color={readBrandColor()} wireframe transparent opacity={0.5} />
    </mesh>
  );
}

export default function NetworkScene() {
  // Touch and pen report a coarse pointer and no hover: there is no cursor to
  // follow, so the listener is never attached. This also covers a tablet that
  // later gains a trackpad — useMediaQuery re-evaluates on change.
  const finePointer = useMediaQuery('(hover: hover) and (pointer: fine)');
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const pointer = usePointerTarget(finePointer && !reducedMotion);

  return (
    <Canvas
      camera={{ position: [0, 0, 6.5], fov: 50 }}
      dpr={[1, 1.5]}
      gl={{ antialias: false, alpha: true, powerPreference: 'low-power' }}
      style={{ width: '100%', height: '100%' }}
    >
      <ambientLight intensity={0.6} />
      {/* Two rigs, not one: the nearer cloud swings further than the core, which
          is what sells the depth. One shared pointer ref feeds both. */}
      <ParallaxRig pointer={pointer} strength={0.55}>
        <Core />
      </ParallaxRig>
      <ParallaxRig pointer={pointer} strength={1}>
        <NodeCloud />
      </ParallaxRig>
    </Canvas>
  );
}
