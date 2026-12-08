/**
 * Keeps a single-row auto-growing composer textarea aligned without forcing
 * a synchronous `height = "auto"` layout reflow on every keystroke.
 */
function countNewlines(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) count++;
  return count;
}

export function createComposerHeightSync() {
  let lastAppliedHeight: number | null = null;
  let lastLength = 0;
  let lastNewlines = 0;

  return {
    sync(el: HTMLTextAreaElement | undefined, forceShrink = false) {
      if (!el) return;
      if (!el.value) {
        if (lastAppliedHeight !== null || el.style.height !== "") el.style.height = "";
        lastAppliedHeight = null;
        lastLength = 0;
        lastNewlines = 0;
        return;
      }

      const newlines = countNewlines(el.value);
      const shrinking = forceShrink || el.value.length < lastLength || newlines < lastNewlines;

      if (!shrinking) {
        const sh = el.scrollHeight;
        if (lastAppliedHeight === null) {
          const ch = el.clientHeight;
          if (ch > 0 && sh > ch) {
            el.style.height = `${sh}px`;
            lastAppliedHeight = sh;
          }
        } else {
          const box = el.offsetHeight || el.clientHeight;
          const capped = box > 0 && box < lastAppliedHeight - 2 && sh >= lastAppliedHeight;
          if (!capped && sh > lastAppliedHeight) {
            el.style.height = `${sh}px`;
            lastAppliedHeight = sh;
          }
        }
      } else if (lastAppliedHeight === null && el.style.height === "") {
        const sh = el.scrollHeight;
        const ch = el.clientHeight;
        if (ch > 0 && sh > ch) {
          el.style.height = `${sh}px`;
          lastAppliedHeight = sh;
        }
      } else {
        el.style.height = "auto";
        const sh = el.scrollHeight;
        const ch = el.clientHeight;
        if (ch > 0 && sh <= ch) {
          el.style.height = "";
          lastAppliedHeight = null;
        } else {
          el.style.height = `${sh}px`;
          lastAppliedHeight = sh;
        }
      }

      lastLength = el.value.length;
      lastNewlines = newlines;
    },
    reset() {
      lastAppliedHeight = null;
      lastLength = 0;
      lastNewlines = 0;
    },
  };
}
