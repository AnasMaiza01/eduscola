import { useMemo, useRef } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import * as THREE from 'three';

/**
 * Abstract "university ecosystem" visual for the marketing hero: a rotating
 * wireframe core (the platform) surrounded by a cloud of nodes (institutions,
 * students, courses) drifting in orbit — an educational network / SaaS data
 * flow metaphor.
 *
 * Performance is deliberately bounded so it never overloads a browser:
 *  - Lazy-loaded (only the landing route pulls in three.js, in its own chunk).
 *  - dpr capped, antialias off, a single points cloud + one wireframe mesh.
 *  - Pauses rendering when the tab is hidden (frameloop handled by R3F).
 *
 * Colours are read from the CSS custom properties when present, falling back to
 * the brand indigo / accent cyan defaults.
 */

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
  return (
    <Canvas
      camera={{ position: [0, 0, 6.5], fov: 50 }}
      dpr={[1, 1.5]}
      gl={{ antialias: false, alpha: true, powerPreference: 'low-power' }}
      style={{ width: '100%', height: '100%' }}
    >
      <ambientLight intensity={0.6} />
      <Core />
      <NodeCloud />
    </Canvas>
  );
}
