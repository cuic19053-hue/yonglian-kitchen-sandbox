// A new action can replace the previous one under the user's finger. A small
// displacement can turn a double tap into two clicks with detail === 1.
const settleMs = 500;

export function createPressGuard(button) {
  let timer = null;
  let pressedEarly = false;

  function release() {
    clearTimeout(timer);
    timer = null;
    button.removeAttribute("aria-disabled");
  }

  function protect() {
    release();
    if (button.disabled || button.hidden) return;
    // Keep focus and the next quantity visible. The timer never submits anything.
    button.setAttribute("aria-disabled", "true");
    timer = setTimeout(release, settleMs);
  }

  button.addEventListener("pointerdown", () => {
    // A press can start during the guard and be released well after it.
    pressedEarly = timer !== null;
  });
  function accepts(event) {
    const repeated = timer !== null || event.detail > 1 || (event.detail && pressedEarly);
    pressedEarly = false;
    if (repeated) protect();
    return !repeated;
  }
  return { accepts, protect, release };
}
