/**
 * DI Dive — Pure Coordinate, DPI, Multi-Monitor, and Straight-Line Motion Math
 *
 * Mirrors the exact formulas in `native/windows/DiDriveNative.cs` so both
 * runtime conversion and unit tests verify identical 100%/125%/150% DPI and
 * negative-origin multi-monitor accuracy (<= 1 px landing error).
 */

'use strict';

/**
 * Convert a screenshot image pixel (imgX, imgY) back to physical screen pixels
 * using center-of-pixel scaling. Works identically for 100%, 125%, 150% scaling,
 * arbitrary maxWidth downscaling, and negative-origin secondary monitors.
 */
function imagePointToScreen(captureMeta, imgX, imgY) {
  if (!captureMeta || typeof captureMeta !== 'object') {
    throw new Error('captureMeta is required.');
  }
  const outW = Math.max(1, Number(captureMeta.width || captureMeta.outputWidth || 0));
  const outH = Math.max(1, Number(captureMeta.height || captureMeta.outputHeight || 0));
  const physW = Math.max(1, Number(captureMeta.physicalWidth || outW));
  const physH = Math.max(1, Number(captureMeta.physicalHeight || outH));
  const originX = Number(captureMeta.originX || 0);
  const originY = Number(captureMeta.originY || 0);

  const ix = Number(imgX);
  const iy = Number(imgY);
  if (!Number.isFinite(ix) || !Number.isFinite(iy) || ix < 0 || iy < 0 || ix >= outW || iy >= outH) {
    throw Object.assign(
      new Error(`[CAPTURE_OUT_OF_BOUNDS] Image point (${imgX}, ${imgY}) is outside capture bounds (${outW}x${outH}).`),
      { errorCode: 'CAPTURE_OUT_OF_BOUNDS' }
    );
  }

  const scaleX = Number(captureMeta.scaleX) || physW / outW;
  const scaleY = Number(captureMeta.scaleY) || physH / outH;

  const relPhysX = outW === physW ? ix : (ix + 0.5) * scaleX - 0.5;
  const relPhysY = outH === physH ? iy : (iy + 0.5) * scaleY - 0.5;

  const clampedX = Math.max(0, Math.min(physW - 1, Math.round(relPhysX)));
  const clampedY = Math.max(0, Math.min(physH - 1, Math.round(relPhysY)));

  return {
    x: originX + clampedX,
    y: originY + clampedY,
    relX: clampedX,
    relY: clampedY,
    scaleX,
    scaleY
  };
}

/**
 * Forward projection from a physical screen pixel to capture image pixel.
 */
function screenPointToImage(captureMeta, screenX, screenY) {
  const outW = Math.max(1, Number(captureMeta.width || captureMeta.outputWidth || 0));
  const outH = Math.max(1, Number(captureMeta.height || captureMeta.outputHeight || 0));
  const physW = Math.max(1, Number(captureMeta.physicalWidth || outW));
  const physH = Math.max(1, Number(captureMeta.physicalHeight || outH));
  const originX = Number(captureMeta.originX || 0);
  const originY = Number(captureMeta.originY || 0);
  const scaleX = Number(captureMeta.scaleX) || physW / outW;
  const scaleY = Number(captureMeta.scaleY) || physH / outH;

  const relX = Number(screenX) - originX;
  const relY = Number(screenY) - originY;
  const ix = outW === physW ? Math.round(relX) : Math.round((relX + 0.5) / scaleX - 0.5);
  const iy = outH === physH ? Math.round(relY) : Math.round((relY + 0.5) / scaleY - 0.5);

  return {
    x: Math.max(0, Math.min(outW - 1, ix)),
    y: Math.max(0, Math.min(outH - 1, iy))
  };
}

/**
 * Center-of-pixel normalized virtual-desktop coordinates (0..65535) for Win32
 * SendInput(MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK).
 */
function screenPointToAbsoluteMouse(x, y, virtualScreen) {
  const vx = Number(virtualScreen?.x ?? 0);
  const vy = Number(virtualScreen?.y ?? 0);
  const vw = Math.max(1, Number(virtualScreen?.width ?? 1920));
  const vh = Math.max(1, Number(virtualScreen?.height ?? 1080));

  if (x < vx || y < vy || x >= vx + vw || y >= vy + vh) {
    throw new Error('Pointer target is outside the virtual screen.');
  }

  const nx = Math.max(0, Math.min(65535, Math.round(((x - vx + 0.5) * 65535.0) / vw)));
  const ny = Math.max(0, Math.min(65535, Math.round(((y - vy + 0.5) * 65535.0) / vh)));
  // Simulate Windows SendInput inverse quantization back to virtual-desktop pixel
  const landedX = vx + Math.min(vw - 1, Math.floor((nx * vw) / 65536));
  const landedY = vy + Math.min(vh - 1, Math.floor((ny * vh) / 65536));

  return { nx, ny, landedX, landedY, errX: x - landedX, errY: y - landedY };
}

/**
 * Minimum-jerk quintic easing s(t) = 10t^3 - 15t^4 + 6t^5.
 */
function minimumJerkProfile(rawT) {
  const t = Math.max(0, Math.min(1, Number(rawT) || 0));
  return t * t * t * (10 + t * (-15 + 6 * t));
}

/**
 * Compute straight-line pointer move duration in ms (clamped to 120..250 ms).
 */
function computeStraightLineDurationMs(distancePx, requestedMs = -1) {
  if (requestedMs === 0) return 0;
  if (typeof requestedMs === 'number' && requestedMs > 0) {
    return Math.max(120, Math.min(250, Math.round(requestedMs)));
  }
  return Math.max(120, Math.min(250, Math.round(120 + Math.max(0, Number(distancePx) || 0) * 0.12)));
}

/**
 * Sample a straight-line minimum-jerk pointer trajectory (0 perpendicular arc).
 */
function sampleStraightLineTrajectory(startX, startY, targetX, targetY, steps = 16) {
  const count = Math.max(2, Math.round(steps));
  const dx = targetX - startX;
  const dy = targetY - startY;
  const pts = [];
  for (let i = 0; i <= count; i++) {
    const s = minimumJerkProfile(i / count);
    pts.push({
      x: Math.round(startX + dx * s),
      y: Math.round(startY + dy * s),
      s
    });
  }
  pts[pts.length - 1] = { x: Math.round(targetX), y: Math.round(targetY), s: 1 };
  return pts;
}

module.exports = {
  imagePointToScreen,
  screenPointToImage,
  screenPointToAbsoluteMouse,
  minimumJerkProfile,
  computeStraightLineDurationMs,
  sampleStraightLineTrajectory
};
