/**
 * Reusable RTL-friendly Swipe-to-Delete (+ Rename) component with a confirmation stop.
 * - Works on touch AND mouse/pointer (desktop + iOS + Android).
 * - Never triggers window.confirm() (blocked in many mobile browsers).
 * - Swiping right-to-left smoothly slides the tile and STOPS at the action tray
 *   ("מחק?" confirmation button + "שנה שם" + "ביטול") so accidental deletes never happen.
 * - Vertical scrolling and long-press drag always cooperate seamlessly.
 */

export const SWIPE_ACTION_WIDTH = 196; // px revealed when stopped at confirmation tray
export const SWIPE_OPEN_THRESHOLD = 52; // px drag needed to snap open
export const SWIPE_LOCK_SLOPE = 1.25; // |dx| must exceed |dy| * slope to claim horizontal swipe

export function computeSwipeOffset(dx, wasOpen, actionWidth = SWIPE_ACTION_WIDTH) {
  const base = wasOpen ? -actionWidth : 0;
  let next = base + dx;
  if (next > 0) {
    next = Math.min(18, next * 0.18);
  } else if (next < -actionWidth) {
    const extra = -actionWidth - next;
    next = -actionWidth - Math.min(28, extra * 0.25);
  }
  return Math.round(next);
}

export function shouldSnapOpen(offset, wasOpen, velocityX = 0, threshold = SWIPE_OPEN_THRESHOLD, actionWidth = SWIPE_ACTION_WIDTH) {
  if (velocityX <= -0.45) return true;
  if (velocityX >= 0.45) return false;
  if (wasOpen) {
    return offset < -(actionWidth - threshold * 0.75);
  }
  return offset <= -threshold;
}

export function detectGestureAxis(dx, dy, minDist = 8) {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (ax < minDist && ay < minDist) return null;
  if (ax > ay * SWIPE_LOCK_SLOPE) return 'horizontal';
  return 'vertical';
}

let activeOpenController = null;

export function closeAnyOpenSwipe(except = null) {
  if (activeOpenController && activeOpenController !== except) {
    activeOpenController.close();
  }
}

export function attachSwipeDelete(
  wrapper,
  surface,
  { onDelete, onRename, canDelete = () => true, canRename = () => true, onBlocked, onTap, isDragActive = () => false, label = 'פריט' }
) {
  let isOpen = false;
  let dragging = false;
  let axis = null;
  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let lastTime = 0;
  let velocityX = 0;
  let currentOffset = 0;
  let movedSignificantly = false;
  let pointerId = null;

  const actionsTray = wrapper.querySelector('.swipe-actions');
  const confirmBtn = wrapper.querySelector('.swipe-confirm-btn');
  const renameBtn = wrapper.querySelector('.swipe-rename-btn');
  const cancelBtn = wrapper.querySelector('.swipe-cancel-btn');
  actionsTray?.setAttribute('aria-hidden', 'true');

  function applyOffset(px, animate = false) {
    currentOffset = px;
    surface.style.transition = animate ? 'transform 165ms cubic-bezier(0.2, 0.9, 0.3, 1)' : 'none';
    surface.style.transform = px === 0 ? '' : `translate3d(${px}px, 0, 0)`;
    wrapper.classList.toggle('swipe-open', isOpen);
    wrapper.classList.toggle('swipe-dragging', dragging && axis === 'horizontal');
    actionsTray?.setAttribute('aria-hidden', String(!isOpen && !(dragging && axis === 'horizontal')));
  }

  function open() {
    if (!canDelete() && !canRename()) {
      onBlocked?.();
      close();
      return;
    }
    closeAnyOpenSwipe(controller);
    isOpen = true;
    activeOpenController = controller;
    applyOffset(-SWIPE_ACTION_WIDTH, true);
  }

  function close() {
    isOpen = false;
    if (activeOpenController === controller) activeOpenController = null;
    applyOffset(0, true);
  }

  const controller = { open, close, isOpen: () => isOpen };

  confirmBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!canDelete()) {
      onBlocked?.();
      close();
      return;
    }
    close();
    onDelete?.();
  });

  renameBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!canRename()) {
      onBlocked?.();
      close();
      return;
    }
    close();
    onRename?.();
  });

  cancelBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    close();
  });

  surface.addEventListener('pointerdown', (e) => {
    if (e.button && e.button !== 0) return;
    if (e.target.closest?.('.no-swipe, input, textarea, select')) return;

    dragging = true;
    axis = null;
    movedSignificantly = false;
    startX = e.clientX;
    startY = e.clientY;
    lastX = startX;
    lastTime = performance.now();
    velocityX = 0;
    pointerId = e.pointerId;
  });

  surface.addEventListener('pointermove', (e) => {
    if (!dragging || e.pointerId !== pointerId) return;
    if (isDragActive()) {
      dragging = false;
      pointerId = null;
      axis = null;
      return;
    }
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;

    if (!axis) {
      axis = detectGestureAxis(dx, dy);
      if (!axis) return;
      if (axis === 'vertical') {
        dragging = false;
        pointerId = null;
        return;
      }
      if (!canDelete() && !canRename()) {
        dragging = false;
        pointerId = null;
        onBlocked?.();
        return;
      }
      closeAnyOpenSwipe(controller);
      try { surface.setPointerCapture(e.pointerId); } catch {}
    }

    if (axis === 'horizontal') {
      movedSignificantly = true;
      const now = performance.now();
      const dt = Math.max(1, now - lastTime);
      velocityX = (e.clientX - lastX) / dt;
      lastX = e.clientX;
      lastTime = now;

      const offset = computeSwipeOffset(dx, isOpen);
      applyOffset(offset, false);
    }
  });

  function finishGesture(e) {
    if (!dragging || (pointerId !== null && e.pointerId !== pointerId)) return;
    dragging = false;
    try { surface.releasePointerCapture(e.pointerId); } catch {}
    pointerId = null;

    if (axis === 'horizontal') {
      const snapOpen = shouldSnapOpen(currentOffset, isOpen, velocityX);
      if (snapOpen) open();
      else close();
      setTimeout(() => { movedSignificantly = false; }, 60);
    } else {
      axis = null;
    }
  }

  surface.addEventListener('pointerup', finishGesture);
  surface.addEventListener('pointercancel', () => {
    if (!dragging) return;
    dragging = false;
    pointerId = null;
    axis = null;
    if (isOpen) open();
    else close();
  });

  surface.addEventListener('click', (e) => {
    if (movedSignificantly || wrapper.dataset.justDragged === '1') {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (e.target.closest?.('.no-swipe, button')) return;
    if (isOpen) {
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    closeAnyOpenSwipe();
    onTap?.(e);
  });

  wrapper._swipeController = controller;
  wrapper.setAttribute('data-swipe-label', label);
  return controller;
}
