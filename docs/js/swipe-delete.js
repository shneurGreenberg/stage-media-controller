/**
 * Reusable RTL-friendly Swipe-to-Delete component with a confirmation stop.
 * - Works on touch AND mouse/pointer (desktop + iOS + Android).
 * - Never triggers window.confirm() (blocked in many mobile browsers).
 * - Swiping right-to-left (or left-to-right on RTL) smoothly slides the card and STOPS
 *   at the confirmation action tray ("מחק?" + "ביטול") so accidental deletes never happen.
 * - Vertical scrolling always wins when the gesture is primarily vertical.
 */

export const SWIPE_ACTION_WIDTH = 148; // px revealed when stopped at confirmation
export const SWIPE_OPEN_THRESHOLD = 52; // px drag needed to snap open
export const SWIPE_LOCK_SLOPE = 1.25; // |dx| must exceed |dy| * slope to claim horizontal swipe

/**
 * Pure gesture math helper (unit-tested directly).
 */
export function computeSwipeOffset(dx, wasOpen, actionWidth = SWIPE_ACTION_WIDTH) {
  const base = wasOpen ? -actionWidth : 0;
  let next = base + dx;
  // Allow slight rubber-band resistance past open stop, clamp closed at 0
  if (next > 0) {
    next = Math.min(18, next * 0.18);
  } else if (next < -actionWidth) {
    const extra = -actionWidth - next;
    next = -actionWidth - Math.min(28, extra * 0.25);
  }
  return Math.round(next);
}

/**
 * Decide whether the row should snap OPEN (at confirmation stop) or CLOSED on release.
 */
export function shouldSnapOpen(offset, wasOpen, velocityX = 0, threshold = SWIPE_OPEN_THRESHOLD, actionWidth = SWIPE_ACTION_WIDTH) {
  // Fast flick left -> open; fast flick right -> close
  if (velocityX <= -0.45) return true;
  if (velocityX >= 0.45) return false;
  if (wasOpen) {
    // Already open: keep open unless dragged back past half closed
    return offset < -(actionWidth - threshold * 0.75);
  }
  return offset <= -threshold;
}

/**
 * Determine gesture axis lock: 'horizontal' | 'vertical' | null (not enough movement yet).
 */
export function detectGestureAxis(dx, dy, minDist = 8) {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (ax < minDist && ay < minDist) return null;
  if (ax > ay * SWIPE_LOCK_SLOPE) return 'horizontal';
  return 'vertical';
}

// Track the single currently open swipe row so opening another closes the previous one
let activeOpenController = null;

export function closeAnyOpenSwipe(except = null) {
  if (activeOpenController && activeOpenController !== except) {
    activeOpenController.close();
  }
}

/**
 * Wrap a row element with swipe-to-delete behavior.
 * Expected DOM structure:
 *   wrapper (.swipe-item)
 *     ├── .swipe-actions (revealed on the right edge in RTL when surface slides left)
 *     │     ├── button.swipe-confirm-btn ("אישור מחיקה")
 *     │     └── button.swipe-cancel-btn ("ביטול")
 *     └── surface (.swipe-surface) -> holds the row content
 */
export function attachSwipeDelete(wrapper, surface, { onDelete, canDelete = () => true, onBlocked, onTap, label = 'פריט' }) {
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
  const cancelBtn = wrapper.querySelector('.swipe-cancel-btn');
  actionsTray?.setAttribute('aria-hidden', 'true');

  function applyOffset(px, animate = false) {
    currentOffset = px;
    surface.style.transition = animate ? 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)' : 'none';
    surface.style.transform = px === 0 ? '' : `translate3d(${px}px, 0, 0)`;
    wrapper.classList.toggle('swipe-open', isOpen);
    wrapper.classList.toggle('swipe-dragging', dragging && axis === 'horizontal');
    actionsTray?.setAttribute('aria-hidden', String(!isOpen && !(dragging && axis === 'horizontal')));
  }

  function open() {
    if (!canDelete()) {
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

  cancelBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    close();
  });

  // Pointer events unify touch + mouse cleanly (and ignore drag-handle / buttons inside tools)
  surface.addEventListener('pointerdown', (e) => {
    if (e.button && e.button !== 0) return;
    if (e.target.closest?.('.drag-handle, .no-swipe, input, textarea, select')) return;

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
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;

    if (!axis) {
      axis = detectGestureAxis(dx, dy);
      if (!axis) return;
      if (axis === 'vertical') {
        // Yield immediately to vertical page scrolling
        dragging = false;
        pointerId = null;
        return;
      }
      if (!canDelete()) {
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
      // Prevent accidental click right after swipe release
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

  // Tap on surface: if open, close it; otherwise run normal row tap
  surface.addEventListener('click', (e) => {
    if (movedSignificantly) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (e.target.closest?.('.drag-handle, .no-swipe, button')) return;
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
