/**
 * Conflict-Free Long-Press Floating Drag-to-Reorder Controller (Mobile Touch + Desktop Mouse).
 * - Touch uses explicit non-passive `touchmove` locking AFTER long-press activates so native scrolling
 *   NEVER steals/cancels an active reorder drag, while normal vertical scroll & horizontal swipe remain
 *   100% native whenever the finger moves before the hold completes.
 * - Cancels hold immediately if the scroll container moves even 2px during the hold window.
 * - Smooth edge auto-scrolling when dragging near the top or bottom of the list viewport.
 */

export const LONG_PRESS_MS = 260;
export const HOLD_PREVIEW_MS = 100;
export const MOVE_CANCEL_PX = 8;

/**
 * Pure helper to compute target drop index given drag center Y and sorted item midpoints.
 * Exported for unit testing.
 */
export function computeDropIndex(dragCenterY, itemRects, fromIndex) {
  if (!Array.isArray(itemRects) || itemRects.length === 0) return fromIndex;
  for (let i = 0; i < itemRects.length; i++) {
    const mid = itemRects[i].top + itemRects[i].height / 2;
    if (dragCenterY < mid) return i;
  }
  return itemRects.length - 1;
}

/**
 * Compute smooth vertical shift (px) for each sibling item while dragging from `fromIdx` to `toIdx`.
 */
export function computeSiblingShift(index, fromIdx, toIdx, draggedHeightWithGap) {
  if (index === fromIdx || fromIdx === toIdx) return 0;
  if (fromIdx < toIdx && index > fromIdx && index <= toIdx) {
    return -draggedHeightWithGap;
  }
  if (fromIdx > toIdx && index >= toIdx && index < fromIdx) {
    return draggedHeightWithGap;
  }
  return 0;
}

export function attachLongPressDrag(listContainer, itemEl, index, { scrollContainer = null, onDragStart, onReorder }) {
  let holdTimer = null;
  let previewTimer = null;
  let active = false;
  let mode = null; // 'touch' | 'mouse' | null
  let activeTouchId = null;
  let activePointerId = null;
  let startX = 0;
  let startY = 0;
  let lastClientY = 0;
  let startScrollTop = 0;
  let ghostEl = null;
  let initialRect = null;
  let rows = [];
  let rowRects = [];
  let shiftAmount = 0;
  let currentToIndex = index;
  let autoScrollRaf = null;

  const scroller = scrollContainer || listContainer.closest?.('.main-content') || null;

  function refreshRowRects() {
    rowRects = rows.map((r) => {
      const rect = r.getBoundingClientRect();
      return { top: rect.top, height: rect.height };
    });
  }

  function measureRows() {
    rows = Array.from(listContainer.querySelectorAll('.swipe-item'));
    refreshRowRects();
  }

  function cancelHold() {
    if (holdTimer) {
      clearTimeout(holdTimer);
      holdTimer = null;
    }
    if (previewTimer) {
      clearTimeout(previewTimer);
      previewTimer = null;
    }
    itemEl.classList.remove('is-holding');
  }

  function stopAutoScroll() {
    if (autoScrollRaf) {
      cancelAnimationFrame(autoScrollRaf);
      autoScrollRaf = null;
    }
  }

  function updateDragAtY(clientY) {
    lastClientY = clientY;
    const dy = clientY - startY;
    if (ghostEl) {
      ghostEl.style.transform = `translate3d(0, ${dy}px, 0) scale(1.035)`;
    }

    const dragCenterY = initialRect.top + initialRect.height / 2 + dy;
    const nextIdx = computeDropIndex(dragCenterY, rowRects, index);
    if (nextIdx !== currentToIndex) {
      currentToIndex = nextIdx;
      updateShifts(currentToIndex);
      try { navigator.vibrate?.(10); } catch {}
    }
  }

  function stepAutoScroll() {
    if (!active || !scroller) {
      autoScrollRaf = null;
      return;
    }
    const sRect = scroller.getBoundingClientRect();
    const edge = 56;
    let delta = 0;
    if (lastClientY < sRect.top + edge) {
      delta = -Math.ceil(((sRect.top + edge - lastClientY) / edge) * 9);
    } else if (lastClientY > sRect.bottom - edge) {
      delta = Math.ceil(((lastClientY - (sRect.bottom - edge)) / edge) * 9);
    }
    if (delta !== 0) {
      const prev = scroller.scrollTop;
      scroller.scrollTop = prev + delta;
      if (scroller.scrollTop !== prev) {
        refreshRowRects();
        updateDragAtY(lastClientY);
      }
    }
    autoScrollRaf = requestAnimationFrame(stepAutoScroll);
  }

  function onScrollerScroll() {
    if (!active && (holdTimer || previewTimer)) {
      const curTop = scroller?.scrollTop || 0;
      if (Math.abs(curTop - startScrollTop) > 2) {
        cancelHold();
        detachPendingListeners();
      }
    }
  }

  function startFloatingDrag() {
    active = true;
    cancelHold();
    onDragStart?.();
    try { navigator.vibrate?.(22); } catch {}

    measureRows();
    initialRect = itemEl.getBoundingClientRect();
    const nextTop = rowRects[index + 1]?.top;
    const prevBottom = rowRects[index - 1] ? rowRects[index - 1].top + rowRects[index - 1].height : null;
    const gap =
      typeof nextTop === 'number'
        ? Math.max(0, nextTop - (initialRect.top + initialRect.height))
        : typeof prevBottom === 'number'
        ? Math.max(0, initialRect.top - prevBottom)
        : 8;
    shiftAmount = initialRect.height + gap;
    currentToIndex = index;

    ghostEl = itemEl.cloneNode(true);
    ghostEl.classList.add('drag-ghost');
    ghostEl.style.position = 'fixed';
    ghostEl.style.left = `${initialRect.left}px`;
    ghostEl.style.top = `${initialRect.top}px`;
    ghostEl.style.width = `${initialRect.width}px`;
    ghostEl.style.height = `${initialRect.height}px`;
    ghostEl.style.margin = '0';
    ghostEl.style.zIndex = '90';
    ghostEl.style.pointerEvents = 'none';
    document.body.appendChild(ghostEl);

    itemEl.classList.add('is-drag-placeholder');
    document.body.classList.add('is-reordering-active');

    requestAnimationFrame(() => {
      ghostEl?.classList.add('is-lifted');
    });

    if (scroller) {
      stopAutoScroll();
      autoScrollRaf = requestAnimationFrame(stepAutoScroll);
    }
  }

  function updateShifts(toIdx) {
    rows.forEach((r, i) => {
      if (i === index) return;
      const dy = computeSiblingShift(i, index, toIdx, shiftAmount);
      r.style.transition = 'transform 140ms cubic-bezier(0.2, 0.9, 0.3, 1)';
      r.style.transform = dy === 0 ? '' : `translate3d(0, ${dy}px, 0)`;
    });
  }

  function detachPendingListeners() {
    mode = null;
    activeTouchId = null;
    activePointerId = null;
    scroller?.removeEventListener('scroll', onScrollerScroll);
    window.removeEventListener('touchmove', onWindowTouchMove);
    window.removeEventListener('touchend', onWindowTouchEnd);
    window.removeEventListener('touchcancel', onWindowTouchCancel);
    window.removeEventListener('pointermove', onWindowMouseMove);
    window.removeEventListener('pointerup', onWindowMouseUp);
    window.removeEventListener('pointercancel', onWindowMouseCancel);
  }

  function cleanup(commit) {
    cancelHold();
    stopAutoScroll();
    const wasActive = active;
    const finalIndex = currentToIndex;
    active = false;
    detachPendingListeners();

    if (!wasActive) return;

    rows.forEach((r) => {
      r.style.transition = '';
      r.style.transform = '';
    });
    itemEl.classList.remove('is-drag-placeholder');
    document.body.classList.remove('is-reordering-active');

    if (ghostEl) {
      ghostEl.remove();
      ghostEl = null;
    }

    itemEl.dataset.justDragged = '1';
    setTimeout(() => { delete itemEl.dataset.justDragged; }, 120);

    if (commit && finalIndex !== index) {
      onReorder?.(index, finalIndex);
    }
  }

  function findTrackedTouch(touchList) {
    for (let i = 0; i < touchList.length; i++) {
      if (touchList[i].identifier === activeTouchId) return touchList[i];
    }
    return null;
  }

  // --- TOUCH PATH (Non-passive window touchmove prevents browser scroll from stealing active drag!) ---
  function onWindowTouchMove(e) {
    if (mode !== 'touch') return;
    const t = findTrackedTouch(e.touches);
    if (!t) return;
    const dx = t.clientX - startX;
    const dy = t.clientY - startY;

    if (!active) {
      if (Math.hypot(dx, dy) > MOVE_CANCEL_PX) {
        cancelHold();
        detachPendingListeners();
      }
      return;
    }

    // Active drag: block native page/container scroll completely!
    if (e.cancelable) e.preventDefault();
    updateDragAtY(t.clientY);
  }

  function onWindowTouchEnd(e) {
    if (mode !== 'touch') return;
    if (findTrackedTouch(e.changedTouches)) {
      cleanup(true);
    }
  }

  function onWindowTouchCancel() {
    if (mode !== 'touch') return;
    cleanup(false);
  }

  itemEl.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) return;
    if (e.target.closest?.('button, input, textarea, select, .no-drag')) return;
    if (itemEl.classList.contains('swipe-open')) return;

    const t = e.touches[0];
    mode = 'touch';
    activeTouchId = t.identifier;
    startX = t.clientX;
    startY = t.clientY;
    lastClientY = t.clientY;
    startScrollTop = scroller?.scrollTop || 0;
    cancelHold();

    scroller?.addEventListener('scroll', onScrollerScroll, { passive: true });
    window.addEventListener('touchmove', onWindowTouchMove, { passive: false });
    window.addEventListener('touchend', onWindowTouchEnd, { passive: true });
    window.addEventListener('touchcancel', onWindowTouchCancel, { passive: true });

    previewTimer = setTimeout(() => {
      if (mode === 'touch' && !active) itemEl.classList.add('is-holding');
    }, HOLD_PREVIEW_MS);

    holdTimer = setTimeout(() => {
      if (mode !== 'touch') return;
      startFloatingDrag();
    }, LONG_PRESS_MS);
  }, { passive: true });

  // --- DESKTOP MOUSE PATH ---
  function onWindowMouseMove(e) {
    if (mode !== 'mouse' || e.pointerId !== activePointerId) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;

    if (!active) {
      if (Math.hypot(dx, dy) > MOVE_CANCEL_PX) {
        cancelHold();
        detachPendingListeners();
      }
      return;
    }

    e.preventDefault();
    updateDragAtY(e.clientY);
  }

  function onWindowMouseUp(e) {
    if (mode !== 'mouse' || e.pointerId !== activePointerId) return;
    cleanup(true);
  }

  function onWindowMouseCancel() {
    if (mode !== 'mouse') return;
    cleanup(false);
  }

  itemEl.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch') return; // Handled by native touch path above
    if (e.button && e.button !== 0) return;
    if (e.target.closest?.('button, input, textarea, select, .no-drag')) return;
    if (itemEl.classList.contains('swipe-open')) return;

    mode = 'mouse';
    activePointerId = e.pointerId;
    startX = e.clientX;
    startY = e.clientY;
    lastClientY = e.clientY;
    startScrollTop = scroller?.scrollTop || 0;
    cancelHold();

    scroller?.addEventListener('scroll', onScrollerScroll, { passive: true });
    window.addEventListener('pointermove', onWindowMouseMove);
    window.addEventListener('pointerup', onWindowMouseUp);
    window.addEventListener('pointercancel', onWindowMouseCancel);

    previewTimer = setTimeout(() => {
      if (mode === 'mouse' && !active) itemEl.classList.add('is-holding');
    }, HOLD_PREVIEW_MS);

    holdTimer = setTimeout(() => {
      if (mode !== 'mouse') return;
      startFloatingDrag();
    }, LONG_PRESS_MS);
  });

  itemEl.addEventListener('contextmenu', (e) => {
    if (active || holdTimer || previewTimer) e.preventDefault();
  });

  return {
    isDragging: () => active,
    cancel: () => cleanup(false),
  };
}
