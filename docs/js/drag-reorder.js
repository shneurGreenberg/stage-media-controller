/**
 * Long-Press Floating Drag-to-Reorder Controller.
 * - Hold still on any tile for ~340ms -> lifts the tile into a smooth floating card with glow
 *   and smoothly shifts neighboring tiles out of the way as you drag vertically!
 * - Zero visible dots or reorder mode toggle needed.
 * - Moving > 9px before hold finishes cancels long-press immediately so vertical scrolling
 *   and horizontal swipe-to-delete remain 100% native and jitter-free.
 */

export const LONG_PRESS_MS = 340;
export const MOVE_CANCEL_PX = 9;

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

export function attachLongPressDrag(listContainer, itemEl, index, { onDragStart, onReorder }) {
  let holdTimer = null;
  let active = false;
  let pointerId = null;
  let startX = 0;
  let startY = 0;
  let ghostEl = null;
  let initialRect = null;
  let rows = [];
  let rowRects = [];
  let shiftAmount = 0;
  let currentToIndex = index;

  function cancelHold() {
    if (holdTimer) {
      clearTimeout(holdTimer);
      holdTimer = null;
    }
  }

  function startFloatingDrag() {
    active = true;
    holdTimer = null;
    onDragStart?.();
    try { navigator.vibrate?.(24); } catch {}

    rows = Array.from(listContainer.querySelectorAll('.swipe-item'));
    rowRects = rows.map((r) => {
      const rect = r.getBoundingClientRect();
      return { top: rect.top, height: rect.height };
    });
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

    // Create elevated floating ghost clone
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

    // Trigger floating lift animation on next frame
    requestAnimationFrame(() => {
      ghostEl?.classList.add('is-lifted');
    });
  }

  function updateShifts(toIdx) {
    rows.forEach((r, i) => {
      if (i === index) return;
      const dy = computeSiblingShift(i, index, toIdx, shiftAmount);
      r.style.transition = 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)';
      r.style.transform = dy === 0 ? '' : `translate3d(0, ${dy}px, 0)`;
    });
  }

  function cleanup(commit) {
    cancelHold();
    if (!active) {
      pointerId = null;
      return;
    }
    const finalIndex = currentToIndex;
    active = false;
    pointerId = null;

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

    if (commit && finalIndex !== index) {
      onReorder?.(index, finalIndex);
    }
  }

  itemEl.addEventListener('pointerdown', (e) => {
    if (e.button && e.button !== 0) return;
    if (e.target.closest?.('button, input, textarea, select, .no-drag')) return;
    if (itemEl.classList.contains('swipe-open')) return;

    pointerId = e.pointerId;
    startX = e.clientX;
    startY = e.clientY;
    cancelHold();

    holdTimer = setTimeout(() => {
      if (pointerId === null) return;
      startFloatingDrag();
      try { itemEl.setPointerCapture(pointerId); } catch {}
    }, LONG_PRESS_MS);
  });

  itemEl.addEventListener('pointermove', (e) => {
    if (e.pointerId !== pointerId) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;

    if (!active) {
      if (Math.hypot(dx, dy) > MOVE_CANCEL_PX) {
        cancelHold();
        pointerId = null;
      }
      return;
    }

    e.preventDefault();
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
  });

  itemEl.addEventListener('pointerup', (e) => {
    if (e.pointerId !== pointerId) return;
    const wasActive = active;
    try { itemEl.releasePointerCapture(e.pointerId); } catch {}
    cleanup(true);
    if (wasActive) {
      // Suppress synthetic click immediately after drop
      itemEl.dataset.justDragged = '1';
      setTimeout(() => { delete itemEl.dataset.justDragged; }, 80);
    }
  });

  itemEl.addEventListener('pointercancel', () => cleanup(false));
  itemEl.addEventListener('contextmenu', (e) => {
    if (active || holdTimer) e.preventDefault();
  });

  return {
    isDragging: () => active,
    cancel: () => cleanup(false),
  };
}
