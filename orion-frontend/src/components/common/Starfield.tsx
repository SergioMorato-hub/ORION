import { useEffect, useRef } from 'react';

type Star = {
  x: number;
  y: number;
  r: number;
  alpha: number;
  phase: number;
  speed: number;
  depth: number;
};

export function Starfield() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const context = canvas.getContext('2d');
    if (!context) return;

    let animationFrame = 0;
    let pointerX = 0;
    let pointerY = 0;
    let stars: Star[] = [];
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const desktopPointer = window.matchMedia('(min-width: 901px)');

    const buildStars = () => {
      const count = window.innerWidth < 700 ? 60 : 130;
      stars = Array.from({ length: count }, () => ({
        x: Math.random() * window.innerWidth,
        y: Math.random() * window.innerHeight,
        r: 0.3 + Math.random() * 1.4,
        alpha: 0.25 + Math.random() * 0.9,
        phase: Math.random() * Math.PI * 2,
        speed: 0.35 + Math.random() * 1.35,
        depth: 0.15 + Math.random() * 0.95,
      }));
    };

    const resize = () => {
      const pixelRatio = window.devicePixelRatio || 1;
      canvas.width = Math.max(window.innerWidth, 1) * pixelRatio;
      canvas.height = Math.max(window.innerHeight, 1) * pixelRatio;
      canvas.style.width = `${window.innerWidth}px`;
      canvas.style.height = `${window.innerHeight}px`;
      context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
      buildStars();
    };

    const draw = (timestamp: number) => {
      const rootStyles = getComputedStyle(document.documentElement);
      const starColor = rootStyles.getPropertyValue('--star').trim() || '255,255,255';
      const starAlpha = Number.parseFloat(rootStyles.getPropertyValue('--star-alpha')) || 1;
      const width = window.innerWidth;
      const height = window.innerHeight;

      context.clearRect(0, 0, width, height);

      for (const star of stars) {
        const twinkle = reducedMotion.matches ? 0.8 : 0.45 + 0.55 * Math.sin(timestamp * 0.0015 * star.speed + star.phase);
        const driftX = desktopPointer.matches ? pointerX * star.depth * 0.22 : 0;
        const driftY = desktopPointer.matches ? pointerY * star.depth * 0.12 : 0;
        const alpha = starAlpha < 1
          ? Math.min(starAlpha, Math.max(0.35, star.alpha * twinkle * starAlpha))
          : star.alpha * twinkle;
        context.beginPath();
        context.fillStyle = `rgba(${starColor}, ${alpha})`;
        context.arc(star.x + driftX, star.y + driftY, star.r, 0, Math.PI * 2);
        context.fill();
      }

      if (!reducedMotion.matches && Math.random() < 0.003) {
        const shootX = Math.random() * width;
        const shootY = Math.random() * height * 0.35;
        context.beginPath();
        context.strokeStyle = `rgba(${starColor}, ${0.7 * starAlpha})`;
        context.lineWidth = 1;
        context.moveTo(shootX, shootY);
        context.lineTo(shootX + 70, shootY + 15);
        context.stroke();
      }

      if (!reducedMotion.matches && !document.hidden) {
        animationFrame = window.requestAnimationFrame(draw);
      }
    };

    const scheduleDraw = () => {
      window.cancelAnimationFrame(animationFrame);
      if (document.hidden) return;
      if (reducedMotion.matches) draw(performance.now());
      else animationFrame = window.requestAnimationFrame(draw);
    };

    const onPointerMove = (event: PointerEvent) => {
      if (!desktopPointer.matches || reducedMotion.matches) return;
      pointerX = (event.clientX / window.innerWidth - 0.5) * 20;
      pointerY = (event.clientY / window.innerHeight - 0.5) * 20;
    };

    const onResize = () => {
      resize();
      scheduleDraw();
    };

    const onVisibilityChange = () => {
      scheduleDraw();
    };

    resize();
    scheduleDraw();
    window.addEventListener('resize', onResize);
    window.addEventListener('pointermove', onPointerMove);
    document.addEventListener('visibilitychange', onVisibilityChange);
    reducedMotion.addEventListener('change', scheduleDraw);
    desktopPointer.addEventListener('change', scheduleDraw);

    return () => {
      window.cancelAnimationFrame(animationFrame);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      reducedMotion.removeEventListener('change', scheduleDraw);
      desktopPointer.removeEventListener('change', scheduleDraw);
    };
  }, []);

  return <canvas ref={canvasRef} aria-hidden="true" className="starfield-canvas pointer-events-none fixed inset-0 z-0 h-full w-full" />;
}
