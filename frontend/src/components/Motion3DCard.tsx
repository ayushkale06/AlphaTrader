import React, { useRef, useState } from 'react';
import { motion } from 'motion/react';

interface Motion3DCardProps {
  children: React.ReactNode;
  className?: string;
  tiltStrength?: number;
  delay?: number;
}

export const Motion3DCard: React.FC<Motion3DCardProps> = ({
  children,
  className = '',
  tiltStrength = 3.5,
  delay = 0,
}) => {
  const cardRef = useRef<HTMLDivElement>(null);
  const [tilt, setTilt] = useState({ rx: 0, ry: 0, gx: 50, gy: 50, hovered: false });

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = cardRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const px = (e.clientX - rect.left) / rect.width;
    const py = (e.clientY - rect.top) / rect.height;
    const ry = (px - 0.5) * tiltStrength * 2;
    const rx = (0.5 - py) * tiltStrength * 2;
    setTilt({ rx, ry, gx: px * 100, gy: py * 100, hovered: true });
  };

  const handleMouseLeave = () => {
    setTilt({ rx: 0, ry: 0, gx: 50, gy: 50, hovered: false });
  };

  const tokens = className.split(/\s+/).filter(Boolean);
  const gridTokens = tokens.filter((t) => /(?:^|:)(?:col|row)-span-/.test(t));
  const cardTokens = tokens.filter((t) => !/(?:^|:)(?:col|row)-span-/.test(t));

  return (
    <motion.div
      initial={{ opacity: 0, y: 14, rotateX: 4, scale: 0.985 }}
      animate={{ opacity: 1, y: 0, rotateX: 0, scale: 1 }}
      transition={{ duration: 0.35, delay, ease: [0.16, 1, 0.3, 1] }}
      style={{ perspective: '1100px' }}
      className={gridTokens.length > 0 ? gridTokens.join(' ') : undefined}
    >
      <div
        ref={cardRef}
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
        style={{
          transformStyle: 'preserve-3d',
          transform: `perspective(1100px) rotateX(${tilt.rx.toFixed(2)}deg) rotateY(${tilt.ry.toFixed(2)}deg) translateZ(${tilt.hovered ? '6px' : '0px'})`,
          transition: tilt.hovered
            ? 'transform 90ms ease-out, box-shadow 200ms ease, border-color 200ms ease'
            : 'transform 380ms cubic-bezier(0.16, 1, 0.3, 1), box-shadow 300ms ease, border-color 300ms ease',
        }}
        className={`terminal-panel relative overflow-hidden h-full ${cardTokens.join(' ')}`}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 transition-opacity duration-300"
          style={{
            opacity: tilt.hovered ? 1 : 0,
            background: `radial-gradient(420px circle at ${tilt.gx}% ${tilt.gy}%, rgba(56, 189, 248, 0.12), rgba(16, 185, 129, 0.04) 40%, transparent 72%)`,
          }}
        />
        <div className="relative z-10 h-full">{children}</div>
      </div>
    </motion.div>
  );
};
